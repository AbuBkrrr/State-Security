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
  const r = ok(await api("signup", { body: { kind: "officer", invite: inv.code, name: "Aminu Bello", rank: "Inspector", phone: "08031112222", password: "officer123", state: "Kano", lga: "Dala" } }));
  assert.equal(r.status, "pending");
  assert.equal((await api("signup", { body: { kind: "officer", invite: inv.code, name: "Y", phone: "08031112223", password: "officer123" } })).s, 400, "an invite is used once");
  const pend = await api("login/officer", { body: { code: "08031112222", pass: "officer123" } });
  assert.notEqual(pend.s, 200, "not before approval");
  offId = ok(await api("field/officers", { tok: A })).find((o) => o.name == "Aminu Bello").id;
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
  assert.equal(mine.length, 0, "the new organization sees none of the first one's watchlist");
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
