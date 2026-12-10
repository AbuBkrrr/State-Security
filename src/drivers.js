// Cloud destinations for recordings: Google Cloud Storage (service account), Google Drive, OneDrive and Dropbox (the room signs in
// once; only a refresh token is kept, encrypted). Each driver: put(rel,buf,type) -> key, open(key) -> readable, del(key).
const crypto = require("crypto"), { Readable } = require("stream");
const T = process.env.STORAGE_TEST_BASE;            // tests point every provider at a local stand-in
const URLS = {
  gdrive: { auth: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", api: "https://www.googleapis.com/drive/v3", upload: "https://www.googleapis.com/upload/drive/v3" },
  onedrive: { auth: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize", token: "https://login.microsoftonline.com/common/oauth2/v2.0/token", api: "https://graph.microsoft.com/v1.0" },
  dropbox: { auth: "https://www.dropbox.com/oauth2/authorize", token: "https://api.dropboxapi.com/oauth2/token", api: "https://api.dropboxapi.com", content: "https://content.dropboxapi.com" },
  gcs: { token: "https://oauth2.googleapis.com/token", api: "https://storage.googleapis.com" },
};
if (T) for (const [k, v] of Object.entries(URLS)) for (const f of Object.keys(v)) v[f] = T + "/" + k + "/" + f;
const CRED = { gdrive: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"], onedrive: ["MS_CLIENT_ID", "MS_CLIENT_SECRET"], dropbox: ["DROPBOX_APP_KEY", "DROPBOX_APP_SECRET"] };
const NAMES = { local: "Server / drive", s3: "Cloud (S3)", gcs: "Google Cloud Storage", gdrive: "Google Drive", onedrive: "OneDrive", dropbox: "Dropbox" };
const creds = (p) => (CRED[p] ? CRED[p].map((k) => process.env[k] || "") : []);
const ready = (p) => creds(p).every(Boolean);
const OAUTH = ["gdrive", "onedrive", "dropbox"];
const SCOPE = { gdrive: "https://www.googleapis.com/auth/drive.file openid email", onedrive: "Files.ReadWrite offline_access User.Read", dropbox: "" };

const enc = encodeURIComponent, encPath = (p) => p.split("/").filter(Boolean).map(enc).join("/");
const form = (o) => new URLSearchParams(o).toString();
async function jfetch(u, o = {}) {
  const r = await fetch(u, o), t = await r.text();
  let j = null; try { j = t ? JSON.parse(t) : null; } catch {}
  if (!r.ok) throw new Error(`${r.status} ${(j && (j.error_description || j.error?.message || j.error_summary || (typeof j.error == "string" && j.error))) || t.slice(0, 160) || r.statusText}`);
  return j;
}
const web = (r) => Readable.fromWeb(r.body);
async function okStream(r, what) { if (!r.ok) throw new Error(what + " returned " + r.status); return { stream: web(r) }; }

// ---- OAuth (Drive / OneDrive / Dropbox)
function authUrl(p, redirect, state) {
  const [id] = creds(p), q = { client_id: id, redirect_uri: redirect, response_type: "code", state };
  if (p == "gdrive") Object.assign(q, { scope: SCOPE.gdrive, access_type: "offline", prompt: "consent" });
  if (p == "onedrive") Object.assign(q, { scope: SCOPE.onedrive, response_mode: "query", prompt: "select_account" });
  if (p == "dropbox") Object.assign(q, { token_access_type: "offline" });
  return URLS[p].auth + "?" + form(q);
}
async function exchange(p, code, redirect) {
  const [id, secret] = creds(p);
  const j = await jfetch(URLS[p].token, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form({ grant_type: "authorization_code", code, redirect_uri: redirect, client_id: id, client_secret: secret }) });
  if (!j.refresh_token) throw new Error("The provider did not give long-lasting access. Try again and allow access.");
  let account = "";
  try {
    if (p == "gdrive" && j.id_token) account = JSON.parse(Buffer.from(j.id_token.split(".")[1], "base64url").toString()).email || "";
    if (p == "onedrive") { const m = await jfetch(URLS.onedrive.api + "/me", { headers: { Authorization: "Bearer " + j.access_token } }); account = m.userPrincipalName || m.mail || ""; }
    if (p == "dropbox") { const m = await jfetch(URLS.dropbox.api + "/2/users/get_current_account", { method: "POST", headers: { Authorization: "Bearer " + j.access_token } }); account = m.email || ""; }
  } catch {}
  return { refresh: j.refresh_token, account };
}
const tokCache = new Map();
async function accessToken(p, refresh) {
  const k = p + ":" + refresh.slice(-12), c = tokCache.get(k);
  if (c && c.exp > Date.now() + 60000) return c.tok;
  const [id, secret] = creds(p);
  const j = await jfetch(URLS[p].token, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form({ grant_type: "refresh_token", refresh_token: refresh, client_id: id, client_secret: secret }) });
  tokCache.set(k, { tok: j.access_token, exp: Date.now() + (j.expires_in || 3000) * 1000 });
  return j.access_token;
}

// ---- Google Drive
function gdrive(refresh, rid) {
  const A = URLS.gdrive, folders = new Map(), H = async (x = {}) => ({ Authorization: "Bearer " + (await accessToken("gdrive", refresh)), ...x });
  async function folder(parent, name) {
    const k = parent + "/" + name; if (folders.has(k)) return folders.get(k);
    const q = `name='${name.replace(/['\\]/g, "\\$&")}' and mimeType='application/vnd.google-apps.folder' and '${parent}' in parents and trashed=false`;
    const f = await jfetch(`${A.api}/files?q=${enc(q)}&fields=files(id)&pageSize=1`, { headers: await H() });
    let id = f.files?.[0]?.id;
    if (!id) id = (await jfetch(`${A.api}/files?fields=id`, { method: "POST", headers: await H({ "Content-Type": "application/json" }), body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", parents: [parent] }) })).id;
    folders.set(k, id); return id;
  }
  return {
    kind: "gdrive",
    async put(rel, buf, type) {
      const parts = ["My Situation Room", rid, ...rel.split("/")], name = parts.pop(); let parent = "root";
      for (const p of parts) parent = await folder(parent, p);
      const init = await fetch(`${A.upload}/files?uploadType=resumable&fields=id`, { method: "POST", headers: await H({ "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": type || "application/octet-stream", "X-Upload-Content-Length": String(buf.length) }), body: JSON.stringify({ name, parents: [parent] }) });
      if (!init.ok) throw new Error("Google Drive refused the upload (" + init.status + ")");
      const up = await jfetch(init.headers.get("location"), { method: "PUT", headers: { "Content-Type": type || "application/octet-stream" }, body: buf });
      return up.id;
    },
    async open(id) { return okStream(await fetch(`${A.api}/files/${enc(id)}?alt=media`, { headers: await H() }), "Google Drive"); },
    async del(id) { const r = await fetch(`${A.api}/files/${enc(id)}`, { method: "DELETE", headers: await H() }); if (!r.ok && r.status != 404) throw new Error("Delete failed (" + r.status + ")"); },
  };
}
// ---- OneDrive (Microsoft Graph)
function onedrive(refresh, rid) {
  const A = URLS.onedrive, H = async (x = {}) => ({ Authorization: "Bearer " + (await accessToken("onedrive", refresh)), ...x });
  return {
    kind: "onedrive",
    async put(rel, buf, type) {
      const p = encPath("My Situation Room/" + rid + "/" + rel);
      if (buf.length <= 3 * 1024 * 1024) return (await jfetch(`${A.api}/me/drive/root:/${p}:/content`, { method: "PUT", headers: await H({ "Content-Type": type || "application/octet-stream" }), body: buf })).id;
      const s = await jfetch(`${A.api}/me/drive/root:/${p}:/createUploadSession`, { method: "POST", headers: await H({ "Content-Type": "application/json" }), body: JSON.stringify({ item: { "@microsoft.graph.conflictBehavior": "rename" } }) });
      return (await jfetch(s.uploadUrl, { method: "PUT", headers: { "Content-Range": `bytes 0-${buf.length - 1}/${buf.length}`, "Content-Type": type || "application/octet-stream" }, body: buf })).id;
    },
    async open(id) { return okStream(await fetch(`${A.api}/me/drive/items/${enc(id)}/content`, { headers: await H() }), "OneDrive"); },
    async del(id) { const r = await fetch(`${A.api}/me/drive/items/${enc(id)}`, { method: "DELETE", headers: await H() }); if (!r.ok && r.status != 404) throw new Error("Delete failed (" + r.status + ")"); },
  };
}
// ---- Dropbox
function dropbox(refresh, rid) {
  const A = URLS.dropbox, H = async (x = {}) => ({ Authorization: "Bearer " + (await accessToken("dropbox", refresh)), ...x }), arg = (o) => JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4));
  return {
    kind: "dropbox",
    async put(rel, buf) {
      const j = await jfetch(`${A.content}/2/files/upload`, { method: "POST", headers: await H({ "Content-Type": "application/octet-stream", "Dropbox-API-Arg": arg({ path: "/My Situation Room/" + rid + "/" + rel, mode: "add", autorename: true, mute: true }) }), body: buf });
      return j.id;
    },
    async open(id) { return okStream(await fetch(`${A.content}/2/files/download`, { method: "POST", headers: await H({ "Dropbox-API-Arg": arg({ path: id }) }) }), "Dropbox"); },
    async del(id) { await jfetch(`${A.api}/2/files/delete_v2`, { method: "POST", headers: await H({ "Content-Type": "application/json" }), body: JSON.stringify({ path: id }) }).catch((e) => { if (!/not_found/.test(e.message)) throw e; }); },
  };
}
// ---- Google Cloud Storage with a service-account key (the JSON file Google gives out)
function parseSA(txt) {
  let j; try { j = JSON.parse(txt); } catch { throw new Error("That is not a valid service-account key file (JSON)"); }
  if (!j.client_email || !j.private_key || !/BEGIN (RSA )?PRIVATE KEY/.test(j.private_key)) throw new Error("The key file must contain client_email and private_key");
  return { client_email: j.client_email, private_key: j.private_key, token_uri: j.token_uri };
}
const gcsTok = new Map();
async function gcsToken(sa) {
  const c = gcsTok.get(sa.client_email); if (c && c.exp > Date.now() + 60000) return c.tok;
  const uri = T ? URLS.gcs.token : "https://oauth2.googleapis.com/token", now = Math.floor(Date.now() / 1000), b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b({ alg: "RS256", typ: "JWT" }) + "." + b({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/devstorage.read_write", aud: uri, iat: now, exp: now + 3600 });
  const sig = crypto.sign("RSA-SHA256", Buffer.from(head), sa.private_key).toString("base64url");
  const j = await jfetch(uri, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: head + "." + sig }) });
  gcsTok.set(sa.client_email, { tok: j.access_token, exp: Date.now() + (j.expires_in || 3000) * 1000 });
  return j.access_token;
}
function gcs(saTxt, bucket, pre) {
  const sa = parseSA(saTxt), A = URLS.gcs.api, H = async (x = {}) => ({ Authorization: "Bearer " + (await gcsToken(sa)), ...x });
  return {
    kind: "gcs",
    async put(rel, buf, type) {
      const key = pre + rel;
      await jfetch(`${A}/upload/storage/v1/b/${enc(bucket)}/o?uploadType=media&name=${enc(key)}`, { method: "POST", headers: await H({ "Content-Type": type || "application/octet-stream" }), body: buf });
      return key;
    },
    async open(key) { return okStream(await fetch(`${A}/storage/v1/b/${enc(bucket)}/o/${enc(key)}?alt=media`, { headers: await H() }), "Google Cloud Storage"); },
    async del(key) { const r = await fetch(`${A}/storage/v1/b/${enc(bucket)}/o/${enc(key)}`, { method: "DELETE", headers: await H() }); if (!r.ok && r.status != 404) throw new Error("Delete failed (" + r.status + ")"); },
  };
}
module.exports = { URLS, NAMES, OAUTH, ready, creds, authUrl, exchange, gdrive, onedrive, dropbox, gcs, parseSA };
