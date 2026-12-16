// Database backups: new files are named after State Security, older "collation_" files from before the
// rename can still be listed and downloaded, and nothing outside the backup naming rule can be fetched.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { Client } = require("pg");
const path = require("node:path"), fs = require("node:fs"), os = require("node:os");
const DB = (() => {
  const b = process.env.BACKUPS_DATABASE_URL || process.env.TEST_DATABASE_URL || "postgres://postgres@localhost:5432/collation";
  const u = new URL(b); u.pathname = "/" + u.pathname.slice(1).replace(/_bk$/, "") + "_bk"; return u.href;
})();
const PORT = 3980 + Math.floor(Math.random() * 8), BASE = "http://127.0.0.1:" + PORT;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "bk-")), OLD = "collation_2026-01-01T00-00-00.dump";
let srv, A;
const api = async (p, { tok, body, post } = {}) => {
  const r = await fetch(BASE + "/api/" + p, {
    method: body || post ? "POST" : "GET",
    headers: { ...(tok ? { Authorization: "Bearer " + tok } : {}), "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  return { s: r.status, j: (r.headers.get("content-type") || "").includes("json") ? await r.json() : null };
};

before(async () => {
  const u = new URL(DB), adm = new URL(DB); adm.pathname = "/postgres";
  const c = new Client({ connectionString: adm.href }); await c.connect();
  await c.query(`drop database if exists "${u.pathname.slice(1)}" with (force)`); await c.query(`create database "${u.pathname.slice(1)}"`); await c.end();
  fs.mkdirSync(path.join(DATA, "backups"), { recursive: true });
  fs.writeFileSync(path.join(DATA, "backups", OLD), "old");
  srv = spawn(process.execPath, ["server.js"], { cwd: path.join(__dirname, ".."), env: { ...process.env, REQUIRE_OFFICERS: "0", DATABASE_URL: DB, PORT, COMMAND_PASSCODE: "adminpass1", JWT_SECRET: "bk-test-secret-0123456789abcdef01", SEED_LOCATIONS: "0", BACKUP_MINS: "0", DATA_DIR: DATA }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/health")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 150)); }
  A = (await api("login/command", { body: { user: "admin", pass: "adminpass1" } })).j.token;
});
after(() => srv && srv.kill());

test("new backups are named statesecurity_, old collation_ ones stay downloadable", async (t) => {
  const r = await api("backups", { tok: A, post: true });
  if (r.s >= 500 && /pg_dump/.test(JSON.stringify(r.j))) return t.skip("pg_dump not installed");
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.match(r.j.name, /^statesecurity_\d{4}-\d\d-\d\dT[\d-]+\.dump$/);
  const names = (await api("backups", { tok: A })).j.files.map((f) => f.name);
  assert.ok(names.includes(r.j.name) && names.includes(OLD));
  assert.equal(names[0], r.j.name, "newest first");
  assert.equal((await api("backups/" + r.j.name, { tok: A })).s, 200);
  assert.equal((await api("backups/" + OLD, { tok: A })).s, 200);
  assert.equal((await api("backups/other_2026.dump", { tok: A })).s, 404);
  assert.equal((await api("backups/" + r.j.name)).s, 401);
});
