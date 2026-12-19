const { q, qsys, h, app, auth, aud, bus, getS, setS, seal, unseal, express, hit } = require("../core");
const { assertSafe } = require("./integrations");
// ---- Intelligence search ----
// One box: names, plates, phone numbers, NINs or reference numbers, several at once with "OR". Searches this
// command's own watchlist (exact or fuzzy, so misspellings and transliterations still match), then any connected
// outside system — INTERPOL (I-24/7 via the national NCB gateway), EFCC, NIMC (NIN) or any agency API — through a
// simple JSON connector the agency's IT team points at their service. Every search is audit-logged.
const by = (u) => (u.role == "cmd" ? "CMD:" + u.name : u.role == "officer" ? "OFFICER:" + u.name : u.role == "obs" ? "INFORMANT:" + u.id : u.id);
const norm = (x) => String(x || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
// similarity 0..1 (Levenshtein on the normalized strings, plus token overlap for "Okafor, Chidi" vs "Chidi Okafor")
function lev(a, b) {
  if (a == b) return 0;
  const m = a.length, n = b.length;
  if (!m || !n) return Math.max(m, n);
  let p = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const c = [i];
    for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1));
    p = c;
  }
  return p[n];
}
function sim(q0, v) {
  const a = norm(q0), b = norm(v);
  if (!a || !b) return 0;
  if (b.includes(a) || a.includes(b)) return Math.min(a.length, b.length) / Math.max(a.length, b.length) * 0.15 + 0.85;
  const s1 = 1 - lev(a, b) / Math.max(a.length, b.length);
  const ta = String(q0).toLowerCase().split(/[\s,]+/).filter(Boolean).map(norm), tb = String(v).toLowerCase().split(/[\s,]+/).filter(Boolean).map(norm);
  let best = 0;
  if (ta.length > 1 || tb.length > 1) {
    const hits = ta.filter((x) => tb.some((y) => x == y || (x.length > 3 && 1 - lev(x, y) / Math.max(x.length, y.length) > 0.8))).length;
    best = hits / Math.max(ta.length, tb.length);
  }
  return Math.max(s1, best);
}
const FIELDS = ["name", "alias", "plate", "phone", "nin", "ref_no"];
async function providers(tn) {
  try { return JSON.parse((await getS("intel:" + tn)) || "{}").providers || []; } catch { return []; }
}
async function saveProviders(tn, list) {
  await setS("intel:" + tn, JSON.stringify({ providers: list }));
}
// ask one outside system; contract: POST {query, mode} -> {matches:[{name,alias,plate,phone,nin,ref_no,reason,danger,status,last_seen}]}
async function ask(p, term, mode) {
  await assertSafe(p.url);
  const r = await fetch(p.url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(p.key_enc ? { Authorization: "Bearer " + unseal(p.key_enc) } : {}) },
    body: JSON.stringify({ query: term, mode }),
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const j = await r.json();
  return (Array.isArray(j.matches) ? j.matches : []).slice(0, 25).map((m) => ({
    id: null, source: p.kind, source_name: p.name, kind: m.plate && !m.name ? "vehicle" : "person",
    name: String(m.name || "").slice(0, 120), alias: String(m.alias || "").slice(0, 120), plate: String(m.plate || "").slice(0, 20), phone: String(m.phone || "").slice(0, 30),
    nin: String(m.nin || "").slice(0, 20), ref_no: String(m.ref_no || m.notice || "").slice(0, 40), reason: String(m.reason || m.charge || "").slice(0, 300),
    danger: ["low", "medium", "high"].includes(m.danger) ? m.danger : "high", last_seen: String(m.last_seen || "").slice(0, 120), score: 1,
  }));
}

app.get(
  "/api/intel/search",
  auth("cmd", "room", "officer"),
  h(async (req, res) => {
    const t0 = Date.now(),
      raw = String(req.query.q || "").slice(0, 300),
      mode = req.query.mode == "exact" ? "exact" : "fuzzy",
      terms = raw.split(/\s+OR\s+|\n|;/).map((x) => x.trim()).filter((x) => x.length >= 2).slice(0, 8);
    if (!terms.length) return res.json({ q: raw, results: [], ms: 0 });
    const all = await q("select id,kind,name,alias,plate,phone,nin,ref_no,descr,reason,danger,status,source,bounty,last_seen,(photo is not null) has_photo,(face is not null) has_face from watchlist order by id desc limit 5000");
    const hitsBy = {};
    for (const w of all) {
      let best = 0, field = null;
      for (const t of terms)
        for (const f of FIELDS) {
          const v = w[f];
          if (!v) continue;
          const sc = mode == "exact" ? (norm(v) == norm(t) ? 1 : 0) : f == "plate" || f == "phone" || f == "nin" || f == "ref_no" ? (norm(v).includes(norm(t)) && norm(t).length >= 3 ? 1 : sim(t, v) > 0.85 ? sim(t, v) : 0) : sim(t, v);
          if (sc > best) (best = sc), (field = f);
        }
      if (best >= (mode == "exact" ? 1 : 0.72)) hitsBy[w.id] = { ...w, score: Math.round(best * 100) / 100, field };
    }
    let results = Object.values(hitsBy).sort((a, b) => (a.status == "active") - (b.status == "active") || 0).sort((a, b) => b.score - a.score || (b.danger == "high") - (a.danger == "high"));
    // outside systems, in parallel; one failing never blocks the others
    const ps = (await providers(req.u.tn)).filter((p) => p.enabled !== false);
    const ext = await Promise.all(
      ps.map(async (p) => {
        try {
          const r = (await Promise.all(terms.map((t) => ask(p, t, mode)))).flat();
          p.last_ok = Date.now();
          return { name: p.name, kind: p.kind, ok: true, n: r.length, results: r };
        } catch (e) {
          p.last_err_at = Date.now();
          p.last_err = e.message;
          return { name: p.name, kind: p.kind, ok: false, error: e.message, results: [] };
        }
      }),
    );
    if (ps.length) {
      const list = await providers(req.u.tn);
      for (const p of list) {
        const x = ps.find((y) => y.id == p.id);
        if (x) Object.assign(p, { last_ok: x.last_ok || p.last_ok, last_err_at: x.last_err_at || p.last_err_at, last_err: x.last_err || p.last_err });
      }
      await saveProviders(req.u.tn, list);
    }
    results = results.concat(ext.flatMap((e) => e.results));
    aud(by(req.u), "Intelligence search “" + raw.slice(0, 80) + "” (" + mode + "): " + results.length + " result(s)", req.u.tn);
    res.json({ q: raw, mode, results: results.slice(0, 60), sources: [{ name: "This command's watchlist", kind: "local", ok: true, n: Object.keys(hitsBy).length }, ...ext.map(({ results, ...x }) => x)], ms: Date.now() - t0 });
  }),
);

// bulk upload: CSV with a header row: kind,name,alias,plate,phone,nin,ref_no,reason,danger,source,bounty,descr
app.post(
  "/api/intel/bulk",
  auth("cmd"),
  express.text({ type: () => true, limit: "5mb" }),
  h(async (req, res) => {
    const lines = String(req.body || "").split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) return res.status(400).json({ error: "The file needs a header row and at least one entry" });
    const split = (l) => {
      const out = [];
      let cur = "", qd = false;
      for (const ch of l) {
        if (ch == '"') qd = !qd;
        else if (ch == "," && !qd) out.push(cur), (cur = "");
        else cur += ch;
      }
      out.push(cur);
      return out.map((x) => x.trim());
    };
    const hd = split(lines[0]).map((x) => x.toLowerCase());
    let added = 0, skipped = 0;
    for (const l of lines.slice(1, 5001)) {
      const v = split(l), r0 = Object.fromEntries(hd.map((k, i) => [k, v[i] || ""]));
      // every column is optional except a name or a plate: missing ones read as empty
      const r = new Proxy(r0, { get: (o, k) => String(o[k] ?? "") });
      const kind = r.kind == "vehicle" || (!r.name && r.plate) ? "vehicle" : "person";
      if (!r.name && !r.plate) { skipped++; continue; }
      await q(
        "insert into watchlist(tenant,kind,name,alias,plate,phone,nin,ref_no,reason,danger,source,bounty,descr,created_by) values(app_tn(),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
        [kind, r.name.slice(0, 120), r.alias.slice(0, 120), r.plate.toUpperCase().slice(0, 20), r.phone.slice(0, 30), r.nin.replace(/\D/g, "").slice(0, 11), r.ref_no.slice(0, 40), r.reason.slice(0, 500), ["low", "medium", "high"].includes(r.danger) ? r.danger : "medium", ["local", "interpol", "efcc", "nimc", "dss", "police"].includes(r.source) ? r.source : "local", Math.max(0, Math.round(+r.bounty || 0)), (r.descr || "").slice(0, 500), "CMD:" + req.u.name],
      );
      added++;
    }
    aud("CMD:" + req.u.name, "Bulk upload to watchlist: " + added + " added, " + skipped + " skipped", req.u.tn);
    res.json({ added, skipped });
  }),
);

// extra watchlist fields (NIN, phone, reference number, source, last seen) on an entry
app.post(
  "/api/watchlist/:id/details",
  auth("cmd"),
  h(async (req, res) => {
    const b = req.body || {},
      c = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
    const r = await q("update watchlist set nin=coalesce(nullif($2,''),nin),phone=coalesce(nullif($3,''),phone),ref_no=coalesce(nullif($4,''),ref_no),source=coalesce(nullif($5,''),source),last_seen=coalesce(nullif($6,''),last_seen) where id=$1 returning id", [
      +req.params.id, c(b.nin, 11).replace(/\D/g, ""), c(b.phone, 30), c(b.ref_no, 40), ["local", "interpol", "efcc", "nimc", "dss", "police"].includes(b.source) ? b.source : "", c(b.last_seen, 120),
    ]);
    if (!r.length) return res.sendStatus(404);
    res.json({ ok: 1 });
  }),
);
// Track: every recorded sighting / tip of an entry with its position, newest first (for the map)
app.get(
  "/api/watchlist/:id/track",
  auth("cmd", "room", "officer"),
  h(async (req, res) => {
    const [w] = await q("select id,name,plate,kind,last_seen from watchlist where id=$1", [+req.params.id]);
    if (!w) return res.sendStatus(404);
    res.json({ entry: w, sightings: await q("select id,by_who,note,lat,lng,status,ts from watch_hits where watch_id=$1 order by id desc limit 200", [w.id]) });
  }),
);
// Alert officers: a BOLO broadcast on every room's radio log and a push to every officer app and dashboard
app.post(
  "/api/watchlist/:id/alert",
  auth("cmd"),
  h(async (req, res) => {
    const [w] = await q("select * from watchlist where id=$1 and status='active'", [+req.params.id]);
    if (!w) return res.sendStatus(404);
    const text = "⚠ BOLO: " + (w.kind == "vehicle" ? (w.plate || "") + " " + (w.descr || w.name || "") : w.name) + (w.reason ? " · " + w.reason : "") + (w.last_seen ? " · last seen " + w.last_seen : "");
    const rooms = await q("select id from rooms where status='active'");
    for (const r of rooms) await q("insert into radio(room_id,text,alert,source) values($1,$2,true,'bolo')", [r.id, text.slice(0, 300)]);
    const n = bus.push?.((c) => c.tn == req.u.tn, { type: "bolo", id: w.id, text }) || 0;
    aud("CMD:" + req.u.name, "BOLO alert sent to all officers: #" + w.id, req.u.tn);
    res.json({ ok: 1, rooms: rooms.length, delivered: n });
  }),
);
// Notify an agency (EFCC, police HQ, ...): queued to that connected partner through the integration outbox
app.post(
  "/api/watchlist/:id/notify",
  auth("cmd"),
  h(async (req, res) => {
    const [w] = await q("select id,kind,name,alias,plate,phone,nin,ref_no,reason,danger,last_seen,ts from watchlist where id=$1", [+req.params.id]);
    if (!w) return res.sendStatus(404);
    const pid = +req.body.partner_id;
    const [p] = await q("select id,name from integration_partners where id=$1 and enabled and direction in ('out','both')", [pid]);
    if (!p) return res.status(400).json({ error: "Choose a connected agency (Developer / API → partners)" });
    const hits = await q("select note,lat,lng,ts from watch_hits where watch_id=$1 and status<>'rejected' order by id desc limit 10", [w.id]);
    await q("insert into integration_outbox(tenant,partner_id,event,payload) values(app_tn(),$1,'bolo.notify',$2)", [p.id, { event: "bolo.notify", source: "state-security", ts: new Date().toISOString(), subject: w, sightings: hits }]);
    aud("CMD:" + req.u.name, "BOLO #" + w.id + " sent to " + p.name, req.u.tn);
    res.json({ ok: 1, partner: p.name });
  }),
);

// ---- outside systems (connectors) ----
const KINDS = ["interpol", "efcc", "nimc", "dss", "police", "custom"];
app.get(
  "/api/intel/providers",
  auth("cmd"),
  h(async (req, res) => res.json((await providers(req.u.tn)).map(({ key_enc, ...p }) => ({ ...p, has_key: !!key_enc })))),
);
app.post(
  "/api/intel/providers",
  auth("cmd"),
  h(async (req, res) => {
    const b = req.body || {},
      list = await providers(req.u.tn);
    if (b.remove) {
      await saveProviders(req.u.tn, list.filter((p) => p.id != b.remove));
      return res.json({ ok: 1 });
    }
    const url = String(b.url || "").trim();
    if (!/^https:\/\//.test(url)) return res.status(400).json({ error: "The connector address must start with https://" });
    try { await assertSafe(url); } catch (e) { return res.status(400).json({ error: e.message }); }
    const p = { id: b.id || Date.now().toString(36), name: String(b.name || "").trim().slice(0, 60) || "Connector", kind: KINDS.includes(b.kind) ? b.kind : "custom", url, enabled: b.enabled !== false };
    const old = list.find((x) => x.id == p.id);
    p.key_enc = b.key ? seal(String(b.key)) : old?.key_enc || null;
    await saveProviders(req.u.tn, [...list.filter((x) => x.id != p.id), p]);
    aud("CMD:" + req.u.name, "Intelligence connector saved: " + p.name + " (" + p.kind + ")", req.u.tn);
    res.json({ ok: 1, id: p.id });
  }),
);
app.post(
  "/api/intel/providers/:id/test",
  auth("cmd"),
  h(async (req, res) => {
    const p = (await providers(req.u.tn)).find((x) => x.id == req.params.id);
    if (!p) return res.sendStatus(404);
    try {
      const r = await ask(p, String(req.body.q || "test"), "exact");
      res.json({ ok: true, matches: r.length });
    } catch (e) {
      res.status(502).json({ error: "Connector did not answer: " + e.message });
    }
  }),
);

// ---- face match (assistive, officer-initiated) ----
// The browser turns a face photo into a 128-number face signature (on the device; the model ships with the app).
// The Command Center stores the signature of a wanted person's photo. An officer who has stopped someone can compare a
// photo of that person against the wanted signatures. A result is only a LEAD: it is logged as an ID check that a
// person must confirm with the person's ID document or the official registry. It never runs on camera feeds.
const vec = (d) => (Array.isArray(d) && d.length == 128 && d.every((x) => typeof x == "number" && isFinite(x)) ? d : null);
const dist = (a, b) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0));
app.post(
  "/api/watchlist/:id/face",
  auth("cmd"),
  express.json({ limit: "6mb" }),
  h(async (req, res) => {
    const d = vec(req.body.descriptor);
    if (!d) return res.status(400).json({ error: "No face found in that photo" });
    const photo = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(req.body.photo || "")) && String(req.body.photo).length < 5e6 ? req.body.photo : null;
    const r = await q("update watchlist set face=$2,photo=coalesce($3,photo) where id=$1 returning id,name", [+req.params.id, JSON.stringify(d), photo]);
    if (!r.length) return res.sendStatus(404);
    aud("CMD:" + req.u.name, "Face photo stored for BOLO #" + r[0].id + " (" + r[0].name + ")", req.u.tn);
    res.json({ ok: 1 });
  }),
);
app.get(
  "/api/watchlist/:id/photo",
  auth("cmd", "room", "officer", "citizen", "obs"),
  h(async (req, res) => {
    // the public (citizen / informant apps) sees only the photo of an active entry that carries a bounty
    const pub = req.u.role == "citizen" || req.u.role == "obs";
    const [w] = pub
      ? await (req.u.role == "citizen" ? qsys : q)("select photo from watchlist where id=$1 and status='active' and bounty>0", [+req.params.id])
      : await q("select photo from watchlist where id=$1", [+req.params.id]);
    const m = String(w?.photo || "").match(/^data:(image\/[a-z]+);base64,(.+)$/);
    if (!m) return res.sendStatus(404);
    res.type(m[1]).send(Buffer.from(m[2], "base64"));
  }),
);
app.post(
  "/api/intel/face",
  auth("cmd", "room", "officer", "obs"),
  h(async (req, res) => {
    const d = vec(req.body.descriptor);
    if (!d) return res.status(400).json({ error: "No face found in that photo" });
    const inf = req.u.role == "obs"; // informants: a yes/no lead only, never the suspect's details; limited so the list cannot be probed
    if (inf && hit("face:" + req.u.id, 20, 3600000)) return res.status(429).json({ error: "Too many face checks this hour. Send what you saw as a report instead." });
    const l = await q("select id,name,alias,reason,danger,source,ref_no,face from watchlist where status='active' and face is not null limit 20000");
    const m = l
      .map((w) => ({ id: w.id, name: w.name, alias: w.alias, reason: w.reason, danger: w.danger, source: w.source, ref_no: w.ref_no, d: dist(d, w.face) }))
      .filter((x) => x.d < 0.6)
      .sort((a, b) => a.d - b.d)
      .slice(0, 5)
      // distance 0 = identical, 0.6 = the usual "different person" threshold; shown as a 0-100 similarity
      .map(({ d: x, ...w }) => ({ ...w, similarity: Math.round(Math.max(0, 1 - x / 1.2) * 1000) / 10 }));
    const top = m[0];
    const lat = isFinite(+req.body.lat) ? +req.body.lat : null, lng = isFinite(+req.body.lng) ? +req.body.lng : null;
    await q(
      "insert into id_checks(tenant,subject_name,doc_type,method,result,watch_id,by_who,note,lat,lng) values(app_tn(),$1,'Other','Face match (assistive)',$2,$3,$4,$5,$6,$7)",
      [top ? top.name : "(no match)", top ? "unable" : "confirmed", top?.id || null, by(req.u), top ? "Face lead " + top.similarity + "% · " + String(req.body.place || "").slice(0, 80) + " — confirm with ID before any action" : "No wanted face matched", lat, lng],
    );
    aud(by(req.u), "Face check: " + (top ? "possible match BOLO #" + top.id + " (" + top.similarity + "%) — needs ID confirmation" : "no match"), req.u.tn);
    if (top) bus.notify(req.u.tn);
    if (inf) return res.json({ lead: !!top, note: top ? "Your photo and location were sent to the Command Center. A match is only a lead." : "Nothing was found. If you still think the person is wanted, send a report." });
    res.json({ matches: m, note: "A face match is a lead, not an identification. Confirm with the person's ID document or the official registry before any action." });
  }),
);
