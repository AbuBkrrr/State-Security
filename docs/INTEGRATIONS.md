# Inter-agency integration connector

Connect a Command Center to partner systems (government agencies, other centres)
so incidents flow **out** to them, **in** from them, or both. Managed from the
**Developer / API** tab in the Command Center. No code change is needed to add a
partner — each is a config row with its own direction, transport, auth and field map.

## Directions
- **outbound** — when an informant reports an incident, or a room dispatches/resolves
  one, we enqueue it and a background worker delivers it to the partner (retry with
  backoff; nothing lost if they're briefly down).
- **inbound** — the partner POSTs incidents to us; they appear on the dashboard instantly.

## Transports
- **rest** — JSON over HTTPS (implemented).
- **soap**, **email_sftp** — recognised and stored; an adapter is added per the
  partner's spec.

## Auth
- **Inbound (they → us):** per-partner **API key** (header `X-Api-Key`), stored only
  as a bcrypt hash. Optional **HMAC**: header `X-Signature: sha256=<hex>` over the raw
  body, using the shared secret. Both are shown once when the partner is created.
- **Outbound (we → them):** we always send `X-Signature` (HMAC of the body with the
  shared secret) so they can verify authenticity, plus their own **API key** / **Bearer
  token** if configured. **OAuth2** and **mutual-TLS** are recognised and stored; their
  adapter is added per spec. **IP allowlist** is handled at the network layer (give the
  partner our server IP; add theirs for inbound).

## Outbound payload (what we send)
```json
{
  "source": "statesecurity",
  "event": "created | dispatched | resolved",
  "id": 123,
  "type": "Incident Report",
  "note": "free text",
  "status": "new",
  "lga": "Dala",
  "pu": "012",
  "lat": 12.01,
  "lng": 8.52,
  "code": "OBS-ABCD",
  "room_id": "SR-KN-AB3",
  "ts": "2026-12-16T10:00:00.000Z"
}
```

## Inbound request (what we accept)
```
POST https://<domain>/api/integrations/in/<token>/incident
X-Api-Key: <the key issued to the partner>
X-Signature: sha256=<hmac of raw body>        # optional but recommended
Content-Type: application/json

{ "type": "...", "note": "...", "lga": "...", "pu": "...",
  "lat": 12.0, "lng": 8.5, "ext_id": "partner-side-id-for-dedupe" }
```
`ext_id` makes retries idempotent. A `field_map` ( `{ "ourField": "theirKey" }` ) lets a
partner keep its own field names. The incident attaches to the Command Center's active
room (or the one named by `room_id`).

## Security notes
- Outbound endpoints are checked against an SSRF guard: HTTPS only, and the host must
  not resolve to a loopback/private/link-local/metadata address.
- Secrets are AES-256-GCM sealed at rest; the inbound API key is only ever stored hashed.
- Every partner is tenant-scoped by Postgres row-level security.

The **Developer / API** tab's **Spec** button generates a ready-to-share version of the
above, filled in with the partner's real URL and field map.
