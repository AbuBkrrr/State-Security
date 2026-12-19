// ---- Android Enterprise device management for state-issued handsets ----
// The Command Center (or a Situation Room, for the handsets of its own area) makes an enrolment QR code. A
// factory-reset phone scanned with it installs the State Security Device Manager as DEVICE OWNER, which then
// installs the assigned app (Officer / Informant / Situation Room), grants its permissions, blocks its removal and
// checks in every ~30 s for commands: lock, ring, locate, kiosk on/off, install/update, grant permissions,
// camera on/off, message, open app, reboot, and — Command Center only, with typed confirmation — wipe and release.
// Every command and its result is in the tamper-evident audit log. Phones the state does not own are never enrolled:
// enrolment needs a factory reset and the QR code, so it cannot happen to a personal phone by accident.
const { q, qsys, aud, h, app, auth, hit, fs, path, DATA, E, crypto } = require("../core");

const APPS = ["officer", "observer", "room"];
const CMDS = ["lock", "ring", "locate", "kiosk_on", "kiosk_off", "install", "grant", "camera_off", "camera_on", "message", "open_app", "reboot", "wipe", "release"];
const CMD_ONLY = ["wipe", "release"]; // destructive: Command Center only, typed confirmation
const LABEL = { lock: "Lock screen", ring: "Ring (find phone)", locate: "Locate now", kiosk_on: "Kiosk mode on", kiosk_off: "Kiosk mode off", install: "Install / update app", grant: "Re-grant app permissions", camera_off: "Disable camera", camera_on: "Enable camera", message: "Send message", open_app: "Open State Security app", reboot: "Restart", wipe: "Factory wipe", release: "Release from management" };
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const clean = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
const origin = (req) => (E.PUBLIC_URL ? String(E.PUBLIC_URL).replace(/\/+$/, "") : E.DOMAIN ? "https://" + E.DOMAIN : (req.headers["x-forwarded-proto"] || req.protocol) + "://" + (req.headers["x-forwarded-host"] || req.headers.host));
const apk = (name) => {
  const a = path.join(DATA, name + ".apk"),
    b = path.join(__dirname, "..", "..", "apks", name + ".apk");
  return fs.existsSync(a) ? a : fs.existsSync(b) ? b : null;
};
// Android checks the downloaded agent against this SHA-256 (URL-safe base64, no padding) before installing it
let ck = { f: null, m: 0, v: null };
function checksum() {
  const f = apk("mdm-agent");
  if (!f) return null;
  const m = fs.statSync(f).mtimeMs;
  if (ck.f != f || ck.m != m) ck = { f, m, v: crypto.createHash("sha256").update(fs.readFileSync(f)).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") };
  return ck.v;
}
const pubDev = (d) => ({ ...d, token_hash: undefined, online: !!(d.seen && Date.now() - new Date(d.seen).getTime() < 120000) });

// the phones download the agent and the State Security apps from here during enrolment / updates
app.get("/apks/:name.apk", (req, res) => {
  const n = req.params.name;
  if (![...APPS, "mdm-agent"].includes(n)) return res.status(404).end();
  const f = apk(n);
  if (!f) return res.status(404).type("text").send("This app has not been published yet.");
  res.type("application/vnd.android.package-archive").sendFile(f);
});
app.get("/download/mdm", (req, res) => {
  const f = apk("mdm-agent");
  if (!f) return res.status(404).type("text").send("The Device Manager has not been published yet.");
  res.download(f, "state-security-device-manager.apk");
});

// ---------- Command Center / Situation Room ----------
app.get("/api/mdm/devices", auth("cmd", "room"), h(async (req, res) => {
  const l = await q("select d.*,(select count(*) from mdm_cmds c where c.device_id=d.id and c.status in ('pending','sent'))::int pending from mdm_devices d where d.status='active' order by d.seen desc nulls last,d.id desc");
  res.json({ devices: l.map(pubDev), agent: !!apk("mdm-agent"), commands: CMDS.filter((c) => req.u.role == "cmd" || !CMD_ONLY.includes(c)).map((c) => ({ cmd: c, label: LABEL[c], danger: CMD_ONLY.includes(c) })) });
}));

app.get("/api/mdm/enroll", auth("cmd", "room"), h(async (req, res) => {
  res.json(await q("select token,app,label,kiosk,uses,max_uses,expires,room_id,created_by,ts from mdm_enroll where (expires is null or expires>now()) and uses<max_uses order by ts desc"));
}));

app.post("/api/mdm/enroll", auth("cmd", "room"), h(async (req, res) => {
  const b = req.body || {},
    a = APPS.includes(b.app) ? b.app : "officer",
    room = req.u.role == "room" ? req.u.id : clean(b.room_id, 40) || null,
    max = Math.max(1, Math.min(500, Math.round(+b.max_uses || 1))),
    hours = Math.max(1, Math.min(720, Math.round(+b.hours || 72))),
    tok = "EN-" + crypto.randomBytes(12).toString("hex").toUpperCase();
  if (room && req.u.role == "cmd" && !(await q("select 1 from rooms where id=$1", [room])).length) return res.status(400).json({ error: "Unknown Situation Room" });
  await q("insert into mdm_enroll(token,tenant,room_id,app,label,kiosk,max_uses,expires,created_by) values($1,$2,$3,$4,$5,$6,$7,now()+make_interval(hours=>$8),$9)", [tok, req.u.tn, room, a, clean(b.label, 80) || null, !!b.kiosk, max, hours, req.u.name || req.u.id]);
  aud(req.u.role == "cmd" ? "CMD" : req.u.id, "Created device enrolment code for " + max + " handset(s), app: " + a + (b.kiosk ? ", kiosk" : ""), req.u.tn);
  const sum = checksum(),
    o = origin(req),
    qr = {
      "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": "ng.com.mysituationroom.mdm/ng.com.mysituationroom.mdm.AdminReceiver",
      "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": o + "/apks/mdm-agent.apk",
      ...(sum ? { "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_CHECKSUM": sum } : {}),
      "android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED": true,
      "android.app.extra.PROVISIONING_SKIP_ENCRYPTION": false,
      "android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE": { server: o, token: tok, app: a },
    };
  // optional Wi-Fi so a phone with no SIM data can download the agent during setup (not stored on the server)
  if (b.wifi_ssid) Object.assign(qr, { "android.app.extra.PROVISIONING_WIFI_SSID": clean(b.wifi_ssid, 64), "android.app.extra.PROVISIONING_WIFI_PASSWORD": String(b.wifi_pass || "").slice(0, 64), "android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE": b.wifi_pass ? "WPA" : "NONE" });
  res.json({ token: tok, app: a, max_uses: max, hours, agent: !!sum, qr: JSON.stringify(qr) });
}));

app.delete("/api/mdm/enroll/:tok", auth("cmd", "room"), h(async (req, res) => {
  const r = await q("delete from mdm_enroll where token=$1 returning token", [req.params.tok]);
  if (!r.length) return res.status(404).json({ error: "Not found" });
  aud(req.u.role == "cmd" ? "CMD" : req.u.id, "Cancelled device enrolment code " + req.params.tok, req.u.tn);
  res.json({ ok: 1 });
}));

app.post("/api/mdm/devices/:id", auth("cmd", "room"), h(async (req, res) => {
  const b = req.body || {};
  const r = await q("update mdm_devices set label=coalesce(nullif($2,''),label),assigned=coalesce($3,assigned) where id=$1 and status='active' returning id", [+req.params.id, clean(b.label, 80), b.assigned == null ? null : clean(b.assigned, 120)]);
  if (!r.length) return res.status(404).json({ error: "Not found" });
  res.json({ ok: 1 });
}));

app.get("/api/mdm/devices/:id/log", auth("cmd", "room"), h(async (req, res) => {
  const [d] = await q("select id from mdm_devices where id=$1", [+req.params.id]);
  if (!d) return res.status(404).json({ error: "Not found" });
  const cmds = await q("select id,cmd,args,status,by_who,ts,done,result from mdm_cmds where device_id=$1 order by id desc limit 50", [d.id]),
    events = await q("select type,msg,ts from mdm_events where device_id=$1 order by id desc limit 30", [d.id]);
  res.json({ cmds, events });
}));

app.post("/api/mdm/devices/:id/cmd", auth("cmd", "room"), h(async (req, res) => {
  const b = req.body || {},
    cmd = String(b.cmd || "");
  if (!CMDS.includes(cmd)) return res.status(400).json({ error: "Unknown command" });
  if (CMD_ONLY.includes(cmd) && req.u.role != "cmd") return res.status(403).json({ error: "Only the Command Center can " + LABEL[cmd].toLowerCase() });
  if (CMD_ONLY.includes(cmd) && String(b.confirm || "") != cmd.toUpperCase()) return res.status(400).json({ error: 'Type "' + cmd.toUpperCase() + '" to confirm' });
  const [d] = await q("select id,label,model from mdm_devices where id=$1 and status='active'", [+req.params.id]);
  if (!d) return res.status(404).json({ error: "Device not found" });
  const args = {};
  if (cmd == "message") {
    args.text = clean(b.text, 500);
    if (!args.text) return res.status(400).json({ error: "Type the message" });
  }
  if (cmd == "ring") args.seconds = Math.max(5, Math.min(120, Math.round(+b.seconds || 30)));
  if (cmd == "install" && APPS.includes(b.app)) args.app = b.app;
  const [c] = await q("insert into mdm_cmds(tenant,device_id,cmd,args,by_who) values($1,$2,$3,$4,$5) returning id", [req.u.tn, d.id, cmd, args, req.u.name || req.u.id]);
  if (cmd == "kiosk_on" || cmd == "kiosk_off") await q("update mdm_devices set kiosk=$2 where id=$1", [d.id, cmd == "kiosk_on"]);
  if (cmd == "camera_off" || cmd == "camera_on") await q("update mdm_devices set camera_off=$2 where id=$1", [d.id, cmd == "camera_off"]);
  if (cmd == "install" && args.app) await q("update mdm_devices set app=$2 where id=$1", [d.id, args.app]);
  aud(req.u.role == "cmd" ? "CMD" : req.u.id, "Device command \"" + LABEL[cmd] + "\" → " + (d.label || d.model || "device #" + d.id), req.u.tn);
  res.json({ ok: 1, id: c.id, note: "Sent. The handset carries it out at its next check-in (normally within 30 seconds)." });
}));

app.delete("/api/mdm/devices/:id", auth("cmd"), h(async (req, res) => {
  const r = await q("update mdm_devices set status='removed',token_hash=null where id=$1 and status='active' returning label,model", [+req.params.id]);
  if (!r.length) return res.status(404).json({ error: "Not found" });
  aud("CMD", "Removed managed device " + (r[0].label || r[0].model || "#" + req.params.id) + " from the list (its access token is revoked)", req.u.tn);
  res.json({ ok: 1 });
}));

// ---------- the handset's agent (device token, no user login) ----------
async function device(req, res) {
  const t = (req.headers.authorization || "").slice(7);
  if (!t) return res.status(401).json({ error: "No device token" }), null;
  const [d] = await qsys("select * from mdm_devices where token_hash=$1 and status='active'", [sha(t)]);
  if (!d) return res.status(401).json({ error: "Unknown or removed device" }), null;
  return d;
}
const num = (v) => (v == null || v === "" || !isFinite(+v) ? null : +v);

app.post("/api/mdm/register", h(async (req, res) => {
  if (hit("mdm:" + req.ip, 30, 600000)) return res.status(429).json({ error: "Too many enrolments from this network" });
  const b = req.body || {},
    tok = clean(b.token, 40);
  const [e] = await qsys("update mdm_enroll set uses=uses+1 where token=$1 and (expires is null or expires>now()) and uses<max_uses returning *", [tok]);
  if (!e) return res.status(400).json({ error: "This enrolment code is not valid any more. Make a new one in the Command Center." });
  const dt = crypto.randomBytes(32).toString("base64url"),
    n = e.max_uses > 1 ? " " + e.uses : "";
  const [d] = await qsys(
    "insert into mdm_devices(tenant,room_id,label,app,token_hash,model,android,owner,kiosk,seen) values($1,$2,$3,$4,$5,$6,$7,$8,$9,now()) returning id",
    [e.tenant, e.room_id, (e.label || "Handset") + n, e.app, sha(dt), clean(b.model, 80), clean(b.android, 20), !!b.owner, e.kiosk],
  );
  await qsys("insert into audit(who,action,tenant) values($1,$2,$3)", ["DEVICE", "Handset enrolled as managed device #" + d.id + " (" + clean(b.model, 80) + ", Android " + clean(b.android, 20) + ")", e.tenant]);
  res.json({ device_token: dt, device_id: d.id, app: e.app, kiosk: e.kiosk });
}));

app.post("/api/mdm/checkin", h(async (req, res) => {
  const d = await device(req, res);
  if (!d) return;
  const b = req.body || {};
  await qsys(
    "update mdm_devices set seen=now(),battery=$2,charging=$3,lat=coalesce($4,lat),lng=coalesce($5,lng),acc=coalesce($6,acc),pos_at=case when $4::float8 is null then pos_at else coalesce(to_timestamp($7/1000.0),now()) end,model=coalesce(nullif($8,''),model),android=coalesce(nullif($9,''),android),owner=$10,app_installed=$11,app_version=$12,agent_version=$13 where id=$1",
    [d.id, num(b.battery), b.charging == null ? null : !!b.charging, num(b.lat), num(b.lng), num(b.acc), num(b.pos_ts), clean(b.model, 80), clean(b.android, 20), !!b.owner, !!b.app_installed, clean(b.app_version, 40) || null, clean(b.agent_version, 20) || null],
  );
  // hand over pending commands (oldest first); a command sent but never answered is offered again after 2 minutes
  const cmds = await qsys("update mdm_cmds set status='sent',sent=now() where id in (select id from mdm_cmds where device_id=$1 and (status='pending' or (status='sent' and sent<now()-interval '2 minutes')) order by id limit 10) returning id,cmd,args", [d.id]);
  res.json({ cmds: cmds.sort((a, b) => a.id - b.id), every: 30000 });
}));

app.post("/api/mdm/result", h(async (req, res) => {
  const d = await device(req, res);
  if (!d) return;
  const b = req.body || {};
  const [c] = await qsys("update mdm_cmds set status=$3,done=now(),result=$4 where id=$1 and device_id=$2 returning cmd", [+b.id, d.id, b.ok ? "done" : "failed", clean(b.msg, 300)]);
  if (c) {
    // "locate" answers with the position: keep it on the device's map pin
    const m = /^done: (-?\d+\.\d+),(-?\d+\.\d+)/.exec(String(b.msg || ""));
    if (c.cmd == "locate" && m) await qsys("update mdm_devices set lat=$2,lng=$3,pos_at=now() where id=$1", [d.id, +m[1], +m[2]]);
    if (c.cmd == "release" && b.ok) await qsys("update mdm_devices set status='released',token_hash=null where id=$1", [d.id]);
  }
  res.json({ ok: 1 });
}));

app.post("/api/mdm/event", h(async (req, res) => {
  const d = await device(req, res);
  if (!d) return;
  await qsys("insert into mdm_events(tenant,device_id,type,msg) values($1,$2,$3,$4)", [d.tenant, d.id, clean(req.body?.type, 40), clean(req.body?.msg, 300)]);
  res.json({ ok: 1 });
}));

module.exports = { CMDS, LABEL };
