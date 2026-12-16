const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
process.env.SUPER_ADMIN_PASSWORD = "Super12345";
const { createApp } = require("../lib/app");

test("scan, verify, quota, fake card", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cv-"));
  const app = createApp({ dataDir: dir, baseUrl: "https://tinubuagainmovement.com.ng" });
  const srv = app.listen(0); const B = "http://127.0.0.1:" + srv.address().port;
  let cookie = "";
  const call = async (p, body, method) => {
    const r = await fetch(B + "/api/" + p, { method: method || (body ? "POST" : "GET"), headers: { "Content-Type": "application/json", cookie }, body: body && JSON.stringify(body) });
    const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
    return { s: r.status, d: await r.json().catch(() => ({})) };
  };
  try {
    assert.equal((await call("stats")).s, 401);
    assert.equal((await call("login", { username: "superadmin", password: "nope" })).s, 401);
    assert.equal((await call("login", { username: "superadmin", password: "Super12345" })).s, 200);
    const url = app.locals.cardUrl("K0101");
    assert.match(url, /^HTTPS:\/\/TINUBUAGAINMOVEMENT\.COM\.NG\/C\/K0101-[A-Z2-9]{8}$/);
    const slug = url.split("/C/")[1];
    const c = await call("scan/" + slug);
    assert.equal(c.d.lga, "Ajingi"); assert.equal(c.d.status, "unused");
    assert.equal((await call("scan/K0101-AAAAAAAA")).d.error, "fake");
    assert.equal((await call("cards/K1200")).d.lga, "Wudil");
    assert.equal((await call("cards/K1300")).d.lga, "State Chapter");
    assert.equal((await call("cards/K1201")).d.quota.max, 200);
    assert.equal((await call("cards/K0100")).d.lga, "State Chapter");
    const photo = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(3000)]).toString("base64");
    assert.equal((await call("cards/K0101/verify", { name: "Aminu Musa", phone: "08031234567", photo })).s, 400, "LGA is required");
    // any card can be given to anyone: K0101 was printed in the Ajingi range but the admin assigns Dala
    const v = await call("cards/K0101/verify", { name: "Aminu Musa", phone: "+234 803 123 4567", photo, lga: "Dala" });
    assert.equal(v.s, 200); assert.equal(v.d.bearer.phone, "08031234567"); assert.equal(v.d.bearer.lga, "Dala");
    assert.equal((await call("cards/K0101/verify", { name: "Someone Else", phone: "08031112222", photo, lga: "Dala" })).d.error, "already");
    assert.equal((await call("cards/K0102/verify", { name: "Second", phone: "08031234567", photo, lga: "Fagge" })).d.error, "phone");
    assert.equal((await call("quotas", { Dala: 1 }, "PUT")).s, 200);
    const q = await call("cards/K0102/verify", { name: "Third Person", phone: "08039998888", photo, lga: "Dala" });
    assert.equal(q.d.error, "quota"); assert.equal(q.d.quota.used, 1);
    // a gate admin can verify but not change limits
    assert.equal((await call("admins", { username: "gate.a", password: "Gate12345" })).s, 200);
    assert.equal((await call("login", { username: "gate.a", password: "Gate12345" })).s, 200);
    assert.equal((await call("quotas", { Ajingi: 50 }, "PUT")).s, 403);
    assert.equal((await call("print")).s, 403);
    for (const p of ["bearers", "admins", "audit", "cards", "export.csv"]) assert.equal((await call(p)).s, 403, p);
    assert.equal((await call("cards/K0101/lga", { lga: "Dala" }, "PUT")).s, 403);
    assert.equal((await call("cards/K0101/verification", null, "DELETE")).s, 403);
    assert.equal((await call("cards/K0101")).s, 200);
    assert.equal((await call("stats")).d.verified, 1);
    // a State Chapter card can go to an LGA bearer, and the other way round
    assert.equal((await call("cards/K0001/verify", { name: "Fourth Person", phone: "08035556666", photo, lga: "Wudil" })).d.bearer.lga, "Wudil");
    assert.equal((await call("cards/K1200/verify", { name: "Fifth Person", phone: "08035557777", photo, lga: "State Chapter" })).d.bearer.lga, "State Chapter");
  } finally { srv.close(); }
});
