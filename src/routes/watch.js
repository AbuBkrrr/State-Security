const {qsys,hit,path,crypto,SECRET,h,app,auth,su} = require("../core");
// ---- Explainer-video page + first-party viewing analytics (platform administrator only) ----
// Share https://<domain>/watch?ref=<label>. The page reports when the video was opened, played, how far it got and
// how many seconds were really watched. No third-party tracker; no names, phone numbers or IP addresses are stored
// (a per-day salted hash of the IP lets us count different viewers). Same device id as the pitch page.
app.get("/watch", (req, res) => res.sendFile(path.join(__dirname, "..", "..", "public", "watch", "index.html")));
const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
const num = (v, max) => Math.max(0, Math.min(max, +v || 0));
function parseUA(ua) {
  ua = ua || "";
  return {
    device: /Mobi|Android.+Mobile|iPhone|iPod/.test(ua) ? "Mobile" : /iPad|Tablet|Android/.test(ua) ? "Tablet" : "Desktop",
    os: /Windows/.test(ua) ? "Windows" : /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /Linux/.test(ua) ? "Linux" : "Other",
    browser: /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Other",
  };
}
app.post(
  "/api/watch/event",
  h(async (req, res) => {
    if (hit("wv:" + req.ip, 240, 60000)) return res.sendStatus(429);
    const b = req.body || {};
    if (!/^[A-Za-z0-9_-]{12,64}$/.test(String(b.sid || ""))) return res.status(400).json({ error: "bad session" });
    const ua = clip(req.headers["user-agent"], 400) || "", d = parseUA(ua),
      vid = /^[A-Za-z0-9_-]{16,64}$/.test(String(b.vid || "")) ? String(b.vid) : null,
      dsig = crypto.createHmac("sha256", SECRET).update([ua, b.screen, b.tz, req.headers["accept-language"]].join("|")).digest("hex").slice(0, 16),
      iph = crypto.createHmac("sha256", SECRET).update((req.ip || "") + new Date().toISOString().slice(0, 10)).digest("hex").slice(0, 32);
    const dur = num(b.dur, 36000), pos = Math.min(num(b.pos, 36000), dur || 36000), secs = Math.min(num(b.secs, 36000), (dur || 36000) * 3);
    await qsys(
      `insert into watch_views(sid,ref,vid,dsig,device,os,browser,referrer,iph,played,secs,max_pos,dur,cta)
       values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       on conflict(sid) do update set updated=now(),played=watch_views.played or excluded.played,secs=greatest(watch_views.secs,excluded.secs),
         max_pos=greatest(watch_views.max_pos,excluded.max_pos),dur=greatest(watch_views.dur,excluded.dur),cta=watch_views.cta or excluded.cta`,
      [b.sid, clip(b.ref, 60), vid, dsig, d.device, d.os, d.browser, clip(req.headers["referer"], 300), iph, !!b.played, secs, pos, dur, !!b.cta],
    );
    res.json({ ok: 1 });
  }),
);
app.get(
  "/api/watch/stats",
  auth("cmd"),
  su,
  h(async (req, res) => {
    const days = Math.min(90, Math.max(1, +req.query.days || 30)), w = "ts > now() - interval '" + days + " days'", DK = "coalesce(vid,dsig,iph)";
    const PCT = "case when dur>0 then max_pos/dur else 0 end", DONE = "(dur>0 and max_pos>=dur*0.95)";
    const [tot] = await qsys(
      `select count(*)::int opens,count(*) filter (where played)::int plays,count(distinct ${DK}) filter (where played)::int viewers,
         coalesce(round((sum(secs)/60)::numeric,1),0)::float watch_min,coalesce(round((avg(${PCT}) filter (where played)*100)::numeric),0)::int avg_pct,
         count(*) filter (where ${DONE})::int completed,count(*) filter (where cta)::int cta,
         count(*) filter (where played and ${PCT}>=.25)::int r25,count(*) filter (where played and ${PCT}>=.5)::int r50,count(*) filter (where played and ${PCT}>=.75)::int r75
       from watch_views where ${w}`,
    );
    const by = (col) => qsys(`select coalesce(${col},'(unknown)') k,count(*)::int n,count(*) filter (where played)::int plays,coalesce(round((avg(${PCT}) filter (where played)*100)::numeric),0)::int pct from watch_views where ${w} group by 1 order by n desc limit 25`);
    res.json({
      days, total: tot,
      byRef: await qsys(`select coalesce(nullif(ref,''),'(no label)') k,count(*)::int opens,count(*) filter (where played)::int plays,count(distinct ${DK})::int viewers,
          coalesce(round((avg(${PCT}) filter (where played)*100)::numeric),0)::int pct,count(*) filter (where ${DONE})::int completed from watch_views where ${w} group by 1 order by opens desc limit 50`),
      byDevice: await by("device"), byOs: await by("os"), byBrowser: await by("browser"), byReferrer: await by("nullif(referrer,'')"),
      byDay: await qsys(`select to_char(ts::date,'YYYY-MM-DD') k,count(*)::int n,count(*) filter (where played)::int plays from watch_views where ${w} group by 1 order by 1`),
      recent: await qsys(`select ts,ref,device,os,browser,played,round(secs)::int secs,round(dur)::int dur,round((${PCT})*100)::int pct,cta from watch_views where ${w} order by ts desc limit 60`),
    });
  }),
);
