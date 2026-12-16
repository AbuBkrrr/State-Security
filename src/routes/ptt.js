const {LK,E,express,fs,path,DATA,q,qsys,rnd,h,app,auth,mine,bus} = require("../core");
// ---- Push-to-talk channel: one voice channel per Situation Room ----
// Everyone in a room's channel (its observers' phones, the Situation Room, and its Command Center) hears whoever
// holds the talk button, live, through LiveKit (LiveKit room "ptt-<room id>", microphone only, no video).
// Each transmission is also recorded by the speaker's own app and uploaded here, so it lands in the room's radio
// log with a play button. Where LiveKit is not configured, or a listener was not connected at that moment, the
// uploaded recording is pushed to the channel and played automatically (store-and-forward, like a voice note).
const lkOn = () => LK && E.LIVEKIT_URL && E.LIVEKIT_API_KEY && E.LIVEKIT_API_SECRET;
const MAX_SECS = 90; // one transmission; the apps stop recording at 60 s

// which room's channel the caller is asking for, or null after sending the error
async function chan(req, res) {
  const u = req.u;
  if (u.role == "obs" || u.role == "room") return u.room;
  const room = String(req.body?.room || req.query.room || "");
  if (!room) return res.status(400).json({ error: "Choose a Situation Room" }), null;
  if (!(await mine(u, room))) return res.sendStatus(403), null;
  return room;
}
// the name others see and hear announced for a speaker
async function who(u) {
  if (u.role == "obs") {
    const [o] = await q("select code,name,pu from observers where code=$1", [u.id]);
    return (o?.name ? o.name + " · " : "") + u.id + (o?.pu ? " (Post " + o.pu + ")" : "");
  }
  if (u.role == "room") {
    const [r] = await q("select name from rooms where id=$1", [u.id]);
    return "Situation Room" + (r?.name ? " · " + r.name : "");
  }
  return "Command" + (u.name ? " · " + u.name : "");
}
const roomInfo = async (room) => (await qsys("select id,name,tenant from rooms where id=$1", [room]))[0];

app.post(
  "/api/ptt/token",
  auth("obs", "room", "cmd"),
  h(async (req, res) => {
    const room = await chan(req, res);
    if (!room) return;
    const r = await roomInfo(room);
    if (!lkOn()) return res.json({ live: false, room, room_name: r?.name || room });
    const name = await who(req.u),
      at = new LK.AccessToken(E.LIVEKIT_API_KEY, E.LIVEKIT_API_SECRET, {
        identity: req.u.role + ":" + req.u.id + ":" + rnd(4),
        name,
        ttl: "12h",
      });
    at.addGrant({
      room: "ptt-" + room,
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      canPublishData: false,
      canPublishSources: [LK.TrackSource.MICROPHONE], // voice only: no camera or screen on the channel
    });
    res.json({ live: true, token: await at.toJwt(), url: E.LIVEKIT_URL, room, room_name: r?.name || room, name });
  }),
);

// a finished transmission: the speaker's app uploads its own recording (webm/ogg/mp4 audio)
app.post(
  "/api/ptt/clip",
  auth("obs", "room", "cmd"),
  express.raw({ type: () => true, limit: "8mb" }),
  h(async (req, res) => {
    const room = await chan(req, res);
    if (!room) return;
    const ct = String(req.headers["content-type"] || "");
    if (!/^audio\//.test(ct)) return res.status(415).json({ error: "Audio only" });
    if (!req.body?.length) return res.status(400).json({ error: "Empty recording" });
    const dur = Math.max(0, Math.min(MAX_SECS, Math.round(+req.query.dur || 0))),
      ext = /ogg/.test(ct) ? "ogg" : /mp4|m4a|aac/.test(ct) ? "m4a" : "webm",
      d = path.join(DATA, "radio", room);
    fs.mkdirSync(d, { recursive: true });
    const f = path.join(d, "ptt_" + Date.now() + "_" + rnd(4) + "." + ext);
    fs.writeFileSync(f, req.body);
    const name = await who(req.u),
      [x] = await q(
        "insert into radio(room_id,text,unit,code,audio_path,source) values($1,$2,$3,$4,$5,'ptt') returning id",
        [room, ("🎙 " + name + (dur ? " (" + dur + " s)" : "")).slice(0, 300), name.slice(0, 80), req.u.role == "obs" ? req.u.id : null, f],
      );
    const r = await roomInfo(room);
    // tell everyone on this channel a new transmission exists; anyone who did not hear it live plays it now
    bus.push?.(
      (c) =>
        (c.u.role == "obs" && c.room == room) ||
        (c.u.role == "room" && c.u.id == room) ||
        (c.u.role == "cmd" && c.tn && c.tn == r?.tenant),
      { type: "ptt", room, id: x.id, name, sender: req.query.sid ? String(req.query.sid).slice(0, 40) : null },
    );
    bus.notify(r?.tenant);
    res.json({ ok: 1, id: x.id });
  }),
);
