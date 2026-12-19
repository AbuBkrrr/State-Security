const {q,aud,h,app,auth,mine,roomScope,bus} = require("../core");
app.get(
  "/api/incidents",
  auth(),
  h(async (req, res) => {
    const [w, a] = roomScope(req.u);
    res.json(await q("select * from incidents" + w + " order by id desc limit 300", a));
  }),
);
// Incident actions. The Situation Room dispatches and resolves (as before); the Command Center can do the same for any
// of its rooms; a field officer accepts, marks "on scene" and resolves incidents assigned to them. Each step is
// time-stamped so response times can be measured (reported to arrival, or to dispatch when no arrival was recorded).
const ACTS = ["dispatch", "accept", "arrive", "resolve"];
app.post(
  "/api/incidents/:id/:act",
  auth("room", "cmd", "officer"),
  h(async (req, res) => {
    const u = req.u,
      act = req.params.act == "dispatch" ? "dispatch" : ACTS.includes(req.params.act) ? req.params.act : "resolve";
    const [i] =
      u.role == "room"
        ? await q("select * from incidents where id=$1 and room_id=$2", [req.params.id, u.id])
        : await q("select i.* from incidents i join rooms r on r.id=i.room_id where i.id=$1 and r.tenant=$2", [req.params.id, u.tn]);
    if (!i) return res.sendStatus(404);
    if (u.role == "officer" && act == "dispatch") return res.sendStatus(403);
    if (u.role == "officer" && i.officer_id && i.officer_id != u.id) return res.status(403).json({ error: "Assigned to another officer" });
    const who = u.role == "officer" ? u.name : u.role == "cmd" ? "Command · " + (u.name || "") : "Situation Room";
    if (act == "dispatch") {
      const unit = req.body.unit ? String(req.body.unit).slice(0, 60) : null,
        oid = /^\d+$/.test(String(req.body.officer_id || "")) ? +req.body.officer_id : null;
      let oname = null;
      if (oid) {
        const [o] = await q("select name,rank from officers where id=$1", [oid]);
        if (!o) return res.status(400).json({ error: "Unknown officer" });
        if (u.role == "room" && !(await require("./officers").roomOwns(u, oid))) return res.status(403).json({ error: "That officer is not under this Situation Room" });
        oname = (o.rank ? o.rank + " " : "") + o.name;
        await q("update officers set avail='enroute' where id=$1", [oid]);
      }
      await q("update incidents set status='dispatched',unit=coalesce($2,unit),officer_id=coalesce($3,officer_id),dispatched_at=coalesce(dispatched_at,now()) where id=$1", [i.id, unit || oname, oid]);
      if (unit) await q("update units set st='enroute' where room_id=$1 and name=$2", [i.room_id, unit]);
      await q("insert into radio(room_id,text,alert) values($1,$2,true)", [
        i.room_id,
        "DISPATCH " + (unit || oname || "unit") + " → " + (i.type || "incident") + " · " + (i.lga || "") + (i.pu ? " PU " + i.pu : ""),
      ]);
      aud(u.role == "room" ? i.room_id : "CMD", "Dispatched " + (unit || oname) + " to incident " + i.id, u.tn);
      bus.incident("dispatched", { ...i, status: "dispatched", unit: unit || oname });
      if (oid) bus.push?.((c) => c.u.role == "officer" && c.u.id == oid, { type: "assigned", id: i.id, incident: i.type });
    } else if (act == "accept") {
      await q("update incidents set status='enroute',officer_id=coalesce(officer_id,$2),accepted_at=now(),dispatched_at=coalesce(dispatched_at,now()) where id=$1", [i.id, u.role == "officer" ? u.id : null]);
      if (u.role == "officer") await q("update officers set avail='enroute',duty='on' where id=$1", [u.id]);
      await q("insert into radio(room_id,text) values($1,$2)", [i.room_id, who + ": en route to incident #" + i.id + " (" + (i.type || "") + ")"]);
      aud(u.role == "officer" ? "OFFICER:" + u.name : "CMD", "Accepted incident " + i.id, u.tn);
    } else if (act == "arrive") {
      await q("update incidents set status='onscene',arrived_at=coalesce(arrived_at,now()) where id=$1", [i.id]);
      if (u.role == "officer") await q("update officers set avail='scene' where id=$1", [u.id]);
      if (i.unit) await q("update units set st='scene' where room_id=$1 and name=$2", [i.room_id, i.unit]);
      await q("insert into radio(room_id,text) values($1,$2)", [i.room_id, who + ": on scene, incident #" + i.id]);
    } else {
      const arrests = Math.max(0, Math.min(500, Math.round(+req.body.arrests || 0)));
      await q("update incidents set status='resolved',resolved_at=now(),arrests=arrests+$2 where id=$1", [i.id, arrests]);
      if (i.unit) await q("update units set st='free' where room_id=$1 and name=$2", [i.room_id, i.unit]);
      if (i.officer_id) {
        await q("update officers set avail='available' where id=$1", [i.officer_id]);
        // officers earn points (not cash): 10 for a resolved incident, 20 per arrest
        await require("./rewards").award(u.tn, i.officer_id, "Incident #" + i.id + " resolved" + (arrests ? " · " + arrests + " arrest(s)" : ""), 10 + 20 * arrests, "system");
      }
      aud(u.role == "room" ? i.room_id : u.role == "officer" ? "OFFICER:" + u.name : "CMD", "Resolved incident " + i.id + (arrests ? " (" + arrests + " arrests)" : ""), u.tn);
      bus.incident("resolved", { ...i, status: "resolved" });
    }
    res.json({ ok: 1 });
  }),
);
// a unit's status: patrol (free), en route, on scene, off duty
const UST = ["free", "enroute", "scene", "off", "busy"];
app.post(
  "/api/units/:id/status",
  auth("room", "cmd"),
  h(async (req, res) => {
    const st = UST.includes(req.body.st) ? req.body.st : null;
    if (!st) return res.status(400).json({ error: "Status must be free, enroute, scene or off" });
    const r =
      req.u.role == "room"
        ? await q("update units set st=$2,seen=now() where id=$1 and room_id=$3 returning id", [+req.params.id, st, req.u.id])
        : await q("update units set st=$2,seen=now() where id=$1 and room_id in (select id from rooms where tenant=$3) returning id", [+req.params.id, st, req.u.tn]);
    if (!r.length) return res.sendStatus(404);
    res.json({ ok: 1 });
  }),
);
app.get(
  "/api/units",
  auth(),
  h(async (req, res) => {
    const u = req.u;
    res.json(
      u.role == "obs"
        ? []
        : await q(
            "select * from units where " +
              (u.role == "room" ? "room_id=$1" : "room_id in (select id from rooms where tenant=$1)"),
            [u.role == "room" ? u.id : u.tn],
          ),
    );
  }),
);
app.post(
  "/api/units",
  auth("room"),
  h(async (req, res) => {
    const b = req.body;
    if (!b.name || isNaN(+b.lat) || isNaN(+b.lng))
      return res.status(400).json({ error: "name, lat, lng required" });
    await q("insert into units(room_id,name,lat,lng) values($1,$2,$3,$4)", [
      req.u.id,
      b.name,
      +b.lat,
      +b.lng,
    ]);
    res.json({ ok: 1 });
  }),
);
app.get(
  "/api/radio",
  auth("cmd", "room"),
  h(async (req, res) => {
    const u = req.u;
    if (u.role == "room")
      return res.json(
        await q(
          "select id,ts,text,alert,freq,talkgroup,unit,code,source,(audio_path is not null) has_audio from radio where room_id=$1 order by id desc limit 80",
          [u.id],
        ),
      );
    // Command Center: radio across all its rooms (optionally one room via ?room), with the room name
    const room = req.query.room ? String(req.query.room) : null;
    if (room && !(await mine(u, room))) return res.sendStatus(403);
    res.json(
      await q(
        "select rd.id,rd.ts,rd.text,rd.alert,rd.freq,rd.talkgroup,rd.unit,rd.code,rd.source,rd.room_id,r.name room_name,(rd.audio_path is not null) has_audio from radio rd join rooms r on r.id=rd.room_id where " +
          (room ? "rd.room_id=$1" : "r.tenant=$1") +
          " order by rd.id desc limit 150",
        [room || u.tn],
      ),
    );
  }),
);
app.post(
  "/api/radio",
  auth("room"),
  h(async (req, res) => {
    await q("insert into radio(room_id,text) values($1,$2)", [
      req.u.id,
      String(req.body.text || "").slice(0, 300),
    ]);
    res.json({ ok: 1 });
  }),
);
