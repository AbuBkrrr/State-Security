// Integration tests for the security-operations product, run against a real throwaway PostgreSQL database.
//   TEST_DATABASE_URL=postgres://postgres@localhost:5432/collation_test npm test
// Covers: command/room/officer/observer identity, bulk creation, two-way talkback, BOLO watchlist,
// 1:1 ID verification, incidents, observers-only export, tenant isolation enforced in PostgreSQL (RLS),
// every page served, CORS for the mobile app, and proof the election endpoints are gone.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { Client } = require("pg");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const DB = process.env.TEST_DATABASE_URL || "postgres://postgres@localhost:5432/collation_test";
const PORT = 4080 + Math.floor(Math.random() * 8);
const BASE = "http://127.0.0.1:" + PORT;
let srv, S = {};

async function api(p, { tok, body, method, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (tok) h.Authorization = "Bearer " + tok;
  if (body && !raw) h["Content-Type"] = "application/json";
  const r = await fetch(BASE + "/api/" + p, { method: method || (body ? "POST" : "GET"), headers: h, body: raw ? body : body && JSON.stringify(body) });
  const ct = r.headers.get("content-type") || "";
  return { s: r.status, j: ct.includes("json") ? await r.json() : await r.text() };
}
const ok = (r) => (assert.ok(r.s < 300, JSON.stringify(r)), r.j);
const dev = (n) => "device-" + n + "-0123456789abcdef";

before(async () => {
  const u = new URL(DB), name = u.pathname.slice(1), adm = new URL(DB);
  adm.pathname = "/postgres";
  const c = new Client({ connectionString: adm.href });
  await c.connect();
  await c.query(`drop database if exists "${name}" with (force)`);
  await c.query(`create database "${name}"`);
  await c.end();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "sec-"));
  srv = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, DATABASE_URL: DB, PORT, COMMAND_PASSCODE: "adminpass1", JWT_SECRET: "test-secret", DATA_DIR: data, SEED_LOCATIONS: "0", BACKUP_MINS: "0", REQUIRE_OFFICERS: "0", NO_STORAGE_TIMER: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  srv.stdout.on("data", (d) => (log += d));
  srv.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(BASE + "/api/health")).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start:\n" + log);
});
after(() => srv && srv.kill());

test("setup: two Command Centers, rooms, observers (codes use -P, not the old -PU)", async () => {
  S.A = ok(await api("login/command", { body: { user: "admin", pass: "adminpass1" } })).token;
  assert.ok(S.A);
  // the public config no longer carries the election 'parties' list
  assert.equal(ok(await api("config", { tok: S.A })).parties, undefined);
  ok(await api("tenants", { tok: S.A, body: { name: "Kaduna", operator: "kdop", pass: "kadunapass1" } }));
  S.B = ok(await api("login/command", { body: { user: "kdop", pass: "kadunapass1" } })).token;
  const mk = async (tok, name, state) => {
    const r = ok(await api("rooms", { tok, body: { name, state } }));
    ok(await api("rooms/" + r.id + "/status", { tok, body: { status: "active" } }));
    return { id: r.id, tok: ok(await api("login/room", { body: { id: r.id, pass: r.passcode } })).token };
  };
  S.RA = await mk(S.A, "Kano Central", "Kano");
  S.RB = await mk(S.B, "Kaduna Central", "Kaduna");
  const gen = async (r, state, lga) => ok(await api("room/obs", { tok: r.tok, body: { state, lga, ward: "Gwammaja", pu: "001" } })).code;
  S.o1 = await gen(S.RA, "Kano", "Dala");
  S.o4 = await gen(S.RB, "Kaduna", "Zaria");
  assert.match(S.o1, /^OBS-\d{4}-P001-KN$/);
  assert.match(S.o4, /^OBS-\d{4}-P001-KD$/);
  assert.match(S.RB.id, /^SR-KD-/);
});

test("observer device lock + PIN, and /api/me never leaks the PIN or device hash", async () => {
  assert.equal((await api("login/observer", { body: { code: S.o1 } })).s, 400);
  S.t1 = ok(await api("login/observer", { body: { code: S.o1, device: dev(1), pin: "4321" } })).token;
  assert.equal((await api("login/observer", { body: { code: S.o1, device: dev(2), pin: "4321" } })).s, 403, "second phone refused");
  assert.equal((await api("login/observer", { body: { code: S.o1, device: dev(1), pin: "9999" } })).s, 401, "wrong PIN refused");
  const me = ok(await api("me", { tok: S.t1 }));
  assert.equal(me.obs.pin_hash, undefined);
  assert.equal(me.obs.device_hash, undefined);
});

test("bulk creation of observers for a list of posts", async () => {
  const c = new Client({ connectionString: DB });
  await c.connect();
  await c.query("insert into locations(state,lga,ward,pu,reg,name) values ('Kano','Dala','Gwammaja','002',500,'PS 2'),('Kano','Dala','Gwammaja','003',500,'PS 3')");
  await c.end();
  const r = ok(await api("room/obs/bulk", { tok: S.RA.tok, body: { per: 2, units: [{ lga: "Dala", ward: "Gwammaja", pu: "002" }, { lga: "Dala", ward: "Gwammaja", pu: "003" }] } }));
  assert.equal(r.created.length, 4, "2 per post × 2 posts");
  assert.ok(r.created.every((x) => /^OBS-\d{4}-P00[23]-KN$/.test(x.code)));
});

test("officers: create / login / list carry no election collation fields", async () => {
  const off = ok(await api("officers", { tok: S.A, body: { level: "ward", name: "Insp. Musa", state: "Kano", lga: "Dala", ward: "Gwammaja" } }));
  assert.match(off.code, /^CO1-/);
  S.off = ok(await api("login/officer", { body: { code: off.code, pass: off.passcode } }));
  assert.equal(S.off.officer.level, "ward");
  const list = ok(await api("officers", { tok: S.A }));
  assert.equal(list[0].confirmed, undefined, "no 'confirmed figures' count");
  assert.equal(list[0].manual, undefined, "no 'manual result' count");
});

test("two-way talkback between the Situation Room and an officer's phone", async () => {
  ok(await api("messages", { tok: S.RA.tok, body: { to: "obs:" + S.o1, text: "radio check" } }));
  const inbox = ok(await api("messages", { tok: S.t1 }));
  const m = inbox.find((x) => x.text == "radio check");
  assert.ok(m, "command → officer delivered");
  ok(await api("messages/" + m.id + "/ack", { tok: S.t1, body: {} }));
  ok(await api("messages", { tok: S.t1, body: { text: "copy, all clear" } }));
  assert.ok(ok(await api("messages", { tok: S.RA.tok })).some((x) => x.text == "copy, all clear"), "officer → room delivered");
});

test("watchlist / BOLO: entry, manual human-in-the-loop search, sighting; and 1:1 ID verification", async () => {
  const w = ok(await api("watchlist", { tok: S.A, body: { kind: "person", name: "Wanted Person", reason: "armed robbery", danger: "high" } }));
  assert.ok(w.id);
  const found = ok(await api("watchlist/search?q=wanted", { tok: S.A }));
  assert.ok((found.matches || []).some((x) => x.id == w.id), "BOLO search finds the entry");
  ok(await api("watchlist/" + w.id + "/hit", { tok: S.A, body: { note: "seen at checkpoint", lat: 12, lng: 8.5 } }));
  // 1:1 identity verification (confirm a person against their OWN claimed ID) — not 1:N biometric search
  const idc = ok(await api("idcheck", { tok: S.A, body: { subject_name: "John Doe", doc_type: "National ID", result: "confirmed" } }));
  assert.ok(idc.id || idc.ok);
});

test("incident reporting from the field reaches the Situation Room", async () => {
  ok(await api("observer/incident", { tok: S.t1, body: { note: "disturbance", lat: 12, lng: 8.5 } }));
  assert.ok(ok(await api("incidents", { tok: S.RA.tok })).length >= 1);
});

test("export is observers + incidents only — no party / tally columns", async () => {
  const csv = await (await fetch(BASE + "/api/export/csv?room=" + S.RA.id, { headers: { Authorization: "Bearer " + S.A } })).text();
  assert.match(csv.split("\n")[0], /code/);
  assert.doesNotMatch(csv, /APC|PDP|party|tally/i);
  const j = JSON.parse(await (await fetch(BASE + "/api/export/json", { headers: { Authorization: "Bearer " + S.A } })).text());
  assert.ok(Array.isArray(j.observers));
  assert.equal(j.tallies, undefined);
});

test("isolation between Command Centers (API)", async () => {
  assert.deepEqual(ok(await api("obs", { tok: S.B })).map((o) => o.code), [S.o4]);
  assert.equal((await api("obs/" + S.o1 + "/toggle", { tok: S.B, body: {} })).s, 404);
  assert.equal(ok(await api("incidents", { tok: S.B })).length, 0);
  // A is the Main Command Center: its BOLO list is shared read-only with every client Command Center
  const wp = ok(await api("watchlist", { tok: S.B })).find((w) => w.name == "Wanted Person");
  assert.ok(wp && wp.shared, "a client sees the Main Command Center's BOLO, marked shared");
  assert.equal((await api("watchlist/" + wp.id + "/status", { tok: S.B, body: { status: "cleared" } })).s, 404, "but cannot change it");
  assert.equal(ok(await api("watchlist", { tok: S.A })).find((w) => w.name == "Wanted Person").status, "active");
});

test("isolation enforced inside PostgreSQL (row-level security)", async () => {
  const c = new Client({ connectionString: DB });
  await c.connect();
  const [{ tenant: tb }] = (await c.query("select tenant from rooms where id=$1", [S.RB.id])).rows;
  await c.query("begin; set local role collation_app");
  await c.query("select set_config('app.tenant',$1,true)", [tb]);
  assert.equal((await c.query("select count(*)::int n from observers")).rows[0].n, 1, "Kaduna sees only its own observer");
  assert.equal((await c.query("select count(*)::int n from rooms")).rows[0].n, 1);
  try {
    assert.equal((await c.query("select count(*)::int n from watchlist where tenant<>'CC-MAIN'")).rows[0].n, 0, "another client's BOLO list is invisible");
    assert.equal((await c.query("update watchlist set status='cleared' where tenant='CC-MAIN'")).rowCount, 0, "the shared Main Command Center list is read-only");
  } catch (e) { await c.query("rollback"); await c.end(); throw e; }
  await assert.rejects(c.query("insert into rooms(id,name,tenant) values('SR-X','x','CC-MAIN')"), /row-level security/);
  await c.query("rollback");
  await c.query("begin; set local role collation_app");
  assert.equal((await c.query("select count(*)::int n from observers")).rows[0].n, 0, "no context = nothing");
  await c.query("rollback");
  await c.end();
});

test("every page and every front-end library the pages load is actually served", async () => {
  const get = async (p) => (await fetch(BASE + p)).status;
  const pages = ["/", "/pitch", "/command/", "/room/", "/observer/", "/officer/", "/share/"];
  const seen = new Set();
  for (const p of pages) {
    const r = await fetch(BASE + p);
    assert.equal(r.status, 200, p);
    for (const m of (await r.text()).matchAll(/(?:src|href)="(\/(?:vendor|shared)\/[^"]+)"/g)) seen.add(m[1]);
  }
  ["/shared/ui.js", "/vendor/leaflet/images/marker-icon.png"].forEach((x) => seen.add(x));
  for (const uu of seen) assert.equal(await get(uu), 200, uu);
});

test("CORS: the bundled mobile app origin is allowed, a random site is not", async () => {
  const pre = await fetch(BASE + "/api/obs", { method: "OPTIONS", headers: { Origin: "https://localhost", "Access-Control-Request-Method": "GET" } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), "https://localhost");
  const evil = await fetch(BASE + "/api/health", { headers: { Origin: "https://evil.example" } });
  assert.equal(evil.headers.get("access-control-allow-origin"), null);
});

test("the election endpoints are gone", async () => {
  assert.equal((await api("observer/tally", { tok: S.t1, body: { party: "APC", v: 5 } })).s, 404);
  assert.equal((await api("collation", { tok: S.RA.tok })).s, 404);
  assert.equal((await api("officer/units", { tok: S.off.token })).s, 404);
  assert.equal((await api("pus", { tok: S.RA.tok })).s, 404);
});
