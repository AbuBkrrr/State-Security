const { qsys, q, hit, path, h, app, auth, aud, clean, bus, STATES, jwt, SECRET } = require("../core");
// ---- Public citizen incident reporting -> routed to the command(s) covering the chosen state ----
// A member of the public opens /report, picks a state and describes what is happening. The report is
// filed to every active Command Center that covers that state (or, if none is state-scoped, to the
// national/all-state commands) and shows up in that command's "Citizen Reports" tab.
app.get("/report", (req, res) => res.sendFile(path.join(__dirname, "..", "..", "public", "report", "index.html")));

// states the citizen may choose from (static list only — no command/tenant data is exposed publicly)
app.get("/api/citizen/states", (req, res) => res.json({ states: STATES }));

const TYPES = ["Emergency", "Crime in progress", "Suspicious activity", "Missing person", "Accident", "Complaint about an officer", "Robbery", "Fire", "Kidnap", "Burglary", "Fight", "Traffic", "Other"];

app.post(
  "/api/citizen/report",
  h(async (req, res) => {
    if (hit("cr:" + req.ip, 10, 60000)) return res.sendStatus(429);
    const b = req.body || {};
    const state = clean(b.state);
    if (!state || !STATES.includes(state)) return res.status(400).json({ error: "Choose a valid state" });
    const type = TYPES.includes(b.type) ? b.type : "Other";
    const note = String(b.note || "").trim().slice(0, 1000);
    if (!note) return res.status(400).json({ error: "Please describe what is happening" });
    // a signed-in citizen: the report is tied to their account (My Reports, points, rewards); otherwise anonymous
    let cz = null;
    try {
      const t = jwt.verify((req.headers.authorization || "").slice(7), SECRET);
      if (t.role == "citizen") [cz] = await qsys("select * from citizens where id=$1 and active", [t.id]);
    } catch {}
    const media = (Array.isArray(b.media) ? b.media : []).filter((m) => m && /^[a-z0-9]+\.[a-z0-9]+$/.test(String(m.id))).slice(0, 6).map((m) => ({ id: String(m.id), mime: String(m.mime || "").slice(0, 40) }));
    const lga = clean(b.lga) || cz?.lga || null,
      name = clean(b.name) || cz?.name || null,
      phone = clean(b.phone) || cz?.phone || null,
      lat = isFinite(+b.lat) ? +b.lat : null,
      lng = isFinite(+b.lng) ? +b.lng : null;
    // route to commands that cover this state, else to the national (no state) commands
    let tn = (await qsys("select id from tenants where active=true and state=$1", [state])).map((r) => r.id);
    if (!tn.length) tn = (await qsys("select id from tenants where active=true and (state is null or state='')")).map((r) => r.id);
    if (!tn.length) return res.status(503).json({ error: "No command is available for that area yet" });
    for (const t of tn) {
      await qsys(
        "insert into citizen_reports(tenant,state,lga,type,note,name,phone,lat,lng,citizen_id,media) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        [t, state, lga, type, note, name, phone, lat, lng, cz?.id || null, JSON.stringify(media)],
      );
      bus.notify(t);
    }
    if (cz) await qsys("update citizens set points=points+10 where id=$1", [cz.id]);
    res.json({ ok: 1 });
  }),
);

// command: list this tenant's citizen reports (newest + unactioned first)
app.get(
  "/api/citizen/reports",
  auth("cmd"),
  h(async (req, res) => {
    res.json(await q("select * from citizen_reports order by (status='new') desc, id desc limit 300"));
  }),
);

// Turn a citizen report into an incident in the Situation Room covering its LGA, so it can be dispatched like any other
// (nearest on-duty officers, officer app, live status). The report is marked dispatched and linked to the incident.
const HIGH = /emergency|kidnap|robbery|crime in progress|fire/i;
app.post(
  "/api/citizen/reports/:id/incident",
  auth("cmd"),
  h(async (req, res) => {
    const [r] = await q("select * from citizen_reports where id=$1", [req.params.id]);
    if (!r) return res.sendStatus(404);
    if (r.incident_id) return res.json({ ok: 1, incident: r.incident_id, existing: 1 });
    const lga = String(r.lga || "").trim().toLowerCase();
    const rooms = await q("select id,scope,name from rooms where status='active' and not coalesce(archived,false) order by id");
    const has = (x) => lga && String(x.scope || "").split(",").map((s) => s.trim().toLowerCase()).includes(lga);
    const room = rooms.find(has) || rooms.find((x) => lga && String(x.name || "").toLowerCase().includes(lga)) || rooms[0];
    if (!room) return res.status(409).json({ error: "No active Situation Room to receive the incident" });
    const [i] = await q(
      "insert into incidents(code,room_id,lga,pu,lat,lng,type,note,priority,source) values($1,$2,$3,'',$4,$5,$6,$7,$8,'citizen') returning *",
      ["CIT-" + r.id, room.id, r.lga || String(room.scope || "").split(",")[0].trim(), r.lat, r.lng, r.type || "Citizen report", ("Citizen report #" + r.id + ": " + (r.note || "")).slice(0, 500), HIGH.test(r.type || "") ? "high" : "normal"],
    );
    await q("update citizen_reports set status='dispatched',incident_id=$2 where id=$1", [r.id, i.id]);
    if (r.citizen_id) {
      const [a] = await q("update citizen_reports set awarded=true where id=$1 and not coalesce(awarded,false) returning citizen_id", [r.id]);
      if (a) await qsys("update citizens set points=points+40 where id=$1", [a.citizen_id]);
    }
    bus.incident("created", i);
    bus.notify(req.u.tn);
    aud("CMD:" + req.u.name, "Citizen report #" + r.id + " -> incident #" + i.id + " (" + room.name + ")", req.u.tn);
    res.json({ ok: 1, incident: i.id, room: room.id });
  }),
);

const CR_ST = ["new", "reviewing", "dispatched", "closed"];
app.post(
  "/api/citizen/reports/:id/status",
  auth("cmd"),
  h(async (req, res) => {
    const s = req.body.status;
    if (!CR_ST.includes(s)) return res.status(400).json({ error: "Bad status" });
    await q("update citizen_reports set status=$1 where id=$2", [s, req.params.id]);
    // a report that was acted on earns its sender 40 points (once)
    if (s == "dispatched" || s == "closed") {
      const [r] = await q("update citizen_reports set awarded=true where id=$1 and not coalesce(awarded,false) and citizen_id is not null returning citizen_id", [req.params.id]);
      if (r) await qsys("update citizens set points=points+40 where id=$1", [r.citizen_id]);
    }
    aud("CMD:" + req.u.name, "Citizen report #" + req.params.id + " -> " + s, req.u.tn);
    res.json({ ok: 1 });
  }),
);
