# State Security — Inter-Agency Integration Schema

This document is for a partner organisation (another agency or command system) integrating with a
State Security deployment. It describes exactly what is exchanged, how to authenticate, and how
delivery/retries behave. Share this folder with the partner's engineering team.

Files:
- `openapi.yaml` — machine-readable API contract (OpenAPI 3.1).
- `incident.schema.json` — JSON Schema for the incident envelope exchanged both ways.
- this README — the human explanation.

## 1. Directions

Integration is configured **per partner** by a State Security Command Center admin. A partner can be:

| Direction | Meaning |
|---|---|
| `in`   | Partner → State Security only (partner pushes incidents to us). |
| `out`  | State Security → Partner only (we push incidents to the partner's webhook). |
| `both` | Both of the above. |

**Scopes** control what an outbound partner receives: any of `incidents`, `video`, `map`, or `all`.
Inbound currently carries incidents.

## 2. Setup & credentials

At setup, State Security issues the partner (shown once):

- **Inbound URL** — `https://<host>/api/integrations/in/<token>/incident`
- **API key** — `sk_…`, sent by the partner on every inbound call (`X-Api-Key`).
- **Shared HMAC secret** — used to sign request bodies (both directions).

For outbound, the partner provides State Security:
- their **HTTPS endpoint** (must be public HTTPS — private/loopback/metadata addresses are rejected),
- their **auth**: an API key (header name of their choice, default `X-Api-Key`) **or** a bearer token.

Keys can be rotated at any time; rotation invalidates the previous key immediately.

## 3. Incident envelope

See `incident.schema.json`. Native fields: `type` (required), `note`, `lga`, `pu`, `lat`, `lng`,
`room_id`, and — inbound only — `ext_id` (your id, used for de-duplication). Outbound messages add
`source`, `kind`, `event`, `id`, `status`, `code`, `ts`.

On this Kano deployment, `lga` values are Kano LGAs.

### Field mapping (inbound)

If the partner cannot send native names, State Security stores a `field_map` of
`{ ourField: "yourKey" }` and translates incoming payloads. Otherwise native names are accepted as-is.

## 4. Inbound — partner → State Security

```
POST https://<host>/api/integrations/in/<token>/incident
X-Api-Key: sk_...                     # required
X-Signature: sha256=<hex>             # optional, HMAC-SHA256 of the raw body with the shared secret
Content-Type: application/json

{ "type": "Armed robbery", "note": "…", "lga": "Nassarawa", "pu": "012",
  "lat": 12.01, "lng": 8.52, "ext_id": "NPF-2026-000481" }
```

Responses:
- `200 { "ok": 1, "incident_id": 1234 }` — created.
- `200 { "ok": 1, "incident_id": 1234, "dedupe": 1 }` — same `ext_id` already seen; nothing duplicated.
- `401` — bad API key or bad signature.
- `404` — unknown token / partner disabled / partner is outbound-only.
- `409` — no active Situation Room to attach to (ask the operator to activate a room).

**Idempotency:** always send `ext_id`. Safe to retry — repeats return the existing incident.

## 5. Outbound — State Security → partner (partner implements this)

State Security POSTs the incident envelope to the partner's endpoint:

```
POST <partner endpoint>
Content-Type: application/json
User-Agent: statesecurity-connector/1
X-Signature: sha256=<hex>             # always present — verify this over the RAW body
<partner auth header>                 # X-Api-Key: <key>  OR  Authorization: Bearer <token>

{ "source":"statesecurity", "kind":"incidents", "event":"created", "id":123,
  "type":"Incident Report", "note":"…", "status":"new", "lga":"Dala", "pu":"012",
  "lat":12.01, "lng":8.52, "code":"OBS-ABCD", "room_id":"SR-KN-AB3",
  "ts":"2026-12-16T10:00:00.000Z" }
```

The partner MUST:
1. Verify `X-Signature` = `sha256=` + hex `HMAC_SHA256(rawBody, sharedSecret)` (constant-time compare).
2. Respond **2xx** to acknowledge.

Retry/backoff on the State Security side:
- `2xx` → delivered.
- `408`, `429`, `5xx` → retried with backoff: **0, 30s, 2m, 10m, 30m, 1h, 2h, 6h**.
- other `4xx` → permanent failure, not retried.

`event` is one of `created`, `dispatched`, `resolved` (and `test` for connectivity checks).

## 6. Verifying the HMAC signature (reference)

```js
const crypto = require("crypto");
function verify(rawBody, header, secret) {
  const want = "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(header || ""), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

Sign over the **exact bytes** received/sent (do not re-serialise the JSON before hashing).

## 7. Connectivity test

A Command Center admin can fire a signed `event:"test"` payload (`id:0`,
`type:"Connectivity test"`) at the partner endpoint without creating an incident, to confirm the
partner's receiver accepts and verifies it.
