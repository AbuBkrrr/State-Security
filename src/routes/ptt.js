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
  if (u.role == "obs" || u.role == "room" || u.role == "gw") return u.room;
  if (u.role == "officer") {
    const r = await require("./field").roomOf(u.off);
    if (!r) return res.status(400).json({ error: "No active Situation Room for your channel yet" }), null;
    return r;
  }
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
  if (u.role == "officer") return (u.off?.rank ? u.off.rank + " " : "") + u.name + (u.off?.unit ? " · " + u.off.unit : "");
  if (u.role == "gw") return "📻 " + (u.talker ? u.talker + " via " : "") + (u.system || "Radio") + " gateway";
  return "Command" + (u.name ? " · " + u.name : "");
}
// the P25 / Tetra / analog radio gateway (radio-gateway/ptt-bridge.js) signs in with the room's gateway key
const { gwRoom } = require("./radio");
const gwOr = (...roles) => async (req, res, next) => {
  const k = req.headers["x-gateway-key"];
  if (!k) return auth(...roles)(req, res, next);
  try {
    const g = await gwRoom(k);
    if (g.err) return res.status(g.err).json({ error: g.err == 401 ? "Bad gateway key" : "Room not active" });
    const r = await roomInfo(g.room);
    req.u = { role: "gw", id: g.room, room: g.room, tn: r?.tenant, system: String(req.headers["x-radio-system"] || "").slice(0, 20), talker: String(req.query.talker || "").slice(0, 40) };
    next();
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};
const roomInfo = async (room) => (await qsys("select id,name,tenant from rooms where id=$1", [room]))[0];

app.post(
  "/api/ptt/token",
  auth("obs", "room", "cmd", "officer"),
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
  gwOr("obs", "room", "cmd", "officer"),
  express.raw({ type: () => true, limit: "8mb" }),
  h(async (req, res) => {
    const room = await chan(req, res);
    if (!room) return;
    const ct = String(req.headers["content-type"] || "");
    if (!/^audio\//.test(ct)) return res.status(415).json({ error: "Audio only" });
    if (!req.body?.length) return res.status(400).json({ error: "Empty recording" });
    const dur = Math.max(0, Math.min(MAX_SECS, Math.round(+req.query.dur || 0))),
      ext = /ogg/.test(ct) ? "ogg" : /mp4|m4a|aac/.test(ct) ? "m4a" : /wav/.test(ct) ? "wav" : /mpeg|mp3/.test(ct) ? "mp3" : "webm",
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
        ((c.u.role == "obs" || c.u.role == "officer" || c.u.role == "gw") && c.room == room) ||
        (c.u.role == "room" && c.u.id == room) ||
        (c.u.role == "cmd" && c.tn && c.tn == r?.tenant),
      { type: "ptt", room, id: x.id, name, sender: req.query.sid ? String(req.query.sid).slice(0, 40) : null },
    );
    bus.notify(r?.tenant);
    res.json({ ok: 1, id: x.id });
  }),
);

// the gateway fetches a transmission to key up the radio and play it on the air
app.get(
  "/api/ptt/clip/:id/audio",
  gwOr("officer"),
  h(async (req, res) => {
    const room = req.u.role == "gw" ? req.u.room : await require("./field").roomOf(req.u.off);
    const [x] = await qsys("select audio_path from radio where id=$1 and room_id=$2 and audio_path is not null", [+req.params.id, room]);
    if (!x || !fs.existsSync(x.audio_path)) return res.sendStatus(404);
    res.sendFile(x.audio_path);
  }),
);
// gateway heartbeat: which radio system and channel it bridges, and that it is alive (shown in Radio / health)
app.post(
  "/api/ptt/gateway/status",
  gwOr(),
  h(async (req, res) => {
    if (req.u.role != "gw") return res.sendStatus(403);
    const b = req.body || {},
      c = (v, n) => String(v || "").slice(0, n);
    await qsys("insert into settings values($1,$2) on conflict(k) do update set v=$2", [
      "pttgw:" + req.u.room,
      JSON.stringify({ tenant: req.u.tn, seen: Date.now(), system: c(b.system || req.u.system, 20), freq: c(b.freq, 30), talkgroup: c(b.talkgroup, 30), name: c(b.name, 60), keying: c(b.keying, 20), rx: !!b.rx, tx: !!b.tx, version: c(b.version, 20) }),
    ]);
    res.json({ ok: 1, room: req.u.room });
  }),
);
