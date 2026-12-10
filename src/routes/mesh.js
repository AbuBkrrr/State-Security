const { qsys, crypto, SECRET, PARTIES, h, app, auth, bus, aud } = require("../core");
// ---- Working without internet.
// 1. Hold & forward: an observer's phone keeps its GPS trail and every action (tally, correction, incident) with the real time
//    it happened, and sends them when signal returns. Each action has an id, so it can never count twice.
// 2. Phone-to-phone relay: with no signal, observer phones near each other (Bluetooth / Wi-Fi, Android app) pass each other's
//    actions along. Each action is encrypted with a key only that observer and this server know, so the phones that carry it can
//    neither read nor change it. Whichever phone gets signal first uploads the bundle here.
const key = (code) => crypto.createHmac("sha256", SECRET).update("mesh:" + code).digest();
const sane = (t) => { t = Number(t); const n = Date.now(); return Number.isFinite(t) && t > n - 7 * 864e5 && t < n + 120000 ? Math.round(t) : n; };
async function claim(code, id) {
  id = String(id || "").slice(0, 40); if (!id) return true;
  return !!(await qsys("insert into mesh_seen(code,id) values($1,$2) on conflict do nothing returning 1", [code, id]))[0];
}
// apply one action for observer `o` (a row with code, room_id, lga, pu); returns true if it changed anything
async function applyOp(o, op, via) {
  const at = sane(op.at), k = op.k;
  if (k == "loc") {
    const lat = Number(op.lat), lng = Number(op.lng), acc = Number.isFinite(+op.acc) ? Math.min(99999, Math.max(0, Math.round(+op.acc))) : null;
    if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180) || (lat == 0 && lng == 0)) return false;
    await qsys("insert into loc_trail(code,room_id,lat,lng,acc,ts) values($1,$2,$3,$4,$5,to_timestamp($6/1000.0))", [o.code, o.room_id, lat, lng, acc, at]);
    await qsys("update observers set lat=$2,lng=$3,acc=$4,seen=to_timestamp($5/1000.0),via=$6 where code=$1 and (seen is null or seen<=to_timestamp($5/1000.0))", [o.code, lat, lng, acc, at, via]);
    return true;
  }
  if (k == "tally") {
    const party = String(op.party), v = op.v;
    if (!PARTIES.includes(party) || !Number.isInteger(v) || v < 0 || v > 100000) return false;
    const src = String(op.src || "manual").slice(0, 12), [r] = await qsys(
      `insert into tallies(code,party,v,hist) values($1,$2,$3,jsonb_build_array(jsonb_build_object('v',$3::int,'add',$3::int,'ts',$4::bigint,'src',$5::text)))
       on conflict (code,party) do update set v=tallies.v+excluded.v,
         hist=tallies.hist||jsonb_build_array(jsonb_build_object('v',tallies.v+excluded.v,'add',excluded.v,'ts',$4::bigint,'src',$5::text)) returning v`, [o.code, party, v, at, src]);
    await qsys("insert into tally_log(code,room_id,party,added,total,src,ts) values($1,$2,$3,$4,$5,$6,to_timestamp($7/1000.0))", [o.code, o.room_id, party, v, r.v, src, at]);
    return true;
  }
  if (k == "edit") {
    const party = String(op.party), v = op.v;
    if (!PARTIES.includes(party) || !Number.isInteger(v) || v < 0 || v > 100000) return false;
    const r = await qsys("update tallies set v=$3,edits=edits+1,hist=hist||$4::jsonb where code=$1 and party=$2 returning 1", [o.code, party, v, JSON.stringify([{ v, ts: at, src: "edit" }])]);
    if (!r.length) return false;
    await qsys("insert into tally_log(code,room_id,party,added,total,src,ts) values($1,$2,$3,0,$4,'edit',to_timestamp($5/1000.0))", [o.code, o.room_id, party, v, at]);
    return true;
  }
  if (k == "inc") {
    const lat = Number.isFinite(+op.lat) ? +op.lat : null, lng = Number.isFinite(+op.lng) ? +op.lng : null;
    await qsys("insert into incidents(code,room_id,lga,pu,lat,lng,type,note,ts) values($1,$2,$3,$4,$5,$6,$7,$8,to_timestamp($9/1000.0))", [o.code, o.room_id, o.lga, o.pu, lat, lng, op.silent ? "SILENT SOS" : "Incident Report", String(op.note || "").slice(0, 500) + (via ? " (relayed by neighbouring phones)" : ""), at]);
    return true;
  }
  return false;
}
const OBS = "select o.code,o.room_id,o.lga,o.pu,r.tenant from observers o join rooms r on r.id=o.room_id join tenants t on t.id=r.tenant where o.code=$1 and o.active and r.status='active' and t.active";
// the observer's own backlog (e.g. the GPS trail recorded while offline)
app.post("/api/observer/ops", auth("obs"), h(async (req, res) => {
  const ops = Array.isArray(req.body?.ops) ? req.body.ops.slice(0, 300) : [], [o] = await qsys(OBS, [req.u.id]);
  if (!o) return res.status(401).json({ error: "Access revoked" });
  const done = []; let n = 0;
  for (const op of ops) { try { if (!op || !op.id) continue; if (await claim(o.code, op.id)) { if (await applyOp(o, op, null)) n++; } done.push(op.id); } catch {} }
  if (n) bus.notify(o.tenant);
  res.json({ ok: 1, done, applied: n });
}));
// each observer's relay key (kept on the phone so it can seal its own updates)
app.get("/api/observer/mesh", auth("obs"), h(async (req, res) => res.json({ key: key(req.u.id).toString("base64") })));
// a bundle of sealed updates from any phone that has signal
app.post("/api/mesh/ingest", auth("obs"), h(async (req, res) => {
  const pk = Array.isArray(req.body?.packets) ? req.body.packets.slice(0, 60) : [], done = [], cache = {}; let n = 0; const tenants = new Set();
  for (const p of pk) {
    try {
      const code = String(p.c || ""), id = String(p.id || "").slice(0, 40); if (!code || !id) continue;
      if (!(code in cache)) cache[code] = (await qsys(OBS, [code]))[0] || null;
      const o = cache[code]; if (!o) { done.push(id); continue; }                // revoked or unknown: drop it
      const buf = Buffer.from(String(p.d || ""), "base64"), iv = Buffer.from(String(p.i || ""), "base64");
      if (buf.length < 17 || buf.length > 4000 || iv.length != 12) { done.push(id); continue; }
      const d = crypto.createDecipheriv("aes-256-gcm", key(code), iv); d.setAAD(Buffer.from(code + "|" + id)); d.setAuthTag(buf.subarray(buf.length - 16));
      let op; try { op = JSON.parse(Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]).toString()); } catch { done.push(id); continue; }   // forged or damaged
      if (await claim(code, id)) { if (await applyOp(o, op, "mesh")) { n++; tenants.add(o.tenant); } }
      done.push(id);
    } catch {}
  }
  tenants.forEach((t) => bus.notify(t));
  if (n) aud(req.u.id, "Uploaded " + n + " update(s) relayed from neighbouring phones");
  res.json({ ok: 1, done, applied: n });
}));
setInterval(() => qsys("delete from mesh_seen where ts<now()-interval '14 days'").catch(() => {}), 6 * 3600e3).unref();
module.exports = { sane, claim, key, applyOp };
