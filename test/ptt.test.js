// Push-to-talk channel: one voice channel per Situation Room. Checks the LiveKit join token (room-scoped,
// microphone only), that nobody can join another room's or another Command Center's channel, and that an
// uploaded transmission lands in the radio log, is playable by the right people only, and is pushed live
// to the channel's members (and not to anyone else).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { Client } = require("pg");
const WebSocket = require("ws");
const path = require("node:path"), fs = require("node:fs"), os = require("node:os");
const DB = (() => {
  const b = process.env.PTT_DATABASE_URL || process.env.TEST_DATABASE_URL || "postgres://postgres@localhost:5432/collation";
  const u = new URL(b); u.pathname = "/" + u.pathname.slice(1).replace(/_ptt$/, "") + "_ptt"; return u.href;
})();
const PORT = 3960 + Math.floor(Math.random() * 8), BASE = "http://127.0.0.1:" + PORT;
let srv, S = {};
const api = async (p, { tok, body, raw, type } = {}) => {
  const r = await fetch(BASE + "/api/" + p, {
    method: body || raw ? "POST" : "GET",
    headers: { ...(tok ? { Authorization: "Bearer " + tok } : {}), "Content-Type": raw ? type || "audio/webm" : "application/json" },
    body: raw || (body && JSON.stringify(body)),
  });
  const ct = r.headers.get("content-type") || "";
  return { s: r.status, j: ct.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
const ok = (r) => (assert.ok(r.s < 300, JSON.stringify(r)), r.j);
const decode = (t) => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString());
// a socket that records what it is pushed
const sock = (tok) =>
  new Promise((res, rej) => {
    const w = new WebSocket(BASE.replace("http", "ws") + "/ws?t=" + tok), got = [];
    w.on("message", (d) => {
      const m = JSON.parse(d);
      if (m.type == "hello") (w.id = m.id), setTimeout(() => res(w), 300); // let the server note the observer's room
      got.push(m);
    });
    w.on("error", rej);
    w.got = got;
  });

before(async () => {
  const u = new URL(DB), adm = new URL(DB); adm.pathname = "/postgres";
  const c = new Client({ connectionString: adm.href }); await c.connect();
  await c.query(`drop database if exists "${u.pathname.slice(1)}" with (force)`); await c.query(`create database "${u.pathname.slice(1)}"`); await c.end();
  srv = spawn(process.execPath, ["server.js"], { cwd: path.join(__dirname, ".."), env: { ...process.env, REQUIRE_OFFICERS: "0", DATABASE_URL: DB, PORT, COMMAND_PASSCODE: "adminpass1", JWT_SECRET: "ptt-test-secret-0123456789abcdef", SEED_LOCATIONS: "0", BACKUP_MINS: "0", DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "ptt-")), LIVEKIT_URL: "wss://example.test/lk", LIVEKIT_API_KEY: "APItestkey", LIVEKIT_API_SECRET: "0123456789abcdef0123456789abcdef" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/health")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 150)); }
  S.A = ok(await api("login/command", { body: { user: "admin", pass: "adminpass1" } })).token;
  ok(await api("tenants", { tok: S.A, body: { name: "Other", operator: "oth", pass: "otherpass1" } }));
  S.B = ok(await api("login/command", { body: { user: "oth", pass: "otherpass1" } })).token;
  const mk = async (tok, st) => { const r = ok(await api("rooms", { tok, body: { name: "R " + st, state: st } })); ok(await api("rooms/" + r.id + "/status", { tok, body: { status: "active" } })); return { id: r.id, tok: ok(await api("login/room", { body: { id: r.id, pass: r.passcode } })).token }; };
  S.RA = await mk(S.A, "Kano"); S.RA2 = await mk(S.A, "Kano"); S.RB = await mk(S.B, "Kaduna");
  const obs = async (room, dev) => { const code = ok(await api("room/obs", { tok: room.tok, body: { state: "Kano", lga: "Dala", ward: "W", pu: "001" } })).code; return { code, tok: ok(await api("login/observer", { body: { code, device: dev, pin: "1234" } })).token }; };
  S.O1 = await obs(S.RA, "dev-aaaaaaaa00000001"); S.O2 = await obs(S.RA, "dev-aaaaaaaa00000002"); S.O3 = await obs(S.RA2, "dev-aaaaaaaa00000003");
});
after(() => srv && srv.kill());

test("join tokens: the room's own channel, microphone only", async () => {
  const o = ok(await api("ptt/token", { tok: S.O1.tok, body: {} }));
  assert.equal(o.live, true);
  const g = decode(o.token);
  assert.equal(g.video.room, "ptt-" + S.RA.id);
  assert.deepEqual(g.video.canPublishSources, ["microphone"], "voice only on the channel");
  assert.equal(g.video.canSubscribe, true);
  assert.match(g.name, new RegExp(S.O1.code), "speaker is named by observer code");
  // an observer cannot pick another room's channel by asking for it
  assert.equal(decode(ok(await api("ptt/token", { tok: S.O3.tok, body: { room: S.RA.id } })).token).video.room, "ptt-" + S.RA2.id);
  // the Situation Room joins its own channel
  assert.equal(decode(ok(await api("ptt/token", { tok: S.RA.tok, body: {} })).token).video.room, "ptt-" + S.RA.id);
  // Command Center: any room of its own, never another Command Center's
  assert.equal(decode(ok(await api("ptt/token", { tok: S.A, body: { room: S.RA2.id } })).token).video.room, "ptt-" + S.RA2.id);
  assert.equal((await api("ptt/token", { tok: S.A, body: {} })).s, 400);
  assert.equal((await api("ptt/token", { tok: S.B, body: { room: S.RA.id } })).s, 403);
  assert.equal((await api("ptt/token", { tok: S.A, body: { room: S.RB.id } })).s, 403);
  assert.equal((await api("ptt/token", { body: {} })).s, 401);
});

test("a transmission is logged, pushed to its channel only, and playable by the right people", async () => {
  const wO2 = await sock(S.O2.tok), wO3 = await sock(S.O3.tok), wRA = await sock(S.RA.tok), wRB = await sock(S.RB.tok), wA = await sock(S.A), wB = await sock(S.B), wO1 = await sock(S.O1.tok);
  const audio = Buffer.alloc(4000, 7);
  // not audio: refused
  assert.equal((await api("ptt/clip?dur=3", { tok: S.O1.tok, raw: Buffer.from("<html>"), type: "text/html" })).s, 415);
  const r = ok(await api("ptt/clip?dur=3&sid=" + wO1.id, { tok: S.O1.tok, raw: audio, type: "audio/webm;codecs=opus" }));
  await new Promise((res) => setTimeout(res, 400));
  const hits = (w) => w.got.filter((m) => m.type == "ptt" && m.id == r.id);
  for (const w of [wO2, wRA, wA, wO1]) assert.equal(hits(w).length, 1, "channel members are told");
  for (const w of [wO3, wRB, wB]) assert.equal(hits(w).length, 0, "other rooms / Command Centers are not");
  const m = hits(wO2)[0];
  assert.equal(m.room, S.RA.id);
  assert.equal(m.sender, wO1.id, "the speaker can recognise and skip its own transmission");
  assert.match(m.name, new RegExp(S.O1.code));
  [wO1, wO2, wO3, wRA, wRB, wA, wB].forEach((w) => w.close());

  // in the radio log of the room (and the Command Center), marked as push-to-talk
  const row = ok(await api("radio", { tok: S.RA.tok })).find((x) => x.id == r.id);
  assert.equal(row.source, "ptt");
  assert.equal(row.has_audio, true);
  assert.match(row.text, /🎙 .*\(3 s\)/);
  assert.ok(ok(await api("radio?room=" + S.RA.id, { tok: S.A })).some((x) => x.id == r.id));
  assert.ok(ok(await api("observer/radio", { tok: S.O2.tok })).log.some((x) => x.id == r.id && x.source == "ptt"));

  // playback: same room's observers, the room, its Command Center; nobody else
  assert.deepEqual(ok(await api("observer/radio/" + r.id + "/audio", { tok: S.O2.tok })), audio);
  assert.deepEqual(ok(await api("radio/" + r.id + "/audio", { tok: S.RA.tok })), audio);
  assert.deepEqual(ok(await api("radio/" + r.id + "/audio", { tok: S.A })), audio);
  assert.equal((await api("observer/radio/" + r.id + "/audio", { tok: S.O3.tok })).s, 404);
  assert.equal((await api("radio/" + r.id + "/audio", { tok: S.RA2.tok })).s, 404);
  assert.equal((await api("radio/" + r.id + "/audio", { tok: S.B })).s, 404);

  // Command Center talking on a room's channel; never on another Command Center's room
  const c = ok(await api("ptt/clip?dur=2&room=" + S.RA.id, { tok: S.A, raw: audio, type: "audio/ogg" }));
  assert.match(ok(await api("radio", { tok: S.RA.tok })).find((x) => x.id == c.id).text, /Command/);
  assert.equal((await api("ptt/clip?dur=2&room=" + S.RB.id, { tok: S.A, raw: audio, type: "audio/ogg" })).s, 403);
});
