const {express,fs,path,E,DATA,PARTIES,q,rnd,aud,h,app,auth,mine} = require("../core");
// ---- export & clips ----
app.get(
  "/api/export/:fmt",
  auth("cmd", "room"),
  h(async (req, res) => {
    const u = req.u,
      rid = u.role == "room" ? u.id : req.query.room || null;
    if (rid && u.role == "cmd" && !(await mine(u, rid))) return res.sendStatus(403);
    const rs = rid ? "room_id=$1" : "room_id in (select id from rooms where tenant=$1)",
      pa = [rid || u.tn],
      o = (await q("select * from observers where " + rs + " order by code", pa)).map(
        ({ device_hash, pin_hash, ...x }) => x,
      ),
      t = await q("select * from tallies where code=any($1)", [o.map((x) => x.code)]),
      inc = await q("select * from incidents where " + rs, pa);
    aud(u.id, "Exported " + req.params.fmt);
    if (req.params.fmt == "json") {
      res.attachment("collation.json");
      return res.json({
        exported: new Date(),
        observers: o,
        tallies: t,
        incidents: inc,
        ...(u.role == "cmd"
          ? {
              audit: await q("select * from audit where tenant=$1 order by id desc", [u.tn]),
              rooms: await q("select id,name,state,scope,operator,status from rooms where tenant=$1", [u.tn]),
            }
          : {}),
      });
    }
    const m = {};
    t.forEach((x) => ((m[x.code] = m[x.code] || {})[x.party] = x));
    const c = (x) => '"' + String(x ?? "").replace(/"/g, '""') + '"';
    res
      .attachment("tallies.csv")
      .type("text/csv")
      .send(
        [
          [
            "room",
            "state",
            "lga",
            "ward",
            "pu",
            "code",
            "registered",
            ...PARTIES,
            "total",
            "edited",
            "anomaly",
          ]
            .map(c)
            .join(","),
          ...o.map((x) => {
            const r = m[x.code] || {},
              s = Object.values(r).reduce((a, b) => a + b.v, 0);
            return [
              x.room_id,
              x.state,
              x.lga,
              x.ward,
              x.pu,
              x.code,
              x.reg,
              ...PARTIES.map((p) => r[p]?.v),
              s,
              Object.values(r).filter((z) => z.edits).length,
              s > x.reg ? "YES" : "",
            ]
              .map(c)
              .join(",");
          }),
        ].join("\n"),
      );
  }),
);
app.post(
  "/api/clip",
  express.raw({ type: "*/*", limit: "300mb" }),
  auth("obs"),
  h(async (req, res) => {
    if (!req.body?.length) return res.status(400).json({ error: "Empty" });
    const kind = String(req.query.kind || "clip").slice(0, 40), seq = Math.max(0, Math.min(1e6, +req.query.seq || 0)) | 0, t0 = +req.query.t || 0;
    try {
      await require("./storage").saveClip(req.u, kind, seq, t0, req.body);
    } catch (e) {
      return res.status(502).json({ error: "Could not save the recording: " + e.message });
    }
    res.json({ ok: 1 });
  }),
);
app.get(
  "/api/clips",
  auth("cmd", "room"),
  h(async (req, res) => {
    const u = req.u;
    res.json(
      await q(
        "select id,code,room_id,kind,ts,dest,bytes,seq from clips where " +
          (u.role == "room" ? "room_id=$1" : "room_id in (select id from rooms where tenant=$1)") +
          " order by id desc limit 300",
        [u.role == "room" ? u.id : u.tn],
      ),
    );
  }),
);
app.get(
  "/api/clips/:id/file",
  auth("cmd", "room"),
  h(async (req, res) => {
    const [c] = await q("select * from clips where id=$1", [req.params.id]);
    if (
      !c ||
      (req.u.role == "room" && c.room_id != req.u.id) ||
      (req.u.role == "cmd" && !(await mine(req.u, c.room_id)))
    )
      return res.sendStatus(404);
    aud(req.u.id, "Downloaded clip " + c.id);
    if (c.dest == "lost") return res.status(410).json({ error: "This recording is no longer available" });
    try {
      const o = await require("./storage").openClip(c);
      if (o.stream) { res.set("Content-Type", "video/webm"); res.set("Content-Disposition", 'attachment; filename="clip-' + c.id + '.webm"'); return o.stream.pipe(res); }
      res.download(o.file);
    } catch (e) {
      res.status(502).json({ error: e.message });
    }
  }),
);
app.post(
  "/api/stt",
  express.raw({ type: "*/*", limit: "10mb" }),
  auth("obs"),
  h(async (req, res) => {
    if (!E.STT_URL) return res.status(501).json({ error: "No offline STT service configured (STT_URL)" });
    const r = await fetch(E.STT_URL, {
        method: "POST",
        headers: { "Content-Type": req.headers["content-type"] || "audio/webm" },
        body: req.body,
      }),
      j = await r.json().catch(() => ({}));
    res.json({ text: j.text || j.result || "" });
  }),
);
