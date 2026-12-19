const { qsys, h, app, auth, su, aud, bcrypt, seal, rnd, jwt, SECRET } = require("../core");
const { health } = require("./overview");
// ---- Super Admin (platform administrator): organizations, every user, system health, security log, payouts ----

// organizations (tenants) with seats used and approval status
app.get(
  "/api/admin/orgs",
  auth("cmd"),
  su,
  h(async (req, res) =>
    res.json(
      await qsys(
        `select t.id,t.name,t.state,t.active,coalesce(t.status,'active') status,t.org_type,t.region,t.seats,t.plan,t.contact_name,t.contact_phone,t.contact_email,t.created_at,
                (select count(*) from cmd_users c where c.tenant=t.id and c.active)::int+(select count(*) from officers o where o.tenant=t.id and o.active)::int used
           from tenants t where not coalesce(t.archived,false) order by (coalesce(t.status,'active')='pending') desc, t.name`,
      ),
    ),
  ),
);
// approve a registered organization: it becomes an active Command Center; its contact person is the first operator
app.post(
  "/api/admin/orgs/:id/:act",
  auth("cmd"),
  su,
  h(async (req, res) => {
    const [t] = await qsys("select * from tenants where id=$1", [req.params.id]);
    if (!t) return res.sendStatus(404);
    const act = req.params.act;
    if (act == "approve") {
      if (t.status != "pending") return res.status(409).json({ error: "Already decided" });
      let operator = String(t.contact_name || t.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "admin",
        base = operator, n = 1;
      while ((await qsys("select 1 from cmd_users where lower(name)=lower($1)", [operator])).length) operator = base + "-" + ++n;
      let pass = null, hash = t.signup_pass;
      if (!hash) (pass = rnd(10)), (hash = await bcrypt.hash(pass, 10));
      await qsys("insert into cmd_users(name,pass_hash,tenant,pass_enc) values($1,$2,$3,$4)", [operator, hash, t.id, pass ? seal(pass) : null]);
      const seats = Math.max(1, Math.min(100000, Math.round(+req.body.seats || t.seats || 50))),
        plan = String(req.body.plan || t.plan || "Standard").slice(0, 30);
      await qsys("update tenants set status='active',active=true,signup_pass=null,seats=$2,plan=$3 where id=$1", [t.id, seats, plan]);
      aud("CMD", "APPROVED organization " + t.name + " (" + t.id + "), operator " + operator);
      return res.json({ ok: 1, operator, passcode: pass, note: pass ? null : "They sign in with the password they chose at sign-up." });
    }
    if (act == "reject") {
      await qsys("update tenants set status='rejected',active=false where id=$1", [t.id]);
      aud("CMD", "Rejected organization " + t.name + " (" + t.id + ")");
      return res.json({ ok: 1 });
    }
    if (act == "plan") {
      const seats = Math.max(1, Math.min(100000, Math.round(+req.body.seats || t.seats || 50)));
      await qsys("update tenants set seats=$2,plan=$3 where id=$1", [t.id, seats, String(req.body.plan || t.plan || "Standard").slice(0, 30)]);
      aud("CMD", "Plan for " + t.name + ": " + req.body.plan + ", " + seats + " seats");
      return res.json({ ok: 1 });
    }
    res.sendStatus(404);
  }),
);
// every user across the platform: operators, officers (pending first), citizens
app.get(
  "/api/admin/users",
  auth("cmd"),
  su,
  h(async (req, res) => {
    const ops = await qsys("select c.id,c.name,c.active,c.su,t.name org from cmd_users c left join tenants t on t.id=c.tenant order by c.su desc, c.name limit 500");
    const offs = await qsys("select o.id,o.name,o.rank,o.level,o.active,coalesce(o.verified,true) verified,o.code,t.name org from officers o left join tenants t on t.id=o.tenant order by coalesce(o.verified,true), o.name limit 1000");
    const cz = await qsys("select id,name,phone,active,points,ts from citizens order by id desc limit 500");
    const [n] = await qsys("select (select count(*) from cmd_users)::int ops,(select count(*) from officers)::int officers,(select count(*) from citizens)::int citizens,(select count(*) from observers)::int informants");
    res.json({
      counts: n,
      users: [
        ...ops.map((x) => ({ type: x.su ? "Super Admin" : "Admin", id: x.id, name: x.name, org: x.org, status: x.active ? "active" : "disabled" })),
        ...offs.map((x) => ({ type: "Officer", id: x.id, name: (x.rank ? x.rank + " " : "") + x.name, org: x.org, code: x.code, status: !x.verified ? "pending" : x.active ? "active" : "disabled" })),
        ...cz.map((x) => ({ type: "Citizen", id: x.id, name: x.name, phone: x.phone, status: x.active ? "active" : "disabled", points: x.points })),
      ],
    });
  }),
);
// verify a pending officer from the platform level (the organization admin normally does this)
app.post(
  "/api/admin/officers/:id/verify",
  auth("cmd"),
  su,
  h(async (req, res) => {
    const r = await qsys("update officers set verified=true,active=true where id=$1 returning name,code,tenant", [+req.params.id]);
    if (!r.length) return res.sendStatus(404);
    aud("CMD", "Verified officer " + r[0].name + " (" + r[0].code + ")", r[0].tenant);
    res.json({ ok: 1 });
  }),
);
app.post(
  "/api/admin/citizens/:id/active",
  auth("cmd"),
  su,
  h(async (req, res) => {
    await qsys("update citizens set active=$2 where id=$1", [+req.params.id, !!req.body.active]);
    aud("CMD", (req.body.active ? "Enabled" : "Disabled") + " citizen #" + req.params.id);
    res.json({ ok: 1 });
  }),
);
// system health (measured): database, API, radio gateways, intelligence connectors, storage, memory
app.get(
  "/api/admin/health",
  auth("cmd"),
  su,
  h(async (req, res) => {
    const hl = await health();
    const gw = (await qsys("select v from settings where k like 'pttgw:%'")).map((x) => { try { return JSON.parse(x.v); } catch { return {}; } });
    const sdr = await qsys("select count(*)::int n, count(*) filter (where gw_seen > now()-interval '30 seconds')::int online from radio_ctl where gw_seen is not null");
    const intel = (await qsys("select v from settings where k like 'intel:%'")).flatMap((x) => { try { return JSON.parse(x.v).providers || []; } catch { return []; } });
    const [ob] = await qsys("select count(*) filter (where status='pending')::int pending, count(*) filter (where status='failed' or attempts>3)::int failing from integration_outbox where created_at > now()-interval '1 day'");
    res.json({
      ...hl,
      components: [
        { name: "Database", ok: hl.db, detail: hl.db_ms + " ms" },
        { name: "API server", ok: true, detail: "up " + Math.round(hl.uptime_s / 3600) + " h · load " + hl.load.toFixed(2) + " / " + hl.cpus + " CPU" },
        { name: "Radio gateways (P25 / Tetra / analog)", ok: !gw.length || gw.some((g) => Date.now() - g.seen < 60000), detail: gw.filter((g) => Date.now() - g.seen < 60000).length + " / " + gw.length + " online" },
        { name: "Radio listening posts (SDR)", ok: !sdr[0].n || sdr[0].online > 0, detail: sdr[0].online + " / " + sdr[0].n + " online" },
        { name: "Intelligence connectors (INTERPOL / EFCC / NIMC)", ok: intel.every((p) => !p.last_err_at || (p.last_ok && p.last_ok > p.last_err_at)), detail: intel.length ? intel.length + " connected" : "none connected" },
        { name: "Partner deliveries", ok: !ob.failing, detail: ob.pending + " queued · " + ob.failing + " failing (24 h)" },
        { name: "Live video (LiveKit)", ok: !!process.env.LIVEKIT_URL, detail: process.env.LIVEKIT_URL ? "configured" : "not configured" },
      ],
    });
  }),
);
// security log: platform-wide sign-ins (failed ones included), approvals, payouts, searches
app.get(
  "/api/admin/security",
  auth("cmd"),
  su,
  h(async (req, res) =>
    res.json(
      await qsys(
        "select a.ts,a.who,a.action,t.name org from audit a left join tenants t on t.id=a.tenant where a.who='SECURITY' or a.who='SIGNUP' or a.action ~* '(login|sign-in|approved|payout|search|rejected|verified|emergency|sos)' order by a.id desc limit 300",
      ),
    ),
  ),
);
// all organizations' reward payouts (read-only overview: each Command Center approves and pays its own)
app.get(
  "/api/admin/payouts",
  auth("cmd"),
  su,
  h(async (req, res) => {
    const l = await qsys("select r.id,r.kind,r.amount,r.status,r.earner_name,r.note,r.ts,r.paid_at,r.pay_rail,t.name org from rewards r left join tenants t on t.id=r.tenant order by case r.status when 'pending' then 0 when 'approved' then 1 else 2 end, r.id desc limit 300");
    const sum = (s) => l.filter((x) => s.includes(x.status)).reduce((a, x) => a + x.amount, 0);
    res.json({ pending: sum(["pending", "approved"]), paid: sum(["paid"]), rewards: l });
  }),
);

// ---- oversight: the Main Command Center administrator opens a client Command Center with full control ----
app.post(
  "/api/admin/oversee/:tenant",
  auth("cmd"),
  su,
  h(async (req, res) => {
    const [t] = await qsys("select id,name from tenants where id=$1", [req.params.tenant]);
    if (!t) return res.status(404).json({ error: "Command Center not found" });
    // recorded ONLY in the Main Command Center's own audit log: the client Command Center and its Situation Rooms are never
    // told when they are being watched, so they work as if they always are
    aud("CMD:" + req.u.name, "Oversight opened (full control): " + t.name + " (" + t.id + ")", req.u.tn);
    res.json({ token: jwt.sign({ role: "cmd", id: "CMD", name: req.u.name, ov: t.id }, SECRET, { expiresIn: "2h" }), name: t.name });
  }),
);
