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
