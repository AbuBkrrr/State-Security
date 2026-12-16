// Pure-logic tests for the inter-agency connector (no database needed):
// the SSRF guard that stops an outbound webhook reaching internal hosts, and
// the canonical incident wire shape. The HTTP routes are covered by api.test.js
// when a TEST_DATABASE_URL is available.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { isPrivateIp, assertSafe, wireIncident, cleanScopes } = require("../src/routes/integrations");

test("isPrivateIp blocks loopback / private / link-local / metadata", () => {
  for (const ip of [
    "127.0.0.1", "10.1.2.3", "192.168.0.5", "172.16.9.9", "172.31.1.1",
    "169.254.169.254", "100.100.0.1", "0.0.0.0", "::1", "fe80::1", "fc00::1", "224.0.0.1",
  ])
    assert.equal(isPrivateIp(ip), true, "should block " + ip);
});

test("isPrivateIp allows public addresses", () => {
  for (const ip of ["8.8.8.8", "102.68.85.97", "1.1.1.1", "172.15.0.1", "172.32.0.1"])
    assert.equal(isPrivateIp(ip), false, "should allow " + ip);
});

test("assertSafe rejects non-https and unroutable hosts", async () => {
  await assert.rejects(() => assertSafe("http://example.com/hook"), /https/);
  await assert.rejects(() => assertSafe("https://localhost/hook"), /not routable/);
  await assert.rejects(() => assertSafe("not a url"), /valid URL/);
});

test("wireIncident produces a stable shape", () => {
  const w = wireIncident("dispatched", {
    id: 7, type: "Incident Report", status: "dispatched", room_id: "SR-1",
    lga: "Dala", pu: "012", lat: 12.0, lng: 8.5, code: "OBS-ABCD",
    ts: new Date("2026-01-02T03:04:05Z"),
  });
  assert.equal(w.source, "statesecurity");
  assert.equal(w.kind, "incidents");
  assert.equal(w.event, "dispatched");
  assert.equal(w.id, 7);
  assert.equal(w.status, "dispatched");
  assert.equal(w.ts, "2026-01-02T03:04:05.000Z");
});

test("cleanScopes normalises admin input to known kinds", () => {
  assert.deepEqual(cleanScopes(["incidents", "map"]), ["incidents", "map"]);
  assert.deepEqual(cleanScopes("video,map"), ["video", "map"]);
  assert.deepEqual(cleanScopes('["map"]'), ["map"]);
  assert.deepEqual(cleanScopes(["map", "all", "video"]), ["all"]);
  assert.deepEqual(cleanScopes(["VIDEO", " Map "]), ["video", "map"]);
  assert.deepEqual(cleanScopes(["nonsense"]), ["incidents"]);
  assert.deepEqual(cleanScopes([]), ["incidents"]);
  assert.deepEqual(cleanScopes(undefined), ["incidents"]);
});
