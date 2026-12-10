// Citizen incident reporting: public submit -> routed to the command covering the state,
// visible and manageable only by that command (tenant isolation).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { Client } = require("pg");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const DB = process.env.TEST_DATABASE_URL || "postgres://postgres@localhost:5432/collation_test";
const PORT = 3970 + Math.floor(Math.random() * 8);
const BASE = "http://127.0.0.1:" + PORT;
let srv, S = {};

async function api(p, { tok, body, method } = {}) {
  const h = {};
  if (tok) h.Authorization = "Bearer " + tok;
  if (body) h["Content-Type"] = "application/json";
  const r = await fetch(BASE + "/api/" + p, { method: method || (body ? "POST" : "GET"), headers: h, body: body && JSON.stringify(body) });
  const ct = r.headers.get("content-type") || "";
  return { s: r.status, j: ct.includes("json") ? await r.json() : await r.text() };
}
const ok = (r) => (assert.ok(r.s < 300, JSON.stringify(r)), r.j);

const setReq = async (v) => {
  const c = new Client({ connectionString: DB });
  await c.connect();
  await c.query("insert into settings values('require_officers',$1) on conflict(k) do update set v=$1", [v]);
  await c.end();
};

before(async () => {
  const u = new URL(DB), name = u.pathname.slice(1), adm = new URL(DB);
  adm.pathname = "/postgres";
  const c = new Client({ connectionString: adm.href });
  await c.connect();
  await c.query(`drop database if exists "${name}" with (force)`);
  await c.query(`create database "${name}"`);
  await c.end();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "mcc-cz-"));
  srv = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, DATABASE_URL: DB, PORT, COMMAND_PASSCODE: "adminpass1", JWT_SECRET: "test-secret", DATA_DIR: data, SEED_LOCATIONS: "0", BACKUP_MINS: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  srv.stdout.on("data", (d) => (log += d));
  srv.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(BASE + "/api/health")).ok) { await setReq("0"); return; } } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start:\n" + log);
});
after(() => srv && srv.kill());

test("setup: two state-scoped commands", async () => {
  S.A = ok(await api("login/command", { body: { user: "admin", pass: "adminpass1" } })).token;
  ok(await api("tenants", { tok: S.A, body: { name: "Kano Command", operator: "kano", pass: "kanopass1", state: "Kano" } }));
  ok(await api("tenants", { tok: S.A, body: { name: "Kaduna Command", operator: "kdop", pass: "kadunapass1", state: "Kaduna" } }));
  S.kano = ok(await api("login/command", { body: { user: "kano", pass: "kanopass1" } })).token;
  S.kdop = ok(await api("login/command", { body: { user: "kdop", pass: "kadunapass1" } })).token;
});

test("public can list states", async () => {
  const j = ok(await api("citizen/states"));
  assert.ok(Array.isArray(j.states) && j.states.includes("Kano"));
});

test("public report routes to the command covering that state", async () => {
  ok(await api("citizen/report", { body: { state: "Kano", lga: "Dala", type: "Emergency", note: "Smoke near the market", phone: "+2348030000000" } }));
  const a = ok(await api("citizen/reports", { tok: S.kano }));
  const b = ok(await api("citizen/reports", { tok: S.kdop }));
  assert.equal(a.length, 1, "Kano command sees the report");
  assert.equal(a[0].type, "Emergency");
  assert.equal(a[0].status, "new");
  assert.equal(b.length, 0, "Kaduna command does not see a Kano report");
});

test("validation: bad state and empty note are rejected", async () => {
  assert.equal((await api("citizen/report", { body: { state: "Atlantis", note: "x" } })).s, 400);
  assert.equal((await api("citizen/report", { body: { state: "Kano", note: "  " } })).s, 400);
});

test("command advances status; other command cannot touch it", async () => {
  const a = ok(await api("citizen/reports", { tok: S.kano }));
  const id = a[0].id;
  ok(await api("citizen/reports/" + id + "/status", { tok: S.kano, body: { status: "dispatched" } }));
  assert.equal(ok(await api("citizen/reports", { tok: S.kano }))[0].status, "dispatched");
  assert.equal((await api("citizen/reports/" + id + "/status", { tok: S.kano, body: { status: "bogus" } })).s, 400);
  // the other command updating a report it cannot see changes nothing it owns
  ok(await api("citizen/reports/" + id + "/status", { tok: S.kdop, body: { status: "closed" } }));
  assert.equal(ok(await api("citizen/reports", { tok: S.kano }))[0].status, "dispatched", "cross-tenant update blocked by RLS");
});

test("BOLO: add, manual search, tenant isolation", async () => {
  ok(await api("watchlist", { tok: S.kano, body: { kind: "person", name: "John Doe", alias: "JD", reason: "Armed robbery", danger: "high" } }));
  ok(await api("watchlist", { tok: S.kano, body: { kind: "vehicle", plate: "ABC123XY", descr: "Black SUV", danger: "medium" } }));
  assert.equal((await api("watchlist", { tok: S.kano, body: { kind: "person" } })).s, 400, "person needs a name");
  const l = ok(await api("watchlist", { tok: S.kano }));
  assert.equal(l.length, 2);
  // manual look-up
  const byName = ok(await api("watchlist/search?q=john", { tok: S.kano }));
  assert.equal(byName.matches.length, 1);
  assert.equal(byName.matches[0].name, "John Doe");
  const byPlate = ok(await api("watchlist/search?q=abc123", { tok: S.kano }));
  assert.equal(byPlate.matches.length, 1, "plate match is case-insensitive");
  assert.equal(ok(await api("watchlist/search?q=zzzzz", { tok: S.kano })).matches.length, 0);
  // the other command sees none of it
  assert.equal(ok(await api("watchlist", { tok: S.kdop })).length, 0);
  assert.equal(ok(await api("watchlist/search?q=john", { tok: S.kdop })).matches.length, 0, "BOLO is tenant-isolated");
});

test("BOLO: sighting logging + clear", async () => {
  const id = ok(await api("watchlist", { tok: S.kano })).find((w) => w.name === "John Doe").id;
  ok(await api("watchlist/" + id + "/hit", { tok: S.kano, body: { note: "Seen at the north gate", lat: 12.0, lng: 8.5 } }));
  const hits = ok(await api("watchlist/hits", { tok: S.kano }));
  assert.ok(hits.length >= 1 && hits[0].watch_id === id);
  // cross-tenant sighting on an unseen entry is refused
  assert.equal((await api("watchlist/" + id + "/hit", { tok: S.kdop, body: { note: "x" } })).s, 404);
  ok(await api("watchlist/" + id + "/status", { tok: S.kano, body: { status: "cleared" } }));
  assert.equal(ok(await api("watchlist/search?q=john", { tok: S.kano })).matches.length, 0, "cleared entries drop out of search");
});

test("ID verification: 1:1 check records outcome, mismatch is logged, tenant-isolated", async () => {
  // confirmed check, linked to a BOLO entry
  const wid = ok(await api("watchlist", { tok: S.kano, body: { kind: "person", name: "Suspect Two", danger: "high" } })).id;
  ok(await api("idcheck", { tok: S.kano, body: { subject_name: "Different Person", doc_type: "NIN", doc_ref: "12345678901", method: "Official registry / device", result: "mismatch", watch_id: wid } }));
  ok(await api("idcheck", { tok: S.kano, body: { subject_name: "Suspect Two", doc_type: "Driver's Licence", result: "confirmed", watch_id: wid } }));
  assert.equal((await api("idcheck", { tok: S.kano, body: { subject_name: "x", result: "bogus" } })).s, 400, "a valid outcome is required");
  const checks = ok(await api("idchecks", { tok: S.kano }));
  assert.ok(checks.length >= 2);
  assert.ok(checks.some((c) => c.result === "mismatch"), "mismatch is recorded");
  // the other command sees none of it
  assert.equal(ok(await api("idchecks", { tok: S.kdop })).length, 0, "ID checks are tenant-isolated");
});
