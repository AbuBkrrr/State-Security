const { q, qsys, h, app, auth, aud, bus, fs, path, DATA, getS, setS, mine } = require("../core");
const os = require("os");
// ---- Command Center overview: one screen with the live picture (counts, today's stats, hotspots, intelligence,
// radio, system status). Everything is computed from this Command Center's own records; nothing is made up. ----
const T0 = Date.now();

// predictive hotspots: incidents per LGA over the last 30 days, recent days weighted more (half-life 7 days).
// "Accuracy" is measured, not assumed: rank LGAs using days 8-37 ago and check how many of the last 7 days'
// incidents fell in that top 3. The 24-hour recommendation compares the last 7 days with the 30-day daily rate.
async function hotspots(scope) {
  const rows = await q(
    "select coalesce(nullif(i.lga,''),'Unknown') lga, extract(epoch from now()-i.ts)/86400 age from incidents i join rooms r on r.id=i.room_id where " + scope + " and i.ts > now()-interval '37 days'",
  );
  const score = (from, to) => {
    const m = {};
    rows.filter((x) => x.age >= from && x.age < to).forEach((x) => (m[x.lga] = (m[x.lga] || 0) + Math.pow(0.5, (x.age - from) / 7)));
    return Object.entries(m).sort((a, b) => b[1] - a[1]);
  };
  const now = score(0, 30),
    tot = now.reduce((a, x) => a + x[1], 0) || 1,
    past = score(7, 37).slice(0, 3).map((x) => x[0]),
    last7 = rows.filter((x) => x.age < 7);
  const acc = last7.length && past.length ? Math.round((100 * last7.filter((x) => past.includes(x.lga)).length) / last7.length) : null;
  const per30 = rows.filter((x) => x.age < 30).length / 30,
    per7 = last7.length / 7,
    trend = per30 ? Math.round(((per7 - per30) / per30) * 100) : 0;
  return {
    top: now.slice(0, 5).map(([lga, sc]) => ({ lga, risk: Math.min(99, Math.round((100 * sc) / Math.max(tot / 2, now[0][1]))) })),
    accuracy: acc,
    sample: last7.length,
    trend,
    advice: rows.filter((x) => x.age < 30).length < 10 ? "Too few incidents yet for a trend" : trend > 15 ? "+" + Math.min(100, trend) + "% patrols recommended in the top hotspots" : trend < -15 ? "Activity falling: keep current patrols" : "Keep current patrols",
  };
}

app.get(
  "/api/overview",
  auth("cmd", "room"),
  h(async (req, res) => {
    const u = req.u,
      room = u.role == "room" ? u.id : req.query.room && (await mine(u, String(req.query.room))) ? String(req.query.room) : null,
      scope = room ? "i.room_id='" + room.replace(/'/g, "") + "'" : "r.tenant=app_tn()";
    const [inc] = await q(
      `select count(*) filter (where i.status in ('new','open'))::int active,
              count(*) filter (where i.status in ('dispatched','enroute','onscene'))::int progress,
              count(*) filter (where i.ts::date=current_date)::int today,
              count(*) filter (where i.resolved_at::date=current_date)::int cleared,
              coalesce(sum(i.arrests) filter (where i.resolved_at::date=current_date),0)::int arrests,
              round(avg(extract(epoch from coalesce(i.arrived_at,i.dispatched_at)-i.ts)/60) filter (where i.ts > now()-interval '24 hours' and coalesce(i.arrived_at,i.dispatched_at) is not null)::numeric,1) avg_resp,
              count(*) filter (where i.type ilike 'SOS%' and i.status<>'resolved')::int sos
         from incidents i join rooms r on r.id=i.room_id where ${scope}`,
    );
    // field strength: officers (on duty, seen in the last 10 minutes) + units
    const off = await q("select duty,avail,(pos_at > now()-interval '10 minutes' or seen > now()-interval '10 minutes') live from officers where active" + (room ? " and (room_id=$1 or room_id is null)" : ""), room ? [room] : []);
    const units = await q("select st from units u join rooms r on r.id=u.room_id where " + scope.replace(/i\./g, "u."));
    const on = off.filter((o) => o.duty == "on");
    const strength = {
      online: on.filter((o) => o.live).length + units.filter((x) => x.st != "off").length,
      patrol: on.filter((o) => o.avail == "available").length + units.filter((x) => x.st == "free").length,
      scene: on.filter((o) => o.avail == "scene").length + units.filter((x) => x.st == "scene").length,
      enroute: on.filter((o) => o.avail == "enroute").length + units.filter((x) => x.st == "enroute" || x.st == "busy").length,
      off: off.filter((o) => o.duty != "on").length + units.filter((x) => x.st == "off").length,
    };
    let intel = null, bolo = 0, alerts = 0, tips = 0;
    if (u.role == "cmd") {
      const [ic] = await q(
        `select count(*) filter (where result='confirmed' and watch_id is null)::int cleared,
                count(*) filter (where result in ('mismatch','unable') or (result='confirmed' and watch_id is not null))::int flagged
           from id_checks where ts::date=current_date`,
      );
      const [w] = await q("select count(*) filter (where status='active')::int bolo, count(*) filter (where status='active' and (danger='high' or source in ('interpol','efcc')))::int wanted from watchlist");
      const [fm] = await q("select subject_name,note,ts from id_checks where method ilike 'Face match%' order by id desc limit 1");
      const [t] = await q("select count(*)::int n from watch_hits where status='new'");
      const [cz] = await q("select count(*)::int n from citizen_reports where status='new'");
      bolo = w.bolo;
      tips = t.n;
      intel = { cleared: ic.cleared, flagged: ic.flagged, wanted: w.wanted, face: fm || null };
      alerts = inc.sos + t.n + cz.n;
    }
    const hs = await hotspots(scope);
    res.json({ incidents: inc, strength, bolo, tips, alerts, intel, hotspots: hs, room });
  }),
);

// "Deploy": send patrols to a hotspot LGA (radio alert to the rooms covering it, or all rooms if none match)
app.post(
  "/api/hotspots/deploy",
  auth("cmd"),
  h(async (req, res) => {
    const lga = String(req.body.lga || "").trim().slice(0, 80);
    if (!lga) return res.status(400).json({ error: "Choose the hotspot" });
    let rooms = await q("select id from rooms where status='active' and (lower(scope) like $1 or lower(name) like $1)", ["%" + lga.toLowerCase() + "%"]);
    if (!rooms.length) rooms = await q("select id from rooms where status='active'");
    for (const r of rooms) await q("insert into radio(room_id,text,alert) values($1,$2,true)", [r.id, "COMMAND: increase patrols in " + lga + " (predicted hotspot, next 24 h)"]);
    aud("CMD:" + req.u.name, "Deployed extra patrols to hotspot " + lga + " (" + rooms.length + " room(s))", req.u.tn);
    res.json({ ok: 1, rooms: rooms.length });
  }),
);

// ---- radio network panel: the channel's name, frequency and radio ID (as the dispatch radios know it) ----
app.get(
  "/api/radio/net",
  auth("cmd", "room", "officer"),
  h(async (req, res) => {
    let n = {};
    try { n = JSON.parse((await getS("radio_net:" + req.u.tn)) || "{}"); } catch {}
    const gws = await qsys("select k,v from settings where k like 'pttgw:%'");
    const mineGw = [];
    for (const g of gws) {
      try {
        const x = JSON.parse(g.v);
        if (x.tenant == req.u.tn) mineGw.push({ room: g.k.slice(6), ...x, online: Date.now() - x.seen < 60000 });
      } catch {}
    }
    res.json({ name: n.name || "Command radio net", freq: n.freq || "", radio_id: n.radio_id || "", system: n.system || "", gateways: mineGw });
  }),
);
app.post(
  "/api/radio/net",
  auth("cmd"),
  h(async (req, res) => {
    const c = (v, m) => String(v || "").trim().slice(0, m);
    await setS("radio_net:" + req.u.tn, JSON.stringify({ name: c(req.body.name, 60), freq: c(req.body.freq, 40), radio_id: c(req.body.radio_id, 40), system: c(req.body.system, 20) }));
    res.json({ ok: 1 });
  }),
);
// Emergency: an alert on every room's radio log and channel, and a push to every dashboard, phone and officer app
app.post(
  "/api/radio/emergency",
  auth("cmd", "room", "officer"),
  h(async (req, res) => {
    const u = req.u,
      text = String(req.body.text || "").trim().slice(0, 200) || "EMERGENCY — all units stand by",
      by = u.role == "officer" ? u.name : u.role == "room" ? "Situation Room" : "Command · " + (u.name || "");
    const rooms = u.role == "room" ? [{ id: u.id }] : await q("select id from rooms where status='active'");
    for (const r of rooms) await q("insert into radio(room_id,text,alert,source) values($1,$2,true,'emergency')", [r.id, "🚨 " + by + ": " + text]);
    const n = bus.push?.((c) => c.tn == u.tn || (u.role == "room" && (c.room == u.id || c.u.id == u.id)), { type: "emergency", text, by }) || 0;
    aud(u.role == "officer" ? "OFFICER:" + u.name : u.role == "room" ? u.id : "CMD:" + u.name, "EMERGENCY alert: " + text, u.tn);
    res.json({ ok: 1, rooms: rooms.length, delivered: n });
  }),
);
// how many are on a push-to-talk channel right now (dashboards, phones, officer apps, gateways)
app.get(
  "/api/ptt/presence",
  auth("cmd", "room", "officer"),
  h(async (req, res) => {
    const room = req.u.role == "room" ? req.u.id : String(req.query.room || "");
    if (req.u.role == "cmd" && room && !(await mine(req.u, room))) return res.sendStatus(403);
    const n = bus.count ? bus.count((c) => (room ? c.room == room || (c.u.role == "room" && c.u.id == room) || (c.u.role == "cmd" && c.tn == req.u.tn) : c.tn == req.u.tn)) : 0;
    res.json({ listening: n });
  }),
);

// ---- system status strip / health ----
let dbMs = null;
async function health() {
  const t = Date.now();
  let ok = true;
  try { await qsys("select 1"); } catch { ok = false; }
  dbMs = Date.now() - t;
  let disk = null;
  try {
    const s = fs.statfsSync(DATA);
    disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch {}
  const bk = path.join(DATA, "backups");
  let last = null;
  try {
    const l = fs.readdirSync(bk).filter((x) => x.endsWith(".dump")).map((x) => fs.statSync(path.join(bk, x)).mtime).sort((a, b) => b - a);
    last = l[0] || null;
  } catch {}
  return { db: ok, db_ms: dbMs, uptime_s: Math.round((Date.now() - T0) / 1000), mem: { used: os.totalmem() - os.freemem(), total: os.totalmem(), rss: process.memoryUsage().rss }, load: os.loadavg()[0], cpus: os.cpus().length, disk, last_backup: last };
}
module.exports = { health, hotspots };
app.get(
  "/api/status",
  auth("cmd", "room"),
  h(async (req, res) => {
    const hl = await health();
    const [rc] = await q(
      "select (select count(*) from incidents i join rooms r on r.id=i.room_id where r.tenant=app_tn())+(select count(*) from radio x join rooms r on r.id=x.room_id where r.tenant=app_tn())+(select count(*) from watchlist)+(select count(*) from citizen_reports)+(select count(*) from audit)+(select count(*) from observers o join rooms r on r.id=o.room_id where r.tenant=app_tn()) n",
    );
    const gw = (await qsys("select v from settings where k like 'pttgw:%'")).map((x) => { try { return JSON.parse(x.v); } catch { return {}; } }).filter((x) => x.tenant == req.u.tn);
    const sdr = await q("select count(*) filter (where gw_seen > now()-interval '30 seconds')::int n from radio_ctl x join rooms r on r.id=x.room_id where r.tenant=app_tn()");
    let intel = {};
    try { intel = JSON.parse((await getS("intel:" + req.u.tn)) || "{}"); } catch {}
    res.json({
      ok: hl.db,
      uptime_s: hl.uptime_s,
      last_backup: hl.last_backup,
      records: Number(rc.n),
      radio: { ptt_gateways: gw.length, ptt_online: gw.filter((x) => Date.now() - x.seen < 60000).length, systems: [...new Set(gw.map((x) => x.system).filter(Boolean))], sdr_online: sdr[0]?.n || 0 },
      intel: (intel.providers || []).map((p) => ({ name: p.name, kind: p.kind, ok: p.last_ok && (!p.last_err_at || p.last_ok > p.last_err_at) })),
      livekit: !!(process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY),
    });
  }),
);
