const {qsys,q,seal,unseal,DATA,fs,path,h,app,auth,aud,E,jwt,SECRET,crypto} = require("../core");
const S = require("../storage"), D = require("../drivers"), dns = require("dns").promises, net = require("net");
// ---- Recording storage: every video the observers stream, their tallies and their location trail are saved to the place the
// Situation Room chooses (a folder on the server / a mounted drive, or an S3-compatible cloud bucket). ----
const QUAL = { low: 250, standard: 500, high: 1000 };
const ROW = "select * from room_storage where room_id=$1";
const getRow = async (rid) => (await qsys(ROW, [rid]))[0] || null;
const iso = (d) => d.toISOString();
const stamp = (d) => iso(d).replace(/[-:]/g, "").slice(0, 15).replace("T", "_");
const day = (d) => iso(d).slice(0, 10);

const drvCache = new Map();
function driver(row, rid) {                            // cached per room so Drive/OneDrive folder lookups happen once
  const k = rid + "|" + row.kind + "|" + (row.updated_at ? new Date(row.updated_at).getTime() : 0), c = drvCache.get(rid);
  if (c && c.k == k) return c.drv;
  const pre = String(row.s3_prefix || "").replace(/^\/+|\/+$/g, ""), px = (pre ? pre + "/" : "") + S.safe(rid) + "/";
  let drv;
  if (row.kind == "s3") {
    const cfg = { endpoint: row.s3_endpoint, region: row.s3_region || "us-east-1", bucket: row.s3_bucket, keyId: row.s3_key_id, secret: unseal(row.s3_secret) };
    drv = { async put(rel, buf, type) { await S.s3Put(cfg, px + rel, buf, type); return px + rel; }, async open(key) { const r = await S.s3Get(cfg, key); if (r.statusCode != 200) { r.resume(); throw new Error("The cloud storage returned " + r.statusCode); } return { stream: r }; }, async del(key) { await S.s3Del(cfg, key); } };
  } else {
    const tok = row.oauth_refresh && row.oauth_provider == row.kind ? unseal(row.oauth_refresh) : "";
    if (!tok) throw new Error(D.NAMES[row.kind] + " is not connected");
    if (row.kind == "gcs") drv = D.gcs(tok, row.s3_bucket, px);
    else if (D.OAUTH.includes(row.kind)) { if (!D.ready(row.kind)) throw new Error(D.NAMES[row.kind] + " is not set up on this server yet"); drv = D[row.kind](tok, S.safe(rid)); }
    else throw new Error("Unknown storage");
  }
  drvCache.set(rid, { k, drv }); return drv;
}
function dest(row, rid) {
  if (row && row.kind != "local") return { kind: row.kind, drv: driver(row, rid) };
  return { kind: "local", dir: row ? S.localDir(DATA, row, rid).dir : path.join(DATA, "recordings", S.safe(rid)) };
}
async function put(d, rel, buf, type) {
  rel = S.safeRel(rel);
  if (d.drv) return d.drv.put(rel, buf, type);
  const f = path.join(d.dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); return f;
}
const okAt = {};
async function mark(rid, err) {                       // remember whether the destination works (at most one write per 30 s)
  const k = rid + (err ? "e" : "o"), now = Date.now();
  if (now - (okAt[k] || 0) < 30000 && !err) return; okAt[k] = now;
  await qsys(err ? "update room_storage set last_err=$2,last_err_at=now() where room_id=$1" : "update room_storage set last_ok=now(),last_err=null where room_id=$1", err ? [rid, String(err).slice(0, 300)] : [rid]).catch(() => {});
}

// ---- called by the clip upload: one chunk of an observer's recording
async function saveClip(u, kind, seq, startedMs, buf) {
  const row = await getRow(u.room); let d; try { d = dest(row, u.room); } catch (e) { d = { kind: row.kind, broken: e.message }; }
  const t = new Date(startedMs && Math.abs(Date.now() - startedMs) < 7 * 864e5 ? startedMs : Date.now());
  const rel = `video/${u.id}/${day(t)}/${stamp(t).slice(9)}_${seq || 0}_${String(kind).replace(/[^a-z0-9]+/gi, "-").slice(0, 24)}.webm`;
  let where = d.kind, rkey;
  try { if (d.broken) throw new Error(d.broken); rkey = await put(d, rel, buf, "video/webm"); if (row) mark(u.room); }
  catch (e) {                                          // the cloud is unreachable: keep the chunk on the server and push it up later
    if (d.kind == "local") throw e;
    const f = path.join(DATA, "recordings", S.safe(u.room), "_waiting-for-cloud", S.safeRel(rel).replace(/\//g, "__"));
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); where = "pending"; rkey = f; mark(u.room, e.message);
  }
  await q("insert into clips(code,room_id,kind,path,dest,rkey,bytes,seq,started) values($1,$2,$3,$4,$5,$6,$7,$8,$9)", [u.id, u.room, kind, where == "local" || where == "pending" ? rkey : null, where, rkey, buf.length, seq || null, t]);
  return where;
}
async function openClip(c) {                           // -> {stream|file}
  if (c.dest == "local" || c.dest == "pending" || !c.dest) return { file: c.rkey || c.path };
  const row = await getRow(c.room_id);
  if (!row || row.kind != c.dest) throw new Error("This recording is in " + (D.NAMES[c.dest] || c.dest) + ". Open it there, or switch this room back to that destination.");
  return dest(row, c.room_id).drv.open(c.rkey);
}
// ---- retry chunks that could not reach the cloud
async function retryPending() {
  for (const c of await qsys("select * from clips where dest='pending' order by id limit 20")) {
    try {
      const row = await getRow(c.room_id); if (!row || row.kind == "local" || !fs.existsSync(c.rkey)) { if (!fs.existsSync(c.rkey)) await qsys("update clips set dest='lost' where id=$1", [c.id]); continue; }
      const d = dest(row, c.room_id), rel = path.basename(c.rkey).replace(/__/g, "/"), key = await put(d, rel, fs.readFileSync(c.rkey), "video/webm");
      await qsys("update clips set dest=$3,rkey=$2,path=null where id=$1", [c.id, key, row.kind]); fs.rmSync(c.rkey, { force: true }); mark(c.room_id);
    } catch (e) { mark(c.room_id, e.message); }
  }
}
// ---- tally and location files (CSV), written in batches
const csvq = (v) => (v == null ? "" : /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
const csv = (head, rows) => head.join(",") + "\n" + rows.map((r) => head.map((k) => csvq(r[k])).join(",")).join("\n") + "\n";
async function exportRoom(rid) {
  await qsys("insert into room_storage(room_id) values($1) on conflict do nothing", [rid]);
  const row = await getRow(rid), d = dest(row, rid), now = new Date(), out = { tally: 0, location: 0 };
  try {
    if (row.rec_tally) {
      const r = await qsys("select id,ts,code,party,added,total,src from tally_log where room_id=$1 and id>$2 order by id limit 20000", [rid, row.tally_exp]);
      if (r.length) { await put(d, `tally/${day(now)}/${stamp(now)}_${r[0].id}-${r[r.length - 1].id}.csv`, Buffer.from(csv(["id", "ts", "code", "party", "added", "total", "src"], r)), "text/csv"); await qsys("update room_storage set tally_exp=$2 where room_id=$1", [rid, r[r.length - 1].id]); out.tally = r.length; }
    }
    if (row.rec_loc) {
      const r = await qsys("select id,ts,code,lat,lng,acc from loc_trail where room_id=$1 and id>$2 order by id limit 50000", [rid, row.loc_exp]);
      if (r.length) { await put(d, `location/${day(now)}/${stamp(now)}_${r[0].id}-${r[r.length - 1].id}.csv`, Buffer.from(csv(["id", "ts", "code", "lat", "lng", "acc"], r)), "text/csv"); await qsys("update room_storage set loc_exp=$2 where room_id=$1", [rid, r[r.length - 1].id]); out.location = r.length; }
    }
    await qsys("update room_storage set last_export=now() where room_id=$1", [rid]); mark(rid);
  } catch (e) { await mark(rid, e.message); throw e; }
  return out;
}
let busy = false;
async function cycle() {
  if (busy) return; busy = true;
  try {
    await retryPending();
    for (const r of await qsys("select r.id from rooms r where exists(select 1 from tally_log t where t.room_id=r.id) or exists(select 1 from loc_trail l where l.room_id=r.id)")) await exportRoom(r.id).catch(() => {});
  } catch (e) { console.error("storage cycle:", e.message); } finally { busy = false; }
}
if (!process.env.NO_STORAGE_TIMER) setInterval(cycle, +E.STORAGE_CYCLE_MS || 120000).unref();

// ---- the Situation Room's settings
const publicCfg = (r) => !r ? null : { kind: r.kind, local_base: r.local_base, local_sub: r.local_sub, s3_endpoint: r.s3_endpoint, s3_region: r.s3_region, s3_bucket: r.s3_bucket, s3_prefix: r.s3_prefix, s3_key_id: r.s3_key_id, has_secret: !!r.s3_secret, oauth_provider: r.oauth_provider, oauth_account: r.oauth_account, connected: !!(r.oauth_refresh && r.oauth_provider == r.kind), quality: r.quality, rec_video: r.rec_video, rec_tally: r.rec_tally, rec_loc: r.rec_loc, last_ok: r.last_ok, last_err: r.last_err, last_err_at: r.last_err_at, last_export: r.last_export };
const DEF = { kind: "local", quality: "standard", rec_video: true, rec_tally: true, rec_loc: true };
app.get("/api/storage", auth("room"), h(async (req, res) => {
  const rid = req.u.id, row = await getRow(rid);
  const [st] = await qsys(`select (select count(*)::int from clips where room_id=$1 and ts>now()-interval '24 hours' and dest<>'lost') clips24,
      (select coalesce(sum(bytes),0)::float8 from clips where room_id=$1 and ts>now()-interval '24 hours') bytes24,
      (select count(*)::int from clips where room_id=$1 and dest='pending') waiting,
      (select count(*)::int from tally_log where room_id=$1 and id>$2) tally_wait,(select count(*)::int from loc_trail where room_id=$1 and id>$3) loc_wait,
      (select count(*)::int from tally_log where room_id=$1) tally_all,(select count(*)::int from loc_trail where room_id=$1) loc_all`, [rid, row?.tally_exp || 0, row?.loc_exp || 0]);
  res.json({ cfg: publicCfg(row) || DEF, saved: !!row, bases: S.bases(DATA), where: !row || row.kind == "local" ? dest(row, rid).dir : "cloud", providers: Object.fromEntries(D.OAUTH.map((k) => [k, D.ready(k)])), stats: st, qualities: QUAL });
}));
async function checkEndpoint(url) {
  let u; try { u = new URL(url); } catch { throw new Error("Enter the cloud address, for example https://s3.eu-west-1.amazonaws.com"); }
  if (!/^https?:$/.test(u.protocol)) throw new Error("The address must start with https://");
  if (process.env.ALLOW_PRIVATE_S3 == "1") return;
  if (u.protocol != "https:") throw new Error("The address must start with https:// (an http:// address is only allowed on a private network)");
  const bad = (ip) => /^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^(::1|fc|fd|fe80)/i.test(ip);
  const ips = net.isIP(u.hostname) ? [u.hostname] : (await dns.lookup(u.hostname, { all: true }).catch(() => { throw new Error("That cloud address could not be found"); })).map((a) => a.address);
  if (ips.some(bad)) throw new Error("That address points to a private network and is not allowed");
}
app.put("/api/storage", auth("room"), h(async (req, res) => {
  const rid = req.u.id, b = req.body || {}, old = await getRow(rid);
  const kind = ["s3", "gcs", ...D.OAUTH].includes(b.kind) ? b.kind : "local", quality = QUAL[b.quality] ? b.quality : "standard", flag = (v, d) => (typeof v == "boolean" ? v : d);
  const v = { kind, quality, rec_video: flag(b.rec_video, true), rec_tally: flag(b.rec_tally, true), rec_loc: flag(b.rec_loc, true), local_base: null, local_sub: null, s3_endpoint: null, s3_region: null, s3_bucket: null, s3_prefix: null, s3_key_id: null, s3_secret: old?.s3_secret || null, oauth_provider: old?.oauth_provider || null, oauth_refresh: old?.oauth_refresh || null, oauth_account: old?.oauth_account || null };
  if (kind == "local") {
    const all = S.bases(DATA); v.local_base = all.includes(path.resolve(b.local_base || "")) ? path.resolve(b.local_base) : all[0]; v.local_sub = S.safe(b.local_sub) || null;
  } else if (D.OAUTH.includes(kind)) {
    if (!old || old.oauth_provider != kind || !old.oauth_refresh) return res.status(400).json({ error: "Sign in to " + D.NAMES[kind] + " first" });
  } else if (kind == "gcs") {
    const bucket = String(b.s3_bucket || "").trim();
    if (!/^[a-z0-9][a-z0-9._-]{1,220}$/.test(bucket)) return res.status(400).json({ error: "Enter the bucket name" });
    Object.assign(v, { s3_bucket: bucket, s3_prefix: String(b.s3_prefix || "").trim().replace(/[^A-Za-z0-9/_.-]/g, "").slice(0, 80) || null });
    if (b.gcs_key) { try { const sa = D.parseSA(String(b.gcs_key).slice(0, 8000)); Object.assign(v, { oauth_provider: "gcs", oauth_refresh: seal(String(b.gcs_key).slice(0, 8000)), oauth_account: sa.client_email }); } catch (e) { return res.status(400).json({ error: e.message }); } }
    else if (!old || old.oauth_provider != "gcs" || !old.oauth_refresh) return res.status(400).json({ error: "Paste the service-account key file" });
  } else {
    const ep = String(b.s3_endpoint || "").trim().replace(/\/+$/, ""), bucket = String(b.s3_bucket || "").trim();
    if (!ep || !bucket || !String(b.s3_key_id || "").trim()) return res.status(400).json({ error: "Cloud address, bucket and access key are needed" });
    if (!/^[a-z0-9][a-z0-9.\-_]{1,62}$/i.test(bucket)) return res.status(400).json({ error: "The bucket name looks wrong" });
    try { await checkEndpoint(ep); } catch (e) { return res.status(400).json({ error: e.message }); }
    Object.assign(v, { s3_endpoint: ep, s3_region: String(b.s3_region || "us-east-1").trim().slice(0, 40), s3_bucket: bucket, s3_prefix: String(b.s3_prefix || "").trim().replace(/[^A-Za-z0-9/_.-]/g, "").slice(0, 80) || null, s3_key_id: String(b.s3_key_id).trim().slice(0, 128) });
    if (b.s3_secret) v.s3_secret = seal(String(b.s3_secret).slice(0, 256)); else if (!old?.s3_secret) return res.status(400).json({ error: "The secret key is needed" });
  }
  await qsys(`insert into room_storage(room_id,kind,local_base,local_sub,s3_endpoint,s3_region,s3_bucket,s3_prefix,s3_key_id,s3_secret,quality,rec_video,rec_tally,rec_loc,oauth_provider,oauth_refresh,oauth_account,updated_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,now()) on conflict(room_id) do update set kind=$2,local_base=$3,local_sub=$4,s3_endpoint=$5,s3_region=$6,s3_bucket=$7,s3_prefix=$8,s3_key_id=$9,s3_secret=$10,quality=$11,rec_video=$12,rec_tally=$13,rec_loc=$14,oauth_provider=$15,oauth_refresh=$16,oauth_account=$17,updated_at=now()`,
    [rid, v.kind, v.local_base, v.local_sub, v.s3_endpoint, v.s3_region, v.s3_bucket, v.s3_prefix, v.s3_key_id, v.s3_secret, v.quality, v.rec_video, v.rec_tally, v.rec_loc, v.oauth_provider, v.oauth_refresh, v.oauth_account]);
  aud(rid, "Recording storage set to " + (kind == "local" ? "server folder" : kind == "s3" ? "cloud bucket " + v.s3_bucket : D.NAMES[kind]));
  res.json({ ok: 1 });
}));
app.post("/api/storage/test", auth("room"), h(async (req, res) => {
  const rid = req.u.id, row = await getRow(rid);
  if (!row) return res.status(400).json({ error: "Save the settings first" });
  const name = "connection-test/" + Date.now() + ".txt";
  try {
    const d = dest(row, rid), key = await put(d, name, Buffer.from("My Situation Room connection test " + new Date().toISOString()), "text/plain");
    if (d.drv) { const g = await d.drv.open(key); if (g.stream) await S.drain(g.stream); await d.drv.del(key).catch(() => {}); } else fs.rmSync(key, { force: true });
    await qsys("update room_storage set last_ok=now(),last_err=null where room_id=$1", [rid]);
    res.json({ ok: 1, message: d.drv ? "Connected to " + D.NAMES[row.kind] + ": a test file was written, read back and removed." : "Working: a test file was written to " + d.dir + " and removed." });
  } catch (e) { await qsys("update room_storage set last_err=$2,last_err_at=now() where room_id=$1", [rid, e.message.slice(0, 300)]); res.status(400).json({ error: e.message }); }
}));
// ---- sign in to Google Drive / OneDrive / Dropbox (OAuth). Only a refresh token is kept, encrypted.
const redirectUri = (req) => (E.PUBLIC_URL ? String(E.PUBLIC_URL).replace(/\/+$/, "") : (E.DOMAIN ? "https://" + E.DOMAIN : (req.headers["x-forwarded-proto"] || req.protocol) + "://" + (req.headers["x-forwarded-host"] || req.headers.host))) + "/api/storage/oauth/callback";
app.post("/api/storage/oauth/start", auth("room"), h(async (req, res) => {
  const p = String(req.body?.provider || "");
  if (!D.OAUTH.includes(p)) return res.status(400).json({ error: "Unknown provider" });
  if (!D.ready(p)) return res.status(400).json({ error: D.NAMES[p] + " is not set up on this server yet. The platform administrator must add its app credentials first." });
  const state = jwt.sign({ r: req.u.id, p, n: crypto.randomBytes(6).toString("hex") }, SECRET, { expiresIn: "10m", audience: "storage-oauth" });
  res.json({ url: D.authUrl(p, redirectUri(req), state) });
}));
app.get("/api/storage/oauth/callback", h(async (req, res) => {
  const back = (m) => res.redirect("/room/?storage=" + encodeURIComponent(m));
  let st; try { st = jwt.verify(String(req.query.state || ""), SECRET, { audience: "storage-oauth" }); } catch { return back("This sign-in link expired. Try again."); }
  if (req.query.error || !req.query.code) return back("Sign-in was cancelled" + (req.query.error_description ? ": " + String(req.query.error_description).slice(0, 120) : ""));
  try {
    const t = await D.exchange(st.p, String(req.query.code), redirectUri(req));
    await qsys("insert into room_storage(room_id) values($1) on conflict do nothing", [st.r]);
    await qsys("update room_storage set kind=$2,oauth_provider=$2,oauth_refresh=$3,oauth_account=$4,last_err=null,updated_at=now() where room_id=$1", [st.r, st.p, seal(t.refresh), t.account || null]);
    aud(st.r, "Recording storage connected to " + D.NAMES[st.p]); back("ok:" + st.p);
  } catch (e) { back(String(e.message).slice(0, 160)); }
}));
app.post("/api/storage/oauth/disconnect", auth("room"), h(async (req, res) => {
  await qsys("update room_storage set oauth_provider=null,oauth_refresh=null,oauth_account=null,kind=case when kind in('gdrive','onedrive','dropbox','gcs') then 'local' else kind end,updated_at=now() where room_id=$1", [req.u.id]);
  aud(req.u.id, "Recording storage disconnected from the cloud account"); res.json({ ok: 1 });
}));
app.post("/api/storage/export", auth("room"), h(async (req, res) => {
  try { res.json({ ok: 1, ...(await exportRoom(req.u.id)) }); } catch (e) { res.status(400).json({ error: e.message }); }
}));
// the observer asks how to record
app.get("/api/observer/rec", auth("obs"), h(async (req, res) => {
  const row = await getRow(req.u.room), q_ = QUAL[row?.quality] ? row.quality : "standard";
  res.json({ on: row ? !!row.rec_video : true, kbps: QUAL[q_], seg: 30 });
}));
module.exports = { saveClip, openClip, exportRoom, cycle, getRow, retryPending };
