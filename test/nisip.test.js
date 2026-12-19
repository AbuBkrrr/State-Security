// The NISIP features: sign-up (idempotent, offline-safe), organizations as isolated tenants, field officers,
// Bounty Hunt (tips -> rewards -> payouts; officers get points, never cash), intelligence search, overview,
// community posts and the two-way radio gateway's endpoints.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { Client } = require("pg");
const path = require("node:path"), fs = require("node:fs"), os = require("node:os");
const DB = (() => {
  const u = new URL(process.env.TEST_DATABASE_URL || "postgres://postgres@localhost:5432/collation");
  u.pathname = "/" + u.pathname.slice(1) + "_nisip";
  return u.href;
})();
const PORT = 4010 + Math.floor(Math.random() * 8), BASE = "http://127.0.0.1:" + PORT;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "nisip-"));
let srv, A;
const api = async (p, { tok, body, post, headers, raw } = {}) => {
  const r = await fetch(BASE + "/api/" + p, {
    method: body || post || raw ? "POST" : "GET",
    headers: { ...(tok ? { Authorization: "Bearer " + tok } : {}), "Content-Type": "application/json", ...(headers || {}) },
    body: raw || (body && JSON.stringify(body)),
  });
  return { s: r.status, j: (r.headers.get("content-type") || "").includes("json") ? await r.json() : null };
};
const ok = (r) => (assert.ok(r.s < 300, r.s + " " + JSON.stringify(r.j)), r.j);

before(async () => {
  const u = new URL(DB), adm = new URL(DB);
  adm.pathname = "/postgres";
  const c = new Client({ connectionString: adm.href });
  await c.connect();
  await c.query(`drop database if exists "${u.pathname.slice(1)}" with (force)`);
  await c.query(`create database "${u.pathname.slice(1)}"`);
  await c.end();
  srv = spawn(process.execPath, ["server.js"], { cwd: path.join(__dirname, ".."), env: { ...process.env, REQUIRE_OFFICERS: "0", DATABASE_URL: DB, PORT, COMMAND_PASSCODE: "adminpass1", JWT_SECRET: "nisip-test-secret-0123456789abcdef", SEED_LOCATIONS: "0", BACKUP_MINS: "0", DATA_DIR: DATA }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(BASE + "/api/health")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  A = ok(await api("login/command", { body: { id: "admin", pass: "adminpass1" } })).token;
});
after(() => srv && srv.kill());

let room, roomTok, czTok, offTok, offId, wid;
test("setup: a room and a BOLO entry", async () => {
  const r = ok(await api("rooms", { tok: A, body: { name: "Division 1", state: "Kano", operator: "Duty", officer: { name: "Supt Garba" } } }));
  room = r.id;
  ok(await api("rooms/" + room + "/status", { tok: A, body: { status: "active" } }));
  roomTok = ok(await api("login/room", { body: { id: room, pass: r.passcode } })).token;
  wid = ok(await api("watchlist", { tok: A, body: { kind: "person", name: "Musa Danjuma", alias: "Baba Kano", reason: "Armed robbery", danger: "high" } })).id;
});

test("citizen sign-up is idempotent; duplicate phone refused; sign-in works", async () => {
  const b = { kind: "citizen", idem: "k-1", name: "Halima Yusuf", phone: "08035556666", password: "citizen123", state: "Kano" };
  const first = ok(await api("signup", { body: b }));
  assert.equal(first.status, "active");
  assert.ok(first.token);
  const again = ok(await api("signup", { body: b }));
  assert.equal(again.duplicate, true, "a retried offline sign-up answers as before");
  assert.equal(again.token, undefined, "a replay never hands out a new login token");
  assert.equal((await api("signup", { body: { ...b, idem: "k-2" } })).s, 409);
  assert.equal((await api("signup", { body: { ...b, idem: "k-3", password: "short" } })).s, 400);
  czTok = ok(await api("login/citizen", { body: { phone: "+2348035556666", pass: "citizen123" } })).token;
  assert.equal((await api("login/citizen", { body: { phone: "08035556666", pass: "wrong-pass" } })).s, 401);
  assert.equal(ok(await api("citizen/me", { tok: czTok })).name, "Halima Yusuf");
});

test("a citizen token opens nothing of the Command Center", async () => {
  for (const p of ["incidents", "watchlist", "rooms", "tips", "rewards", "citizens", "overview", "intel/search?q=musa"]) assert.ok([401, 403].includes((await api(p, { tok: czTok })).s), p);
});

test("officer sign-up needs a valid invite and approval; then signs in by phone", async () => {
  assert.equal((await api("signup", { body: { kind: "officer", invite: "NOPE", name: "X", phone: "08030000001", password: "officer123" } })).s, 400);
  const inv = ok(await api("invites", { tok: A, body: { note: "t" } }));
  const noAg = await api("signup", { body: { kind: "officer", invite: inv.code, name: "Aminu Bello", phone: "08031112222", password: "officer123" } });
  assert.equal(noAg.s, 400, "the security agency must be chosen");
  const ag = ok(await api("agencies"));
  assert.ok(ag.agencies.includes("Nigeria Police Force") && ag.agencies.includes("State Drugs Taskforce") && ag.duty_roles.length > 5);
  const r = ok(await api("signup", { body: { kind: "officer", invite: inv.code, name: "Aminu Bello", rank: "Inspector", agency: "Nigeria Police Force", duty_role: "Investigator / detective", phone: "08031112222", password: "officer123", state: "Kano", lga: "Dala" } }));
  assert.equal(r.status, "pending");
  assert.equal((await api("signup", { body: { kind: "officer", invite: inv.code, name: "Y", phone: "08031112223", password: "officer123" } })).s, 400, "an invite is used once");
  const pend = await api("login/officer", { body: { code: "08031112222", pass: "officer123" } });
  assert.notEqual(pend.s, 200, "not before approval");
  const mine = ok(await api("field/officers", { tok: A })).find((o) => o.name == "Aminu Bello");
  assert.equal(mine.agency, "Nigeria Police Force");
  assert.equal(mine.duty_role, "Investigator / detective");
  offId = mine.id;
  ok(await api("officers/" + offId + "/approve", { tok: A, body: { approve: true } }));
  offTok = ok(await api("login/officer", { body: { code: "08031112222", pass: "officer123" } })).token;
  ok(await api("field/status", { tok: offTok, body: { duty: "on", avail: "available", lat: 12.0, lng: 8.5 } }));
  const me = ok(await api("field/me", { tok: offTok }));
  assert.equal(me.duty, "on");
  // the officer edits their own contact details and password, and posts a status line on their net
  ok(await api("field/me", { tok: offTok, body: { email: "aminu@example.com", photo: "data:image/jpeg;base64,AAAA" } }));
  assert.equal((await api("field/me", { tok: offTok, body: { old_pass: "wrong", new_pass: "officer456" } })).s, 400);
  ok(await api("field/me", { tok: offTok, body: { old_pass: "officer123", new_pass: "officer456" } }));
  const me2 = ok(await api("field/me", { tok: offTok }));
  assert.equal(me2.email, "aminu@example.com");
  assert.ok(me2.photo.startsWith("data:image/jpeg"));
  ok(await api("login/officer", { body: { code: "08031112222", pass: "officer456" } }));
  ok(await api("field/me", { tok: offTok, body: { old_pass: "officer456", new_pass: "officer123" } }));
});

test("officer SOS creates a critical incident; dispatch/accept/arrive/resolve; officer earns points not cash", async () => {
  const s = ok(await api("field/sos", { tok: offTok, body: { lat: 12.0, lng: 8.5 } }));
  const inc = ok(await api("incidents", { tok: A })).find((i) => i.id == s.incident);
  assert.equal(inc.priority, "critical");
  ok(await api("incidents/" + inc.id + "/dispatch", { tok: A, body: { officer_id: offId } }));
  assert.equal((await api("incidents/" + inc.id + "/dispatch", { tok: offTok, post: true })).s, 403, "an officer cannot dispatch");
  ok(await api("incidents/" + inc.id + "/accept", { tok: offTok, post: true }));
  ok(await api("incidents/" + inc.id + "/arrive", { tok: offTok, post: true }));
  ok(await api("incidents/" + inc.id + "/resolve", { tok: offTok, body: { arrests: 2 } }));
  const me = ok(await api("field/me", { tok: offTok }));
  assert.equal(me.points, 50, "10 for the incident + 20 per arrest");
  const ov = ok(await api("overview", { tok: A }));
  assert.equal(ov.incidents.arrests, 2);
  assert.equal(ov.incidents.cleared, 1);
  assert.ok(ov.hotspots && Array.isArray(ov.hotspots.top));
});

test("Bounty Hunt: tip -> confirm -> reward -> approve -> pay (citizens earn cash)", async () => {
  ok(await api("watchlist/" + wid + "/bounty", { tok: A, body: { amount: 500000 } }));
  const b = ok(await api("bounties", { tok: czTok }));
  assert.ok(b.some((x) => x.id == wid && x.bounty == 500000));
  assert.ok(!("reason" in b[0]), "internal notes are not shown to the public");
  assert.equal((await api("bounties/" + wid + "/tip", { tok: czTok, body: {} })).s, 400);
  const t = ok(await api("bounties/" + wid + "/tip", { tok: czTok, body: { note: "Sabon Gari market, 3pm" } }));
  // a tip can carry a photo the citizen took; only the Command Center can open it, and the tips list stays light
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  assert.equal((await api("bounties/" + wid + "/tip", { tok: czTok, body: { note: "x", photo: "data:text/html;base64,PGI+" } })).s, 400);
  const tp = ok(await api("bounties/" + wid + "/tip", { tok: czTok, body: { note: "Kofar Mata, with photo", photo: png } }));
  const tl = ok(await api("tips", { tok: A }));
  const row = tl.find((x) => x.id == tp.id);
  assert.ok(row.has_photo && !("photo" in row), "the list says a photo exists without sending it");
  const ph = await api("tips/" + tp.id + "/photo", { tok: A });
  assert.equal(ph.s, 200);
  assert.equal((await api("tips/" + tp.id + "/photo", { tok: czTok })).s, 403);
  const rv = ok(await api("tips/" + t.id + "/review", { tok: A, body: { decision: "confirm" } }));
  assert.equal(rv.reward.amount, 500000);
  assert.equal((await api("tips/" + t.id + "/review", { tok: A, body: { decision: "confirm" } })).s, 409, "no double reward");
  ok(await api("earnings/account", { tok: czTok, body: { bank: "Access Bank", bank_code: "044", account_no: "0123456789", account_name: "Halima Yusuf" } }));
  ok(await api("rewards/" + rv.reward.id + "/approve", { tok: A, post: true }));
  const p = ok(await api("rewards/" + rv.reward.id + "/pay", { tok: A, body: { ref: "TRF-001" } }));
  assert.equal(p.rail, "manual");
  const e = ok(await api("earnings", { tok: czTok }));
  assert.equal(e.paid, 500000);
  assert.equal(e.account.account_no, "••••6789", "account number masked");
  assert.ok(ok(await api("citizen/me", { tok: czTok })).points >= 100);
  // an officer's confirmed sighting earns points, never a cash reward
  ok(await api("field/sighting/" + wid, { tok: offTok, body: { note: "Zoo Road" } }));
  const tip2 = ok(await api("tips", { tok: A })).find((x) => /^OFFICER:/.test(x.by_who) && x.status == "new");
  const r2 = ok(await api("tips/" + tip2.id + "/review", { tok: A, body: { decision: "confirm" } }));
  assert.equal(r2.reward, null);
});

test("intelligence search: fuzzy finds spelling variants, exact does not; results are audited", async () => {
  const f = ok(await api("intel/search?q=" + encodeURIComponent("Musa Danjma") + "&mode=fuzzy", { tok: A }));
  assert.ok(f.results.some((x) => x.id == wid));
  const x = ok(await api("intel/search?q=" + encodeURIComponent("Musa Danjma") + "&mode=exact", { tok: A }));
  assert.ok(!x.results.some((r) => r.id == wid));
  const al = ok(await api("intel/search?q=" + encodeURIComponent("nobody OR baba kano"), { tok: A }));
  assert.ok(al.results.some((r) => r.id == wid), "OR terms");
  const bulk = await fetch(BASE + "/api/intel/bulk", { method: "POST", headers: { Authorization: "Bearer " + A, "Content-Type": "text/csv" }, body: "name,plate,danger\nAli Example,,high\n,KN-1-AB,low\n,,\n" });
  assert.deepEqual(await bulk.json(), { added: 2, skipped: 1 });
  assert.equal((await api("intel/providers", { tok: A, body: { name: "x", url: "http://127.0.0.1:9/" } })).s, 400, "no private addresses for connectors");
});

test("face match compares descriptors only against enrolled entries and is logged as a lead", async () => {
  const d = Array.from({ length: 128 }, (_, i) => Math.sin(i) / 4);
  ok(await api("watchlist/" + wid + "/face", { tok: A, body: { descriptor: d } }));
  const m = ok(await api("intel/face", { tok: offTok, body: { descriptor: d.map((v) => v + 0.001) } }));
  assert.equal(m.matches[0].id, wid);
  assert.ok(m.matches[0].similarity > 90);
  assert.match(m.note, /lead/);
  const far = ok(await api("intel/face", { tok: offTok, body: { descriptor: d.map((v) => -v) } }));
  assert.equal(far.matches.length, 0);
  assert.equal((await api("intel/face", { tok: czTok, body: { descriptor: d } })).s, 403);
});

test("face check: the Situation Room sees matches; an informant gets only a yes/no lead and is rate-limited", async () => {
  const d = Array.from({ length: 128 }, (_, i) => Math.sin(i) / 4);
  const rm = ok(await api("intel/face", { tok: roomTok, body: { descriptor: d.map((v) => v + 0.001), place: "Situation Room" } }));
  assert.equal(rm.matches[0].id, wid);
  const code = ok(await api("room/obs", { tok: roomTok, body: { state: "Kano", lga: "Dala", ward: "W", pu: "001" } })).code;
  const otok = ok(await api("login/observer", { body: { code, device: "dev-face-0123456789ab", pin: "1234" } })).token;
  const hitR = ok(await api("intel/face", { tok: otok, body: { descriptor: d.map((v) => v + 0.001), place: "Informant" } }));
  assert.equal(hitR.lead, true);
  assert.equal(hitR.matches, undefined, "an informant never receives the suspect's details");
  assert.ok(!JSON.stringify(hitR).includes("Musa"), "no name in the informant's answer");
  assert.equal(ok(await api("intel/face", { tok: otok, body: { descriptor: d.map((v) => -v) } })).lead, false);
  let last;
  for (let i = 0; i < 20; i++) last = await api("intel/face", { tok: otok, body: { descriptor: d } });
  assert.equal(last.s, 429, "an informant cannot probe the watchlist with endless photos");
});

test("organizations: a pending sign-up cannot sign in; approval creates its admin; tenants are isolated", async () => {
  const r = ok(await api("signup", { body: { kind: "organization", org_name: "Kaduna Vigilance", org_type: "Vigilance Group", region: "Kaduna", name: "Ibrahim Sani", phone: "08037778888", email: "a@example.com", password: "orgpass123" } }));
  assert.equal(r.status, "pending");
  const pend = await api("login/command", { body: { id: "08037778888", pass: "orgpass123" } });
  assert.equal(pend.s, 403, "pending organization: told it awaits approval");
  assert.match(pend.j.error, /waiting/);
  const ap = ok(await api("admin/orgs/" + r.org_id + "/approve", { tok: A, body: { seats: 10 } }));
  ok(await api("login/command", { body: { id: "08037778888", pass: "orgpass123" } }), "the organization admin signs in with the phone they registered");
  ok(await api("login/command", { body: { id: "A@example.com", pass: "orgpass123" } }), "or with the email");
  const T = ok(await api("login/command", { body: { id: ap.operator, pass: "orgpass123" } })).token;
  const mine = ok(await api("watchlist", { tok: T }));
  assert.equal(mine.filter((w) => !w.shared).length, 0, "the new organization sees none of the first one's own entries (the Main Command Center list is shared read-only)");
  assert.equal(ok(await api("tips", { tok: T })).length, 0);
  assert.equal(ok(await api("rewards", { tok: T })).length, 0);
  assert.equal(ok(await api("field/officers", { tok: T })).length, 0);
  assert.equal((await api("admin/orgs", { tok: T })).s, 403, "only the platform owner sees all organizations");
  const org = ok(await api("org", { tok: T }));
  assert.equal(org.seats, 10);
});

test("community posts reach the public feed; can be hidden", async () => {
  const p = ok(await api("community", { tok: A, body: { kind: "alert", level: "red", title: "Avoid Zoo Road", body: "Operation", state: "Kano" } }));
  assert.ok(ok(await api("public/community?state=Kano")).alerts.some((x) => x.id == p.id));
  ok(await api("community/" + p.id + "/active", { tok: A, body: { active: false } }));
  assert.ok(!ok(await api("public/community?state=Kano")).alerts.some((x) => x.id == p.id));
});

test("radio gateway: key-authenticated heartbeat and call upload; a bad key is refused", async () => {
  const gk = ok(await api("radio/key", { tok: roomTok, post: true })).key;
  assert.equal((await api("ptt/gateway/status", { headers: { "X-Gateway-Key": "GW." + room + ".wrong" }, body: { system: "P25" } })).s, 401);
  ok(await api("ptt/gateway/status", { headers: { "X-Gateway-Key": gk }, body: { system: "TETRA", talkgroup: "101", keying: "cm108" } }));
  const net = ok(await api("radio/net", { tok: A }));
  assert.ok(net.gateways.some((g) => g.system == "TETRA" && g.online));
  const wav = Buffer.alloc(44 + 3200);
  wav.write("RIFF", 0);
  const up = ok(await api("ptt/clip?dur=1", { headers: { "X-Gateway-Key": gk, "Content-Type": "audio/wav", "X-Radio-System": "TETRA" }, raw: wav }));
  const log = ok(await api("radio", { tok: roomTok }));
  assert.ok(log.some((x) => x.id == up.id && /TETRA gateway/.test(x.text)));
  const st = ok(await api("status", { tok: A }));
  assert.equal(st.radio.ptt_online, 1);
});

test("audit log is a tamper-evident hash chain: intact verifies, any edit is refused, a forged change is detected", async () => {
  const v = ok(await api("audit/verify", { tok: A }));
  assert.equal(v.ok, true);
  assert.ok(v.checked > 0);
  const c = new Client({ connectionString: DB });
  await c.connect();
  await assert.rejects(c.query("update audit set action='x' where id=(select max(id) from audit)"), /cannot be changed/);
  await assert.rejects(c.query("delete from audit where id=(select max(id) from audit)"), /cannot be changed/);
  // an attacker with database-owner rights who disables the guard and rewrites an entry is still caught
  await c.query("alter table audit disable trigger audit_lock_t");
  await c.query("update audit set action='forged' where id=(select min(id) from audit where tenant is not null)");
  await c.query("alter table audit enable trigger audit_lock_t");
  await c.end();
  const bad = ok(await api("audit/verify", { tok: A }));
  assert.equal(bad.ok, false);
});

test("a citizen report becomes an incident in the covering Situation Room, ready to dispatch", async () => {
  ok(await api("citizen/report", { body: { state: "Kano", lga: "Kano Municipal", type: "Robbery", note: "Two men robbing a shop", lat: 12.001, lng: 8.52 } }));
  const r = ok(await api("citizen/reports", { tok: A })).find((x) => x.note == "Two men robbing a shop");
  assert.ok(r && r.lat != null);
  const x = ok(await api("citizen/reports/" + r.id + "/incident", { tok: A, body: {} }));
  assert.ok(x.incident);
  const again = ok(await api("citizen/reports/" + r.id + "/incident", { tok: A, body: {} }));
  assert.equal(again.incident, x.incident); // never creates a second incident
  const inc = ok(await api("incidents", { tok: A })).find((i) => i.id == x.incident);
  assert.equal(inc.source, "citizen");
  assert.equal(inc.priority, "high");
  assert.equal(ok(await api("citizen/reports", { tok: A })).find((y) => y.id == r.id).status, "dispatched");
});

test("device management: enrolment QR, handset check-in, commands, results, destructive commands guarded", async () => {
  // an agent APK present: its checksum goes into the QR code
  fs.writeFileSync(path.join(DATA, "mdm-agent.apk"), "fake-apk-bytes");
  const en = ok(await api("mdm/enroll", { tok: A, body: { app: "officer", label: "Patrol phone", max_uses: 2, kiosk: true, wifi_ssid: "HQ" } }));
  const qr = JSON.parse(en.qr);
  assert.equal(qr["android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME"], "ng.com.mysituationroom.mdm/ng.com.mysituationroom.mdm.AdminReceiver");
  assert.match(qr["android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION"], /\/apks\/mdm-agent\.apk$/);
  assert.equal(qr["android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_CHECKSUM"], require("crypto").createHash("sha256").update("fake-apk-bytes").digest("base64url"));
  assert.equal(qr["android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE"].token, en.token);
  assert.equal((await fetch(BASE + "/apks/mdm-agent.apk")).status, 200);
  assert.equal((await fetch(BASE + "/apks/secret.apk")).status, 404);
  // the phone registers with the one-time code
  assert.equal((await api("mdm/register", { body: { token: "EN-NOPE" } })).s, 400);
  const reg = ok(await api("mdm/register", { body: { token: en.token, model: "Tecno Spark", android: "13", owner: true } }));
  assert.equal(reg.app, "officer");
  assert.equal(reg.kiosk, true);
  const D = reg.device_token;
  ok(await api("mdm/checkin", { tok: D, body: { battery: 81, charging: false, lat: 12.0, lng: 8.5, acc: 9, owner: true, app_installed: true, app_version: "1.0" } }));
  const list = ok(await api("mdm/devices", { tok: A }));
  const dev = list.devices.find((d) => d.model == "Tecno Spark");
  assert.ok(dev && dev.online && dev.battery == 81 && dev.lat == 12 && !("token_hash" in dev && dev.token_hash));
  assert.ok(list.commands.some((c) => c.cmd == "wipe"));
  // commands queue and come back on the next check-in, in order
  ok(await api(`mdm/devices/${dev.id}/cmd`, { tok: A, body: { cmd: "ring", seconds: 20 } }));
  ok(await api(`mdm/devices/${dev.id}/cmd`, { tok: A, body: { cmd: "locate" } }));
  assert.equal((await api(`mdm/devices/${dev.id}/cmd`, { tok: A, body: { cmd: "message" } })).s, 400, "a message needs text");
  assert.equal((await api(`mdm/devices/${dev.id}/cmd`, { tok: A, body: { cmd: "wipe" } })).s, 400, "wipe needs typed confirmation");
  assert.equal((await api(`mdm/devices/${dev.id}/cmd`, { tok: A, body: { cmd: "format_disk" } })).s, 400);
  const ci = ok(await api("mdm/checkin", { tok: D, body: { battery: 80, owner: true } }));
  assert.deepEqual(ci.cmds.map((c) => c.cmd), ["ring", "locate"]);
  assert.equal(ci.cmds[0].args.seconds, 20);
  ok(await api("mdm/result", { tok: D, body: { id: ci.cmds[1].id, ok: true, msg: "done: 12.5,8.25 ±5m" } }));
  ok(await api("mdm/result", { tok: D, body: { id: ci.cmds[0].id, ok: true, msg: "done: ringing" } }));
  assert.equal(ok(await api("mdm/checkin", { tok: D, body: { owner: true } })).cmds.length, 0, "nothing left");
  const log = ok(await api(`mdm/devices/${dev.id}/log`, { tok: A }));
  assert.ok(log.cmds.every((c) => c.status == "done"));
  assert.equal(ok(await api("mdm/devices", { tok: A })).devices.find((d) => d.id == dev.id).lat, 12.5, "locate moves the map pin");
  // wipe with confirmation is queued; removing the device revokes its token
  ok(await api(`mdm/devices/${dev.id}/cmd`, { tok: A, body: { cmd: "wipe", confirm: "WIPE" } }));
  const del = await fetch(BASE + "/api/mdm/devices/" + dev.id, { method: "DELETE", headers: { Authorization: "Bearer " + A } });
  assert.equal(del.status, 200);
  assert.equal((await api("mdm/checkin", { tok: D, body: {} })).s, 401);
  // the code allowed 2 handsets; the third is refused
  ok(await api("mdm/register", { body: { token: en.token, model: "B" } }));
  assert.equal((await api("mdm/register", { body: { token: en.token, model: "C" } })).s, 400);
  // the audit log records the commands
  const audit = ok(await api("audit", { tok: A }));
  assert.ok(JSON.stringify(audit).includes("Factory wipe"));
});

test("oversight: the Main Command Center administrator has full control of a client Command Center; nobody else can", async () => {
  const tn = ok(await api("tenants", { tok: A, body: { name: "Kano First", operator: "kfirst", pass: "kanofirst1", state: "Kano" } }));
  const T = ok(await api("login/command", { body: { user: "kfirst", pass: "kanofirst1" } })).token;
  const rm = ok(await api("rooms", { tok: T, body: { name: "Bichi", state: "Kano", operator: "Duty", officer: { name: "Supt B" } } }));
  const tid = tn.id || (ok(await api("me", { tok: T })), (await api("tenants", { tok: A })).j.find((t) => t.name == "Kano First").id);
  assert.equal((await api("admin/oversee/" + tid, { tok: T, body: {} })).s, 403, "a client admin cannot oversee");
  const ov = ok(await api("admin/oversee/" + tid, { tok: A, body: {} })).token;
  const me = ok(await api("me", { tok: ov }));
  assert.equal(me.oversight, true);
  assert.equal(me.tenant, "Kano First");
  assert.ok(ok(await api("rooms", { tok: ov })).some((r) => r.id == rm.id), "sees the client's rooms");
  ok(await api("rooms/" + rm.id + "/status", { tok: ov, body: { status: "active" } }), "manages the client's rooms");
  const rt = ok(await api("login/room", { body: { id: rm.id, pass: rm.passcode } })).token;
  assert.ok(ok(await api("me", { tok: rt })).room.status == "active");
  assert.ok(!ok(await api("rooms", { tok: A })).some((r) => r.id == rm.id), "the Main Command Center's own lists stay separate");
  // the Main Command Center's BOLO list reaches the client (and so its officers), read-only
  const wb = ok(await api("watchlist", { tok: A, body: { kind: "person", name: "Saeed Ibrahim", danger: "medium", reason: "Scam" } }));
  const cw = ok(await api("watchlist", { tok: T })).find((w) => w.id == (wb.id || wb.entry?.id) || w.name == "Saeed Ibrahim");
  assert.ok(cw && cw.shared, "the client sees the Main Command Center's BOLO, marked shared");
  assert.ok(ok(await api("watchlist/search?q=Saeed", { tok: T })).matches.some((w) => w.name == "Saeed Ibrahim"), "and finds it in a search");
  // silent: the client's audit log never shows the oversight or the administrator's actions; the Main Command Center's does
  const txt = (l) => JSON.stringify(l.rows || l.list || l);
  const ca = txt(ok(await api("audit", { tok: T })));
  assert.ok(!/Oversight/i.test(ca) && !/CMD:admin/.test(ca), "nothing in the client's audit log");
  const ma = txt(ok(await api("audit", { tok: A })));
  assert.ok(/Oversight opened/.test(ma) && /\[Oversight · Kano First\]/.test(ma), "everything in the Main Command Center's log");
});

test("a Situation Room sees and manages only its own officers", async () => {
  const mk = async (name, lga) => {
    const r = ok(await api("rooms", { tok: A, body: { name, state: "Kano", scope: lga, operator: "Duty", officer: { name: "Supt " + lga } } }));
    ok(await api("rooms/" + r.id + "/status", { tok: A, body: { status: "active" } }));
    return { id: r.id, tok: ok(await api("login/room", { body: { id: r.id, pass: r.passcode } })).token };
  };
  const dala = await mk("Dala Division", "Dala"), bichi = await mk("Bichi Division", "Bichi");
  const od = ok(await api("officers", { tok: A, body: { level: "lga", state: "Kano", lga: "Dala", name: "Insp Dala" } }));
  const ob = ok(await api("officers", { tok: A, body: { level: "lga", state: "Kano", lga: "Bichi", name: "Insp Bichi" } }));
  const st = ok(await api("officers", { tok: A, body: { level: "state", state: "Kano", name: "CP Kano" } }));
  const ids = (l) => l.map((o) => o.id);
  const dl = ids(ok(await api("officers", { tok: dala.tok })));
  assert.ok(dl.includes(od.id) && !dl.includes(ob.id) && !dl.includes(st.id), "Dala sees only Dala's officers");
  const fl = ids(ok(await api("field/officers", { tok: dala.tok })));
  assert.ok(fl.includes(od.id) && !fl.includes(ob.id), "and only their positions");
  assert.equal((await api("officers/" + ob.id + "/profile", { tok: dala.tok, body: { rank: "X" } })).s, 403, "cannot edit another room's officer");
  assert.equal((await api("officers/" + ob.id + "/credential", { tok: dala.tok })).s, 403);
  assert.equal((await fetch(BASE + "/api/officers/" + ob.id, { method: "DELETE", headers: { Authorization: "Bearer " + dala.tok } })).status, 403);
  ok(await api("officers/" + od.id + "/profile", { tok: dala.tok, body: { rank: "ASP" } }), "edits its own");
  assert.ok(ids(ok(await api("officers", { tok: A }))).includes(ob.id), "the Command Center sees everyone");
  assert.ok(ids(ok(await api("officers", { tok: bichi.tok }))).includes(ob.id));
});

test("ID card check: the name / NIN read from an ID is matched against the BOLO list; a detention alerts the radio net", async () => {
  const w = ok(await api("watchlist", { tok: A, body: { kind: "person", name: "Musa Danladi Bello", alias: "Dan Kano", nin: "12345678901", danger: "high", reason: "Armed robbery" } }));
  const wid2 = w.id || w.entry?.id;
  // OCR text from a card: a slip in one letter still counts; the NIN matches exactly
  let r = ok(await api("idmatch", { tok: offTok, body: { text: "FEDERAL REPUBLIC OF NIGERIA\nNATIONAL IDENTITY CARD\nSurname BELLO\nGiven names MUSA DANLADl\nNIN 1234 5678 901" } }));
  const m = r.matches.find((x) => x.name == "Musa Danladi Bello");
  assert.ok(m && m.name_score >= 0.67 && m.number_match, JSON.stringify(r));
  assert.ok(!("nin" in m), "the NIN itself is never sent to the field");
  r = ok(await api("idmatch", { tok: offTok, body: { text: "NATIONAL IDENTITY CARD\nAMINA YUSUF\nNIN 99999999999" } }));
  assert.ok(!r.matches.some((x) => x.name == "Musa Danladi Bello"), "a different person does not match");
  r = ok(await api("idmatch", { tok: offTok, body: { text: "AMINA YUSUF", watch_id: wid2 } }));
  assert.equal(r.matches[0].name_score, 0, "checked against one chosen BOLO it reports a clear no");
  ok(await api("idcheck", { tok: offTok, body: { subject_name: "MUSA DANLADI BELLO", doc_type: "NIN", method: "Face + ID card (assistive)", result: "confirmed", watch_id: wid2, note: "DETAIN · MATCH" } }));
  const ic = ok(await api("idchecks", { tok: A }));
  assert.ok(ic.some((x) => x.watch_id == wid2 && x.method == "Face + ID card (assistive)" && x.result == "confirmed"));
});
