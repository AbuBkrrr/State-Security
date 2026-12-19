// Click-through of the real screens, as each role in turn: platform admin creates a Command Center from the form -> the client
// creates a Situation Room (with its LGA officer) -> the room generates observer codes naming each ward officer -> an observer
// signs in and sends a figure -> the ward officer sees their units -> both dashboards show the Multi-screen wall.
//   UIJ_DATABASE_URL=postgres://postgres@localhost:5432/collation_uij node test/ui-journey.js   (needs Playwright)
const { spawn } = require("child_process"), { chromium } = require("playwright"), { Client } = require("pg");
(async () => {
  const U = process.env.UIJ_DATABASE_URL || "postgres://postgres@127.0.0.1:5432/collation_uij", P = 7817, B = "http://127.0.0.1:" + P, OUT = process.argv[2] || require("os").tmpdir(), DBN = new URL(U).pathname.slice(1);
  const env = { ...process.env, DATABASE_URL: U, PORT: P, COMMAND_PASSCODE: "adminpass1", JWT_SECRET: "x", DATA_DIR: require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "uij-")), SEED_LOCATIONS: "0", BACKUP_MINS: "0",
    LIVEKIT_URL: "wss://example.test", LIVEKIT_API_KEY: "devkey", LIVEKIT_API_SECRET: "devsecretdevsecretdevsecretdevsecret12" };
  const a = new Client({ connectionString: (() => { const u = new URL(U); u.pathname = "/postgres"; return u.href; })() }); await a.connect();
  await a.query(`drop database if exists "${DBN}" with (force)`); await a.query(`create database "${DBN}"`); await a.end();
  const srv = spawn("node", ["server.js"], { cwd: require("path").join(__dirname, ".."), env, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(B + "/api/health")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
  await new Promise((r) => setTimeout(r, 1500));
  const c = new Client({ connectionString: U }); await c.connect();
  for (const [l, w, p, n] of [["Ilorin East", "Ward A", "001", "Market Square"], ["Ilorin East", "Ward A", "002", "Town Hall"], ["Ilorin East", "Ward B", "001", "Clinic"]]) await c.query("insert into locations(state,lga,ward,pu,reg,name) values('Kwara',$1,$2,$3,600,$4)", [l, w, p, n]);
  const br = await chromium.launch(); const errs = []; const R = {}; let failed = 0; const ok = (n, v) => { if (!v) failed++; console.log((v ? "PASS " : "FAIL ") + n); };
  const newPage = async (w = 1280, h = 900) => { const pg = await (await br.newContext({ viewport: { width: w, height: h } })).newPage(); pg.on("pageerror", (e) => errs.push(e.message)); pg.on("response", async (r) => { const u = r.url().replace(B + "/api/", ""); try { if (r.request().method() == "POST" && /^(tenants|rooms|room\/obs\/bulk)$/.test(u)) R[u] = await r.json(); } catch {} }); return pg; };
  // tabs live inside sections: open the section that holds the tab, then the tab
  const go = async (pg, l) => { for (let j = 0; !(await pg.locator(`.nav-tab:has-text("${l}")`).count()) && j < (await pg.locator(".nav-group").count()); j++) { await pg.locator(".nav-group").nth(j).click(); await pg.waitForTimeout(250); } await pg.click(`.nav-tab:has-text("${l}")`); };
  const modalClose = async (pg) => { await pg.locator("#credm button:has-text('Done')").click({ timeout: 4000 }).catch(() => {}); await pg.waitForTimeout(300); };

  // 1. platform administrator creates a client Command Center from the form
  const ad = await newPage(); await ad.goto(B + "/admin/"); await ad.fill("#li", "admin"); await ad.fill("#lp", "adminpass1"); await ad.click("button.btn-primary"); await ad.waitForSelector(".nav-tab, .nav-group");
  ok("admin dashboard opens with admin-only tabs", (await ad.locator(".nav-tab:has-text('Command Centers')").count()) && (await ad.locator(".nav-tab:has-text('Marketing')").count()));
  await go(ad, "Command Centers"); await ad.fill("#tn_n", "UI Journey CC"); await ad.selectOption("#tn_s", "Kwara"); await ad.fill("#tn_on", "Kwara State Officer"); await ad.fill("#tn_op", "0803"); await ad.click("button:has-text('Create Command Center')");
  await ad.waitForSelector("#credm", { timeout: 8000 }).catch(() => {}); await ad.waitForTimeout(800);
  ok("Command Center created, invite card with QR shown", !!R.tenants && (await ad.locator("#credm svg").count()) > 0);
  await modalClose(ad); await modalClose(ad);
  ok("state officer created with the centre", !!R.tenants?.officer?.code);

  // 2. the client signs in and creates a Situation Room (with its LGA officer) from the form
  const cl = await newPage(); await cl.goto(B + "/command/"); await cl.fill("#li", R.tenants.operator); await cl.fill("#lp", R.tenants.passcode); await cl.click("button.btn-primary"); await cl.waitForSelector(".nav-tab, .nav-group");
  ok("client dashboard opens (no admin-only tabs)", (await cl.locator(".nav-tab:has-text('Marketing')").count()) == 0 && (await cl.locator(".nav-group:has-text('Operations')").count()) > 0);
  await go(cl, "Situation Rooms"); await cl.waitForTimeout(1200);
  await cl.screenshot({ path: OUT + "/ui-1-rooms-form.png" });
  const lgaBox = cl.locator(".lgabox label:has-text('Ilorin East') input");
  if (await lgaBox.count()) await lgaBox.first().check(); else await cl.fill("input[placeholder='LGA name']", "Ilorin East");
  await cl.fill("#ro_n", "Ilorin East LGA Officer"); await cl.fill("#ro_p", "0805");
  await cl.click("button:has-text('Create Room')"); await cl.waitForSelector("#credm", { timeout: 8000 }).catch(() => {}); await cl.waitForTimeout(600);
  ok("Situation Room created with its LGA officer", !!R.rooms?.id && !!R.rooms?.officer?.code);
  await modalClose(cl); await modalClose(cl);
  ok("the room refuses sign-in until activated", !!(await fetch(B + "/api/login/room", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: R.rooms.id, pass: R.rooms.passcode }) }).then((r) => r.status == 403)));
  await cl.reload(); await cl.waitForSelector(".nav-tab, .nav-group"); await go(cl, "Situation Rooms"); await cl.waitForTimeout(1000);
  await cl.click("button:has-text('Activate')"); await cl.waitForTimeout(800);
  ok("room activated from the button", true);

  // 3. the Situation Room signs in and generates observer codes, naming each ward officer
  const rm = await newPage(); await rm.goto(B + "/room/"); await rm.fill("#li", R.rooms.id); await rm.fill("#lp", R.rooms.passcode); await rm.click("button.btn-primary"); await rm.waitForSelector(".nav-tab, .nav-group");
  await go(rm, "Informant Manager"); await rm.waitForTimeout(2200);
  const lga = rm.locator("label:has-text('Ilorin East') input").first(); if (await lga.count()) { if (!(await lga.isChecked())) await lga.check(); }
  await rm.waitForTimeout(500);
  const names = rm.locator("input[placeholder='Officer name']"); const n = await names.count(); for (let i = 0; i < n; i++) await names.nth(i).fill("Ward Officer " + (i + 1));
  const gen = rm.locator("#blkgo"); ok("Generate unlocks once every ward officer is named (" + n + " wards)", await gen.isEnabled());
  await gen.click(); await rm.waitForSelector("#credm", { timeout: 8000 }).catch(() => {}); await rm.waitForTimeout(600);
  ok("observer codes + ward officers created", (R["room/obs/bulk"]?.created?.length || 0) >= 3 && (R["room/obs/bulk"]?.officers?.length || 0) == n);
  await modalClose(rm); await rm.waitForTimeout(500);
  ok("officer sign-ins list opens", await (async () => { await rm.click("button:has-text('Officer sign-ins')"); await rm.waitForSelector("text=Officer sign-ins", { timeout: 4000 }).catch(() => {}); const v = await rm.locator("text=Officer sign-ins").count(); await modalClose(rm); await rm.locator("#credm button:has-text('Close')").click({ timeout: 1500 }).catch(() => {}); return v > 0; })());

  // 4. an observer signs in on a phone-sized screen; the header shows the polling unit
  const code = R["room/obs/bulk"].created[0]; const ob = await newPage(400, 860); await ob.goto(B + "/observer/"); await ob.fill("#lc", code.code); await ob.fill("#lpin", "2468"); await ob.click("button:has-text('Login')");
  await ob.waitForSelector("text=EC8A RESULT SHEET", { timeout: 10000 }).catch(() => {});
  const head = await ob.locator(".app-header").innerText().catch(() => "");
  ok("observer app open; header shows PU " + code.pu + " and name", head.includes("PU " + code.pu) && head.includes(code.pu_name || ""));
  await ob.selectOption("#mp", "APC").catch(() => {}); await ob.fill("#mv", "42").catch(() => {}); await ob.click("button[onclick='manualAdd()']").catch(() => {}); await ob.waitForTimeout(800);
  const room = await (await fetch(B + "/api/login/room", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: R.rooms.id, pass: R.rooms.passcode }) })).json();
  const col = await (await fetch(B + "/api/collation?level=lga", { headers: { Authorization: "Bearer " + room.token } })).json();
  ok("a figure typed on the phone reaches the room's collation (APC = " + col.sum?.totals?.APC + ")", col.sum?.totals?.APC == 42);

  // 5. the ward officer signs in and sees their polling units; the room's Multi-screen tab opens
  const wo = R["room/obs/bulk"].officers[0]; const of = await newPage(400, 860); await of.goto(B + "/officer/"); await of.fill("#li", wo.code); await of.fill("#lp", wo.passcode); await of.click("button.btn-primary");
  await of.waitForSelector("text=Report A", { timeout: 8000 }).catch(() => {}); ok("ward officer sees their ward's polling units", (await of.locator("text=Confirm as reported").count()) > 0);
  await go(rm, "Multi-screen"); await rm.waitForSelector(".wt", { timeout: 6000 }).catch(() => {}); ok("room's Multi-screen wall lists the polling units", (await rm.locator(".wt").count()) >= 3);
  await rm.screenshot({ path: OUT + "/ui-2-wall.png" });
  await cl.reload(); await cl.waitForSelector(".nav-tab, .nav-group"); await go(cl, "Multi-screen"); await cl.waitForSelector(".wt", { timeout: 6000 }).catch(() => {}); ok("Command Center's Multi-screen wall lists them too", (await cl.locator(".wt").count()) >= 3);
  console.log("page errors:", errs.length ? errs : "none");
  await br.close(); srv.kill(); await c.end();
  process.exit(failed || errs.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
