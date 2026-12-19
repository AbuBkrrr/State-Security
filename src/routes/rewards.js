const { q, qsys, h, app, auth, aud, bus, E, seal, unseal, getS, setS } = require("../core");
// ---- Bounty Hunt / Report & Earn ----
// The Command Center puts a cash bounty (₦) on a wanted person or vehicle (a BOLO entry) and can reward a citizen report.
// Citizens and informants send tips (sightings) or reports; when the Command Center CONFIRMS one, a reward is created
// for the person who sent it: pending -> approved -> paid (or rejected). Nobody is paid for signing up.
// Officers are never paid bounties for doing their job: they earn POINTS and AWARDS (commendations) instead.
const who = (u) => (u.role == "cmd" ? "CMD:" + (u.name || "") : u.role == "officer" ? "OFFICER:" + u.name : u.role == "citizen" ? "CITIZEN:" + u.id : u.id);
const earnerOf = (u) => (u.role == "citizen" ? "citizen:" + u.id : u.role == "obs" ? "obs:" + u.id : null);
const naira = (n) => "₦" + Number(n || 0).toLocaleString("en-NG");

// officer points + award (used by incidents, sightings and the Command Center's "give award")
async function award(tn, officerId, title, points, by) {
  if (!officerId) return;
  await qsys("insert into officer_awards(tenant,officer_id,title,points,by_who) values($1,$2,$3,$4,$5)", [tn, officerId, String(title).slice(0, 160), points | 0, by || "system"]);
  await qsys("update officers set points=coalesce(points,0)+$2 where id=$1", [officerId, points | 0]);
}
// badge from points (citizens and officers): Bronze 1-3, Silver 1-3, Gold 1-3, then Platinum
function badge(p) {
  p = p | 0;
  const tiers = [["Bronze", 0], ["Silver", 1500], ["Gold", 5000], ["Platinum", 15000]];
  let t = tiers[0];
  for (const x of tiers) if (p >= x[1]) t = x;
  if (t[0] == "Platinum") return "Platinum";
  const next = tiers[tiers.indexOf(t) + 1][1],
    step = (next - t[1]) / 3;
  return t[0] + " " + Math.min(3, 1 + Math.floor((p - t[1]) / step));
}
module.exports = { award, badge, earnerOf };

// ---- Command Center: set or change the bounty on a BOLO entry ----
app.post(
  "/api/watchlist/:id/bounty",
  auth("cmd"),
  h(async (req, res) => {
    const amt = Math.max(0, Math.min(100000000, Math.round(+req.body.amount || 0)));
    const r = await q("update watchlist set bounty=$2 where id=$1 returning id,name,plate", [+req.params.id, amt]);
    if (!r.length) return res.sendStatus(404);
    aud("CMD:" + req.u.name, "Bounty on BOLO #" + r[0].id + " (" + (r[0].name || r[0].plate) + ") set to " + naira(amt), req.u.tn);
    res.json({ ok: 1 });
  }),
);

// ---- open bounties: anyone signed in (citizen app, informant app, officer app). Citizens see bounties of every
// command covering their state; others see their own command's. Only what the public needs: no internal notes.
app.get(
  "/api/bounties",
  auth("citizen", "obs", "officer", "cmd", "room"),
  h(async (req, res) => {
    const cols = "w.id,w.kind,w.name,w.alias,w.plate,w.descr,w.danger,w.bounty,w.last_seen,w.ts,(w.photo is not null) has_photo";
    if (req.u.role == "citizen") {
      const st = req.u.cz.state;
      return res.json(
        await qsys(
          "select " + cols + ",t.name command from watchlist w join tenants t on t.id=w.tenant where w.status='active' and w.bounty>0 and t.active and ($1::text is null or t.state is null or t.state='' or t.state=$1) order by w.bounty desc limit 100",
          [st || null],
        ),
      );
    }
    res.json(await q("select " + cols + " from watchlist w where w.status='active' and w.bounty>0 order by w.bounty desc limit 100"));
  }),
);

// ---- a tip: a citizen or informant reports seeing a wanted person / vehicle (a "sighting" with who sent it) ----
app.post(
  "/api/bounties/:id/tip",
  auth("citizen", "obs"),
  h(async (req, res) => {
    const u = req.u,
      id = +req.params.id,
      note = String(req.body.note || "").trim().slice(0, 1000);
    if (!note) return res.status(400).json({ error: "Say where and when you saw them" });
    const [w] =
      u.role == "citizen"
        ? await qsys("select id,tenant,name,plate from watchlist where id=$1 and status='active'", [id])
        : await q("select id,tenant,name,plate from watchlist where id=$1 and status='active'", [id]);
    if (!w) return res.sendStatus(404);
    const lat = isFinite(+req.body.lat) ? +req.body.lat : null,
      lng = isFinite(+req.body.lng) ? +req.body.lng : null;
    // an optional photo the sender took of the person / vehicle (JPEG/PNG/WebP, up to about 700 KB; the app shrinks it first)
    const ph = String(req.body.photo || "");
    if (ph && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(ph) || ph.length > 1000000)) return res.status(400).json({ error: "The photo must be a JPEG, PNG or WebP picture under 700 KB" });
    const [x] = await qsys(
      "insert into watch_hits(tenant,watch_id,by_who,note,lat,lng,citizen_id,status,photo) values($1,$2,$3,$4,$5,$6,$7,'new',$8) returning id",
      [w.tenant, w.id, who(u), note, lat, lng, u.role == "citizen" ? u.id : null, ph || null],
    );
    await qsys("insert into audit(who,action,tenant) values($1,$2,$3)", [who(u), "Tip on BOLO #" + w.id + " (" + (w.name || w.plate) + ")" + (ph ? " with photo" : ""), w.tenant]);
    bus.notify(w.tenant);
    res.json({ ok: 1, id: x.id });
  }),
);

// ---- Command Center: review tips. Confirm = the tip was right (arrest / recovery): the sender earns the bounty. ----
app.get(
  "/api/tips",
  auth("cmd"),
  h(async (req, res) =>
    res.json(
      await q(
        "select hh.id,hh.tenant,hh.watch_id,hh.by_who,hh.note,hh.lat,hh.lng,hh.ts,hh.citizen_id,hh.status,hh.reviewed_by,(hh.photo is not null) has_photo,w.name,w.plate,w.kind,w.bounty,w.danger,c.name citizen_name,c.phone citizen_phone from watch_hits hh join watchlist w on w.id=hh.watch_id left join citizens c on c.id=hh.citizen_id order by (hh.status='new') desc, hh.id desc limit 200",
      ),
    ),
  ),
);
// the photo a citizen or informant attached to a tip
app.get(
  "/api/tips/:id/photo",
  auth("cmd"),
  h(async (req, res) => {
    const [t] = await q("select photo from watch_hits where id=$1", [+req.params.id]);
    const m = String(t?.photo || "").match(/^data:(image\/[a-z]+);base64,(.+)$/);
    if (!m) return res.sendStatus(404);
    res.type(m[1]).send(Buffer.from(m[2], "base64"));
  }),
);
app.post(
  "/api/tips/:id/review",
  auth("cmd"),
  h(async (req, res) => {
    const ok = req.body.decision == "confirm";
    const [t] = await q("select hh.*,w.bounty,w.name,w.plate,w.id wid from watch_hits hh join watchlist w on w.id=hh.watch_id where hh.id=$1", [+req.params.id]);
    if (!t) return res.sendStatus(404);
    if (t.status != "new") return res.status(409).json({ error: "Already reviewed" });
    await q("update watch_hits set status=$2,reviewed_by=$3 where id=$1", [t.id, ok ? "confirmed" : "rejected", "CMD:" + req.u.name]);
    let reward = null;
    if (ok) {
      // who sent it: a citizen, an informant (code) or an officer (points only)
      const earner = t.citizen_id ? "citizen:" + t.citizen_id : /^OBS-/i.test(t.by_who || "") ? "obs:" + t.by_who : null;
      if (earner && t.bounty > 0) {
        const nm = t.citizen_id ? (await qsys("select name,phone from citizens where id=$1", [t.citizen_id]))[0] : (await q("select name from observers where code=$1", [t.by_who]))[0];
        [reward] = await q(
          "insert into rewards(tenant,kind,watch_id,hit_id,earner,earner_name,earner_phone,amount,note) values(app_tn(),'bounty',$1,$2,$3,$4,$5,$6,$7) returning *",
          [t.wid, t.id, earner, nm?.name || t.by_who, nm?.phone || null, t.bounty, "Bounty: " + (t.name || t.plate)],
        );
      }
      if (t.citizen_id) await qsys("update citizens set points=points+100 where id=$1", [t.citizen_id]);
      if (/^OFFICER:/.test(t.by_who || "")) {
        const [o] = await q("select id from officers where name=$1 limit 1", [t.by_who.slice(8)]);
        if (o) await award(req.u.tn, o.id, "Confirmed sighting: " + (t.name || t.plate), 30, "CMD:" + req.u.name);
      }
    }
    aud("CMD:" + req.u.name, "Tip #" + t.id + " " + (ok ? "CONFIRMED" : "rejected") + (reward ? " · reward " + naira(reward.amount) + " to " + reward.earner_name : ""), req.u.tn);
    res.json({ ok: 1, reward });
  }),
);

// ---- Command Center: reward a citizen report (Report & Earn) when it proved true ----
app.post(
  "/api/citizen/reports/:id/reward",
  auth("cmd"),
  h(async (req, res) => {
    const amt = Math.max(0, Math.min(10000000, Math.round(+req.body.amount || 0)));
    const [r] = await q("select * from citizen_reports where id=$1", [+req.params.id]);
    if (!r) return res.sendStatus(404);
    if (!r.citizen_id) return res.status(400).json({ error: "This report was sent anonymously, so there is nobody to reward" });
    if (r.reward > 0) return res.status(409).json({ error: "This report already has a reward" });
    const [c] = await qsys("select name,phone from citizens where id=$1", [r.citizen_id]);
    await q("update citizen_reports set reward=$2 where id=$1", [r.id, amt]);
    const [w] = await q(
      "insert into rewards(tenant,kind,report_id,earner,earner_name,earner_phone,amount,note) values(app_tn(),'report',$1,$2,$3,$4,$5,$6) returning *",
      [r.id, "citizen:" + r.citizen_id, c?.name, c?.phone, amt, "Report #" + r.id + " · " + r.type],
    );
    await qsys("update citizens set points=points+50 where id=$1", [r.citizen_id]);
    aud("CMD:" + req.u.name, "Reward " + naira(amt) + " for citizen report #" + r.id, req.u.tn);
    res.json(w);
  }),
);

// ---- payout queue (Command Center): approve, reject, pay ----
app.get(
  "/api/rewards",
  auth("cmd"),
  h(async (req, res) => {
    const l = await q("select * from rewards order by case status when 'pending' then 0 when 'approved' then 1 else 2 end, id desc limit 300");
    const acc = await qsys("select earner,bank,account_no,account_name from payout_accounts where earner=any($1)", [l.map((x) => x.earner)]);
    const m = Object.fromEntries(acc.map((a) => [a.earner, a]));
    res.json(l.map((x) => ({ ...x, account: m[x.earner] ? { bank: m[x.earner].bank, account_no: "••••" + String(m[x.earner].account_no).slice(-4), account_name: m[x.earner].account_name } : null })));
  }),
);
app.post(
  "/api/rewards/:id/:act",
  auth("cmd"),
  h(async (req, res) => {
    const act = req.params.act;
    const [r] = await q("select * from rewards where id=$1", [+req.params.id]);
    if (!r) return res.sendStatus(404);
    if (act == "approve" || act == "reject") {
      if (r.status != "pending") return res.status(409).json({ error: "Only a pending reward can be " + act + "d" });
      await q("update rewards set status=$2,approved_by=$3,approved_at=now() where id=$1", [r.id, act == "approve" ? "approved" : "rejected", "CMD:" + req.u.name]);
      aud("CMD:" + req.u.name, "Reward #" + r.id + " " + act + "d (" + naira(r.amount) + " to " + r.earner_name + ")", req.u.tn);
      return res.json({ ok: 1 });
    }
    if (act == "pay") {
      if (r.status != "approved") return res.status(409).json({ error: "Approve the reward first" });
      const manual = String(req.body.ref || "").trim().slice(0, 80);
      const p = await require("./payouts").pay(req.u.tn, r, manual);
      if (!p.ok) {
        await q("update rewards set pay_err=$2 where id=$1", [r.id, p.error]);
        return res.status(400).json({ error: p.error });
      }
      await q("update rewards set status='paid',paid_at=now(),pay_ref=$2,pay_rail=$3,pay_err=null where id=$1", [r.id, p.ref, p.rail]);
      aud("CMD:" + req.u.name, "PAYOUT " + naira(r.amount) + " to " + r.earner_name + " via " + p.rail + " (" + p.ref + ")", req.u.tn);
      return res.json({ ok: 1, ref: p.ref, rail: p.rail });
    }
    res.sendStatus(404);
  }),
);

// ---- my earnings (citizen / informant) and where to be paid ----
app.get(
  "/api/earnings",
  auth("citizen", "obs"),
  h(async (req, res) => {
    const e = earnerOf(req.u);
    const l = await qsys("select r.id,r.kind,r.amount,r.status,r.note,r.ts,r.paid_at,t.name command from rewards r left join tenants t on t.id=r.tenant where r.earner=$1 order by r.id desc limit 100", [e]);
    const sum = (s) => l.filter((x) => s.includes(x.status)).reduce((a, x) => a + x.amount, 0);
    const [acc] = await qsys("select bank,bank_code,account_no,account_name from payout_accounts where earner=$1", [e]);
    const tips = await qsys("select hh.id,hh.status,hh.ts,w.name,w.plate,w.bounty from watch_hits hh join watchlist w on w.id=hh.watch_id where " + (req.u.role == "citizen" ? "hh.citizen_id=$1" : "hh.by_who=$1") + " order by hh.id desc limit 50", [req.u.role == "citizen" ? req.u.id : req.u.id]);
    res.json({ history: l, pending: sum(["pending", "approved"]), paid: sum(["paid"]), confirmed: tips.filter((t) => t.status == "confirmed").length, tips, account: acc ? { ...acc, account_no: "••••" + String(acc.account_no).slice(-4) } : null });
  }),
);
app.post(
  "/api/earnings/account",
  auth("citizen", "obs"),
  h(async (req, res) => {
    const b = req.body || {},
      no = String(b.account_no || "").replace(/\D/g, "");
    if (no.length != 10) return res.status(400).json({ error: "Enter the 10-digit account number (NUBAN)" });
    if (!String(b.bank || "").trim()) return res.status(400).json({ error: "Choose your bank" });
    await qsys(
      "insert into payout_accounts(earner,bank,bank_code,account_no,account_name) values($1,$2,$3,$4,$5) on conflict(earner) do update set bank=$2,bank_code=$3,account_no=$4,account_name=$5,updated=now()",
      [earnerOf(req.u), String(b.bank).slice(0, 80), String(b.bank_code || "").slice(0, 10), no, String(b.account_name || "").slice(0, 80)],
    );
    res.json({ ok: 1 });
  }),
);

// ---- officer awards (points + commendations) ----
app.post(
  "/api/officers/:id/award",
  auth("cmd"),
  h(async (req, res) => {
    const title = String(req.body.title || "").trim().slice(0, 160),
      pts = Math.max(0, Math.min(10000, Math.round(+req.body.points || 0)));
    if (!title) return res.status(400).json({ error: "Name the award (e.g. Commendation for bravery)" });
    const [o] = await q("select id,name from officers where id=$1", [+req.params.id]);
    if (!o) return res.sendStatus(404);
    await award(req.u.tn, o.id, title, pts, "CMD:" + req.u.name);
    aud("CMD:" + req.u.name, "Award to officer " + o.name + ": " + title + " (+" + pts + " pts)", req.u.tn);
    res.json({ ok: 1 });
  }),
);
app.get(
  "/api/officers/:id/awards",
  auth("cmd", "room"),
  h(async (req, res) => res.json(await q("select * from officer_awards where officer_id=$1 order by id desc limit 100", [+req.params.id]))),
);
app.get(
  "/api/leaderboard",
  auth("cmd", "room", "officer"),
  h(async (req, res) => {
    const l = await q("select id,name,rank,unit,lga,coalesce(points,0) points from officers where active order by points desc nulls last, name limit 20");
    res.json(l.map((o) => ({ ...o, badge: badge(o.points) })));
  }),
);
