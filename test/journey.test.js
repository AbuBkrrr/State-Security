// The whole product as ONE story, every role in turn, against a real server and database — with the supervisor rule ON and
// LiveKit configured (token minting only; no media server): platform admin → client Command Center → Situation Room →
// observers (device lock, GPS, figures, EC8A, incident) → disputes and review → collation officers (Report A / B) →
// shared live view → live-video tokens → mistakes deleted → archive. If any link in this chain breaks, this test fails.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { Client } = require("pg");
const path = require("node:path"), fs = require("node:fs"), os = require("node:os");

const DB = (() => {
  const b = process.env.JOURNEY_DATABASE_URL || process.env.TEST_DATABASE_URL || "postgres://postgres@localhost:5432/collation";
  const u = new URL(b);
  u.pathname = "/" + u.pathname.slice(1).replace(/_journey$/, "") + "_journey";
  return u.href;
})();
const PORT = 3960 + Math.floor(Math.random() * 8), BASE = "http://127.0.0.1:" + PORT;
let srv;
const api = async (p, { tok, body, method, raw, headers = {} } = {}) => {
  const h = { ...headers };
  if (tok) h.Authorization = "Bearer " + tok;
  if (body && !raw) h["Content-Type"] = "application/json";
  const r = await fetch(BASE + "/api/" + p, { method: method || (body ? "POST" : "GET"), headers: h, body: raw ? body : body && JSON.stringify(body) });
  const ct = r.headers.get("content-type") || "";
  return { s: r.status, j: ct.includes("json") ? await r.json() : await r.text() };
};
const ok = (r) => (assert.ok(r.s < 300, JSON.stringify(r)), r.j);
const dev = (n) => "journey-device-" + n + "-0123456789abcdef";
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(3000, 7)]);
const J = {}; // everything the story passes along

before(async () => {
  const u = new URL(DB), adm = new URL(DB);
  adm.pathname = "/postgres";
  const c = new Client({ connectionString: adm.href });
  await c.connect();
  await c.query(`drop database if exists "${u.pathname.slice(1)}" with (force)`);
  await c.query(`create database "${u.pathname.slice(1)}"`);
  await c.end();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "journey-"));
  srv = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, DATABASE_URL: DB, PORT, COMMAND_PASSCODE: "adminpass1", JWT_SECRET: "journey-secret", DATA_DIR: data, SEED_LOCATIONS: "0", BACKUP_MINS: "0",
      LIVEKIT_URL: "wss://example.test", LIVEKIT_API_KEY: "devkey", LIVEKIT_API_SECRET: "devsecretdevsecretdevsecretdevsecret12" },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(BASE + "/api/health")).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  const l = new Client({ connectionString: DB });
  await l.connect();
  for (const [lga, ward, pu, reg, name] of [["Ilorin East", "Ward A", "001", 600, "Market Square"], ["Ilorin East", "Ward A", "002", 650, "Town Hall"], ["Ilorin East", "Ward B", "001", 700, "Clinic"]])
    await l.query("insert into locations(state,lga,ward,pu,reg,name) values('Kwara',$1,$2,$3,$4,$5)", [lga, ward, pu, reg, name]);
  await l.end();
});
after(() => srv && srv.kill());

test("1 · platform administrator signs in and creates a client Command Center (state officer required)", async () => {
  J.admin = ok(await api("login/command", { body: { user: "admin", pass: "adminpass1" } })).token;
  assert.equal(ok(await api("me", { tok: J.admin })).su, true);
  assert.equal((await api("tenants", { tok: J.admin, body: { name: "Journey CC", state: "Kwara" } })).s, 400, "no centre without its state officer");
  J.cc = ok(await api("tenants", { tok: J.admin, body: { name: "Journey CC", state: "Kwara", officer: { name: "Kwara State Officer", phone: "0803" } } }));
  assert.ok(J.cc.operator && J.cc.passcode && /^CO3-/.test(J.cc.officer.code));
  assert.equal(ok(await api("tenants/" + J.cc.id + "/credential", { tok: J.admin })).passcode, J.cc.passcode, "the invite can be shown again");
});

test("2 · the client signs in, changes their own passcode, and the state officer signs in", async () => {
  J.C = ok(await api("login/command", { body: { user: J.cc.operator, pass: J.cc.passcode } })).token;
  const me = ok(await api("me", { tok: J.C }));
  assert.equal(me.tenantState, "Kwara");
  ok(await api("settings/passcode", { tok: J.C, body: { old: J.cc.passcode, pass: "client-new-pass-1" } }));
  assert.equal((await api("login/command", { body: { user: J.cc.operator, pass: J.cc.passcode } })).s, 401, "the old passcode stops working");
  J.C = ok(await api("login/command", { body: { user: J.cc.operator, pass: "client-new-pass-1" } })).token;
  assert.equal(ok(await api("tenants/" + J.cc.id + "/credential", { tok: J.admin })).passcode, null, "a self-chosen passcode cannot be viewed");
  J.stateOfficer = ok(await api("login/officer", { body: { code: J.cc.officer.code, pass: J.cc.officer.passcode } })).token;
});

test("3 · a Situation Room is created with its LGA officer, activated, and signed in to", async () => {
  assert.equal((await api("rooms", { tok: J.C, body: { name: "Ilorin East", kind: "lga", scope: "Ilorin East" } })).s, 400, "an LGA room needs its LGA officer");
  J.room = ok(await api("rooms", { tok: J.C, body: { name: "Ilorin East", kind: "lga", scope: "Ilorin East", officer: { name: "Ilorin East LGA Officer" } } }));
  assert.equal((await api("login/room", { body: { id: J.room.id, pass: J.room.passcode } })).s, 403, "an inactive room cannot sign in");
  ok(await api("rooms/" + J.room.id + "/status", { tok: J.C, body: { status: "active" } }));
  J.R = ok(await api("login/room", { body: { id: J.room.id, pass: J.room.passcode } })).token;
  J.lgaOfficer = ok(await api("login/officer", { body: { code: J.room.officer.code, pass: J.room.officer.passcode } })).token;
  assert.equal(ok(await api("me", { tok: J.R })).role, "room");
});

test("4 · observer codes are generated per polling unit; a ward without its officer is refused", async () => {
  const units = ok(await api("locations/units?state=Kwara&lgas=Ilorin East", { tok: J.R })).map(({ lga, ward, pu }) => ({ lga, ward, pu }));
  assert.equal(units.length, 3);
  const bad = await api("room/obs/bulk", { tok: J.R, body: { per: 2, units } });
  assert.equal(bad.s, 400);
  assert.equal(bad.j.missing.length, 2, "both wards are named");
  J.made = ok(await api("room/obs/bulk", { tok: J.R, body: { per: 2, units, officers: [{ lga: "Ilorin East", ward: "Ward A", name: "Ward A Officer" }, { lga: "Ilorin East", ward: "Ward B", name: "Ward B Officer" }] } }));
  assert.equal(J.made.created.length, 6);
  assert.equal(J.made.officers.length, 2);
  const again = ok(await api("room/obs/bulk", { tok: J.R, body: { per: 2, units } }));
  assert.deepEqual([again.created.length, again.skipped], [0, 3], "asking again creates no doubles");
  assert.equal(ok(await api("officers/credentials", { tok: J.C })).length, 4, "state + LGA + two ward officers");
});

test("5 · observers sign in (device lock + PIN), report their position, and send figures, an EC8A sheet and an incident", async () => {
  const at = (ward, pu) => J.made.created.filter((x) => x.ward == ward && x.pu == pu);
  const [a1, a2] = at("Ward A", "001"), [b1] = at("Ward A", "002"), [c1] = at("Ward B", "001");
  const login = async (o, n) => ok(await api("login/observer", { body: { code: o.code, pin: "2468", device: dev(n) } })).token;
  J.t = { a1: await login(a1, 1), a2: await login(a2, 2), b1: await login(b1, 3), c1: await login(c1, 4) };
  J.codes = { a1: a1.code, a2: a2.code, b1: b1.code, c1: c1.code };
  assert.equal((await api("login/observer", { body: { code: a1.code, pin: "2468", device: dev(99) } })).s, 403, "the code is locked to the first phone");
  assert.equal((await api("login/observer", { body: { code: a1.code, pin: "0000", device: dev(1) } })).s >= 400, true, "wrong PIN refused");
  ok(await api("observer/heartbeat", { tok: J.t.a1, body: { lat: 8.49, lng: 4.54, acc: 12, streaming: true } }));
  const obs = ok(await api("obs", { tok: J.R })).find((o) => o.code == a1.code);
  assert.equal(obs.streaming, true, "the room sees the phone streaming");
  // two observers at the same polling unit disagree; the others agree or stand alone
  ok(await api("observer/tally", { tok: J.t.a1, body: { party: "APC", v: 100 } }));
  ok(await api("observer/tally", { tok: J.t.a1, body: { party: "PDP", v: 40 } }));
  ok(await api("observer/tally", { tok: J.t.a2, body: { party: "APC", v: 90 } }));
  ok(await api("observer/tally", { tok: J.t.a2, body: { party: "PDP", v: 40 } }));
  ok(await api("observer/tally", { tok: J.t.b1, body: { party: "APC", v: 55 } }));
  ok(await api("observer/tally", { tok: J.t.c1, body: { party: "PDP", v: 70 } }));
  ok(await api("observer/ec8a", { tok: J.t.a1, body: JPG, raw: 1, headers: { "Content-Type": "image/jpeg" } }));
  ok(await api("observer/sheet", { tok: J.t.a1, body: { reg: 600, acc: 300 } }));
  ok(await api("observer/incident", { tok: J.t.b1, body: { type: "Violence", note: "Disturbance at the gate" } }));
  assert.equal(ok(await api("incidents", { tok: J.R })).length, 1, "the room sees the incident");
  assert.equal(ok(await api("incidents", { tok: J.admin })).length, 0, "the platform admin's own centre does not");
});

test("6 · the room reviews: a dispute is flagged, settled with a note, and the collation follows", async () => {
  let col = ok(await api("collation?level=lga", { tok: J.R }));
  assert.equal(col.sum.counts.disputed, 1);
  const pus = ok(await api("pus?status=disputed", { tok: J.R }));
  assert.equal(pus.count, 1, "the dispute is listed for review");
  assert.equal(pus.items[0].obs.length, 2, "with both observers' figures");
  assert.equal((await api("pus/resolve", { tok: J.R, body: { state: "Kwara", lga: "Ilorin East", ward: "Ward A", pu: "001", final: { APC: 100, PDP: 40 } } })).s, 400, "a note is required");
  ok(await api("pus/resolve", { tok: J.R, body: { state: "Kwara", lga: "Ilorin East", ward: "Ward A", pu: "001", final: { APC: 100, PDP: 40 }, note: "Matches the EC8A photo" } }));
  col = ok(await api("collation?level=lga", { tok: J.R }));
  assert.equal(col.sum.counts.resolved, 1);
  assert.equal(col.sum.totals.APC, 155, "settled 100 + single 55");
  assert.equal(ok(await api("collation?level=state", { tok: J.C })).sum.totals.PDP, 110, "the Command Center sees the same figures");
});

test("7 · collation officers confirm or correct once, and record the physical results (Report B)", async () => {
  const wardA = ok(await api("officers/credentials", { tok: J.C })).find((o) => o.level == "ward" && o.ward == "Ward A");
  const W = ok(await api("login/officer", { body: { code: wardA.code, pass: wardA.passcode } })).token,
    units = ok(await api("officer/units", { tok: W })).units;
  assert.equal(units.length, 2, "the ward officer sees only their ward's polling units");
  const pu1 = units.find((u) => u.label.endsWith("001")), pu2 = units.find((u) => u.label.endsWith("002"));
  assert.equal(pu1.pu.det.obs.length, 2, "each observer's own figures are visible");
  ok(await api("officer/confirm", { tok: W, body: { key: pu1.key } }));
  assert.equal((await api("officer/confirm", { tok: W, body: { key: pu1.key } })).s, 409, "only once");
  assert.equal(ok(await api("officer/confirm", { tok: W, body: { key: pu2.key, fig: { APC: 57 } } })).act, "correct");
  const lga = ok(await api("officer/units", { tok: J.lgaOfficer })).units.find((u) => u.label == "Ward A");
  assert.equal(lga.fig.APC, 157, "the LGA officer collects the ward officer's corrected figure");
  ok(await api("officer/confirm", { tok: J.lgaOfficer, body: { key: lga.key } }));
  ok(await api("officer/manual", { tok: J.lgaOfficer, body: { key: lga.key, fig: { APC: 160, PDP: 40 }, boxes: 2 } }));
  assert.deepEqual(ok(await api("officer/units", { tok: J.lgaOfficer })).units.find((u) => u.label == "Ward A").diff, ["APC"], "Report B differs from Report A");
  assert.equal(ok(await api("officer/units", { tok: J.stateOfficer })).units.length, 1, "the state officer sees the LGA");
  assert.equal((await api("obs", { tok: W })).s, 403, "an officer cannot use dashboard APIs");
});

test("8 · messages, a shared live view, and live-video tokens", async () => {
  ok(await api("messages", { tok: J.R, body: { to: "obs:" + J.codes.a1, text: "Please keep the sheet in frame" } }));
  assert.ok(ok(await api("messages", { tok: J.t.a1 })).some((m) => /sheet in frame/.test(m.text)), "the observer receives it");
  const sh = ok(await api("shares", { tok: J.R, body: { label: "Party HQ", codes: [J.codes.a1], talkback: false } }));
  const V = ok(await api("share/open", { body: { token: sh.token, pass: sh.passcode } })).token;
  assert.ok(ok(await api("share/state", { tok: V })), "the viewer sees the shared view");
  assert.equal((await api("obs", { tok: V })).s, 401, "the viewer cannot use the dashboard APIs");
  const live = ok(await api("obs/" + J.codes.c1 + "/live", { tok: J.R, body: { on: true } }));
  assert.ok(live, "live video can be requested from a phone");
  const tok = ok(await api("livekit/token", { tok: J.R, body: { code: J.codes.a1 } }));
  assert.ok(tok.token && tok.url, "the room can watch the observer");
  assert.equal((await api("livekit/token", { tok: J.admin, body: { code: J.codes.a1 } })).s >= 403, true, "another centre cannot");
  assert.equal((await api("livekit/token", { tok: J.t.a1, body: {} })).s, 200, "the observer can publish to their own room");
});

test("9 · mistakes are deleted (but never results), the vault and archive work, and a backup can be made", async () => {
  assert.equal((await api("pitch/stats", { tok: J.C })).s, 403, "a client cannot see marketing stats");
  const dup = ok(await api("rooms", { tok: J.C, body: { name: "Ilorin East again", kind: "lga", scope: "Ilorin East" } }));
  ok(await api("rooms/" + dup.id + "/remove", { tok: J.C, body: {} }));
  assert.equal((await api("rooms/" + J.room.id + "/remove", { tok: J.C, body: {} })).s, 409, "a room holding results cannot be removed by the client");
  assert.equal(ok(await api("obs/delete", { tok: J.R, body: { codes: [J.codes.a1] } })).deleted, 0, "an observer with results is protected");
  ok(await api("admin/obs/" + J.codes.c1 + "/delete", { tok: J.admin, body: { confirm: J.codes.c1 } }));
  assert.ok(ok(await api("admin/vault", { tok: J.admin })).some((v) => v.name.includes("observer_" + J.codes.c1)), "a copy is in the vault");
  const rv = ok(await api("admin/review?room=" + J.room.id, { tok: J.admin }));
  assert.ok(rv, "the administrator can review a room");
  ok(await api("tenants/" + J.cc.id + "/archive", { tok: J.admin, body: { on: true } }));
  assert.equal((await api("login/command", { body: { user: J.cc.operator, pass: "client-new-pass-1" } })).s >= 400, true, "an archived centre cannot sign in");
  ok(await api("tenants/" + J.cc.id + "/archive", { tok: J.admin, body: { on: false } })); // restored, still switched off until enabled
  ok(await api("tenants/" + J.cc.id + "/toggle", { tok: J.admin, body: {} })); // switch it back on
  assert.ok(ok(await api("me", { tok: J.C })), "the client is back in");
  ok(await api("backups", { tok: J.admin, body: {} }));
  assert.ok(ok(await api("pitch/stats", { tok: J.admin })), "marketing stats are admin-only and available");
});

test("10 · sweep: every read-only endpoint, as every role, never fails with a server error", async () => {
  const src = fs.readdirSync(path.join(__dirname, "..", "src", "routes")).map((f) => fs.readFileSync(path.join(__dirname, "..", "src", "routes", f), "utf8")).join("\n");
  const paths = [...new Set([...src.matchAll(/app\.get\(\s*"(\/api\/[^":]*)"/g)].map((m) => m[1]))].filter((p) => !/health|livekit|download|\/ws$|radio\/gateway|stream/.test(p));
  assert.ok(paths.length > 30, "found " + paths.length + " read-only endpoints");
  const wardA = ok(await api("officers/credentials", { tok: J.C })).find((o) => o.level == "ward");
  const W = ok(await api("login/officer", { body: { code: wardA.code, pass: wardA.passcode } })).token;
  const roles = { admin: J.admin, client: J.C, room: J.R, observer: J.t.a1, officer: W, stateOfficer: J.stateOfficer, nobody: undefined };
  const bad = [];
  for (const [role, tok] of Object.entries(roles))
    for (const p of paths) {
      const r = await api(p.replace(/^\/api\//, ""), { tok });
      if (r.s >= 500) bad.push(role + " " + p + " -> " + r.s);
    }
  assert.deepEqual(bad, [], "server errors: " + bad.join("; "));
});
