const {q,qsys,bcrypt,jwt,SECRET,STATES,rnd,aud,h,app,rate,auth,AGENCIES,DUTY_ROLES} = require("../core");
const { seal, unseal } = require("../core");
const { getS } = require("../core");
// Platform rule (on unless REQUIRE_OFFICERS=0 is in the environment or the require_officers setting is 0): nothing is created without its supervisor.
const required = async () => process.env.REQUIRE_OFFICERS !== "0" && (await getS("require_officers")) !== "0";
const hasOfficer = async (tn, level, state, lga, ward) =>
  (await qsys("select 1 from officers where tenant=$5 and level=$1 and active and ($2::text is null or lower(state)=lower($2)) and ($3::text is null or lower(lga)=lower($3)) and ($4::text is null or lower(ward)=lower($4)) limit 1", [level, state, lga || null, ward || null, tn])).length > 0;
// ---- Officers: ward (1), LGA (2), state (3) and federal (4) supervisors. Each is scoped to one Command Center and
// to an area (state / LGA / ward). They sign in to the field console to run BOLO look-ups, record sightings and
// confirm a person against their own claimed ID. Everything is scoped to one Command Center.
const LEVELS = { field: 0, ward: 1, lga: 2, state: 3, federal: 4 };
const TAG = { field: "FIELD", ward: "WARD", lga: "LGA", state: "STATE", federal: "FEDERAL" };
const cname = (l) => (l == "field" ? "Field officer" : "Officer " + LEVELS[l]);
const clean = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
// officer sign-in code: CO1-XXXXXX (ward) / CO2- (LGA) / CO3- (state) / CO4- (federal)
async function mk(tn, o) {
  const level = o.level;
  if (!(level in LEVELS)) throw Object.assign(new Error("Level must be field, ward, lga, state or federal"), { status: 400 });
  const [t] = await qsys("select state from tenants where id=$1", [tn]);
  if (level == "federal" && t?.state) throw Object.assign(new Error("A Federal officer is for a multi-state Command Center; this one is locked to " + t.state), { status: 400 });
  const state = level == "federal" ? "" : t?.state || clean(o.state, 40);
  if (level != "federal" && !STATES.includes(state)) throw Object.assign(new Error("Choose the state this officer covers"), { status: 400 });
  const lga = level == "state" || level == "federal" ? "" : clean(o.lga, 80),
    prof = profile(o),
    ward = level == "ward" ? clean(o.ward, 80) : "";
  if (level != "state" && level != "federal" && !lga) throw Object.assign(new Error("Choose the LGA"), { status: 400 });
  if (level == "ward" && !ward) throw Object.assign(new Error("Choose the ward"), { status: 400 });
  const name = clean(o.name, 80);
  if (!name) throw Object.assign(new Error("Name is required"), { status: 400 });
  const code = "CO" + LEVELS[level] + "-" + rnd(6),
    pass = rnd(8);
  const [r] = await qsys(
    "insert into officers(tenant,level,name,phone,state,lga,ward,code,pass_hash,pass_enc,rank,service_no,ap_no,unit,post,supervisor,years,agency,duty_role) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) returning id",
    [tn, level, name, clean(o.phone, 40), state, lga, ward, code, await bcrypt.hash(pass, 10), seal(pass), prof.rank, prof.service_no, prof.ap_no, prof.unit, prof.post, prof.supervisor, prof.years, prof.agency, prof.duty_role],
  );
  return { id: r.id, code, passcode: pass, level, tag: TAG[level], title: cname(level), name, state, lga, ward };
}
// profile fields (rank, service number, AP number, unit, post, supervisor, years of service)
function profile(o) {
  const y = Math.round(+o.years);
  return { rank: clean(o.rank, 40) || null, service_no: clean(o.service_no, 40) || null, ap_no: clean(o.ap_no, 40) || null, unit: clean(o.unit, 60) || null, post: clean(o.post, 80) || null, supervisor: clean(o.supervisor, 80) || null, years: isFinite(y) && y >= 0 && y < 70 ? y : null,
    agency: AGENCIES.includes(o.agency) ? o.agency : null, duty_role: DUTY_ROLES.includes(o.duty_role) ? o.duty_role : null };
}
const pub = (o) => ({ id: o.id, level: o.level, tag: TAG[o.level], title: cname(o.level), name: o.name, phone: o.phone, email: o.email, state: o.state, lga: o.lga, ward: o.ward, code: o.code, active: o.active, seen: o.seen,
  rank: o.rank, agency: o.agency, duty_role: o.duty_role, service_no: o.service_no, ap_no: o.ap_no, unit: o.unit, post: o.post, supervisor: o.supervisor, years: o.years, duty: o.duty || "off", avail: o.avail || "available", verified: o.verified !== false,
  lat: o.lat, lng: o.lng, pos_at: o.pos_at, points: o.points | 0, room_id: o.room_id });
app.post("/api/login/officer", rate, h(async (req, res) => {
  // sign in with the officer code, or with the phone number used at sign-up
  const id = clean(req.body.code, 30), ph = id.replace(/[^\d+]/g, "").replace(/^0(\d{10})$/, "+234$1").replace(/^234(\d{10})$/, "+234$1");
  const l = await q("select o.*,t.active ta from officers o join tenants t on t.id=o.tenant where upper(o.code)=upper($1) or (length($2)>6 and o.phone=$2)", [id, ph]);
  let o = null;
  for (const x of l) if (await bcrypt.compare(String(req.body.pass || ""), x.pass_hash)) { o = x; break; }
  if (!o) return res.status(401).json({ error: "Invalid officer code or passcode" });
  if (o.verified === false) return res.status(403).json({ error: "Your organization has not approved your account yet" });
  if (!o.active || !o.ta) return res.status(403).json({ error: "This officer account is switched off" });
  await qsys("update officers set seen=now() where id=$1", [o.id]);
  res.json({ token: jwt.sign({ role: "officer", id: o.id }, SECRET, { expiresIn: "12h" }), officer: pub(o) });
}));
// ---- Command Center: manage officers ----
// A Situation Room manages only ITS officers: those attached to it, or the ward / LGA officers of its own LGAs that are
// not attached to another room. State / federal officers belong to the Command Center.
async function roomLgas(room) {
  const [r] = await q("select scope from rooms where id=$1", [room]);
  return String(r?.scope || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
}
const inRoom = (o, room, sc) =>
  !!o && (o.room_id == room || (!o.room_id && o.level != "state" && o.level != "federal" && (!sc.length || sc.includes(String(o.lga || "").toLowerCase()))));
async function roomFilter(u, list) {
  if (u.role != "room") return list;
  const sc = await roomLgas(u.id);
  return list.filter((o) => inRoom(o, u.id, sc));
}
async function roomOwns(u, id) {
  if (u.role != "room") return true;
  const [o] = await q("select id,room_id,level,lga from officers where id=$1", [+id]);
  return inRoom(o, u.id, await roomLgas(u.id));
}
app.get("/api/officers", auth("cmd", "room"), h(async (req, res) => {
  const l = await roomFilter(req.u, await q("select o.* from officers o order by level,state,lga,ward,name"));
  res.json(l.map(pub));
}));
app.post("/api/officers", auth("cmd", "room"), h(async (req, res) => {
  try {
    const b = req.body || {};
    if (req.u.role == "room") {
      // a Situation Room adds Ward / LGA officers inside its own LGAs only
      const [r] = await q("select state,scope from rooms where id=$1", [req.u.id]),
        mineL = String(r?.scope || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
      if (b.level == "state" || b.level == "federal") return res.status(403).json({ error: "The state officer is added by the Command Center" });
      if (mineL.length && !mineL.includes(String(b.lga || "").trim().toLowerCase())) return res.status(403).json({ error: "That LGA is not in this room" });
      b.state = r.state;
    }
    const o = await mk(req.u.tn, b);
    aud("CMD", "Added " + o.title + " " + o.name + " (" + o.code + ")");
    res.json(o);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    throw e;
  }
}));
app.post("/api/officers/:id/reset", auth("cmd"), h(async (req, res) => {
  const p = rnd(8),
    r = await q("update officers set pass_hash=$2,pass_enc=$3 where id=$1 returning code,name", [+req.params.id, await bcrypt.hash(p, 10), seal(p)]);
  if (!r.length) return res.status(404).json({ error: "Not found" });
  aud("CMD", "Reset passcode for officer " + r[0].code);
  res.json({ code: r[0].code, passcode: p });
}));
app.post("/api/officers/:id/active", auth("cmd"), h(async (req, res) => {
  const r = await q("update officers set active=$2 where id=$1 returning code", [+req.params.id, !!req.body.active]);
  if (!r.length) return res.status(404).json({ error: "Not found" });
  aud("CMD", (req.body.active ? "Enabled" : "Disabled") + " officer " + r[0].code);
  res.json({ ok: 1 });
}));
app.delete("/api/officers/:id", auth("cmd", "room"), h(async (req, res) => {
  if (req.u.role == "room") {
    // a Situation Room can remove a ward / LGA officer of its own LGAs that was made by mistake or twice
    const [o] = await q("select * from officers where id=$1", [+req.params.id]),
      [rm] = await q("select scope from rooms where id=$1", [req.u.id]),
      sc = String(rm?.scope || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (!o) return res.status(404).json({ error: "Not found" });
    if (!inRoom(o, req.u.id, sc)) return res.status(403).json({ error: "That officer is not under this Situation Room" });
  }
  const r = await q("delete from officers where id=$1 returning code", [+req.params.id]);
  if (!r.length) return res.status(404).json({ error: "Not found" });
  aud("CMD", "Removed officer " + r[0].code);
  res.json({ ok: 1 });
}));
// every officer's sign-in at once (Command Center: all; Situation Room: the ward / LGA officers of its own LGAs)
app.get("/api/officers/credentials", auth("cmd", "room"), h(async (req, res) => {
  let l = await q("select * from officers order by level,state,lga,ward,name");
  if (req.u.role == "room") {
    const [r] = await q("select scope from rooms where id=$1", [req.u.id]),
      sc = String(r?.scope || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
    l = l.filter((o) => inRoom(o, req.u.id, sc));
  }
  res.json(l.map((o) => ({ ...pub(o), passcode: unseal(o.pass_enc) })));
}));
// show an officer's sign-in again (Command Center; a Situation Room for the officers of its own LGAs)
app.get("/api/officers/:id/credential", auth("cmd", "room"), h(async (req, res) => {
  const [o] = await q("select * from officers where id=$1", [+req.params.id]);
  if (!o) return res.sendStatus(404);
  if (req.u.role == "room") {
    const [r] = await q("select scope from rooms where id=$1", [req.u.id]),
      sc = String(r?.scope || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (!inRoom(o, req.u.id, sc)) return res.sendStatus(403);
  }
  res.json({ ...pub(o), passcode: unseal(o.pass_enc) });
}));
module.exports = { mk, LEVELS, required, hasOfficer, roomFilter, roomOwns };

// ---- officer profile (rank, service number, unit, post, supervisor, years) ----
app.post("/api/officers/:id/profile", auth("cmd", "room"), h(async (req, res) => {
  const p = profile(req.body || {}), b = req.body || {};
  if (!(await roomOwns(req.u, req.params.id))) return res.status(403).json({ error: "That officer is not under this Situation Room" });
  if (req.u.role == "room") b.room_id = ""; // a room cannot move an officer to another room
  const r = await q("update officers set rank=$2,service_no=$3,ap_no=$4,unit=$5,post=$6,supervisor=$7,years=$8,name=coalesce(nullif($9,''),name),phone=coalesce(nullif($10,''),phone),room_id=coalesce(nullif($11,''),room_id),agency=coalesce($12,agency),duty_role=coalesce($13,duty_role) where id=$1 returning code", [
    +req.params.id, p.rank, p.service_no, p.ap_no, p.unit, p.post, p.supervisor, p.years, clean(b.name, 80), clean(b.phone, 40), clean(b.room_id, 40), p.agency, p.duty_role,
  ]);
  if (!r.length) return res.status(404).json({ error: "Not found" });
  aud("CMD", "Updated profile of officer " + r[0].code);
  res.json({ ok: 1 });
}));
