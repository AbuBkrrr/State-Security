const { AGENCIES, DUTY_ROLES, q, qsys, bcrypt, jwt, SECRET, STATES, rnd, aud, h, app, auth, rate, hit, fs, path, DATA, express, bus, seal } = require("../core");
const { badge } = require("./rewards");
// ---- Sign up (citizen / officer / organization), citizen accounts, community alerts & news, invites, approvals ----
// Sign-up is offline-first: the app keeps a sign-up on the phone until it can send it, with an idempotency key, so a
// retried send never creates a second account. Citizens are active at once. An officer needs an invite code from their
// organization and waits for its approval. An organization (a new Command Center) waits for the platform administrator.
const s = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
const phoneOk = (p) => /^\+?[0-9 ()-]{7,20}$/.test(p);
const normPhone = (p) => {
  let d = String(p || "").replace(/[^\d+]/g, "");
  if (/^0\d{10}$/.test(d)) d = "+234" + d.slice(1);
  if (/^234\d{10}$/.test(d)) d = "+" + d;
  return d;
};
const ORG_TYPES = ["State Police Command", "Federal Security Agency", "Private Security Firm", "NGO / Civil Response Unit", "State Security Outfit", "Vigilance Group"];
const cTok = (c) => jwt.sign({ role: "citizen", id: c.id }, SECRET, { expiresIn: "30d" });
const cPub = (c) => ({ id: c.id, name: c.name, phone: c.phone, email: c.email, nin: c.nin ? "•••••••" + String(c.nin).slice(-4) : null, state: c.state, lga: c.lga, address: c.address, points: c.points | 0, badge: badge(c.points), active: c.active, since: c.ts });

app.get("/signup", (req, res) => res.sendFile(path.join(__dirname, "..", "..", "public", "signup", "index.html")));
app.get("/api/agencies", (req, res) => res.json({ agencies: AGENCIES, duty_roles: DUTY_ROLES }));
app.get("/api/signup/options", (req, res) => res.json({ states: STATES, org_types: ORG_TYPES, agencies: AGENCIES, duty_roles: DUTY_ROLES }));

app.post(
  "/api/signup",
  h(async (req, res) => {
    if (hit("su:" + req.ip, 20, 600000)) return res.status(429).json({ error: "Too many sign-ups from this network, try again later" });
    const b = req.body || {},
      kind = ["citizen", "officer", "organization"].includes(b.kind) ? b.kind : null,
      idem = s(b.idem, 80);
    if (!kind) return res.status(400).json({ error: "Choose citizen, officer or organization" });
    // a retried offline sign-up: answer as before, create nothing new
    if (idem) {
      const [seen] = await qsys("select k from signup_seen where k=$1", ["idem:" + idem]);
      if (seen) {
        const [prev] = await qsys("select v from settings where k=$1", ["signup:" + idem]);
        if (prev) return res.json({ ...JSON.parse(prev.v), duplicate: true });
      }
    }
    const name = s(b.name, 80),
      phone = normPhone(b.phone),
      email = s(b.email, 120).toLowerCase(),
      pass = String(b.password || "");
    if (!name) return res.status(400).json({ error: "Enter your full name" });
    if (!phoneOk(phone)) return res.status(400).json({ error: "Enter a valid phone number" });
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: "That email address does not look right" });
    if (pass.length < 8) return res.status(400).json({ error: "Password: at least 8 characters" });
    const hash = await bcrypt.hash(pass, 10);
    let out;
    if (kind == "citizen") {
      if ((await qsys("select 1 from citizens where phone=$1", [phone])).length) return res.status(409).json({ error: "An account with this phone number already exists. Sign in instead." });
      const st = STATES.includes(b.state) ? b.state : null;
      const [c] = await qsys("insert into citizens(name,phone,email,pass_hash,state,lga) values($1,$2,$3,$4,$5,$6) returning *", [name, phone, email || null, hash, st, s(b.lga, 80) || null]);
      out = { kind, status: "active", message: "Your citizen account is ready.", token: cTok(c), citizen: cPub(c) };
    } else if (kind == "officer") {
      const code = s(b.invite, 30).toUpperCase();
      const [inv] = await qsys("select * from invites where code=$1 and used_by is null and (expires is null or expires>now())", [code]);
      if (!inv) return res.status(400).json({ error: "That organization invite code is not valid (ask your organization admin for one)" });
      const [t] = await qsys("select state from tenants where id=$1", [inv.tenant]);
      if ((await qsys("select 1 from officers where tenant=$1 and phone=$2", [inv.tenant, phone])).length) return res.status(409).json({ error: "An officer with this phone number already exists in that organization" });
      if (!AGENCIES.includes(b.agency)) return res.status(400).json({ error: "Choose your security agency" });
      const ocode = "CO0-" + rnd(6);
      const [o] = await qsys(
        "insert into officers(tenant,level,name,phone,email,state,lga,code,pass_hash,active,verified,pass_set,rank,service_no,agency,duty_role) values($1,'field',$2,$3,$4,$5,$6,$7,$8,false,false,true,$9,$10,$11,$12) returning id",
        [inv.tenant, name, phone, email || null, t?.state || (STATES.includes(b.state) ? b.state : ""), s(b.lga, 80), ocode, hash, s(b.rank, 40) || null, s(b.service_no, 40) || null, b.agency, DUTY_ROLES.includes(b.duty_role) ? b.duty_role : null],
      );
      await qsys("update invites set used_by=$2 where code=$1", [code, o.id]);
      await qsys("insert into audit(who,action,tenant) values($1,$2,$3)", ["SIGNUP", "Officer sign-up awaiting approval: " + name + " (" + ocode + ")", inv.tenant]);
      bus.notify(inv.tenant);
      out = { kind, status: "pending", code: ocode, message: "Thank you. Your organization must approve you before you can sign in. Your officer code is " + ocode + " (you can also sign in with your phone number)." };
    } else {
      const org = s(b.org_name, 80),
        type = ORG_TYPES.includes(b.org_type) ? b.org_type : ORG_TYPES[0],
        region = STATES.includes(b.region) ? b.region : null,
        seats = Math.max(1, Math.min(100000, Math.round(+b.seats || 10)));
      if (!org) return res.status(400).json({ error: "Enter the organization name" });
      if ((await qsys("select 1 from tenants where lower(name)=lower($1)", [org])).length) return res.status(409).json({ error: "An organization with this name is already registered" });
      const id = "CC-" + rnd(4);
      await qsys(
        "insert into tenants(id,name,state,active,status,org_type,region,seats,plan,contact_name,contact_phone,contact_email,signup_pass,agency) values($1,$2,$3,false,'pending',$4,$5,$6,'Standard',$7,$8,$9,$10,$11)",
        [id, org, region, type, region, seats, name, phone, email || null, hash, AGENCIES.includes(b.agency) ? b.agency : null],
      );
      await qsys("insert into audit(who,action,tenant) values($1,$2,null)", ["SIGNUP", "Organization registered, awaiting approval: " + org + " (" + id + ", " + type + ", " + seats + " seats)"]);
      out = { kind, status: "pending", org_id: id, message: "Registered. The platform administrator reviews new organizations; you will be able to sign in to the Command Center once approved." };
    }
    if (idem) {
      await qsys("insert into signup_seen(k) values($1) on conflict do nothing", ["idem:" + idem]);
      const keep = { ...out };
      delete keep.token; // a replay gets the result, not a fresh login token
      await qsys("insert into settings values($1,$2) on conflict(k) do update set v=$2", ["signup:" + idem, JSON.stringify(keep)]);
    }
    res.json(out);
  }),
);

// ---- citizen sign-in and profile ----
app.post(
  "/api/login/citizen",
  rate,
  h(async (req, res) => {
    const id = String(req.body.phone || "").trim();
    const [c] = id.includes("@") ? await qsys("select * from citizens where lower(email)=lower($1)", [id]) : await qsys("select * from citizens where phone=$1", [normPhone(id)]);
    if (!c || !(await bcrypt.compare(String(req.body.pass || ""), c.pass_hash))) return res.status(401).json({ error: "Wrong phone number / email or password (no account? tap Create an account)" });
    if (!c.active) return res.status(403).json({ error: "This account is switched off" });
    await qsys("update citizens set seen=now() where id=$1", [c.id]);
    res.json({ token: cTok(c), citizen: cPub(c) });
  }),
);
app.get("/api/citizen/me", auth("citizen"), h(async (req, res) => {
  const c = req.u.cz,
    [n] = await qsys("select count(distinct (ts,type,note))::int n from citizen_reports where citizen_id=$1", [c.id]);
  res.json({ ...cPub(c), reports: n.n });
}));
app.post("/api/citizen/me", auth("citizen"), h(async (req, res) => {
  const b = req.body || {},
    nin = String(b.nin || "").replace(/\D/g, "");
  if (nin && nin.length != 11) return res.status(400).json({ error: "NIN has 11 digits" });
  await qsys("update citizens set name=coalesce(nullif($2,''),name),email=coalesce(nullif($3,''),email),nin=coalesce(nullif($4,''),nin),state=coalesce($5,state),lga=coalesce(nullif($6,''),lga),address=coalesce(nullif($7,''),address) where id=$1", [
    req.u.id, s(b.name, 80), s(b.email, 120), nin, STATES.includes(b.state) ? b.state : null, s(b.lga, 80), s(b.address, 160),
  ]);
  res.json({ ok: 1 });
}));
// a citizen's own reports, one row per report (a report filed to several commands shows once)
app.get("/api/citizen/my-reports", auth("citizen"), h(async (req, res) => {
  res.json(await qsys("select distinct on (ts,type,note) id,type,note,lga,state,status,reward,ts from citizen_reports where citizen_id=$1 order by ts desc,type,note,id limit 100", [req.u.id]));
}));
// photo / video for a report (citizen or anonymous): stored privately, attached to the report that names it
app.post(
  "/api/citizen/media",
  express.raw({ type: () => true, limit: "40mb" }),
  h(async (req, res) => {
    if (hit("cm:" + req.ip, 30, 600000)) return res.sendStatus(429);
    const ct = String(req.headers["content-type"] || "");
    if (!/^(image|video)\//.test(ct)) return res.status(415).json({ error: "Photo or video only" });
    if (!req.body?.length) return res.status(400).json({ error: "Empty file" });
    const ext = /png/.test(ct) ? "png" : /jpe?g/.test(ct) ? "jpg" : /webp/.test(ct) ? "webp" : /mp4/.test(ct) ? "mp4" : /quicktime/.test(ct) ? "mov" : /webm/.test(ct) ? "webm" : "bin";
    const d = path.join(DATA, "citizen");
    fs.mkdirSync(d, { recursive: true });
    const id = Date.now().toString(36) + rnd(10).toLowerCase() + "." + ext;
    fs.writeFileSync(path.join(d, id), req.body);
    res.json({ id, mime: ct });
  }),
);
app.get("/api/citizen/reports/:id/media/:n", auth("cmd"), h(async (req, res) => {
  const [r] = await q("select media from citizen_reports where id=$1", [+req.params.id]);
  const m = (r?.media || [])[+req.params.n];
  if (!m || !/^[a-z0-9]+\.[a-z0-9]+$/.test(m.id)) return res.sendStatus(404);
  res.sendFile(path.join(DATA, "citizen", m.id));
}));

// ---- community: safety alerts and news. The Command Center posts them; citizens of that state see them. ----
app.get("/api/community", auth("cmd", "room"), h(async (req, res) => res.json(await q("select * from community_posts order by active desc, id desc limit 200"))));
app.post("/api/community", auth("cmd"), h(async (req, res) => {
  const b = req.body || {},
    title = s(b.title, 140);
  if (!title) return res.status(400).json({ error: "Enter a title" });
  const kind = b.kind == "alert" ? "alert" : "news",
    level = ["red", "amber", "info"].includes(b.level) ? b.level : kind == "alert" ? "amber" : "info";
  const [t] = await q("select state from tenants where id=$1", [req.u.tn]);
  const [r] = await q("insert into community_posts(tenant,kind,title,body,place,state,lga,level,starts,created_by) values(app_tn(),$1,$2,$3,$4,$5,$6,$7,$8,$9) returning id", [
    kind, title, s(b.body, 1000), s(b.place, 120), t?.state || (STATES.includes(b.state) ? b.state : null), s(b.lga, 80) || null, level, b.starts ? new Date(b.starts) : null, "CMD:" + req.u.name,
  ]);
  aud("CMD:" + req.u.name, "Community " + kind + " posted: " + title, req.u.tn);
  res.json({ id: r.id });
}));
app.post("/api/community/:id/active", auth("cmd"), h(async (req, res) => {
  await q("update community_posts set active=$2 where id=$1", [+req.params.id, !!req.body.active]);
  res.json({ ok: 1 });
}));
// public: alerts + news for a state (and LGA), and the active wanted vehicles the public may help find
app.get("/api/public/community", h(async (req, res) => {
  const st = STATES.includes(req.query.state) ? req.query.state : null,
    lga = s(req.query.lga, 80) || null;
  const posts = await qsys(
    "select p.id,p.kind,p.title,p.body,p.place,p.lga,p.level,p.starts,p.ts,t.name command from community_posts p join tenants t on t.id=p.tenant where p.active and t.active and ($1::text is null or p.state is null or p.state=$1) and ($2::text is null or p.lga is null or lower(p.lga)=lower($2)) order by (p.kind='alert') desc, p.id desc limit 40",
    [st, lga],
  );
  const contacts = { emergency: "112 · 199", support: (await qsys("select v from settings where k='support_phone'"))[0]?.v || null };
  res.json({ alerts: posts.filter((p) => p.kind == "alert"), news: posts.filter((p) => p.kind == "news"), contacts });
}));

// ---- Command Center: citizens who reported to it (Citizen profile) ----
app.get("/api/citizens", auth("cmd"), h(async (req, res) => {
  const l = await qsys(
    "select c.id,c.name,c.phone,c.email,c.nin,c.state,c.lga,c.address,c.points,c.active,c.ts,count(r.id)::int reports from citizens c join citizen_reports r on r.citizen_id=c.id and r.tenant=$1 group by c.id order by max(r.id) desc limit 300",
    [req.u.tn],
  );
  res.json(l.map((c) => ({ ...c, nin: c.nin ? "•••••••" + String(c.nin).slice(-4) : null, badge: badge(c.points) })));
}));
app.post("/api/citizens/:id/active", auth("cmd"), h(async (req, res) => {
  // only a citizen who reported to this command can be switched off by it
  const ok = (await qsys("select 1 from citizen_reports where citizen_id=$1 and tenant=$2 limit 1", [+req.params.id, req.u.tn])).length;
  if (!ok) return res.sendStatus(404);
  await qsys("update citizens set active=$2 where id=$1", [+req.params.id, !!req.body.active]);
  aud("CMD:" + req.u.name, (req.body.active ? "Enabled" : "Disabled") + " citizen account #" + req.params.id, req.u.tn);
  res.json({ ok: 1 });
}));

// ---- organization admin: plan & seats, invites, approvals ----
app.get("/api/org", auth("cmd"), h(async (req, res) => {
  const [t] = await qsys("select id,name,state,status,org_type,region,seats,plan,contact_name,contact_phone,contact_email,created_at,active from tenants where id=$1", [req.u.tn]);
  const [u] = await qsys("select (select count(*) from cmd_users where tenant=$1 and active)::int ops,(select count(*) from officers where tenant=$1 and active)::int officers,(select count(*) from officers where tenant=$1 and not coalesce(verified,true))::int pending", [req.u.tn]);
  res.json({ ...t, used: u.ops + u.officers, operators: u.ops, officers: u.officers, pending: u.pending });
}));
app.get("/api/invites", auth("cmd"), h(async (req, res) => res.json(await q("select i.*,o.name used_name from invites i left join officers o on o.id=i.used_by order by i.ts desc limit 100"))));
app.post("/api/invites", auth("cmd"), h(async (req, res) => {
  const code = "INV-" + rnd(8),
    days = Math.max(1, Math.min(90, +req.body.days || 14));
  await q("insert into invites(code,tenant,role,note,created_by,expires) values($1,app_tn(),'officer',$2,$3,now()+($4||' days')::interval)", [code, s(req.body.note, 120), "CMD:" + req.u.name, String(days)]);
  aud("CMD:" + req.u.name, "Officer invite code created (" + code + ")", req.u.tn);
  res.json({ code, link: "/signup#invite=" + code, days });
}));
app.post("/api/officers/:id/approve", auth("cmd"), h(async (req, res) => {
  const ok = req.body.approve !== false;
  const r = await q("update officers set verified=$2,active=$2 where id=$1 returning name,code", [+req.params.id, ok]);
  if (!r.length) return res.sendStatus(404);
  aud("CMD:" + req.u.name, (ok ? "APPROVED" : "Declined") + " officer " + r[0].name + " (" + r[0].code + ")", req.u.tn);
  res.json({ ok: 1 });
}));
