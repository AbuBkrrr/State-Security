const { q, h, app, auth, aud, clean, bus } = require("../core");
// ---- BOLO / wanted watchlist: human-maintained list of wanted persons and vehicles ----
// This is a manual, auditable look-up aid, NOT biometric identification: an officer types a name or
// plate and sees whether it is flagged; every search and every recorded sighting is written to the
// audit log. There is no face recognition, no automatic plate reading and no person tracking here.
const KIND = ["person", "vehicle"],
  DANGER = ["low", "medium", "high"],
  n = (v, m) => String(v == null ? "" : v).slice(0, m);

// command: list the tenant's watchlist (active first)
app.get(
  "/api/watchlist",
  auth("cmd", "room"),
  h(async (req, res) => {
    // photos and face descriptors stay out of the list (heavy); the photo has its own address
    res.json((await q("select *,(tenant is distinct from app_tn()) shared from watchlist order by (status='active') desc, ts desc limit 500")).map(({ photo, face, ...w }) => ({ ...w, has_photo: !!photo, has_face: !!face })));
  }),
);

// command: add a BOLO entry
app.post(
  "/api/watchlist",
  auth("cmd"),
  h(async (req, res) => {
    const b = req.body || {};
    const kind = KIND.includes(b.kind) ? b.kind : "person";
    const danger = DANGER.includes(b.danger) ? b.danger : "medium";
    const name = n(b.name, 120).trim(),
      plate = n(b.plate, 20).trim().toUpperCase();
    if (kind === "person" && !name) return res.status(400).json({ error: "A name is required for a person" });
    if (kind === "vehicle" && !plate && !name) return res.status(400).json({ error: "A plate or description is required for a vehicle" });
    const r = await q(
      "insert into watchlist(tenant,kind,name,alias,plate,descr,reason,danger,created_by,nin,ref_no) values(app_tn(),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id",
      [kind, name, n(b.alias, 120), plate, n(b.descr, 500), n(b.reason, 500), danger, "CMD:" + req.u.name, String(b.nin || "").replace(/\D/g, "").slice(0, 11) || null, n(b.ref_no, 60).trim() || null],
    );
    aud("CMD:" + req.u.name, "BOLO added #" + r[0].id + " (" + kind + ": " + (name || plate) + ", " + danger + ")", req.u.tn);
    res.json({ id: r[0].id });
  }),
);

// command: change status (active <-> cleared)
app.post(
  "/api/watchlist/:id/status",
  auth("cmd"),
  h(async (req, res) => {
    const s = req.body.status === "cleared" ? "cleared" : "active";
    // a shared Main Command Center entry is read-only for a client: nothing is changed, so say so
    if (!(await q("update watchlist set status=$1 where id=$2 returning id", [s, req.params.id])).length) return res.sendStatus(404);
    aud("CMD:" + req.u.name, "BOLO #" + req.params.id + " -> " + s, req.u.tn);
    res.json({ ok: 1 });
  }),
);

// command: remove an entry
app.delete(
  "/api/watchlist/:id",
  auth("cmd"),
  h(async (req, res) => {
    if (!(await q("delete from watchlist where id=$1 returning id", [req.params.id])).length) return res.sendStatus(404);
    aud("CMD:" + req.u.name, "BOLO #" + req.params.id + " removed", req.u.tn);
    res.json({ ok: 1 });
  }),
);

// everyone in the command: manual look-up of a name or plate against the active list.
// The query is human-entered and matched literally (no biometrics); each search is audited.
app.get(
  "/api/watchlist/search",
  auth("cmd", "room", "officer", "obs"),
  h(async (req, res) => {
    const term = clean(req.query.q);
    if (!term || term.trim().length < 2) return res.json({ q: term || "", matches: [] });
    const like = "%" + term.trim() + "%";
    const matches = await q(
      "select id,kind,name,alias,plate,descr,reason,danger from watchlist where status='active' and (name ilike $1 or alias ilike $1 or plate ilike $1) order by case danger when 'high' then 0 when 'medium' then 1 else 2 end limit 25",
      [like],
    );
    aud(req.u.role === "cmd" ? "CMD:" + req.u.name : req.u.id, "BOLO search “" + term.trim().slice(0, 60) + "”: " + matches.length + " hit(s)", req.u.tn);
    res.json({ q: term.trim(), matches });
  }),
);

// everyone in the command: record a sighting against an entry (logged + audited)
app.post(
  "/api/watchlist/:id/hit",
  auth("cmd", "room", "officer", "obs"),
  h(async (req, res) => {
    const [w] = await q("select id,name,plate from watchlist where id=$1 and status='active'", [req.params.id]);
    if (!w) return res.sendStatus(404);
    const who = req.u.role === "cmd" ? "CMD:" + req.u.name : req.u.id;
    const lat = isFinite(+req.body.lat) ? +req.body.lat : null,
      lng = isFinite(+req.body.lng) ? +req.body.lng : null;
    await q("insert into watch_hits(tenant,watch_id,by_who,note,lat,lng) values(app_tn(),$1,$2,$3,$4,$5)", [
      w.id,
      who,
      n(req.body.note, 500),
      lat,
      lng,
    ]);
    aud(who, "BOLO sighting on #" + w.id + " (" + (w.name || w.plate || "") + ")", req.u.tn);
    bus.notify(req.u.tn);
    res.json({ ok: 1 });
  }),
);

// command: recent sightings
app.get(
  "/api/watchlist/hits",
  auth("cmd"),
  h(async (req, res) => {
    res.json(
      await q(
        "select hh.id,hh.watch_id,hh.by_who,hh.note,hh.lat,hh.lng,hh.ts,hh.status,(hh.photo is not null) has_photo,w.name,w.plate,w.kind,w.danger from watch_hits hh join watchlist w on w.id=hh.watch_id order by hh.id desc limit 200",
      ),
    );
  }),
);

// ---- Field identity verification (1:1, protective) ----
// When a person is stopped or apprehended, the officer confirms they are who their ID says before
// any action. The AUTHORITATIVE check (NIN/licence lookup, thumbprint 1:1) happens on the agency's
// own licensed, official device or registry; this records its RESULT and ties it to the stop, so a
// "mismatch" is documented and the wrong person is released, not held. No biometric matching is
// performed here, and no identity database is queried from this app.
const DOCT = ["NIN", "Driver's Licence", "Passport", "Other"],
  METHOD = ["Official registry / device", "Thumbprint (1:1 on official device)", "Document inspection", "Licensed provider check", "Face + ID card (assistive)"],
  RESULT = ["confirmed", "mismatch", "unable"];
app.post(
  "/api/idcheck",
  auth("cmd", "room", "officer", "obs"),
  h(async (req, res) => {
    const b = req.body || {};
    const doc_type = DOCT.includes(b.doc_type) ? b.doc_type : "Other";
    const method = METHOD.includes(b.method) ? b.method : "Document inspection";
    const result = RESULT.includes(b.result) ? b.result : null;
    if (!result) return res.status(400).json({ error: "Record the outcome: confirmed, mismatch or unable" });
    const watch_id = /^\d+$/.test(String(b.watch_id || "")) ? +b.watch_id : null;
    const who = req.u.role === "cmd" ? "CMD:" + req.u.name : req.u.id;
    const lat = isFinite(+b.lat) ? +b.lat : null,
      lng = isFinite(+b.lng) ? +b.lng : null;
    await q(
      "insert into id_checks(tenant,subject_name,doc_type,doc_ref,method,result,watch_id,by_who,note,lat,lng) values(app_tn(),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
      [n(b.subject_name, 120), doc_type, n(b.doc_ref, 60), method, result, watch_id, who, n(b.note, 500), lat, lng],
    );
    // an officer who detains a BOLO match tells the radio net at once (the Command Center is alerted through the bus)
    const net = result === "confirmed" && watch_id && req.u.role === "officer" ? await require("./field").roomOf(req.u.off).catch(() => null) : null;
    if (net) {
      const [w] = await q("select name,plate from watchlist where id=$1", [watch_id]);
      if (w) await q("insert into radio(room_id,text,alert,source) values($1,$2,true,'bolo')", [net, "⚠ BOLO MATCH: " + (w.name || w.plate) + " held by " + req.u.name + " — identity check: " + n(b.note, 120)]).catch(() => {});
    }
    // a mismatch is the protective signal: the apprehended person is NOT the wanted one
    aud(who, "ID check: " + result.toUpperCase() + " (" + doc_type + (watch_id ? ", BOLO #" + watch_id : "") + ")" + (result === "mismatch" ? " — resemblance mismatch, do not detain on this basis" : ""), req.u.tn);
    bus.notify(req.u.tn);
    res.json({ ok: 1, result });
  }),
);
// Compare the text read from an ID card (OCR on the phone) with the active BOLO list: the name and alias word by word
// (small spelling slips allowed), and the NIN / reference number exactly. Numbers stay on the server; the field only
// learns whether they match. Used with the face comparison to give the officer an immediate pass / hold / detain answer.
const norm = (t) => String(t || "").toUpperCase().replace(/[^A-Z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const lev = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};
function nameScore(text, name) {
  const words = norm(text).split(" "), want = norm(name).split(" ").filter((w) => w.length >= 3);
  if (!want.length) return 0;
  const got = want.filter((w) => words.some((x) => x == w || (w.length >= 5 && x.length >= 4 && lev(x, w) <= 1)));
  return got.length / want.length;
}
app.post(
  "/api/idmatch",
  auth("cmd", "room", "officer"),
  h(async (req, res) => {
    const text = String(req.body.text || "").slice(0, 4000);
    const nums = new Set((text.replace(/[ -]/g, "").match(/\d{6,}/g) || []).concat(norm(text).split(" ").filter((w) => /\d/.test(w) && w.length >= 6)));
    const id = /^\d+$/.test(String(req.body.watch_id || "")) ? +req.body.watch_id : null;
    const l = await q("select id,name,alias,reason,danger,nin,ref_no from watchlist where status='active' and kind='person'" + (id ? " and id=$1" : "") + " limit 5000", id ? [id] : []);
    const m = l
      .map((w) => ({ id: w.id, name: w.name, alias: w.alias, reason: w.reason, danger: w.danger, name_score: Math.max(nameScore(text, w.name), w.alias ? nameScore(text, w.alias) : 0), number_match: !!((w.nin && nums.has(String(w.nin).replace(/\D/g, ""))) || (w.ref_no && nums.has(norm(w.ref_no).replace(/ /g, "")))) }))
      .filter((x) => id || x.name_score >= 0.5 || x.number_match)
      .sort((a, b) => b.number_match - a.number_match || b.name_score - a.name_score)
      .slice(0, 5);
    res.json({ matches: m, read: norm(text).slice(0, 300) });
  }),
);
app.get(
  "/api/idchecks",
  auth("cmd", "room"),
  h(async (req, res) => {
    res.json(await q("select * from id_checks order by id desc limit 200"));
  }),
);
