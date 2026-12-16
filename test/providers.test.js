// Recording destinations: Google Drive, OneDrive, Dropbox (sign in once) and Google Cloud Storage (service-account key),
// tested against local stand-ins for each provider.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { Client } = require("pg");
const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const http = require("node:http");

const DB = process.env.TEST_DATABASE_URL || "postgres://postgres@localhost:5432/collation_test";
const PORT = 4030 + Math.floor(Math.random() * 8), BASE = "http://127.0.0.1:" + PORT;
let srv, data, fake, fp, S = {};
const files = new Map(), folders = new Map(), seen = { refresh: 0, badAuth: 0, gcsJwt: 0, fail: false };
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const SA = JSON.stringify({ type: "service_account", client_email: "rec@proj.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
let nid = 0;

async function api(p, { tok, body, method } = {}) {
  const h = {}; if (tok) h.Authorization = "Bearer " + tok; if (body) h["Content-Type"] = "application/json";
  const r = await fetch(BASE + "/api/" + p, { method: method || (body ? "POST" : "GET"), headers: h, body: body && JSON.stringify(body), redirect: "manual" });
  const ct = r.headers.get("content-type") || "";
  return { s: r.status, loc: r.headers.get("location"), j: ct.includes("json") ? await r.json() : await r.text() };
}
const ok = (r) => (assert.ok(r.s < 300, JSON.stringify(r)), r.j);
const up = (n, seq) => fetch(BASE + "/api/clip?kind=stream&seq=" + seq + "&t=" + Date.now(), { method: "POST", headers: { Authorization: "Bearer " + S.t1, "Content-Type": "video/webm" }, body: Buffer.alloc(n, seq) });

before(async () => {
  fake = http.createServer((req, res) => {
    const c = []; req.on("data", (d) => c.push(d));
    req.on("end", async () => {
      const body = Buffer.concat(c), u = new URL(req.url, "http://x"), p = u.pathname, json = (o, s = 200) => { res.statusCode = s; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(o)); };
      const prov = p.split("/")[1], bearer = (req.headers.authorization || "").replace("Bearer ", "");
      if (p.endsWith("/token")) {
        const f = new URLSearchParams(body.toString());
        if (prov == "gcs") {
          const [h, s] = f.get("assertion").split("."), pl = JSON.parse(Buffer.from(h.split(".")[0] ? (f.get("assertion").split(".")[1]) : "", "base64url"));
          const good = crypto.verify("RSA-SHA256", Buffer.from(f.get("assertion").split(".").slice(0, 2).join(".")), publicKey, Buffer.from(f.get("assertion").split(".")[2], "base64url"));
          if (!good || pl.iss != "rec@proj.iam.gserviceaccount.com") return json({ error: "invalid_grant" }, 400);
          seen.gcsJwt++; return json({ access_token: "GCS-TOKEN", expires_in: 3600 });
        }
        if (f.get("client_id") != "cid-" + prov || f.get("client_secret") != "sec-" + prov) return json({ error: "invalid_client" }, 401);
        if (f.get("grant_type") == "authorization_code") {
          if (f.get("code") != "good-code") return json({ error: "invalid_grant" }, 400);
          return json({ access_token: "AT-first", refresh_token: "RT-" + prov, expires_in: 3600, id_token: "x." + Buffer.from(JSON.stringify({ email: "boss@gmail.com" })).toString("base64url") + ".y" });
        }
        if (f.get("refresh_token") != "RT-" + prov) return json({ error: "invalid_grant" }, 400);
        seen.refresh++; return json({ access_token: "AT-" + prov + "-" + seen.refresh, expires_in: 3600 });
      }
      if (!p.startsWith("/gdrive/up/") && !/^(AT-|GCS-TOKEN)/.test(bearer)) { seen.badAuth++; return json({ error: "unauthorized" }, 401); }
      if (seen.fail) return json({ error: "down" }, 503);
      if (prov == "onedrive" && p.endsWith("/api/me")) return json({ userPrincipalName: "boss@contoso.com" });
      if (prov == "dropbox" && p.endsWith("/get_current_account")) return json({ email: "boss@dropbox.com" });
      // ---- Google Drive
      if (prov == "gdrive") {
        if (p == "/gdrive/api/files" && req.method == "GET") { const q = u.searchParams.get("q"), name = /name='([^']*)'/.exec(q)[1], par = /'([^']+)' in parents/.exec(q)[1]; const id = folders.get(par + "/" + name); return json({ files: id ? [{ id }] : [] }); }
        if (p == "/gdrive/api/files" && req.method == "POST") { const b = JSON.parse(body), id = "F" + ++nid; folders.set(b.parents[0] + "/" + b.name, id); return json({ id }); }
        if (p == "/gdrive/upload/files") { res.statusCode = 200; res.setHeader("Location", "http://127.0.0.1:" + fp + "/gdrive/up/" + ++nid + "?n=" + encodeURIComponent(JSON.parse(body).name)); return res.end(); }
        if (p.startsWith("/gdrive/up/")) { const id = "D" + p.split("/").pop(); files.set(id, { buf: body, name: u.searchParams.get("n") }); return json({ id }); }
        const m = /^\/gdrive\/api\/files\/([^/]+)$/.exec(p);
        if (m && req.method == "GET") { const f = files.get(decodeURIComponent(m[1])); if (!f) return json({}, 404); res.end(f.buf); return; }
        if (m && req.method == "DELETE") { files.delete(decodeURIComponent(m[1])); res.statusCode = 204; return res.end(); }
      }
      if (prov == "onedrive") {
        let m = /^\/onedrive\/api\/me\/drive\/root:\/(.+):\/content$/.exec(p);
        if (m && req.method == "PUT") { const id = "O" + ++nid; files.set(id, { buf: body, name: decodeURIComponent(m[1]) }); return json({ id }); }
        m = /^\/onedrive\/api\/me\/drive\/items\/([^/]+)(\/content)?$/.exec(p);
        if (m && req.method == "GET") { const f = files.get(m[1]); if (!f) return json({}, 404); return res.end(f.buf); }
        if (m && req.method == "DELETE") { files.delete(m[1]); res.statusCode = 204; return res.end(); }
      }
      if (prov == "dropbox") {
        const arg = req.headers["dropbox-api-arg"] && JSON.parse(req.headers["dropbox-api-arg"]);
        if (p == "/dropbox/content/2/files/upload") { const id = "id:" + ++nid; files.set(id, { buf: body, name: arg.path }); return json({ id }); }
        if (p == "/dropbox/content/2/files/download") { const f = files.get(arg.path); if (!f) return json({}, 409); return res.end(f.buf); }
        if (p == "/dropbox/api/2/files/delete_v2") { files.delete(JSON.parse(body).path); return json({ metadata: {} }); }
      }
      if (prov == "gcs") {
        if (p == "/gcs/api/upload/storage/v1/b/my-bucket/o") { files.set("gcs:" + u.searchParams.get("name"), { buf: body }); return json({ name: u.searchParams.get("name") }); }
        const m = /^\/gcs\/api\/storage\/v1\/b\/my-bucket\/o\/(.+)$/.exec(p);
        if (m && req.method == "GET") { const f = files.get("gcs:" + decodeURIComponent(m[1])); if (!f) return json({}, 404); return res.end(f.buf); }
        if (m && req.method == "DELETE") { files.delete("gcs:" + decodeURIComponent(m[1])); res.statusCode = 204; return res.end(); }
      }
      json({ error: "no route " + req.method + " " + p }, 404);
    });
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r)); fp = fake.address().port;
  const u = new URL(DB), name = u.pathname.slice(1), adm = new URL(DB); adm.pathname = "/postgres";
  const c = new Client({ connectionString: adm.href }); await c.connect();
  await c.query(`drop database if exists "${name}_pv" with (force)`); await c.query(`create database "${name}_pv"`); await c.end();
  u.pathname = "/" + name + "_pv"; data = fs.mkdtempSync(path.join(os.tmpdir(), "mcc-pv-"));
  srv = spawn(process.execPath, ["server.js"], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, DATABASE_URL: u.href, PORT, COMMAND_PASSCODE: "adminpass1", JWT_SECRET: "test-secret", DATA_DIR: data, SEED_LOCATIONS: "0", BACKUP_MINS: "0", REQUIRE_OFFICERS: "0", STORAGE_CYCLE_MS: "1500",
      STORAGE_TEST_BASE: "http://127.0.0.1:" + fp, GOOGLE_CLIENT_ID: "cid-gdrive", GOOGLE_CLIENT_SECRET: "sec-gdrive", MS_CLIENT_ID: "cid-onedrive", MS_CLIENT_SECRET: "sec-onedrive", DROPBOX_APP_KEY: "cid-dropbox", DROPBOX_APP_SECRET: "sec-dropbox" } });
  srv.env = null;
  let log = ""; srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/health")).ok) return; } catch {} await new Promise((r) => setTimeout(r, 150)); }
  throw new Error("server did not start:\n" + log);
});
after(() => { srv && srv.kill(); fake && fake.close(); });

test("setup", async () => {
  S.A = ok(await api("login/command", { body: { user: "admin", pass: "adminpass1" } })).token;
  const r = ok(await api("rooms", { tok: S.A, body: { name: "Cloud Room", state: "Kano" } }));
  ok(await api("rooms/" + r.id + "/status", { tok: S.A, body: { status: "active" } }));
  S.room = r.id; S.R = ok(await api("login/room", { body: { id: r.id, pass: r.passcode } })).token;
  S.o1 = ok(await api("room/obs", { tok: S.R, body: { state: "Kano", lga: "Dala", ward: "Gwammaja", pu: "001", reg: 300 } })).code;
  S.t1 = ok(await api("login/observer", { body: { code: S.o1, device: "device-1-0123456789abcdef", pin: "4321" } })).token;
  const st = ok(await api("storage", { tok: S.R }));
  assert.deepEqual(st.providers, { gdrive: true, onedrive: true, dropbox: true });
});

let hbN = 0;
for (const [prov, nm] of [["gdrive", "Google Drive"], ["onedrive", "OneDrive"], ["dropbox", "Dropbox"]]) {
  test(nm + ": sign in, save pieces, location trail, play back, delete", async () => {
    files.clear(); ok(await api("storage", { tok: S.R, method: "PUT", body: { kind: "local" } }));
    const refused = await api("storage", { tok: S.R, method: "PUT", body: { kind: prov } });
    assert.equal(refused.s, 400, "cannot pick it before signing in");
    const s = ok(await api("storage/oauth/start", { tok: S.R, body: { provider: prov } }));
    const url = new URL(s.url);
    assert.equal(url.origin + url.pathname, "http://127.0.0.1:" + fp + "/" + prov + "/auth");
    assert.equal(url.searchParams.get("client_id"), "cid-" + prov);
    assert.match(url.searchParams.get("redirect_uri"), /\/api\/storage\/oauth\/callback$/);
    const bad = await api("storage/oauth/callback?code=good-code&state=forged");
    assert.match(bad.loc, /expired/);
    const cb = await api("storage/oauth/callback?code=good-code&state=" + encodeURIComponent(url.searchParams.get("state")));
    assert.equal(cb.s, 302); assert.equal(cb.loc, "/room/?storage=ok%3A" + prov);
    let st = ok(await api("storage", { tok: S.R }));
    assert.equal(st.cfg.kind, prov); assert.equal(st.cfg.connected, true); assert.ok(st.cfg.oauth_account);
    assert.ok(!JSON.stringify(st).includes("RT-"), "the refresh token is never sent to the browser");
    const t = ok(await api("storage/test", { tok: S.R, body: {} })); assert.match(t.message, new RegExp(nm));
    for (let i = 1; i <= 3; i++) assert.equal((await up(3000 + i, i)).status, 200);
    const names = [...files.values()].map((f) => f.name || "").filter((n) => /_stream\.webm$/.test(n));
    assert.equal(names.length, 3, "three 30-second pieces reached " + nm);
    const list = ok(await api("clips", { tok: S.R })).filter((c) => c.dest == prov);
    assert.equal(list.length, 3);
    const dl = await fetch(BASE + "/api/clips/" + list[0].id + "/file", { headers: { Authorization: "Bearer " + S.R } });
    assert.equal(dl.status, 200); assert.ok((await dl.arrayBuffer()).byteLength >= 3001);
    ok(await api("observer/heartbeat", { tok: S.t1, body: { lat: 12.1 + 0.01 * hbN++, lng: 8.6, acc: 9, streaming: true } }));
    // the heartbeat saves the trail point without waiting (it must never slow the heartbeat): give it a moment
    let w;
    for (let i = 0; i < 20; i++) { w = ok(await api("storage/export", { tok: S.R, body: {} })); if (w.location) break; await new Promise((r) => setTimeout(r, 100)); }
    assert.equal(w.location, 1);
    assert.ok([...files.values()].some((f) => /\.csv$/.test(f.name || "")), "the location file reached " + nm);
    assert.equal(seen.badAuth, 0);
  });
}
test("a cloud outage keeps pieces on the server and sends them later (Dropbox)", async () => {
  seen.fail = true; assert.equal((await up(2222, 20)).status, 200);
  assert.equal(ok(await api("storage", { tok: S.R })).stats.waiting, 1);
  seen.fail = false;
  for (let i = 0; i < 30 && ok(await api("storage", { tok: S.R })).stats.waiting; i++) await new Promise((r) => setTimeout(r, 400));
  assert.equal(ok(await api("storage", { tok: S.R })).stats.waiting, 0);
  assert.ok(ok(await api("clips", { tok: S.R })).some((c) => c.dest == "dropbox" && c.seq == 20));
});
test("a wrong sign-in code is reported kindly and changes nothing", async () => {
  const s = ok(await api("storage/oauth/start", { tok: S.R, body: { provider: "gdrive" } }));
  const cb = await api("storage/oauth/callback?code=nope&state=" + encodeURIComponent(new URL(s.url).searchParams.get("state")));
  assert.equal(cb.s, 302); assert.ok(!cb.loc.includes("ok%3A"));
});
test("an unknown provider is refused", async () => {
  const r = await api("storage/oauth/start", { tok: S.R, body: { provider: "box" } });
  assert.equal(r.s, 400);
});
test("Google Cloud Storage: service-account key, signed token, upload, read back, key never shown", async () => {
  assert.equal((await api("storage", { tok: S.R, method: "PUT", body: { kind: "gcs", s3_bucket: "my-bucket", gcs_key: "not json" } })).s, 400);
  ok(await api("storage", { tok: S.R, method: "PUT", body: { kind: "gcs", s3_bucket: "my-bucket", s3_prefix: "kano", gcs_key: SA } }));
  const t = ok(await api("storage/test", { tok: S.R, body: {} })); assert.match(t.message, /Google Cloud Storage/);
  assert.equal((await up(5000, 31)).status, 200);
  const key = [...files.keys()].find((k) => k.startsWith("gcs:kano/" + S.room.toLowerCase() + "/video/" + S.o1));
  assert.ok(key, "piece stored under the prefix"); assert.ok(seen.gcsJwt >= 1);
  const c = ok(await api("clips", { tok: S.R })).find((x) => x.dest == "gcs");
  const dl = await fetch(BASE + "/api/clips/" + c.id + "/file", { headers: { Authorization: "Bearer " + S.R } });
  assert.equal(dl.status, 200); assert.equal((await dl.arrayBuffer()).byteLength, 5000);
  const st = JSON.stringify(ok(await api("storage", { tok: S.R })));
  assert.ok(!st.includes("PRIVATE KEY") && !st.includes("BEGIN"), "the key is never returned");
  assert.ok(st.includes("rec@proj.iam.gserviceaccount.com"));
  ok(await api("storage", { tok: S.R, method: "PUT", body: { kind: "gcs", s3_bucket: "my-bucket", quality: "low" } }));   // keeps the saved key
  assert.equal(ok(await api("storage/test", { tok: S.R, body: {} })).ok, 1);
});
test("disconnect returns to the server disk; only the room itself can change storage", async () => {
  ok(await api("storage/oauth/disconnect", { tok: S.R, body: {} }));
  const st = ok(await api("storage", { tok: S.R })); assert.equal(st.cfg.kind, "local"); assert.equal(st.cfg.connected, false);
  assert.equal((await api("storage/oauth/start", { tok: S.t1, body: { provider: "gdrive" } })).s, 403);
  assert.ok([401, 403].includes((await api("storage/oauth/start", { body: { provider: "gdrive" } })).s));
});
