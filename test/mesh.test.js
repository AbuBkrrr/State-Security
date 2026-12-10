// Working without internet: actions made offline keep their real time and never count twice; updates relayed by other phones
// are sealed (neighbours cannot read or forge them) and are applied when any phone with signal uploads them.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { Client } = require("pg");
const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const DB = process.env.TEST_DATABASE_URL || "postgres://postgres@localhost:5432/collation_test";
const PORT = 4050 + Math.floor(Math.random() * 8), BASE = "http://127.0.0.1:" + PORT;
let srv, data, S = {}, ADMIN;
async function api(p, { tok, body, method } = {}) {
  const h = {}; if (tok) h.Authorization = "Bearer " + tok; if (body) h["Content-Type"] = "application/json";
  const r = await fetch(BASE + "/api/" + p, { method: method || (body ? "POST" : "GET"), headers: h, body: body && JSON.stringify(body) });
  const ct = r.headers.get("content-type") || "";
  return { s: r.status, j: ct.includes("json") ? await r.json() : await r.text() };
}
const ok = (r) => (assert.ok(r.s < 300, JSON.stringify(r)), r.j);
// what the phone does: seal an action so only the observer and the server can read it
function seal(key, code, id, op) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", Buffer.from(key, "base64"), iv); c.setAAD(Buffer.from(code + "|" + id));
  const ct = Buffer.concat([c.update(JSON.stringify(op)), c.final(), c.getAuthTag()]);
  return { c: code, id, i: iv.toString("base64"), d: ct.toString("base64") };
}
const obsRow = async (code) => (await api("obs", { tok: S.R })).j.find((o) => o.code == code);

before(async () => {
  const u = new URL(DB), name = u.pathname.slice(1), adm = new URL(DB); adm.pathname = "/postgres";
  const c = new Client({ connectionString: adm.href }); await c.connect();
  await c.query(`drop database if exists "${name}_ms" with (force)`); await c.query(`create database "${name}_ms"`); await c.end();
  u.pathname = "/" + name + "_ms"; data = fs.mkdtempSync(path.join(os.tmpdir(), "mcc-ms-"));
  srv = spawn(process.execPath, ["server.js"], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, DATABASE_URL: u.href, PORT, COMMAND_PASSCODE: "adminpass1", JWT_SECRET: "test-secret", DATA_DIR: data, SEED_LOCATIONS: "0", BACKUP_MINS: "0", REQUIRE_OFFICERS: "0", NO_STORAGE_TIMER: "1" } });
  let log = ""; srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/health")).ok) return; } catch {} await new Promise((r) => setTimeout(r, 150)); }
  throw new Error("server did not start:\n" + log);
});
after(() => srv && srv.kill());

test("setup: a room with two observers (one without signal, one with)", async () => {
  ADMIN = ok(await api("login/command", { body: { user: "admin", pass: "adminpass1" } })).token;
  const r = ok(await api("rooms", { tok: ADMIN, body: { name: "Mesh Room", state: "Kano" } }));
  ok(await api("rooms/" + r.id + "/status", { tok: ADMIN, body: { status: "active" } }));
  S.R = ok(await api("login/room", { body: { id: r.id, pass: r.passcode } })).token;
  const gen = async (pu, dev) => { const code = ok(await api("room/obs", { tok: S.R, body: { state: "Kano", lga: "Dala", ward: "Gwammaja", pu, reg: 300 } })).code; return [code, ok(await api("login/observer", { body: { code, device: dev, pin: "4321" } })).token]; };
  [S.a, S.ta] = await gen("001", "device-aaaa-0123456789abcdef"); [S.b, S.tb] = await gen("002", "device-bbbb-0123456789abcdef");
  S.ka = ok(await api("observer/mesh", { tok: S.ta })).key; assert.equal(Buffer.from(S.ka, "base64").length, 32);
  S.kb = ok(await api("observer/mesh", { tok: S.tb })).key; assert.notEqual(S.ka, S.kb, "every observer has their own key");
});

test("hold & forward: the GPS trail recorded offline arrives with its real times, once", async () => {
  const t0 = Date.now() - 40 * 60000, ops = [0, 1, 2, 3].map((i) => ({ id: "loc" + i, at: t0 + i * 600000, k: "loc", lat: 12 + i * 0.01, lng: 8.5, acc: 9 }));
  const r = ok(await api("observer/ops", { tok: S.ta, body: { ops } })); assert.equal(r.applied, 4); assert.equal(r.done.length, 4);
  assert.equal(ok(await api("observer/ops", { tok: S.ta, body: { ops } })).applied, 0, "the same points sent again are ignored");
  const o = await obsRow(S.a);
  assert.equal(o.lat, 12.03); assert.ok(Math.abs(Date.now() - new Date(o.seen) - 10 * 60000) < 60000, "'last seen' is the time of the last point, not the upload time");
  const trail = await (async () => { const c = new Client({ connectionString: new URL(DB).href.replace(/\/[^/]*$/, "/" + new URL(DB).pathname.slice(1) + "_ms") }); await c.connect(); const x = (await c.query("select ts,lat from loc_trail where code=$1 order by ts", [S.a])).rows; await c.end(); return x; })();
  assert.equal(trail.length, 4); assert.ok(Math.abs(new Date(trail[0].ts) - t0) < 1000);
});

const incOf = async (code) => ok(await api("incidents", { tok: S.R })).filter((i) => i.code == code);

test("an incident made offline keeps its real time and never counts twice", async () => {
  const at = Date.now() - 30 * 60000, body = { note: "checkpoint delay", lat: 12, lng: 8.5, op: "t1", at };
  ok(await api("observer/incident", { tok: S.tb, body }));
  assert.equal(ok(await api("observer/incident", { tok: S.tb, body })).dup, 1);
  const inc = (await incOf(S.b)).find((i) => /checkpoint delay/.test(i.note));
  assert.ok(inc, "the incident is recorded once");
  assert.ok(Math.abs(new Date(inc.ts) - at) < 2000, "it keeps the time it happened, not the upload time");
});

test("relay: B (with signal) uploads A's sealed updates; A's position and SOS appear", async () => {
  const now = Date.now(), pk = [
    seal(S.ka, S.a, "m2", { at: now - 5000, k: "loc", lat: 11.9, lng: 8.4, acc: 12 }),
    seal(S.ka, S.a, "m3", { at: now - 4000, k: "inc", lat: 11.9, lng: 8.4, note: "Officer attacked", silent: true }),
  ];
  const r = ok(await api("mesh/ingest", { tok: S.tb, body: { packets: pk } })); assert.equal(r.applied, 2); assert.deepEqual(r.done, ["m2", "m3"]);
  const o = await obsRow(S.a); assert.equal(o.lat, 11.9); assert.equal(o.via, "mesh");
  const inc = ok(await api("incidents", { tok: S.R })).find((i) => /attacked/.test(i.note)); assert.ok(inc); assert.equal(inc.type, "SILENT SOS"); assert.equal(inc.code, S.a);
  assert.equal(ok(await api("mesh/ingest", { tok: S.tb, body: { packets: pk } })).applied, 0, "a second phone uploading the same bundle changes nothing");
  ok(await api("observer/heartbeat", { tok: S.ta, body: { lat: 11.91, lng: 8.41, acc: 5 } })); assert.equal((await obsRow(S.a)).via, null, "a direct heartbeat replaces the relayed position");
});

test("relay: forged, tampered and mis-addressed packets are rejected", async () => {
  const now = Date.now(), good = seal(S.ka, S.a, "m9", { at: now, k: "inc", lat: 11.9, lng: 8.4, note: "forgery probe" });
  const before = (await incOf(S.a)).length;
  const wrongKey = seal(S.kb, S.a, "m10", { at: now, k: "inc", note: "x" });                       // sealed with B's key but claims to be A
  const moved = { ...good, id: "m11" };                                                            // valid ciphertext re-labelled
  const flipped = { ...good, id: "m12", d: Buffer.from(good.d, "base64").map((x, i) => (i == 3 ? x ^ 1 : x)).toString("base64") };
  const junk = { c: S.a, id: "m13", i: "AAAA", d: "AAAA" }, unknown = seal(S.ka, "OBS-NOPE", "m14", { at: now, k: "inc", note: "y" });
  const r = ok(await api("mesh/ingest", { tok: S.tb, body: { packets: [wrongKey, moved, flipped, junk, unknown] } })); assert.equal(r.applied, 0);
  assert.equal((await incOf(S.a)).length, before, "nothing forged was accepted");
  assert.equal((await api("mesh/ingest", { body: { packets: [good] } })).s, 401, "only an observer's phone may upload");
});

test("relay: a revoked observer's updates are dropped", async () => {
  ok(await api("obs/" + S.a + "/toggle", { tok: S.R, method: "POST", body: {} }));
  const r = ok(await api("mesh/ingest", { tok: S.tb, body: { packets: [seal(S.ka, S.a, "m20", { at: Date.now(), k: "inc", note: "after revoke" })] } }));
  assert.equal(r.applied, 0);
});
