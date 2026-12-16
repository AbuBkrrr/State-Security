const {jwt,http,https,fs,crypto,E,SECRET,q,app,tnOf,bus} = require("./core");
const { WebSocketServer } = require("ws");
const server =
  E.HTTPS_KEY && E.HTTPS_CERT && fs.existsSync(E.HTTPS_KEY)
    ? https.createServer({ key: fs.readFileSync(E.HTTPS_KEY), cert: fs.readFileSync(E.HTTPS_CERT) }, app)
    : http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });
bus.notify = notify;
bus.push = push;
bus.count = (pred) => [...wss.clients].filter((c) => c.readyState == 1 && c.u && pred(c)).length;
// "changed" pushes are coalesced: at most one per Command Center every 1.5 s, however many writes happen
const pend = new Map();
function notify(tn) {
  const k = tn || "*";
  if (pend.has(k)) return;
  pend.set(
    k,
    setTimeout(() => {
      pend.delete(k);
      wss.clients.forEach(
        (c) => c.readyState == 1 && (!tn || !c.tn || c.tn == tn) && c.send('{"type":"changed"}'),
      );
    }, 1500),
  );
}
// direct push to matching sockets (e.g. "start live video" to one observer phone); returns how many got it
function push(pred, m) {
  let n = 0;
  const s = JSON.stringify(m);
  wss.clients.forEach((c) => c.readyState == 1 && c.u && pred(c) && (c.send(s), n++));
  return n;
}
wss.on("connection", (ws, req) => {
  let u;
  const sp = new URL(req.url, "http://x").searchParams;
  // a radio gateway (P25 / Tetra / analog bridge) joins its room's push-to-talk channel with the gateway key
  if (sp.get("gk")) {
    ws.pause?.();
    require("./routes/radio")
      .gwRoom(sp.get("gk"))
      .then(async (g) => {
        if (g.err) return ws.close();
        const [r] = await q("select tenant from rooms where id=$1", [g.room]);
        ws.u = { role: "gw", id: g.room };
        ws.room = g.room;
        ws.tn = r?.tenant;
        ws.id = crypto.randomUUID();
        ws.allowed = new Set();
        ws.send(JSON.stringify({ type: "hello", id: ws.id, room: g.room }));
      })
      .catch(() => ws.close());
    ws.on("message", () => {});
    return;
  }
  try {
    u = jwt.verify(sp.get("t"), SECRET);
  } catch {
    return ws.close();
  }
  if (u.role == "obs" && !u.dh) return ws.close();
  ws.u = u;
  ws.id = crypto.randomUUID();
  tnOf(u)
    .then((t) => (ws.tn = t))
    .catch(() => {});
  ws.allowed = new Set();
  ws.send(JSON.stringify({ type: "hello", id: ws.id }));
  // a field officer's channel room, so the push-to-talk channel and "assigned" pushes reach the officer app
  if (u.role == "officer")
    q("select coalesce(room_id,(select id from rooms r where r.tenant=o.tenant and r.status='active' and (o.lga is null or o.lga='' or lower(r.scope) like '%'||lower(o.lga)||'%') order by r.id limit 1),(select id from rooms r where r.tenant=o.tenant and r.status='active' order by r.id limit 1)) room from officers o where o.id=$1", [u.id])
      .then((r) => (ws.room = r[0]?.room))
      .catch(() => {});
  // an observer's room, so room-wide pushes (the push-to-talk channel) reach its phone
  if (u.role == "obs")
    q("select room_id from observers where code=$1", [u.id])
      .then((r) => (ws.room = r[0]?.room_id))
      .catch(() => {});
  if (u.role == "obs")
    q("update observers set seen=now() where code=$1", [u.id])
      .then(() => notify())
      .catch(() => {});
  ws.on("close", () => {
    if (u.role == "obs")
      q("update observers set seen=now()-interval '1 hour',streaming=false where code=$1", [u.id])
        .then(() => notify())
        .catch(() => {});
  });
  ws.on("message", async (raw) => {
    try {
      const m = JSON.parse(raw),
        find = (f) => [...wss.clients].find((c) => c.readyState == 1 && f(c));
      if (u.role != "obs") {
        if (!m.code) return;
        if (!ws.allowed.has(m.code)) {
          const [o] = await q(
            "select o.room_id,r.tenant from observers o join rooms r on r.id=o.room_id where o.code=$1",
            [m.code],
          );
          if (!o || !(u.role == "cmd" ? o.tenant == ws.tn : o.room_id == u.id)) return;
          ws.allowed.add(m.code);
        }
        const t = find((c) => c.u.role == "obs" && c.u.id == m.code);
        if (!t) return ws.send(JSON.stringify({ type: "nostream", code: m.code }));
        t.send(JSON.stringify({ ...m, from: ws.id }));
      } else {
        const t = find((c) => c.id == m.to && c.allowed.has(u.id));
        if (t) t.send(JSON.stringify({ ...m, code: u.id }));
      }
    } catch (e) {}
  });
});
module.exports = { server, wss, push };
