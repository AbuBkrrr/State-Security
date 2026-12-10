// Where a Situation Room keeps its recordings: a folder on the server / a mounted drive, or any S3-compatible cloud bucket
// (AWS S3, Cloudflare R2, Wasabi, Backblaze B2, DigitalOcean Spaces, MinIO, Google Cloud Storage in S3 mode ...).
const crypto = require("crypto"), fs = require("fs"), path = require("path"), http = require("http"), https = require("https");
const sha = (d) => crypto.createHash("sha256").update(d).digest("hex"),
  hm = (k, d) => crypto.createHmac("sha256", k).update(d).digest(),
  enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

// AWS Signature V4 (pure: the same inputs always give the same Authorization header)
function signV4({ method, host, canonUri, query = "", headers = {}, payloadHash, amz, region, keyId, secret, service = "s3" }) {
  const date = amz.slice(0, 8), h = { host, "x-amz-content-sha256": payloadHash, "x-amz-date": amz, ...headers },
    names = Object.keys(h).map((k) => k.toLowerCase()).sort(),
    lc = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v).trim()])),
    canon = [method, canonUri, query, names.map((k) => k + ":" + lc[k] + "\n").join(""), names.join(";"), payloadHash].join("\n"),
    scope = date + "/" + region + "/" + service + "/aws4_request",
    sts = ["AWS4-HMAC-SHA256", amz, scope, sha(canon)].join("\n"),
    kSign = hm(hm(hm(hm("AWS4" + secret, date), region), service), "aws4_request"),
    sig = crypto.createHmac("sha256", kSign).update(sts).digest("hex");
  return { authorization: `AWS4-HMAC-SHA256 Credential=${keyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${sig}`, signedHeaders: names.join(";"), canonical: canon };
}
const amzNow = () => new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");

// ---- S3 request. cfg: {endpoint,region,bucket,keyId,secret}. Path-style URLs (works everywhere).
function s3(cfg, method, key, body, extra = {}) {
  return new Promise((ok, no) => {
    const u = new URL(cfg.endpoint), base = u.pathname.replace(/\/+$/, ""),
      canonUri = base + "/" + [cfg.bucket, ...String(key).split("/").filter(Boolean)].map(enc).join("/"),
      buf = body == null ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(body),
      amz = amzNow(), payloadHash = sha(buf),
      sg = signV4({ method, host: u.host, canonUri, headers: {}, payloadHash, amz, region: cfg.region || "us-east-1", keyId: cfg.keyId, secret: cfg.secret });
    const lib = u.protocol == "http:" ? http : https;
    const r = lib.request(
      { method, hostname: u.hostname, port: u.port || (u.protocol == "http:" ? 80 : 443), path: canonUri,
        headers: { host: u.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amz, Authorization: sg.authorization, "content-length": buf.length, ...extra }, timeout: 120000 },
      (res) => ok(res),
    );
    r.on("timeout", () => r.destroy(new Error("The cloud storage did not answer in time")));
    r.on("error", no);
    r.end(buf);
  });
}
const drain = (res) => new Promise((ok, no) => { const c = []; res.on("data", (d) => c.push(d)); res.on("end", () => ok(Buffer.concat(c))); res.on("error", no); });
async function s3Check(res, what) {
  if (res.statusCode >= 200 && res.statusCode < 300) { res.resume(); return; }
  const t = (await drain(res)).toString().slice(0, 300), code = (t.match(/<Code>([^<]+)</) || [])[1], msg = (t.match(/<Message>([^<]+)</) || [])[1];
  throw new Error(what + " failed (" + res.statusCode + (code ? " " + code : "") + (msg ? ": " + msg : "") + ")");
}
const s3Put = async (cfg, key, buf, type) => s3Check(await s3(cfg, "PUT", key, buf, { "content-type": type || "application/octet-stream" }), "Upload");
const s3Get = (cfg, key) => s3(cfg, "GET", key, null);
const s3Del = async (cfg, key) => s3Check(await s3(cfg, "DELETE", key, null), "Delete");

// ---- local folders: only inside the allowed bases (default: <data>/recordings, and /recordings for a mounted external drive)
const bases = (DATA) => (process.env.RECORD_DIRS ? process.env.RECORD_DIRS.split(",").map((s) => s.trim()).filter(Boolean) : [path.join(DATA, "recordings"), "/recordings"]).map((b) => path.resolve(b));
const safe = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
const safeRel = (rel) => String(rel).split("/").map((p) => p.replace(/[^A-Za-z0-9._=-]/g, "_")).filter((p) => p && p != "." && p != "..").join("/");
function localDir(DATA, cfg, roomId) {
  const all = bases(DATA), base = all.find((b) => b == path.resolve(cfg.local_base || "")) || all[0];
  const dir = path.join(base, safe(cfg.local_sub) || safe(roomId));
  return { base, dir };
}
module.exports = { signV4, amzNow, s3, s3Put, s3Get, s3Del, s3Check, drain, bases, safe, safeRel, localDir };
