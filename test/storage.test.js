// Recording storage: everything an observer streams (not just 60 s), their tallies and location trail are saved to the
// place the Situation Room chose: a server folder / drive, or an S3-compatible cloud bucket.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { Client } = require("pg");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const http = require("node:http");
const { signV4 } = require("../src/storage");

const DB = process.env.TEST_DATABASE_URL || "postgres://postgres@localhost:5432/collation_test";
const PORT = 4010 + Math.floor(Math.random() * 8), BASE = "http://127.0.0.1:" + PORT;
let srv, data, fake, fakePort, S = {};
const bucket = new Map(), seen = { badSig: 0, puts: 0, fail: false };
const KEY = "AKIATESTKEY0000", SECRET = "test/secret+key/abcdefghijklmnopqrstuvwxyz";

async function api(p, { tok, body, method, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (tok) h.Authorization = "Bearer " + tok;
  if (body && !raw) h["Content-Type"] = "application/json";
  const r = await fetch(BASE + "/api/" + p, { method: method || (body ? "POST" : "GET"), headers: h, body: raw ? body : body && JSON.stringify(body) });
  const ct = r.headers.get("content-type") || "";
  return { s: r.status, j: ct.includes("json") ? await r.json() : await r.text() };
}
const ok = (r) => (assert.ok(r.s < 300, JSON.stringify(r)), r.j);

before(async () => {
  // a tiny S3 look-alike that checks every request's AWS signature
  fake = http.createServer((req, res) => {
    const c = [];
    req.on("data", (d) => c.push(d));
    req.on("end", () => {
      const body = Buffer.concat(c), a = req.headers.authorization || "", amz = req.headers["x-amz-date"];
      const exp = signV4({ method: req.method, host: req.headers.host, canonUri: req.url.split("?")[0], headers: {}, payloadHash: require("crypto").createHash("sha256").update(body).digest("hex"), amz, region: "eu-test-1", keyId: KEY, secret: SECRET });
      if (a !== exp.authorization || req.headers["x-amz-content-sha256"] !== require("crypto").createHash("sha256").update(body).digest("hex")) { seen.badSig++; res.statusCode = 403; return res.end("<Error><Code>SignatureDoesNotMatch</Code><Message>bad</Message></Error>"); }
      if (seen.fail) { res.statusCode = 503; return res.end("<Error><Code>SlowDown</Code></Error>"); }
      if (req.method == "PUT") { seen.puts++; bucket.set(req.url, body); res.statusCode = 200; return res.end(); }
      if (req.method == "GET") { if (!bucket.has(req.url)) { res.statusCode = 404; return res.end("<Error><Code>NoSuchKey</Code></Error>"); } res.statusCode = 200; return res.end(bucket.get(req.url)); }
      if (req.method == "DELETE") { bucket.delete(req.url); res.statusCode = 204; return res.end(); }
      res.statusCode = 405; res.end();
    });
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  fakePort = fake.address().port;
  const u = new URL(DB), name = u.pathname.slice(1), adm = new URL(DB);
  adm.pathname = "/postgres";
  const c = new Client({ connectionString: adm.href });
  await c.connect();
  await c.query(`drop database if exists "${name}_st" with (force)`);
  await c.query(`create database "${name}_st"`);
  await c.end();
  u.pathname = "/" + name + "_st";
  data = fs.mkdtempSync(path.join(os.tmpdir(), "mcc-st-"));
  srv = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, DATABASE_URL: u.href, PORT, COMMAND_PASSCODE: "adminpass1", JWT_SECRET: "test-secret", DATA_DIR: data, SEED_LOCATIONS: "0", BACKUP_MINS: "0", REQUIRE_OFFICERS: "0", ALLOW_PRIVATE_S3: "1", STORAGE_CYCLE_MS: "1500", RECORD_DIRS: path.join(data, "recordings") + "," + path.join(data, "usb-drive") },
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
after(() => { srv && srv.kill(); fake && fake.close(); });

test("setup: a room with two observers", async () => {
  S.A = ok(await api("login/command", { body: { user: "admin", pass: "adminpass1" } })).token;
  const r = ok(await api("rooms", { tok: S.A, body: { name: "Store Room", state: "Kano" } }));
  ok(await api("rooms/" + r.id + "/status", { tok: S.A, body: { status: "active" } }));
  S.room = r.id;
  S.R = ok(await api("login/room", { body: { id: r.id, pass: r.passcode } })).token;
  
  const gen = async () => ok(await api("room/obs", { tok: S.R, body: { state: "Kano", lga: "Dala", ward: "Gwammaja", pu: "001", reg: 300 } })).code;
  S.o1 = await gen();
  S.t1 = ok(await api("login/observer", { body: { code: S.o1, device: "device-1-0123456789abcdef", pin: "4321" } })).token;
});

test("default: video is recorded on the server disk, every piece kept", async () => {
  const rec = ok(await api("observer/rec", { tok: S.t1 }));
  assert.equal(rec.on, true); assert.equal(rec.kbps, 500);
  const up = (kind, seq, n = 4000) => fetch(BASE + "/api/clip?kind=" + kind + "&seq=" + seq + "&t=" + Date.now(), { method: "POST", headers: { Authorization: "Bearer " + S.t1, "Content-Type": "video/webm" }, body: Buffer.alloc(n, seq) });
  for (let i = 1; i <= 5; i++) assert.equal((await up("stream", i)).status, 200);     // five 30-second pieces: far more than one minute
  assert.equal((await up("incident", 6)).status, 200);
  const st = ok(await api("storage", { tok: S.R }));
  assert.equal(st.stats.clips24, 6);
  assert.equal(st.stats.bytes24, 6 * 4000);
  const dir = path.join(data, "recordings", S.room.toLowerCase(), "video", S.o1);
  const files = fs.readdirSync(dir).flatMap((d) => fs.readdirSync(path.join(dir, d)));
  assert.equal(files.length, 6);
  assert.ok(files.some((f) => /_6_incident\.webm$/.test(f)), "the flagged piece is named");
  const list = ok(await api("clips", { tok: S.R }));
  assert.equal(list.length, 6);
  const dl = await fetch(BASE + "/api/clips/" + list[0].id + "/file", { headers: { Authorization: "Bearer " + S.R } });
  assert.equal(dl.status, 200);
  assert.equal((await dl.arrayBuffer()).byteLength, 4000);
});

test("tallies and location are logged and written to files", async () => {
  const tally = (party, v) => api("observer/tally", { tok: S.t1, body: { party, v, src: "voice" } });
  ok(await tally("APC", 20)); ok(await tally("PDP", 15)); ok(await tally("APC", 30));
  ok(await api("observer/tally/edit", { tok: S.t1, body: { party: "APC", v: 45 } }));
  const hb = (lat, lng) => api("observer/heartbeat", { tok: S.t1, body: { lat, lng, acc: 8, streaming: true } });
  ok(await hb(12.0, 8.5)); ok(await hb(12.0, 8.5)); ok(await hb(12.001, 8.501)); // 2nd is the same spot, same minute: not repeated
  await new Promise((r) => setTimeout(r, 400));
  ok(await api("storage/export", { tok: S.R, body: {} }));       // the background writer may already have written some: read every file
  const root = path.join(data, "recordings", S.room.toLowerCase());
  const all = (d) => fs.readdirSync(path.join(root, d)).flatMap((x) => fs.readdirSync(path.join(root, d, x)).map((f) => path.join(root, d, x, f))).sort();
  const rows = (d) => all(d).flatMap((f) => fs.readFileSync(f, "utf8").trim().split("\n").slice(1));
  assert.equal(fs.readFileSync(all("tally")[0], "utf8").split("\n")[0], "id,ts,code,party,added,total,src");
  const tcsv = rows("tally");
  assert.equal(tcsv.length, 4);
  assert.match(tcsv[2], /,APC,30,50,voice$/);
  assert.match(tcsv[3], /,APC,0,45,edit$/);
  assert.equal(rows("location").length, 2);
  assert.equal(ok(await api("storage/export", { tok: S.R, body: {} })).tally, 0, "nothing is written twice");
});

test("a room can choose an external drive; folders outside the allowed drives are refused", async () => {
  const usb = path.join(data, "usb-drive");
  ok(await api("storage", { tok: S.R, method: "PUT", body: { kind: "local", local_base: usb, local_sub: "Ward Team 1", quality: "high", rec_video: true, rec_tally: true, rec_loc: true } }));
  const t = ok(await api("storage/test", { tok: S.R, body: {} }));
  assert.match(t.message, /Working/);
  assert.equal(ok(await api("observer/rec", { tok: S.t1 })).kbps, 1000);
  await fetch(BASE + "/api/clip?kind=stream&seq=7", { method: "POST", headers: { Authorization: "Bearer " + S.t1, "Content-Type": "video/webm" }, body: Buffer.alloc(100, 1) });
  assert.ok(fs.existsSync(path.join(usb, "ward-team-1", "video", S.o1)));
  ok(await api("storage", { tok: S.R, method: "PUT", body: { kind: "local", local_base: "/etc", local_sub: "../../x" } }));   // quietly mapped to an allowed drive
  const st = ok(await api("storage", { tok: S.R }));
  assert.ok(!st.cfg.local_base.startsWith("/etc"));
  assert.equal(st.cfg.local_sub, "x");
});

test("cloud bucket: signed uploads, test connection, secret never shown, retry when the cloud is down", async () => {
  const ep = "http://127.0.0.1:" + fakePort, cfg = { kind: "s3", s3_endpoint: ep, s3_region: "eu-test-1", s3_bucket: "election-videos", s3_prefix: "kano/2027", s3_key_id: KEY, s3_secret: SECRET, quality: "standard", rec_video: true, rec_tally: true, rec_loc: true };
  assert.equal((await api("storage", { tok: S.R, method: "PUT", body: { ...cfg, s3_secret: "" } })).s, 400, "needs the secret the first time");
  ok(await api("storage", { tok: S.R, method: "PUT", body: cfg }));
  const st = ok(await api("storage", { tok: S.R }));
  assert.equal(st.cfg.kind, "s3"); assert.equal(st.cfg.has_secret, true);
  assert.ok(!JSON.stringify(st).includes(SECRET), "the secret key is never sent back");
  const t = ok(await api("storage/test", { tok: S.R, body: {} }));
  assert.match(t.message, /Connected/);
  assert.equal(seen.badSig, 0, "every request carried a valid AWS signature");
  // a video piece goes to the bucket under <prefix>/<room>/video/<code>/…
  const r = await fetch(BASE + "/api/clip?kind=stream&seq=8&t=" + Date.now(), { method: "POST", headers: { Authorization: "Bearer " + S.t1, "Content-Type": "video/webm" }, body: Buffer.alloc(2500, 9) });
  assert.equal(r.status, 200);
  const key = [...bucket.keys()].find((k) => k.includes("/election-videos/kano/2027/" + S.room.toLowerCase() + "/video/" + S.o1 + "/"));
  assert.ok(key, "uploaded to the bucket: " + [...bucket.keys()].join(","));
  assert.equal(bucket.get(key).length, 2500);
  // it can be downloaded through the app again
  const list = ok(await api("clips", { tok: S.R })), c = list.find((x) => x.dest == "s3");
  const dl = await fetch(BASE + "/api/clips/" + c.id + "/file", { headers: { Authorization: "Bearer " + S.R } });
  assert.equal(dl.status, 200); assert.equal((await dl.arrayBuffer()).byteLength, 2500);
  // the cloud goes down: the piece is accepted and kept on the server, then goes up by itself when the cloud is back
  seen.fail = true;
  const r2 = await fetch(BASE + "/api/clip?kind=stream&seq=9&t=" + Date.now(), { method: "POST", headers: { Authorization: "Bearer " + S.t1, "Content-Type": "video/webm" }, body: Buffer.alloc(1800, 7) });
  assert.equal(r2.status, 200, "an observer is never told the upload failed because the cloud is down");
  let s2 = ok(await api("storage", { tok: S.R }));
  assert.equal(s2.stats.waiting, 1); assert.ok(s2.cfg.last_err);
  seen.fail = false;
  for (let i = 0; i < 20 && s2.stats.waiting; i++) { await new Promise((r) => setTimeout(r, 700)); s2 = ok(await api("storage", { tok: S.R })); }
  assert.equal(s2.stats.waiting, 0, "waiting piece reached the cloud");
  assert.ok([...bucket.values()].some((b) => b.length == 1800));
  // new tallies go to the bucket as CSV, too
  ok(await api("observer/tally", { tok: S.t1, body: { party: "LP", v: 12, src: "manual" } }));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(ok(await api("storage/export", { tok: S.R, body: {} })).tally, 1);
  const tk = [...bucket.keys()].find((k) => k.includes("/tally/"));
  assert.match(bucket.get(tk).toString(), /LP,12,12,manual/);
});

test("only the room itself, and only safe cloud addresses", async () => {
  assert.equal((await api("storage", { tok: S.t1 })).s, 403, "an observer cannot read storage settings");
  assert.equal((await api("storage", { tok: S.A })).s, 403);
  assert.equal((await api("storage", { tok: S.R, method: "PUT", body: { kind: "s3", s3_endpoint: "ftp://x", s3_bucket: "bucket1", s3_key_id: "k", s3_secret: "s" } })).s, 400);
});
