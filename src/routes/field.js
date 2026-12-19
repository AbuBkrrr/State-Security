const { q, qsys, h, app, auth, aud, bus, fs, path, DATA, express, rnd, getS, mine, bcrypt, seal } = require("../core");
const { badge } = require("./rewards");
// ---- Officer field app: duty status + GPS, assigned incidents, nearby units, BOLOs, radio, SOS, evidence ----
const hav = (a, b, c, d) => {
  const r = Math.PI / 180,
    x = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
};
// km -> minutes at an urban response speed (30 km/h, at least 1 minute)
const eta = (km) => Math.max(1, Math.round((km / 30) * 60));
// the officer's push-to-talk / dispatch room: set by the command, else a room covering the officer's LGA, else the first
async function roomOf(o) {
  if (o.room_id) return o.room_id;
  const [r] = await qsys(
    "select id from rooms r where r.tenant=$1 and r.status='active' order by ($2::text<>'' and lower(coalesce(r.scope,'')||' '||r.name) like '%'||lower($2)||'%') desc, r.id limit 1",
    [o.tenant, o.lga || ""],
  );
  return r?.id || null;
}
module.exports = { roomOf };

app.get(
  "/api/field/me",
  auth("officer"),
  h(async (req, res) => {
    const [o] = await q("select * from officers where id=$1", [req.u.id]);
    const room = await roomOf(o);
    const [r] = room ? await q("select id,name from rooms where id=$1", [room]) : [];
    const [t] = await qsys("select name,state from tenants where id=$1", [o.tenant]);
    const dispatch = (await getS("dispatch_phone:" + o.tenant)) || null;
    const awards = await q("select title,points,ts from officer_awards where officer_id=$1 order by id desc limit 20", [o.id]);
    res.json({
      id: o.id, code: o.code, name: o.name, rank: o.rank, service_no: o.service_no, ap_no: o.ap_no, unit: o.unit, post: o.post, supervisor: o.supervisor, years: o.years,
      level: o.level, state: o.state, lga: o.lga, ward: o.ward, phone: o.phone, email: o.email, photo: o.photo || null, duty: o.duty || "off", avail: o.avail || "available", lat: o.lat, lng: o.lng,
      points: o.points | 0, badge: badge(o.points), awards, room: r || null, command: t?.name, command_state: t?.state, dispatch_phone: dispatch,
    });
  }),
);
// the officer edits their own contact details, profile photo and password (rank, unit, service numbers stay with Command)
app.post(
  "/api/field/me",
  auth("officer"),
  h(async (req, res) => {
    const b = req.body || {},
      s = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
    const phone = s(b.phone, 20), email = s(b.email, 120).toLowerCase(), photo = b.photo == null ? null : String(b.photo);
    if (phone && !/^\+?[0-9 ()-]{7,20}$/.test(phone)) return res.status(400).json({ error: "Enter a valid phone number" });
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: "That email address does not look right" });
    if (photo && (!/^data:image\/(jpeg|png|webp);base64,/.test(photo) || photo.length > 500000)) return res.status(400).json({ error: "Photo: JPEG/PNG, under 350 KB" });
    const [o] = await q("select pass_hash from officers where id=$1", [req.u.id]);
    if (b.new_pass) {
      if (String(b.new_pass).length < 8) return res.status(400).json({ error: "New password: at least 8 characters" });
      if (!(await bcrypt.compare(String(b.old_pass || ""), o.pass_hash || ""))) return res.status(400).json({ error: "Current password is wrong" });
      await q("update officers set pass_hash=$2,pass_enc=$3,pass_set=true where id=$1", [req.u.id, await bcrypt.hash(String(b.new_pass), 10), seal(String(b.new_pass))]);
    }
    await q("update officers set phone=coalesce(nullif($2,''),phone),email=coalesce(nullif($3,''),email),photo=case when $4::text='' then null else coalesce($4,photo) end where id=$1", [req.u.id, phone, email, photo]);
    aud("OFF:" + req.u.id, "Officer updated own profile" + (b.new_pass ? " and password" : ""));
    bus.notify(req.u.tn);
    res.json({ ok: 1 });
  }),
);
// duty / availability / position (the app sends this every ~20 s while on duty)
const AV = ["available", "enroute", "scene", "busy"];
app.post(
  "/api/field/status",
  auth("officer"),
  h(async (req, res) => {
    const b = req.body || {},
      duty = b.duty == "on" || b.duty == "off" ? b.duty : null,
      avail = AV.includes(b.avail) ? b.avail : null,
      lat = isFinite(+b.lat) && b.lat !== null && b.lat !== "" ? +b.lat : null,
      lng = isFinite(+b.lng) && b.lng !== null && b.lng !== "" ? +b.lng : null,
      acc = isFinite(+b.acc) ? Math.round(+b.acc) : null;
    const [o] = await q("select duty,avail,name from officers where id=$1", [req.u.id]);
    await q(
      "update officers set seen=now(),duty=coalesce($2,duty),avail=coalesce($3,avail),lat=coalesce($4,lat),lng=coalesce($5,lng),acc=coalesce($6,acc),pos_at=case when $4::float8 is not null then now() else pos_at end where id=$1",
      [req.u.id, duty, avail, lat, lng, acc],
    );
    if ((duty && duty != o.duty) || (avail && avail != o.avail)) {
      const room = await roomOf({ ...req.u.off });
      if (room) await q("insert into radio(room_id,text) values($1,$2)", [room, (req.u.off.rank ? req.u.off.rank + " " : "") + o.name + ": " + (duty && duty != o.duty ? (duty == "on" ? "ON DUTY" : "OFF DUTY") : "status " + avail.toUpperCase())]);
      bus.notify(req.u.tn);
    }
    res.json({ ok: 1 });
  }),
);
// incidents for this officer: assigned to them first, then open ones in their area (to accept)
app.get(
  "/api/field/incidents",
  auth("officer"),
  h(async (req, res) => {
    const o = req.u.off;
    const l = await q(
      "select i.*,r.name room_name from incidents i join rooms r on r.id=i.room_id where i.status<>'resolved' and (i.officer_id=$1 or (i.officer_id is null and ($2::text='' or lower(coalesce(i.lga,''))=lower($2)))) order by (i.officer_id=$1) desc nulls last, (i.priority='critical') desc, i.id desc limit 50",
      [o.id, o.lga || ""],
    );
    const [me] = await q("select lat,lng from officers where id=$1", [o.id]);
    res.json(l.map((i) => {
      const km = me?.lat != null && i.lat != null ? hav(me.lat, me.lng, i.lat, i.lng) : null;
      return { ...i, mine: i.officer_id == o.id, km: km == null ? null : Math.round(km * 10) / 10, eta: km == null ? null : eta(km) };
    }));
  }),
);
// nearby units: other on-duty officers and the command's units with a known position, nearest first
app.get(
  "/api/field/nearby",
  auth("officer"),
  h(async (req, res) => {
    const [me] = await q("select lat,lng from officers where id=$1", [req.u.id]);
    const offs = await q("select id,name,rank,avail,lat,lng,pos_at from officers where active and duty='on' and id<>$1 and lat is not null and pos_at > now()-interval '30 minutes'", [req.u.id]);
    const units = await q("select u.id,u.name,u.kind,u.st,u.lat,u.lng from units u join rooms r on r.id=u.room_id where u.lat is not null and u.st<>'off'");
    const all = [
      ...offs.map((x) => ({ type: "officer", id: x.id, name: (x.rank ? x.rank + " " : "") + x.name, status: x.avail, lat: x.lat, lng: x.lng })),
      ...units.map((x) => ({ type: x.kind || "unit", id: x.id, name: x.name, status: x.st == "free" ? "available" : x.st, lat: x.lat, lng: x.lng })),
    ].map((x) => {
      const km = me?.lat != null ? hav(me.lat, me.lng, x.lat, x.lng) : null;
      return { ...x, km: km == null ? null : Math.round(km * 10) / 10, eta: km == null ? null : eta(km) };
    });
    res.json(all.sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9)).slice(0, 30));
  }),
);
// active BOLOs for the field (what the officer needs to recognise them; internal notes stay at the command)
app.get(
  "/api/field/bolo",
  auth("officer"),
  h(async (req, res) =>
    res.json(await q("select id,kind,name,alias,plate,descr,reason,danger,last_seen,ts,(photo is not null) has_photo from watchlist where status='active' order by case danger when 'high' then 0 when 'medium' then 1 else 2 end, id desc limit 100")),
  ),
);
// the channel's recent radio log
app.get(
  "/api/field/radio",
  auth("officer"),
  h(async (req, res) => {
    const room = await roomOf(req.u.off);
    if (!room) return res.json([]);
    res.json(await qsys("select id,ts,text,alert,unit,source,(audio_path is not null) audio from radio where room_id=$1 order by id desc limit 40", [room]));
  }),
);
// a short typed status message onto the officer's radio net (shows in the room's radio log and on every officer's app)
app.post(
  "/api/field/radio",
  auth("officer"),
  h(async (req, res) => {
    const t = String(req.body?.text || "").trim().slice(0, 200);
    if (!t) return res.status(400).json({ error: "Type a message" });
    const room = await roomOf(req.u.off);
    if (!room) return res.status(400).json({ error: "You are not on a radio net yet — ask Command to assign you to a room" });
    await q("insert into radio(room_id,text) values($1,$2)", [room, (req.u.off.rank ? req.u.off.rank + " " : "") + req.u.off.name + ": " + t]);
    bus.notify(req.u.tn);
    res.json({ ok: 1 });
  }),
);
app.get(
  "/api/field/radio/:id/audio",
  auth("officer"),
  h(async (req, res) => {
    const room = await roomOf(req.u.off);
    const [x] = await qsys("select audio_path from radio where id=$1 and room_id=$2", [+req.params.id, room]);
    if (!x?.audio_path || !fs.existsSync(x.audio_path)) return res.sendStatus(404);
    res.sendFile(x.audio_path);
  }),
);
// SOS: an officer in danger. A critical incident at their position, an alert on the radio and a push to everyone.
app.post(
  "/api/field/sos",
  auth("officer"),
  h(async (req, res) => {
    const o = req.u.off,
      room = await roomOf(o);
    if (!room) return res.status(400).json({ error: "No active Situation Room to alert" });
    const lat = isFinite(+req.body.lat) ? +req.body.lat : o.lat, lng = isFinite(+req.body.lng) ? +req.body.lng : o.lng;
    const who = (o.rank ? o.rank + " " : "") + o.name;
    const [i] = await q(
      "insert into incidents(code,room_id,lga,pu,lat,lng,type,note,priority,officer_id,source) values($1,$2,$3,$4,$5,$6,'SOS · Officer needs assistance',$7,'critical',$8,'officer') returning *",
      [o.code, room, o.lga || "", o.post || "", lat, lng, (who + " pressed SOS. " + String(req.body.note || "")).slice(0, 500), o.id],
    );
    await q("update officers set avail='busy',lat=coalesce($2,lat),lng=coalesce($3,lng),pos_at=now() where id=$1", [o.id, lat, lng]);
    await q("insert into radio(room_id,text,alert,source) values($1,$2,true,'emergency')", [room, "🚨 SOS " + who + (lat != null ? " at " + lat.toFixed(5) + "," + lng.toFixed(5) : "") + " — nearest units respond"]);
    bus.push?.((c) => c.tn == req.u.tn || c.room == room, { type: "emergency", text: "SOS: " + who + " needs assistance", by: who, incident: i.id, lat, lng });
    bus.incident("created", i);
    aud("OFFICER:" + o.name, "SOS raised (incident #" + i.id + ")", req.u.tn);
    res.json({ ok: 1, incident: i.id });
  }),
);
// report a BOLO sighting from the field (recorded as a sighting by this officer)
app.post(
  "/api/field/sighting/:id",
  auth("officer"),
  h(async (req, res) => {
    const [w] = await q("select id,name,plate from watchlist where id=$1 and status='active'", [+req.params.id]);
    if (!w) return res.sendStatus(404);
    const lat = isFinite(+req.body.lat) ? +req.body.lat : null, lng = isFinite(+req.body.lng) ? +req.body.lng : null;
    await q("insert into watch_hits(tenant,watch_id,by_who,note,lat,lng,status) values(app_tn(),$1,$2,$3,$4,$5,'new')", [w.id, "OFFICER:" + req.u.name, String(req.body.note || "").slice(0, 500), lat, lng]);
    const place = String(req.body.note || "").slice(0, 80);
    if (place) await q("update watchlist set last_seen=$2 where id=$1", [w.id, place + " · " + new Date().toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" })]);
    const room = await roomOf(req.u.off);
    if (room) await q("insert into radio(room_id,text,alert,source) values($1,$2,true,'bolo')", [room, "⚠ BOLO: " + (w.plate || w.name) + " spotted" + (place ? " near " + place : "") + " (" + req.u.name + ")"]);
    aud("OFFICER:" + req.u.name, "BOLO sighting on #" + w.id, req.u.tn);
    bus.notify(req.u.tn);
    res.json({ ok: 1 });
  }),
);
// evidence: photo, video or audio captured in the field, optionally tied to an incident
app.post(
  "/api/field/evidence",
  auth("officer"),
  express.raw({ type: () => true, limit: "200mb" }),
  h(async (req, res) => {
    const ct = String(req.headers["content-type"] || "");
    if (!/^(image|video|audio)\//.test(ct)) return res.status(415).json({ error: "Photo, video or audio only" });
    if (!req.body?.length) return res.status(400).json({ error: "Empty file" });
    const kind = ct.split("/")[0] == "image" ? "photo" : ct.split("/")[0],
      ext = /png/.test(ct) ? "png" : /jpe?g/.test(ct) ? "jpg" : /webp/.test(ct) ? "webp" : /mp4/.test(ct) ? "mp4" : /ogg/.test(ct) ? "ogg" : /webm/.test(ct) ? "webm" : /quicktime/.test(ct) ? "mov" : "bin";
    const d = path.join(DATA, "evidence", req.u.tn);
    fs.mkdirSync(d, { recursive: true });
    const f = path.join(d, Date.now() + "_" + req.u.id + "_" + rnd(6) + "." + ext);
    fs.writeFileSync(f, req.body);
    const inc = /^\d+$/.test(String(req.query.incident || "")) ? +req.query.incident : null;
    const lat = isFinite(+req.query.lat) && req.query.lat !== "" ? +req.query.lat : null, lng = isFinite(+req.query.lng) && req.query.lng !== "" ? +req.query.lng : null;
    const [e] = await q("insert into evidence(tenant,officer_id,incident_id,kind,path,mime,note,lat,lng) values(app_tn(),$1,$2,$3,$4,$5,$6,$7,$8) returning id", [
      req.u.id, inc, kind, f, ct.slice(0, 60), String(req.query.note || "").slice(0, 300), lat, lng,
    ]);
    aud("OFFICER:" + req.u.name, "Evidence captured (" + kind + ", " + Math.round(req.body.length / 1024) + " KB)" + (inc ? " for incident #" + inc : ""), req.u.tn);
    bus.notify(req.u.tn);
    res.json({ ok: 1, id: e.id });
  }),
);
app.get(
  "/api/evidence",
  auth("cmd", "room"),
  h(async (req, res) => {
    const l = await q("select e.id,e.officer_id,e.incident_id,e.kind,e.mime,e.note,e.lat,e.lng,e.ts,o.name officer,o.rank,o.room_id o_room,o.level o_level,o.lga o_lga,i.room_id i_room from evidence e left join officers o on o.id=e.officer_id left join incidents i on i.id=e.incident_id order by e.id desc limit 300");
    let out = l;
    if (req.u.role == "room") {
      const own = new Set((await require("./officers").roomFilter(req.u, await q("select id,room_id,level,lga from officers"))).map((o) => o.id));
      out = l.filter((e) => e.i_room == req.u.id || own.has(e.officer_id)); // only evidence of its own officers / incidents
    }
    res.json(out.map(({ o_room, o_level, o_lga, i_room, ...e }) => e));
  }),
);
app.get(
  "/api/evidence/:id/file",
  auth("cmd", "room"),
  h(async (req, res) => {
    const [e] = await q("select e.path,e.mime,e.officer_id,i.room_id i_room from evidence e left join incidents i on i.id=e.incident_id where e.id=$1", [+req.params.id]);
    if (!e || !fs.existsSync(e.path)) return res.sendStatus(404);
    if (req.u.role == "room" && e.i_room != req.u.id && !(e.officer_id && (await require("./officers").roomOwns(req.u, e.officer_id)))) return res.sendStatus(403);
    aud("CMD", "Viewed evidence #" + req.params.id);
    res.type(e.mime || "application/octet-stream").sendFile(e.path);
  }),
);
// where "Call Dispatch" rings: the command sets it in App Settings
app.post(
  "/api/settings/dispatch-phone",
  auth("cmd"),
  h(async (req, res) => {
    const p = String(req.body.phone || "").replace(/[^\d+]/g, "").slice(0, 20);
    await q("insert into settings values($1,$2) on conflict(k) do update set v=$2", ["dispatch_phone:" + req.u.tn, p]);
    res.json({ ok: 1 });
  }),
);
// the Command Center's view of its field officers (Officer Status / profiles / map)
app.get(
  "/api/field/officers",
  auth("cmd", "room"),
  h(async (req, res) => {
    const l = await q("select id,name,rank,agency,duty_role,service_no,ap_no,unit,post,supervisor,years,level,state,lga,ward,phone,duty,avail,lat,lng,acc,pos_at,seen,points,active,verified,room_id,code from officers order by (duty='on') desc, name");
    const mine = await require("./officers").roomFilter(req.u, l); // a Situation Room sees only its own officers
    res.json(mine.map((o) => ({ ...o, badge: badge(o.points), live: !!o.pos_at && Date.now() - new Date(o.pos_at) < 600000 })));
  }),
);
