// Inter-agency integration connector.
//
// Two directions, configured per partner (a government system, another command centre, …):
//   OUT  an incident create/dispatch/resolve is enqueued (integration_outbox) and a background
//        worker POSTs it to the partner's endpoint with retry/backoff, signed with a shared HMAC
//        and/or the partner's own auth (API key / bearer). SOAP / email-SFTP / OAuth2 / mTLS are
//        recognised and stored, delivered by adapters added per partner spec.
//   IN   the partner POSTs to /api/integrations/in/:token/incident with its API key (+ optional
//        HMAC); we map their fields to an incident, insert it and push it to the dashboards.
//
// Secrets: the inbound API key is stored only as a bcrypt hash; the shared HMAC secret and the
// outbound credentials are AES-GCM-sealed (seal/unseal). Plaintext is shown to the admin ONCE.
const { q, qsys, app, auth, h, seal, unseal, crypto, E, bus, aud, bcrypt } = require("../core");

const now = () => new Date();
const rand = (n) => crypto.randomBytes(n).toString("hex");
const B64 = (s) => Buffer.from(String(s)).toString("base64url");

// This deployment's name on the wire, and the data kinds an admin can choose to share.
const SOURCE = "statesecurity";
const SHARE_KINDS = ["incidents", "tally", "video", "map"]; // "all" = every kind
// Normalise an admin-supplied scopes value to a clean array of known kinds (or ["all"]).
function cleanScopes(v) {
  let a = v;
  if (typeof a === "string") { try { a = JSON.parse(a); } catch { a = a.split(",").map((s) => s.trim()); } }
  if (!Array.isArray(a)) a = [];
  a = a.map((s) => String(s).toLowerCase().trim());
  if (a.includes("all")) return ["all"];
  const out = SHARE_KINDS.filter((k) => a.includes(k));
  return out.length ? out : ["incidents"]; // never leave a partner with nothing to share
}

// ---- our canonical incident shape on the wire (what we send, and accept) ----
function wireIncident(event, row) {
  return {
    source: SOURCE,
    kind: "incidents",
    event, // created | dispatched | resolved
    id: row.id,
    type: row.type,
    note: row.note || "",
    status: row.status || "new",
    lga: row.lga || null,
    pu: row.pu || null,
    lat: row.lat ?? null,
    lng: row.lng ?? null,
    code: row.code || null,
    room_id: row.room_id || null,
    ts: row.ts instanceof Date ? row.ts.toISOString() : row.ts || new Date().toISOString(),
  };
}

// ---- SSRF guard: never let an admin-configured endpoint reach loopback / private / metadata ----
function isPrivateIp(ip) {
  if (!ip) return true;
  const v4 = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [+v4[1], +v4[2]];
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 169 && b === 254) || // link-local + cloud metadata 169.254.169.254
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224 // multicast / reserved
    );
  }
  const l = ip.toLowerCase();
  return l === "::1" || l === "::" || l.startsWith("fe80") || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("::ffff:");
}
async function assertSafe(endpoint) {
  let u;
  try {
    u = new URL(endpoint);
  } catch {
    throw new Error("endpoint is not a valid URL");
  }
  if (u.protocol !== "https:") throw new Error("endpoint must be https");
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local"))
    throw new Error("endpoint host is not routable");
  // resolve and check every address the host maps to
  const { lookup } = require("dns").promises;
  let addrs = [];
  try {
    addrs = await lookup(host, { all: true });
  } catch {
    throw new Error("endpoint host does not resolve");
  }
  if (addrs.some((a) => isPrivateIp(a.address))) throw new Error("endpoint resolves to a private/loopback address");
  return u;
}

// ---- outbound delivery of one partner payload ----
async function deliver(partner, payloadObj) {
  const transport = partner.transport || "rest";
  if (transport !== "rest") {
    // SOAP / email_sftp recognised and stored; their adapter is added per the partner's spec.
    const e = new Error("transport '" + transport + "' adapter not installed yet");
    e.permanent = false;
    throw e;
  }
  await assertSafe(partner.endpoint);
  const body = JSON.stringify(payloadObj);
  const headers = { "content-type": "application/json", "user-agent": "statesecurity-connector/1" };

  // shared HMAC signature (always sent when a secret exists) — lets the partner verify authenticity
  const hmac = unseal(partner.hmac_enc);
  if (hmac) headers["x-signature"] = "sha256=" + crypto.createHmac("sha256", hmac).update(body).digest("hex");

  // partner's own auth
  const authCfg = JSON.parse(unseal(partner.auth_enc) || "{}");
  if (partner.auth_type === "apikey" && authCfg.key)
    headers[authCfg.header || "x-api-key"] = authCfg.key;
  else if (partner.auth_type === "bearer" && authCfg.token) headers["authorization"] = "Bearer " + authCfg.token;
  else if (partner.auth_type === "oauth2" || partner.auth_type === "mtls") {
    const e = new Error("auth '" + partner.auth_type + "' adapter not installed yet");
    e.permanent = false;
    throw e;
  }

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(partner.endpoint, { method: "POST", headers, body, signal: ctl.signal });
    const code = r.status;
    if (code >= 200 && code < 300) return code;
    const txt = (await r.text().catch(() => "")).slice(0, 300);
    const e = new Error("HTTP " + code + (txt ? " " + txt : ""));
    e.code = code;
    e.permanent = code >= 400 && code < 500 && code !== 408 && code !== 429; // 4xx (except 408/429) won't fix on retry
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ---- background worker: pick due rows, deliver, back off ----
const BACKOFF = [0, 30, 120, 600, 1800, 3600, 7200, 21600]; // seconds, by attempt
let working = false;
async function drainOutbox() {
  if (working) return;
  working = true;
  try {
    const due = await qsys(
      "select o.*, p.endpoint,p.transport,p.auth_type,p.hmac_enc,p.auth_enc,p.enabled from integration_outbox o join integration_partners p on p.id=o.partner_id where o.status='pending' and o.next_at<=now() order by o.id limit 20",
    );
    for (const row of due) {
      if (!row.enabled) {
        await qsys("update integration_outbox set status='paused',last_error='partner disabled' where id=$1", [row.id]);
        continue;
      }
      try {
        const code = await deliver(row, row.payload);
        await qsys("update integration_outbox set status='delivered',delivered_at=now(),last_code=$2,attempts=attempts+1 where id=$1", [row.id, code]);
        await qsys("update integration_partners set last_out=now() where id=$1", [row.partner_id]);
      } catch (e) {
        const attempts = (row.attempts || 0) + 1;
        const permanent = e.permanent || attempts >= BACKOFF.length;
        const next = new Date(Date.now() + (BACKOFF[Math.min(attempts, BACKOFF.length - 1)] || 21600) * 1000);
        await qsys(
          "update integration_outbox set status=$2,attempts=$3,next_at=$4,last_code=$5,last_error=$6 where id=$1",
          [row.id, permanent ? "failed" : "pending", attempts, next, e.code || null, String(e.message).slice(0, 400)],
        );
      }
    }
  } catch (e) {
    console.error("outbox worker:", e.message);
  } finally {
    working = false;
  }
}
setInterval(drainOutbox, 15000).unref();

// ---- share-scope gate -------------------------------------------------------
// Admins pick, per partner, what to share: incidents / tally / video / map / all.
// `liveScopes` is the union of kinds any enabled outbound partner currently wants,
// refreshed on partner changes and every 60 s. High-volume emitters (tally/map/…)
// check it first, so they cost nothing at all until an admin opts a partner in.
let liveScopes = new Set(["incidents"]);
async function refreshScopes() {
  try {
    const rows = await qsys(
      "select distinct jsonb_array_elements_text(scopes) k from integration_partners where enabled and direction in ('out','both')",
    );
    const s = new Set(rows.map((r) => r.k));
    if (s.has("all")) SHARE_KINDS.forEach((k) => s.add(k));
    liveScopes = s;
  } catch (e) {
    console.error("refreshScopes:", e.message);
  }
}
refreshScopes();
setInterval(refreshScopes, 60000).unref();

// Fan one payload of a given kind out to every enabled outbound partner whose
// scopes include that kind (or "all"). Tenant is derived from the room.
async function emitShare(kind, roomId, payload) {
  try {
    if (!liveScopes.has(kind) || !roomId) return;
    const [r] = await qsys("select tenant from rooms where id=$1", [roomId]);
    const tn = r && r.tenant;
    if (!tn) return;
    const partners = await qsys(
      "select id from integration_partners where tenant=$1 and enabled and direction in ('out','both') and (scopes @> $2::jsonb or scopes @> '[\"all\"]'::jsonb)",
      [tn, JSON.stringify([kind])],
    );
    if (!partners.length) return;
    for (const p of partners)
      await qsys("insert into integration_outbox(tenant,partner_id,event,payload) values($1,$2,$3,$4)", [
        tn,
        p.id,
        payload.event || kind,
        payload,
      ]);
    setImmediate(drainOutbox); // deliver promptly instead of waiting for the next tick
  } catch (e) {
    console.error("emitShare(" + kind + "):", e.message);
  }
}

// ---- hooks called from the app's routes (set on the shared bus) ----
bus.incident = (event, row) => emitShare("incidents", row && row.room_id, wireIncident(event, row));
// Generic sharer for the other kinds (tally / video / map). Callers pass a small
// payload; we stamp source/kind/ts so partners get a consistent envelope.
bus.share = (kind, roomId, payload) =>
  emitShare(kind, roomId, { source: SOURCE, kind, room_id: roomId, ...payload, ts: (payload && payload.ts) || new Date().toISOString() });

// =================== admin API (Command Center) ===================
const pub = (p) => ({
  id: p.id,
  name: p.name,
  agency: p.agency,
  direction: p.direction,
  transport: p.transport,
  auth_type: p.auth_type,
  endpoint: p.endpoint,
  field_map: p.field_map,
  scopes: p.scopes || ["incidents"],
  enabled: p.enabled,
  in_token: p.in_token,
  has_key: !!p.key_hash,
  has_hmac: !!p.hmac_enc,
  created_at: p.created_at,
  last_in: p.last_in,
  last_out: p.last_out,
});

app.get(
  "/api/integrations/partners",
  auth("cmd"),
  h(async (req, res) => {
    const rows = await q("select * from integration_partners order by id desc");
    res.json(rows.map(pub));
  }),
);

app.post(
  "/api/integrations/partners",
  auth("cmd"),
  h(async (req, res) => {
    const b = req.body || {};
    const name = String(b.name || "").trim().slice(0, 80);
    if (!name) return res.status(400).json({ error: "name is required" });
    const direction = ["in", "out", "both"].includes(b.direction) ? b.direction : "both";
    const transport = ["rest", "soap", "email_sftp"].includes(b.transport) ? b.transport : "rest";
    const auth_type = ["apikey", "bearer", "oauth2", "mtls", "ip"].includes(b.auth_type) ? b.auth_type : "apikey";
    // inbound credentials (generated here, shown once)
    const in_token = rand(12);
    const apiKey = direction !== "out" ? "sk_" + rand(24) : null;
    const hmac = rand(32);
    // outbound credentials the admin supplies (their key/token)
    const authCfg = {};
    if (b.out_key) authCfg.key = String(b.out_key);
    if (b.out_header) authCfg.header = String(b.out_header).slice(0, 60);
    if (b.out_token) authCfg.token = String(b.out_token);
    let field_map = {};
    try {
      if (b.field_map) field_map = typeof b.field_map === "string" ? JSON.parse(b.field_map) : b.field_map;
    } catch {
      return res.status(400).json({ error: "field_map must be valid JSON" });
    }
    const scopes = cleanScopes(b.scopes); // what this partner receives: incidents/tally/video/map, or all
    const [row] = await q(
      "insert into integration_partners(tenant,name,agency,direction,transport,auth_type,endpoint,field_map,scopes,in_token,key_hash,hmac_enc,auth_enc,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning *",
      [
        req.u.tn,
        name,
        String(b.agency || "").slice(0, 80) || null,
        direction,
        transport,
        auth_type,
        b.endpoint ? String(b.endpoint).slice(0, 500) : null,
        JSON.stringify(field_map),
        JSON.stringify(scopes),
        in_token,
        apiKey ? await bcrypt.hash(apiKey, 8) : null,
        seal(hmac),
        Object.keys(authCfg).length ? seal(JSON.stringify(authCfg)) : null,
        req.u.name || "admin",
      ],
    );
    aud(req.u.tn, "Added integration partner " + name);
    refreshScopes();
    // secrets returned ONCE
    res.json({
      ...pub(row),
      secrets: {
        inbound_url: apiKey ? inboundUrl(req, in_token) : null,
        api_key: apiKey,
        hmac_secret: hmac,
      },
    });
  }),
);

app.patch(
  "/api/integrations/partners/:id",
  auth("cmd"),
  h(async (req, res) => {
    const b = req.body || {};
    const [p] = await q("select * from integration_partners where id=$1", [req.params.id]);
    if (!p) return res.sendStatus(404);
    // build the update from only the fields that were supplied
    const up = {};
    if (typeof b.enabled === "boolean") up.enabled = b.enabled;
    if (b.endpoint !== undefined) up.endpoint = b.endpoint ? String(b.endpoint).slice(0, 500) : null;
    if (["in", "out", "both"].includes(b.direction)) up.direction = b.direction;
    if (["rest", "soap", "email_sftp"].includes(b.transport)) up.transport = b.transport;
    if (["apikey", "bearer", "oauth2", "mtls", "ip"].includes(b.auth_type)) up.auth_type = b.auth_type;
    if (b.agency !== undefined) up.agency = String(b.agency || "").slice(0, 80) || null;
    if (b.scopes !== undefined) up.scopes = JSON.stringify(cleanScopes(b.scopes));
    if (b.field_map !== undefined) {
      try {
        up.field_map = JSON.stringify(typeof b.field_map === "string" ? JSON.parse(b.field_map) : b.field_map || {});
      } catch {
        return res.status(400).json({ error: "field_map must be valid JSON" });
      }
    }
    if (b.out_key !== undefined || b.out_token !== undefined || b.out_header !== undefined) {
      const cur = JSON.parse(unseal(p.auth_enc) || "{}");
      if (b.out_key !== undefined) cur.key = b.out_key ? String(b.out_key) : undefined;
      if (b.out_token !== undefined) cur.token = b.out_token ? String(b.out_token) : undefined;
      if (b.out_header !== undefined) cur.header = b.out_header ? String(b.out_header).slice(0, 60) : undefined;
      Object.keys(cur).forEach((k) => cur[k] === undefined && delete cur[k]);
      up.auth_enc = Object.keys(cur).length ? seal(JSON.stringify(cur)) : null;
    }
    const keys = Object.keys(up);
    if (!keys.length) return res.json(pub(p));
    const [row] = await q(
      "update integration_partners set " + keys.map((k, i) => k + "=$" + (i + 2)).join(",") + " where id=$1 returning *",
      [p.id, ...keys.map((k) => up[k])],
    );
    aud(req.u.tn, "Updated integration partner " + row.name);
    refreshScopes();
    res.json(pub(row));
  }),
);

app.post(
  "/api/integrations/partners/:id/rotate",
  auth("cmd"),
  h(async (req, res) => {
    const [p] = await q("select * from integration_partners where id=$1", [req.params.id]);
    if (!p) return res.sendStatus(404);
    const apiKey = p.direction !== "out" ? "sk_" + rand(24) : null;
    const hmac = rand(32);
    await q("update integration_partners set key_hash=$2,hmac_enc=$3 where id=$1", [
      p.id,
      apiKey ? await bcrypt.hash(apiKey, 8) : null,
      seal(hmac),
    ]);
    aud(req.u.tn, "Rotated keys for integration partner " + p.name);
    res.json({ inbound_url: apiKey ? inboundUrl(req, p.in_token) : null, api_key: apiKey, hmac_secret: hmac });
  }),
);

app.delete(
  "/api/integrations/partners/:id",
  auth("cmd"),
  h(async (req, res) => {
    const [p] = await q("delete from integration_partners where id=$1 returning name", [req.params.id]);
    if (p) aud(req.u.tn, "Removed integration partner " + p.name);
    refreshScopes();
    res.json({ ok: 1 });
  }),
);

app.get(
  "/api/integrations/partners/:id/deliveries",
  auth("cmd"),
  h(async (req, res) => {
    const [p] = await q("select id from integration_partners where id=$1", [req.params.id]);
    if (!p) return res.sendStatus(404);
    const out = await q(
      "select id,event,status,attempts,last_code,last_error,created_at,delivered_at,next_at from integration_outbox where partner_id=$1 order by id desc limit 50",
      [p.id],
    );
    const inb = await q(
      "select id,ext_id,incident_id,ok,note,ts from integration_inbox where partner_id=$1 order by id desc limit 50",
      [p.id],
    );
    res.json({ outbound: out, inbound: inb });
  }),
);

// fire a signed test payload at the partner's endpoint right now (does not create an incident)
app.post(
  "/api/integrations/partners/:id/test",
  auth("cmd"),
  h(async (req, res) => {
    const [p] = await q("select * from integration_partners where id=$1", [req.params.id]);
    if (!p) return res.sendStatus(404);
    if (p.direction === "in") return res.status(400).json({ error: "this partner is inbound-only" });
    if (!p.endpoint) return res.status(400).json({ error: "no endpoint configured" });
    try {
      const code = await deliver(
        p,
        wireIncident("test", { id: 0, type: "Connectivity test", status: "new", room_id: null, ts: new Date() }),
      );
      res.json({ ok: 1, code });
    } catch (e) {
      res.status(502).json({ error: e.message, code: e.code || null });
    }
  }),
);

// a ready-to-share spec document (what we send, what we accept, how to authenticate)
app.get(
  "/api/integrations/partners/:id/spec",
  auth("cmd"),
  h(async (req, res) => {
    const [p] = await q("select * from integration_partners where id=$1", [req.params.id]);
    if (!p) return res.sendStatus(404);
    res.json({
      partner: p.name,
      direction: p.direction,
      shares: p.scopes || ["incidents"], // the data kinds this partner receives outbound
      inbound: p.direction === "out" ? null : {
        url: inboundUrl(req, p.in_token),
        method: "POST",
        auth: "Header 'X-Api-Key: <the key issued to you>'. Optional HMAC: header 'X-Signature: sha256=<hex>' over the raw body using the shared secret.",
        body_example: {
          type: "Incident Report",
          note: "free text",
          lga: "Dala",
          pu: "012",
          lat: 12.01,
          lng: 8.52,
          ext_id: "your-own-id-for-dedupe",
        },
        field_map: p.field_map,
      },
      outbound: p.direction === "in" ? null : {
        we_POST_to: p.endpoint || "<your endpoint>",
        auth: "We send 'X-Signature: sha256=<hex>' (HMAC of the body with the shared secret)" +
          (p.auth_type === "apikey" ? " plus your API key header." : p.auth_type === "bearer" ? " plus a Bearer token." : "."),
        payload_example: wireIncident("created", {
          id: 123, type: "Incident Report", note: "…", status: "new", lga: "Dala", pu: "012", lat: 12.01, lng: 8.52, code: "OBS-ABCD", room_id: "SR-KN-AB3", ts: new Date(),
        }),
      },
    });
  }),
);

function inboundUrl(req, token) {
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  return "https://" + host + "/api/integrations/in/" + token + "/incident";
}

// =================== inbound ingest (partner -> us) ===================
app.post(
  "/api/integrations/in/:token/incident",
  express0(),
  h(async (req, res) => {
    const [p] = await qsys("select * from integration_partners where in_token=$1", [req.params.token]);
    if (!p || !p.enabled || p.direction === "out") return res.status(404).json({ error: "unknown integration" });
    // API key
    const key = req.headers["x-api-key"] || "";
    if (!p.key_hash || !(await bcrypt.compare(String(key), p.key_hash)))
      return res.status(401).json({ error: "bad api key" });
    // optional HMAC over the raw body
    const sig = req.headers["x-signature"];
    const hmac = unseal(p.hmac_enc);
    if (sig && hmac) {
      const want = "sha256=" + crypto.createHmac("sha256", hmac).update(req.rawBody || "").digest("hex");
      if (!timingEq(sig, want)) return res.status(401).json({ error: "bad signature" });
    }
    const b = req.body || {};
    // map their fields -> ours. field_map is { ourCol: "theirKey" }; else accept native names.
    const fm = p.field_map || {};
    const get = (col) => (fm[col] ? b[fm[col]] : b[col]);
    const room = await qsys(
      "select id,lga from rooms where tenant=$1 and status='active' order by (id=$2) desc limit 1",
      [p.tenant, String(get("room_id") || "")],
    );
    if (!room.length) return res.status(409).json({ error: "no active room to attach the incident to" });
    const rid = room[0].id;
    const extId = get("ext_id") != null ? String(get("ext_id")).slice(0, 120) : null;
    if (extId) {
      const [dup] = await qsys("select incident_id from integration_inbox where partner_id=$1 and ext_id=$2 and ok", [p.id, extId]);
      if (dup) return res.json({ ok: 1, incident_id: dup.incident_id, dedupe: 1 });
    }
    const [inc] = await qsys(
      "insert into incidents(code,room_id,lga,pu,lat,lng,type,note,ts) values($1,$2,$3,$4,$5,$6,$7,$8,now()) returning *",
      [
        "EXT:" + p.name.slice(0, 20),
        rid,
        get("lga") || room[0].lga || null,
        get("pu") != null ? String(get("pu")).slice(0, 40) : null,
        num(get("lat")),
        num(get("lng")),
        String(get("type") || "Incident Report").slice(0, 60),
        String(get("note") || "").slice(0, 500),
      ],
    );
    await qsys("insert into integration_inbox(tenant,partner_id,ext_id,incident_id,ok,note) values($1,$2,$3,$4,true,$5)", [
      p.tenant,
      p.id,
      extId,
      inc.id,
      "accepted",
    ]);
    await qsys("update integration_partners set last_in=now() where id=$1", [p.id]);
    bus.notify(p.tenant); // light up the dashboards
    bus.dirty();
    res.json({ ok: 1, incident_id: inc.id });
  }),
);

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function timingEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
// a JSON body parser for THIS route that also keeps the raw bytes (needed for HMAC verification)
function express0() {
  const { express } = require("../core");
  return express.json({
    limit: "256kb",
    verify: (req, _res, buf) => {
      req.rawBody = buf.toString("utf8");
    },
  });
}

// exported for unit tests (the HTTP routes are registered as a side effect of require)
module.exports = { isPrivateIp, assertSafe, wireIncident, cleanScopes };
