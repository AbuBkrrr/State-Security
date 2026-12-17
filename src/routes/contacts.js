const {q,aud,h,app,auth} = require("../core");
// ---- contacts ----
app.get(
  "/api/contacts",
  auth(),
  h(async (req, res) => {
    const u = req.u;
    if (u.role == "obs") return res.json([]);
    if (u.role == "cmd")
      return res.json(await q("select * from contacts where tenant=$1 order by id desc", [u.tn]));
    const [r] = await q("select state from rooms where id=$1", [u.id]);
    res.json(
      await q(
        "select * from contacts where room_id=$1 or (room_id is null and tenant=$3 and (state is null or state=$2)) order by id desc",
        [u.id, r.state, u.tn],
      ),
    );
  }),
);
app.post(
  "/api/contacts",
  auth("cmd", "room"),
  h(async (req, res) => {
    const b = req.body;
    if (!b.name || !b.phone) return res.status(400).json({ error: "Name and phone required" });
    // a room, or a Command Center locked to a state, only holds contacts of its own state
    const fixed = req.u.role == "room" ? (await q("select state from rooms where id=$1", [req.u.id]))[0]?.state : (await q("select state from tenants where id=$1", [req.u.tn]))[0]?.state;
    if (fixed) b.state = fixed;
    await q(
      "insert into contacts(room_id,name,phone,role,level,state,loc,tenant) values($1,$2,$3,$4,$5,$6,$7,$8)",
      [
        req.u.role == "room" ? req.u.id : null,
        b.name,
        b.phone,
        b.role,
        b.level,
        b.state,
        b.loc || "",
        req.u.tn,
      ],
    );
    aud(req.u.id, "Added contact " + b.name);
    res.json({ ok: 1 });
  }),
);
app.delete(
  "/api/contacts/:id",
  auth("cmd", "room"),
  h(async (req, res) => {
    await q("delete from contacts where id=$1 and tenant=$3 and ($2::text is null or room_id=$2)", [
      req.params.id,
      req.u.role == "room" ? req.u.id : null,
      req.u.tn,
    ]);
    res.json({ ok: 1 });
  }),
);
// Verify the audit hash chain: recompute every entry's hash in order; report the first entry that does not match.
app.get(
  "/api/audit/verify",
  auth("cmd"),
  h(async (req, res) => {
    const rows = await q(
      "select id,seq,prev,hash,encode(sha256(convert_to(concat_ws('|',prev,seq,to_char(ts at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US'),coalesce(who,''),coalesce(action,''),coalesce(tenant,'')),'UTF8')),'hex') calc from audit where tenant=$1 and seq is not null order by seq",
      [req.u.tn],
    );
    let last = "GENESIS", n = 0;
    for (const r of rows) {
      if (r.prev != last || r.calc != r.hash || +r.seq != n + 1) return res.json({ ok: false, checked: n, broken_at: r.id, error: "Entry #" + r.id + " was changed, removed or inserted out of order" });
      last = r.hash; n++;
    }
    res.json({ ok: true, checked: n, head: last });
  }),
);
app.get(
  "/api/audit",
  auth("cmd"),
  h(async (req, res) =>
    res.json(await q("select * from audit where tenant=$1 order by id desc limit 500", [req.u.tn])),
  ),
);
