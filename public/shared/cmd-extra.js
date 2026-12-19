// Command Center screens from the NISIP design: Overview, Intelligence, Field Officers, Bounties & Rewards,
// Community, Organization and (Super Admin) Platform. Each screen draws from a small cache that refreshes itself.
const X = { t: {} };
let XR;
const xr = () => {
  clearTimeout(XR);
  XR = setTimeout(refresh, 80);
};
function need(k, p, ttl = 15000) {
  if (!X.t[k] || Date.now() - X.t[k] > ttl) {
    X.t[k] = Date.now();
    A.get(p)
      .then((v) => ((X[k] = v), xr()))
      .catch((e) => ((X[k + "_err"] = e.message), xr()));
  }
  return X[k];
}
const bust = (...ks) => ks.forEach((k) => (X.t[k] = 0));
const naira = (n) => "₦" + Number(n || 0).toLocaleString();
const ago = (t) => {
  if (!t) return "—";
  const s = (Date.now() - new Date(t)) / 1000;
  return s < 60 ? "just now" : s < 3600 ? Math.round(s / 60) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : new Date(t).toLocaleDateString();
};
async function act(p, b, msg, ...ks) {
  try {
    const r = await A.post(p, b);
    if (msg) toast(typeof msg == "function" ? msg(r) : msg);
    bust(...ks);
    loadAll();
    return r;
  } catch (e) {
    toast("❌ " + e.message);
  }
}
function modal(title, body, wide) {
  closeM();
  const w = document.createElement("div");
  w.id = "xm";
  w.setAttribute("role", "dialog");
  w.setAttribute("aria-modal", "true");
  w.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.6);z-index:9000;display:flex;align-items:center;justify-content:center;padding:14px;overflow:auto";
  w.innerHTML = `<div class="card" style="max-width:${wide ? 900 : 520}px;width:100%;margin:auto;max-height:94vh;overflow:auto"><div class="card-header"><h3>${title}</h3><button class="btn btn-outline btn-sm" onclick="closeM()" aria-label="Close"><i class="fas fa-xmark"></i></button></div><div id="xmb">${body}</div></div>`;
  w.onclick = (e) => {
    if (e.target == w) closeM(); // a handler that returns false would cancel every click inside (checkboxes would not tick)
  };
  document.body.appendChild(w);
  return w;
}
const closeM = () => document.getElementById("xm")?.remove();
const kv = (k, v) => `<div style="display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid #edf2f7"><span class="muted">${esc(k)}</span><b style="text-align:right">${v ?? "—"}</b></div>`;
const banner = (t, sub, right) =>
  `<div style="background:linear-gradient(135deg,#1a365d,#2b6cb0);color:#fff;border-radius:16px;padding:18px 22px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:20px"><div><div style="font-size:20px;font-weight:700">${t}</div><div style="opacity:.85;font-size:13px;margin-top:4px">${sub || ""}</div></div><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">${right || ""}</div></div>`;
const stat = (n, l, c, ic) =>
  `<div style="background:#f7fafc;border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;flex:1;min-width:110px"><div style="font-size:22px;font-weight:700;color:${c || "#1a365d"}">${ic ? `<i class="fas fa-${ic}" style="font-size:15px;margin-right:6px"></i>` : ""}${n ?? "—"}</div><div class="muted" style="margin-top:2px">${l}</div></div>`;
const row = (...a) => `<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px">${a.join("")}</div>`;
const card = (icon, t, body, right) => `<div class="card"><div class="card-header"><h3><i class="fas fa-${icon}"></i> ${t}</h3>${right ? `<div style="display:flex;gap:6px;flex-wrap:wrap">${right}</div>` : ""}</div>${body}</div>`;
const chip = (ok, t) => `<span class="tag" style="background:${ok ? "#f0fff4" : "#fff5f5"};color:${ok ? "#276749" : "#c53030"}"><i class="fas fa-circle" style="font-size:8px"></i> ${t}</span>`;
const dpill = (d) => `<span class="pill ${d == "high" ? "r" : d == "medium" ? "a" : "s"}">${esc(d || "—")}</span>`;
const empty = (t) => `<div class="muted" style="padding:10px 0">${t}</div>`;
const ISTAT = { new: ["New", "r"], open: ["Open", "r"], dispatched: ["Dispatched", "b"], enroute: ["En route", "b"], onscene: ["On scene", "a"], resolved: ["Resolved", "g"] };

// ====================== OVERVIEW ======================
function cOverview() {
  const ov = need("ov", "overview", 10000) || {},
    st_ = need("status", "status", 30000) || {},
    offs = need("offs", "field/officers", 15000) || [],
    net = need("net", "radio/net", 30000) || {},
    com = need("com", "community", 60000) || [],
    I = ov.incidents || {},
    S = ov.strength || {},
    hs = ov.hotspots || { top: [] },
    act_ = DATA.inc.filter((i) => i.status != "resolved");
  // hotspot rings: the centre of each hot LGA's recent incidents
  const hot = hs.top
    .map((h) => {
      const l = DATA.inc.filter((i) => i.lga == h.lga && i.lat != null);
      return l.length ? { ...h, lat: l.reduce((a, i) => a + i.lat, 0) / l.length, lng: l.reduce((a, i) => a + i.lng, 0) / l.length } : null;
    })
    .filter(Boolean);
  MS = { l: DATA.obs, inc: DATA.inc, units: DATA.units, off: offs, hot };
  const now = new Date();
  const alerts = ov.alerts || 0;
  const head = banner(
    "Command Center Overview",
    now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) + " · " + esc(ME.tenant || ""),
    `<button class="btn btn-sm" style="background:${alerts ? "#e53e3e" : "rgba(255,255,255,.15)"};color:#fff" onclick="showAlerts()" aria-label="${alerts} alerts"><i class="fas fa-bell"></i> ${alerts} alert${alerts == 1 ? "" : "s"}</button><button class="btn btn-sm" style="background:rgba(255,255,255,.15);color:#fff" onclick="bust('ov','status','offs');loadAll()"><i class="fas fa-rotate"></i> Refresh</button>`,
  );
  const strip = `<div class="search-bar" style="gap:16px;align-items:center;justify-content:space-between"><span><b style="color:#e53e3e">${I.active ?? 0}</b> active incidents</span><span><b style="color:#2b6cb0">${I.progress ?? 0}</b> in progress</span><span><b style="color:#38a169">${S.online ?? 0}</b> officers online</span><span><b style="color:#d69e2e">${ov.bolo ?? 0}</b> BOLO active</span><span><b>${ov.tips ?? 0}</b> new tips</span>${I.sos ? `<span class="pill r">🚨 ${I.sos} SOS</span>` : ""}</div>`;
  const incList = act_.length
    ? `<div class="incident-list">${act_
        .slice(0, 30)
        .map((i) => {
          const [l, c] = ISTAT[i.status] || [i.status, "s"];
          return `<div class="incident-item ${i.status == "dispatched" || i.status == "enroute" ? "blue" : i.status == "onscene" ? "yellow" : ""}"><div class="incident-info"><div class="title">${esc(i.type)} ${i.priority ? `<span class="pill ${i.priority == "high" || i.priority == "critical" ? "r" : "a"}">${esc(i.priority)}</span>` : ""}</div><div class="meta">${esc(i.lga || "")}${i.pu ? " · " + esc(i.pu) : ""} · ${ago(i.ts)} · <span class="pill ${c}">${l}</span>${i.unit ? " · " + esc(i.unit) : ""}</div></div><div style="display:flex;gap:6px">${i.status == "new" || i.status == "open" ? `<button class="btn btn-danger btn-sm" onclick="dispatchDlg(${i.id})">Dispatch</button>` : ""}<button class="btn btn-outline btn-sm" onclick="incView(${i.id})">View</button></div></div>`;
        })
        .join("")}</div>`
    : empty("No active incidents. 👍");
  const today = row(stat(I.today, "Incidents today"), stat(I.cleared, "Cleared today", "#38a169"), stat(I.arrests, "Arrests today", "#805ad5"), stat(I.avg_resp != null ? I.avg_resp + " min" : "—", "Avg response (24 h)", "#2b6cb0"));
  const hsHtml = hs.top.length
    ? hs.top
        .map(
          (h) =>
            `<div class="histogram-row"><div class="party-name" style="width:120px;overflow:hidden;text-overflow:ellipsis" title="${esc(h.lga)}">${esc(h.lga)}</div><div class="bar-bg"><div class="bar-fill" style="width:${h.risk}%;background:${h.risk > 70 ? "#e53e3e" : h.risk > 40 ? "#dd6b20" : "#d69e2e"}"></div></div><div class="pct">${h.risk}% <button class="btn btn-sm btn-outline" onclick="deployHot('${esc(h.lga).replace(/'/g, "\\'")}')">Deploy</button></div></div>`,
        )
        .join("") + `<div class="muted" style="margin-top:6px">${hs.accuracy != null ? "Measured accuracy " + hs.accuracy + "% (last 7 days, " + hs.sample + " incidents)" : "Accuracy appears once there are a few weeks of incidents"} · <b>${esc(hs.advice || "")}</b></div>`
    : empty("Hotspots appear once incidents are recorded (last 30 days, by LGA).");
  const bolo = (DATA.wl || []).filter((w) => w.status == "active").slice(0, 6);
  const boloHtml = bolo.length
    ? `<div class="contact-list">${bolo
        .map(
          (w) =>
            `<div class="contact-item"><div class="info"><div class="role">${w.kind == "vehicle" ? "🚗 " + esc(w.plate || "") + " " : "👤 "}${esc(w.name || w.descr || "")} ${dpill(w.danger)}${w.bounty ? ` <span class="pill g">${naira(w.bounty)}</span>` : ""}</div><div class="loc">${esc(w.reason || "")}${w.last_seen ? " · last seen " + esc(w.last_seen) : ""}</div></div><div style="display:flex;gap:4px;flex-wrap:wrap"><button class="btn btn-sm btn-outline" onclick="boloTrack(${w.id})">Track</button><button class="btn btn-sm btn-warn" onclick="boloAlert(${w.id})">Alert</button><button class="btn btn-sm btn-outline" onclick="boloNotify(${w.id})">Notify</button></div></div>`,
        )
        .join("")}</div>`
    : empty("No active BOLO entries. Add them on the Watchlist / BOLO tab.");
  const it = ov.intel || {};
  const intelHtml =
    row(stat(it.cleared, "ID checks cleared today", "#38a169", "circle-check"), stat(it.flagged, "Flagged today", "#e53e3e", "triangle-exclamation"), stat(it.wanted, "High-risk wanted", "#805ad5", "user-secret")) +
    (it.face ? `<div class="muted">Latest face lead: <b>${esc(it.face.subject_name)}</b> · ${ago(it.face.ts)} — confirm with ID before action</div>` : "") +
    `<div class="search-bar" style="margin-top:10px"><input id="ov_q" placeholder="Search name, alias, plate, phone, NIN… (use OR)" onkeydown="event.key=='Enter'&&ovSearch()"><button class="btn btn-primary" onclick="ovSearch()"><i class="fas fa-magnifying-glass"></i> Search</button></div>`;
  const on = offs.filter((o) => o.duty == "on");
  const offHtml =
    row(stat(S.online, "Online", "#38a169"), stat(S.patrol, "On patrol"), stat(S.scene, "On scene", "#d69e2e"), stat(S.enroute, "En route", "#2b6cb0"), stat(S.off, "Off duty", "#a0aec0")) +
    (on.length
      ? `<div class="contact-list" style="max-height:220px">${on
          .slice(0, 12)
          .map((o) => `<div class="contact-item"><div class="info"><div class="role">${esc((o.rank ? o.rank + " " : "") + o.name)} <span class="pill ${o.live ? "g" : "s"}">${o.live ? "live" : "no GPS"}</span></div><div class="loc">${esc(o.unit || o.lga || "")} · ${esc(o.avail || "")}</div></div><button class="btn btn-sm btn-outline" onclick="officerProfile(${o.id})">Profile</button></div>`)
          .join("")}</div>`
      : empty("No officer is on duty in the field app right now."));
  const gws = net.gateways || [];
  const radioHtml = `<div class="radio-module"><div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px"><div><b>${esc(net.name || "Command radio net")}</b><div style="font-size:12px;color:#a0aec0">${net.freq ? esc(net.freq) + " · " : ""}${net.radio_id ? "ID " + esc(net.radio_id) + " · " : ""}${esc(net.system || "PTT over IP")}</div></div><div style="font-size:12px;color:${PTT.on ? "#68d391" : "#a0aec0"}">${PTT.on ? "● On channel" + (PTT.room ? " · " + esc(PTT.room) : "") : "○ Not on channel"}<br><span id="ov_listen">…</span> listening</div></div>
    <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap"><button class="btn btn-primary" onclick="ovTalk()"><i class="fas fa-microphone"></i> Talk</button><button class="btn btn-outline" style="background:#2d3748;color:#fff;border-color:#4a5568" onclick="ovListen()"><i class="fas fa-headphones"></i> ${PTT.on ? "Leave" : "Listen"}</button><button class="btn btn-danger" onclick="ovEmergency()"><i class="fas fa-triangle-exclamation"></i> Emergency</button><button class="btn btn-outline" style="background:#2d3748;color:#fff;border-color:#4a5568" onclick="TAB='radio';render()"><i class="fas fa-list"></i> Log</button><button class="btn btn-outline btn-sm" style="background:#2d3748;color:#fff;border-color:#4a5568" onclick="netDlg()"><i class="fas fa-gear"></i></button></div>
    <div class="radio-log">${(DATA.radio || []).slice(0, 12).map((r) => `<div><span class="time">${TM(r.ts)}</span><span class="${r.alert ? "alert" : ""}">${esc(r.text)}</span></div>`).join("") || '<div class="time">No traffic yet</div>'}</div>
    <div style="margin-top:10px;font-size:12px;color:#a0aec0">Radio gateways (P25 / Tetra / analog): ${gws.length ? gws.map((g) => `<span style="color:${g.online ? "#68d391" : "#fc8181"}">● ${esc(g.name || g.room)}${g.system ? " (" + esc(g.system) + ")" : ""}${g.keying ? " TX" : ""}</span>`).join(" · ") : "none connected — see Help › Radio gateway"}</div></div>`;
  const comHtml = com.filter((p) => p.active).length
    ? com
        .filter((p) => p.active)
        .slice(0, 5)
        .map((p) => `<div class="incident-item ${p.level == "red" ? "" : p.level == "amber" ? "yellow" : "blue"}"><div class="incident-info"><div class="title">${p.kind == "alert" ? "⚠ " : "📰 "}${esc(p.title)}</div><div class="meta">${esc(p.place || p.lga || p.state || "")} · ${ago(p.ts)}</div></div></div>`)
        .join("")
    : empty("No community alerts or news posted.");
  const s = st_ || {},
    rd = s.radio || {};
  const sys = `<div class="search-bar" style="gap:10px;align-items:center">${chip(s.ok, "Database")}${chip(true, "Up " + Math.round((s.uptime_s || 0) / 3600) + " h")}${chip(!!s.last_backup && Date.now() - new Date(s.last_backup) < 86400000 * 2, "Backup " + (s.last_backup ? ago(s.last_backup) : "never"))}${chip(true, (s.records || 0).toLocaleString() + " records")}${chip(!rd.ptt_gateways || rd.ptt_online > 0, "Radio GW " + (rd.ptt_online || 0) + "/" + (rd.ptt_gateways || 0))}${chip(true, "SDR " + (rd.sdr_online || 0))}${(s.intel || []).map((p) => chip(p.ok, esc(p.name))).join("") || chip(true, "Intel: local watchlist")}${chip(s.livekit, "Live video")}</div>`;
  setTimeout(ovPresence, 50);
  return `${head}${strip}<div class="dashboard-grid"><div class="col">${cardMap(DATA.obs, "<span>🟣 Officer</span><span>🔵 Unit</span><span>🟠 Hotspot</span>").replace('style="flex:1"', "")}${card("triangle-exclamation", "Active Incidents", incList, `<span class="tag">${act_.length}</span>`)}${card("tower-broadcast", "Radio", radioHtml)}</div><div class="col">${card("chart-simple", "Today's Statistics", today)}${card("fire", "Predictive Hotspots (next 24 h)", hsHtml)}${card("user-shield", "BOLO Alerts", boloHtml, `<button class="btn btn-sm btn-outline" onclick="TAB='wl';render()">All</button>`)}${card("fingerprint", "Intelligence", intelHtml, `<button class="btn btn-sm btn-outline" onclick="TAB='intel';render()">Open</button>`)}${card("people-group", "Officer Status", offHtml, `<button class="btn btn-sm btn-outline" onclick="TAB='off';render()">All</button>`)}${card("newspaper", "Community Alerts & News", comHtml, `<button class="btn btn-sm btn-outline" onclick="TAB='com';render()">Manage</button>`)}</div></div>${card("server", "System Status", sys)}`;
}
async function ovPresence() {
  const e = $("#ov_listen");
  if (!e) return;
  try {
    e.textContent = (await A.get("ptt/presence" + (PTT.room ? "?room=" + encodeURIComponent(PTT.room) : ""))).listening;
  } catch {
    e.textContent = "—";
  }
}
function ovTalk() {
  PTT.open = true;
  localStorage.setItem("ptt_open", "1");
  if (!PTT.room && PTT.rooms()[0]) PTT.pick(PTT.rooms()[0].id);
  else if (!PTT.on) PTT.toggle();
  PTT.paint();
  toast("📻 Hold the blue button (or the space bar) to talk");
}
function ovListen() {
  if (!PTT.room && PTT.rooms()[0]) PTT.pick(PTT.rooms()[0].id);
  else PTT.toggle();
  setTimeout(render, 300);
}
async function ovEmergency() {
  const t = prompt("Emergency message to every room, officer and phone:", "EMERGENCY — all units stand by");
  if (t == null) return;
  act("radio/emergency", { text: t }, (r) => "🚨 Emergency sent to " + r.rooms + " room(s), " + r.delivered + " device(s)");
}
function netDlg() {
  const n = X.net || {};
  modal(
    '<i class="fas fa-tower-broadcast"></i> Radio network',
    `<input class="fi" id="rn_n" placeholder="Channel name" value="${esc(n.name || "")}"><input class="fi" id="rn_f" placeholder="Frequency (e.g. 851.0125 MHz)" value="${esc(n.freq || "")}"><input class="fi" id="rn_i" placeholder="Radio ID / talkgroup" value="${esc(n.radio_id || "")}"><select class="fi" id="rn_s">${["", "P25", "TETRA", "DMR", "Analog"].map((x) => `<option ${n.system == x ? "selected" : ""} value="${x}">${x || "System…"}</option>`).join("")}</select><div class="muted" style="margin-bottom:8px">A radio gateway (a donor radio + small PC, see Help) connects this channel to your P25 / Tetra / analog network.</div><button class="btn btn-primary" onclick="act('radio/net',{name:rn_n.value,freq:rn_f.value,radio_id:rn_i.value,system:rn_s.value},'Saved','net');closeM()">Save</button>`,
  );
}
async function deployHot(lga) {
  if (confirm("Send extra patrols to " + lga + " for the next 24 hours?")) act("hotspots/deploy", { lga }, (r) => "🚓 Patrol order sent to " + r.rooms + " room(s)");
}
function ovSearch() {
  X.iq = $("#ov_q").value;
  TAB = "intel";
  render();
  intelSearch();
}
function showAlerts() {
  const sos = DATA.inc.filter((i) => /^SOS/i.test(i.type) && i.status != "resolved"),
    cz = (DATA.cz || []).filter((c) => c.status == "new"),
    tips = (DATA.wh || []).filter((t) => (t.status || "new") == "new");
  modal(
    '<i class="fas fa-bell"></i> Alerts',
    (sos.length ? `<h4 style="color:#c53030;margin:6px 0">🚨 SOS</h4>` + sos.map((i) => `<div class="contact-item"><div class="info">${esc(i.type)} · ${esc(i.note || "")}<div class="loc">${ago(i.ts)}</div></div><button class="btn btn-sm btn-outline" onclick="closeM();incView(${i.id})">View</button></div>`).join("") : "") +
      (tips.length ? `<h4 style="margin:10px 0 6px">BOLO tips</h4>` + tips.slice(0, 10).map((t) => `<div class="contact-item"><div class="info">${esc(t.note || "Sighting")}<div class="loc">${esc(t.by_who || "")} · ${ago(t.ts)}</div></div><button class="btn btn-sm btn-outline" onclick="closeM();TAB='rw';render()">Review</button></div>`).join("") : "") +
      (cz.length ? `<h4 style="margin:10px 0 6px">Citizen reports</h4>` + cz.slice(0, 10).map((c) => `<div class="contact-item"><div class="info">${esc(c.type)} · ${esc(c.lga || "")}<div class="loc">${ago(c.ts)}</div></div><button class="btn btn-sm btn-outline" onclick="closeM();TAB='cz';render()">Open</button></div>`).join("") : "") ||
      empty("Nothing needs attention."),
  );
}
// ---- incidents: dispatch (unit or officer) and details ----
function dispatchDlg(id) {
  const i = DATA.inc.find((x) => x.id == id);
  if (!i) return;
  const offs = (X.offs || []).filter((o) => o.duty == "on" && o.active !== false),
    km = (o) => (o.lat != null && i.lat != null ? hav(i.lat, i.lng, o.lat, o.lng) : null);
  offs.sort((a, b) => (km(a) ?? 1e9) - (km(b) ?? 1e9));
  const units = DATA.units.filter((u) => u.room_id == i.room_id);
  modal(
    '<i class="fas fa-truck-fast"></i> Dispatch: ' + esc(i.type),
    `<div class="muted" style="margin-bottom:8px">${esc(i.lga || "")} ${esc(i.pu || "")} · ${esc(i.note || "")}</div><h4 style="margin:8px 0">Field officers (nearest first)</h4>${
      offs.length
        ? offs
            .slice(0, 10)
            .map((o) => `<div class="contact-item"><div class="info"><div class="role">${esc((o.rank ? o.rank + " " : "") + o.name)}</div><div class="loc">${esc(o.avail)}${km(o) != null ? " · " + km(o).toFixed(1) + " km · ETA " + Math.max(1, Math.round((km(o) / 40) * 60)) + " min" : ""}</div></div><button class="btn btn-sm btn-danger" onclick="act('incidents/${id}/dispatch',{officer_id:${o.id}},'Dispatched','ov');closeM()">Dispatch</button></div>`)
            .join("")
        : empty("No officer on duty in the field app.")
    }<h4 style="margin:12px 0 8px">Units</h4>${units.length ? units.map((u) => `<div class="contact-item"><div class="info"><div class="role">${esc(u.name)}</div><div class="loc">${esc(u.st)}</div></div><button class="btn btn-sm btn-danger" onclick="act('incidents/${id}/dispatch',{unit:'${esc(u.name).replace(/'/g, "\\'")}'},'Dispatched','ov');closeM()">Dispatch</button></div>`).join("") : empty("No units in this room.")}`,
  );
}
function incView(id) {
  const i = DATA.inc.find((x) => x.id == id);
  if (!i) return;
  const [l, c] = ISTAT[i.status] || [i.status, "s"];
  modal(
    '<i class="fas fa-circle-info"></i> Incident #' + i.id,
    kv("Type", esc(i.type)) +
      kv("Status", `<span class="pill ${c}">${l}</span>`) +
      kv("Priority", esc(i.priority || "normal")) +
      kv("Where", esc([i.state, i.lga, i.ward, i.pu].filter(Boolean).join(" › "))) +
      kv("Reported", DT(i.ts) + (i.source ? " · " + esc(i.source) : "")) +
      kv("Assigned", esc(i.unit || "—")) +
      kv("Dispatched", i.dispatched_at ? DT(i.dispatched_at) : "—") +
      kv("On scene", i.arrived_at ? DT(i.arrived_at) : "—") +
      kv("Resolved", i.resolved_at ? DT(i.resolved_at) + " · " + (i.arrests || 0) + " arrest(s)" : "—") +
      kv("Note", esc(i.note || "")) +
      (i.lat != null ? `<div style="margin:10px 0">${sv(i.lat, i.lng)} · <a target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${i.lat},${i.lng}">Directions</a></div>` : "") +
      `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${i.status != "resolved" ? `<button class="btn btn-danger" onclick="dispatchDlg(${i.id})">Dispatch</button><button class="btn btn-outline" onclick="act('incidents/${i.id}/arrive',{},'Marked on scene','ov');closeM()">On scene</button><button class="btn btn-success" onclick="resolveDlg(${i.id})">Resolve</button>` : ""}${i.code ? `<button class="btn btn-outline" onclick="closeM();selObs('${esc(i.code)}')">Feed</button>` : ""}</div>`,
  );
}
function resolveDlg(id) {
  const n = prompt("Resolve incident. Number of arrests made:", "0");
  if (n == null) return;
  act("incidents/" + id + "/resolve", { arrests: +n || 0 }, "✅ Resolved", "ov");
  closeM();
}
// ---- BOLO: track, alert, notify ----
async function boloTrack(id) {
  try {
    const r = await A.get("watchlist/" + id + "/track"),
      w = r.entry;
    modal(
      '<i class="fas fa-route"></i> Track: ' + esc(w.name || w.plate),
      kv("Kind", esc(w.kind)) + kv("Plate", esc(w.plate || "")) + kv("Reason", esc(w.reason || "")) + kv("Danger", dpill(w.danger)) + kv("Bounty", w.bounty ? naira(w.bounty) : "—") + kv("Last seen", esc(w.last_seen || "")) +
        `<h4 style="margin:12px 0 6px">Sightings (${r.sightings.length})</h4>` +
        (r.sightings.length
          ? `<div class="tw"><table><tr><th>When</th><th>By</th><th>Note</th><th>Where</th><th>Status</th></tr>${r.sightings.map((s) => `<tr><td>${DT(s.ts)}</td><td>${esc(s.by_who || "")}</td><td>${esc(s.note || "")}</td><td>${s.lat != null ? `<a target="_blank" rel="noopener" href="https://www.google.com/maps?q=${s.lat},${s.lng}">map</a>` : "—"}</td><td>${esc(s.status || "new")}</td></tr>`).join("")}</table></div>`
          : empty("No sightings reported yet.")),
      true,
    );
  } catch (e) {
    toast("❌ " + e.message);
  }
}
const boloAlert = (id) => confirm("Send this BOLO to every room, officer and phone?") && act("watchlist/" + id + "/alert", {}, (r) => "📣 BOLO sent · " + r.delivered + " device(s)");
async function boloNotify(id) {
  const ps = ((await A.get("integrations/partners").catch(() => [])) || []).filter((p) => p.enabled && p.direction != "in");
  modal(
    '<i class="fas fa-share-from-square"></i> Notify an agency',
    ps.length
      ? ps.map((p) => `<div class="contact-item"><div class="info"><div class="role">${esc(p.name)}</div></div><button class="btn btn-sm btn-primary" onclick="act('watchlist/${id}/notify',{partner_id:${p.id}},'Sent to ${esc(p.name).replace(/'/g, "")}');closeM()">Send</button></div>`).join("")
      : empty("No agency is connected yet. Add EFCC, police HQ or others under Developer / API → partners (direction: out)."),
  );
}

// ====================== OFFICER / CITIZEN PROFILES ======================
async function officerProfile(id) {
  const o = (X.offs || []).find((x) => x.id == id) || (await A.get("field/officers").then((l) => ((X.offs = l), l.find((x) => x.id == id))).catch(() => null));
  if (!o) return toast("Officer not found");
  const aw = await A.get("officers/" + id + "/awards").catch(() => []);
  modal(
    '<i class="fas fa-id-badge"></i> ' + esc((o.rank ? o.rank + " " : "") + o.name),
    `<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px"><span class="pill ${o.duty == "on" ? "g" : "s"}">${o.duty == "on" ? "On duty" : "Off duty"}</span><span class="pill b">${esc(o.avail || "available")}</span><span class="pill a">${esc(o.badge || "")} · ${o.points | 0} pts</span>${o.verified === false ? '<span class="pill r">Awaiting approval</span>' : ""}</div>` +
      kv("Agency", esc(o.agency || "—")) + kv("Duty role", esc(o.duty_role || "—")) + kv("Service no.", esc(o.service_no || "")) + kv("AP no.", esc(o.ap_no || "")) + kv("Unit", esc(o.unit || "")) + kv("Post", esc(o.post || "")) + kv("Supervisor", esc(o.supervisor || "")) + kv("Years of service", o.years ?? "—") + kv("Area", esc([o.state, o.lga, o.ward].filter(Boolean).join(" › "))) + kv("Phone", o.phone ? `<a href="tel:${esc(o.phone)}">${esc(o.phone)}</a>` : "—") + kv("Officer code", `<span class="mono">${esc(o.code)}</span>`) + kv("Last position", o.pos_at ? ago(o.pos_at) : "—") +
      `<h4 style="margin:12px 0 6px">Awards</h4>${aw.length ? aw.slice(0, 8).map((a) => `<div class="muted">🏅 ${esc(a.title)} · +${a.points} · ${new Date(a.ts).toLocaleDateString()}</div>`).join("") : empty("No awards yet.")}` +
      `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn btn-primary" onclick="awardDlg(${o.id})"><i class="fas fa-medal"></i> Award</button><button class="btn btn-outline" onclick="profileDlg(${o.id})"><i class="fas fa-pen"></i> Edit profile</button>${o.verified === false ? `<button class="btn btn-success" onclick="act('officers/${o.id}/approve',{approve:true},'Approved','offs');closeM()">Approve</button>` : ""}${o.lat != null ? `<a class="btn btn-outline" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${o.lat},${o.lng}">Map</a>` : ""}<button class="btn btn-outline" onclick="officerCard(${o.id})"><i class="fas fa-qrcode"></i> Sign-in</button></div>`,
  );
}
function awardDlg(id) {
  modal('<i class="fas fa-medal"></i> Give an award', `<input class="fi" id="aw_t" placeholder="For (e.g. Bravery at Kofar Mata)"><input class="fi" id="aw_p" type="number" value="50" min="0" placeholder="Points"><button class="btn btn-primary" onclick="act('officers/${id}/award',{title:aw_t.value,points:+aw_p.value},'🏅 Award given','offs','lb');closeM()">Give award</button>`);
}
function profileDlg(id) {
  const o = (X.offs || []).find((x) => x.id == id) || {};
  const f = (k, l, t) => `<input class="fi" id="pf_${k}" ${t ? 'type="' + t + '"' : ""} placeholder="${l}" value="${esc(o[k] ?? "")}" aria-label="${l}">`;
  modal(
    '<i class="fas fa-pen"></i> Officer profile',
    agySel("pf_agency", o.agency, false) + roleSel("pf_duty_role", o.duty_role) + f("rank", "Rank (e.g. Inspector)") + f("service_no", "Service number") + f("ap_no", "AP number") + f("unit", "Unit (e.g. Rapid Response Squad)") + f("post", "Post / station") + f("supervisor", "Supervisor") + f("years", "Years of service", "number") +
      `<button class="btn btn-primary" onclick="act('officers/${id}/profile',{agency:pf_agency.value,duty_role:pf_duty_role.value,rank:pf_rank.value,service_no:pf_service_no.value,ap_no:pf_ap_no.value,unit:pf_unit.value,post:pf_post.value,supervisor:pf_supervisor.value,years:pf_years.value},'Saved','offs');closeM()">Save</button>`,
  );
}
function citizenProfile(id) {
  const c = (X.cz || []).find((x) => x.id == id);
  if (!c) return toast("Citizen not found");
  modal(
    '<i class="fas fa-user"></i> ' + esc(c.name || "Citizen"),
    kv("Phone", `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>`) + kv("Email", esc(c.email || "")) + kv("NIN", esc(c.nin || "not given")) + kv("Area", esc([c.state, c.lga].filter(Boolean).join(" › "))) + kv("Address", esc(c.address || "")) + kv("Reports sent", c.reports ?? "—") + kv("Points", (c.points | 0) + " · " + esc(c.badge || "")) + kv("Joined", DT(c.ts)) + kv("Last active", ago(c.seen)) +
      `<div style="margin-top:12px"><button class="btn ${c.active ? "btn-danger" : "btn-success"}" onclick="act('citizens/${c.id}/active',{active:${!c.active}},'Saved','cz');closeM()">${c.active ? "Disable account" : "Enable account"}</button></div>`,
  );
}

// ====================== INTELLIGENCE ======================
function cIntel() {
  const pv = need("prov", "intel/providers", 60000) || [];
  const r = X.ires;
  const res = r
    ? `<div class="muted" style="margin:6px 0">${r.results.length} result(s) in ${r.ms} ms · ${r.sources.map((s) => (s.ok ? "✅ " : "⚠️ ") + esc(s.name) + (s.ok ? " (" + s.n + ")" : " — " + esc(s.error || ""))).join(" · ")}</div>${
        r.results.length
          ? `<div class="tw"><table class="stack"><tr><th>Match</th><th>Name / plate</th><th>Matched on</th><th>Danger</th><th>Status</th><th>Source</th><th></th></tr>${r.results
              .map(
                (x) =>
                  `<tr><td data-label="Match"><b>${Math.round((x.score ?? 1) * 100)}%</b></td><td data-label="Name">${x.kind == "vehicle" ? "🚗 " : "👤 "}${esc(x.name || "")}${x.plate ? " <span class='mono'>" + esc(x.plate) + "</span>" : ""}${x.alias ? "<br><span class='muted'>aka " + esc(x.alias) + "</span>" : ""}</td><td data-label="Matched on">${esc(x.field || "")}</td><td data-label="Danger">${dpill(x.danger)}</td><td data-label="Status">${esc(x.status || "")}</td><td data-label="Source">${esc(x.source || x.provider || "local")}</td><td>${x.id && !x.provider ? `<button class="btn btn-sm btn-outline" onclick="wlDetails(${x.id})">Details</button><button class="btn btn-sm btn-outline" onclick="boloTrack(${x.id})">Track</button>${x.status == "active" ? `<button class="btn btn-sm btn-warn" onclick="boloAlert(${x.id})">Alert</button>` : ""}` : ""}</td></tr>`,
              )
              .join("")}</table></div>`
          : empty("No match. Try fuzzy mode, an alias, or part of the plate.")
      }`
    : "";
  const search = card(
    "magnifying-glass",
    "Intelligence Search",
    `<div class="search-bar"><input id="iq" placeholder="Name, alias, plate, phone, NIN or reference — several with OR" value="${esc(X.iq || "")}" onkeydown="event.key=='Enter'&&intelSearch()" aria-label="Search terms"><select id="im" aria-label="Match mode"><option value="fuzzy" ${X.im != "exact" ? "selected" : ""}>Fuzzy (spelling variants)</option><option value="exact" ${X.im == "exact" ? "selected" : ""}>Exact</option></select><button class="btn btn-primary" onclick="intelSearch()"><i class="fas fa-magnifying-glass"></i> Search</button></div>${res}`,
  );
  const bulk = card(
    "file-arrow-up",
    "Bulk Upload (CSV)",
    `<div class="muted" style="margin-bottom:8px">Columns: <span class="mono">name, alias, plate, phone, nin, ref_no, reason, danger, source, bounty, descr</span> — first row is the header. Up to 5,000 rows.</div><input type="file" id="ibf" accept=".csv,text/csv" class="fi"><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-primary" onclick="intelBulk()"><i class="fas fa-upload"></i> Upload to watchlist</button><button class="btn btn-outline" onclick="intelTpl()"><i class="fas fa-download"></i> Template</button></div>`,
  );
  const face = card(
    "face-smile",
    "Face Match (assistive)",
    `<div class="muted" style="margin-bottom:8px">Compare ONE photo with the watchlist photos you enrolled. A match is a lead only — confirm with the person's ID document or the registry before any action. Nothing scans live cameras.</div><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-primary" onclick="faceSearch(false)"><i class="fas fa-image"></i> Choose photo</button><button class="btn btn-outline" onclick="faceSearch(true)"><i class="fas fa-camera"></i> Take photo</button></div><div id="fres">${X.fres || ""}</div>`,
  );
  const prov = card(
    "plug",
    "Connected Databases",
    `<div class="muted" style="margin-bottom:8px">INTERPOL, EFCC, NIMC, DSS, Police or any agency system that offers a search API. Each is asked in parallel; one being down never blocks the others. Keys are stored encrypted.</div>${
      pv.length
        ? pv.map((p) => `<div class="contact-item"><div class="info"><div class="role">${esc(p.name)} <span class="tag">${esc(p.kind)}</span> ${p.enabled === false ? '<span class="pill s">off</span>' : p.last_err_at && (!p.last_ok || p.last_err_at > p.last_ok) ? '<span class="pill r">error</span>' : p.last_ok ? '<span class="pill g">ok</span>' : ""}</div><div class="loc mono">${esc(p.url)}${p.last_err ? " · " + esc(p.last_err) : ""}</div></div><div style="display:flex;gap:4px"><button class="btn btn-sm btn-outline" onclick="act('intel/providers/${p.id}/test',{},(r)=>r.ok?'✅ Connected · '+r.matches+' result(s)':'⚠️ '+r.error,'prov')">Test</button><button class="btn btn-sm btn-outline" onclick="provDlg('${esc(p.id)}')">Edit</button><button class="btn btn-sm btn-danger" onclick="confirm('Remove ${esc(p.name).replace(/'/g, "")}?')&&act('intel/providers',{remove:'${esc(p.id)}'},'Removed','prov')">✕</button></div></div>`).join("")
        : empty("Only this Command Center's own watchlist is searched. Connect an agency below once it gives you API access.")
    }<button class="btn btn-outline" style="margin-top:10px" onclick="provDlg()"><i class="fas fa-plus"></i> Connect a database</button>`,
  );
  return banner("Intelligence", "Search the watchlist and connected agency databases · exact or fuzzy · bulk upload · assistive face match") + `<div class="dashboard-grid"><div class="col">${search}${face}</div><div class="col">${bulk}${prov}</div></div>`;
}
async function intelSearch() {
  const q_ = ($("#iq")?.value ?? X.iq ?? "").trim();
  X.iq = q_;
  X.im = $("#im")?.value || X.im || "fuzzy";
  if (q_.length < 2) return toast("Type at least 2 letters");
  try {
    X.ires = await A.get("intel/search?q=" + encodeURIComponent(q_) + "&mode=" + X.im);
    render();
  } catch (e) {
    toast("❌ " + e.message);
  }
}
async function intelBulk() {
  const f = $("#ibf")?.files[0];
  if (!f) return toast("Choose a CSV file first");
  try {
    const r = await A.f("intel/bulk", { method: "POST", body: await f.text(), headers: { "Content-Type": "text/csv" } });
    toast("✅ " + r.added + " added · " + r.skipped + " skipped");
    loadAll();
  } catch (e) {
    toast("❌ " + e.message);
  }
}
function intelTpl() {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["name,alias,plate,phone,nin,ref_no,reason,danger,source,bounty,descr\nMusa Example,Baba,,08030000000,,EFCC/2026/001,Fraud,high,efcc,500000,Tall; scar on left cheek\n,,KN-123-ABC,,,,Stolen vehicle,medium,police,0,Black Toyota Corolla\n"], { type: "text/csv" }));
  a.download = "watchlist-template.csv";
  a.click();
}
async function faceSearch(cam) {
  const f = await FACE.pick(cam);
  if (!f) return;
  const box = $("#fres");
  if (box) box.innerHTML = '<div class="muted" style="margin-top:8px">Analysing the photo…</div>';
  try {
    const d = await FACE.describe(f);
    if (!d.descriptor) throw new Error("No face found in that photo — use a clear, front-facing picture");
    const r = await A.post("intel/face", { descriptor: d.descriptor, place: "Command Center" });
    X.fres =
      `<div style="display:flex;gap:12px;margin-top:10px;flex-wrap:wrap"><img src="${d.photo}" alt="Photo checked" style="width:110px;border-radius:10px"><div style="flex:1;min-width:200px">${
        r.matches.length
          ? r.matches.map((m) => `<div class="contact-item"><div class="info"><div class="role">${esc(m.name)} · <b>${m.similarity}%</b> ${dpill(m.danger)}</div><div class="loc">${esc(m.reason || "")}</div></div><button class="btn btn-sm btn-outline" onclick="wlDetails(${m.id})">Details</button></div>`).join("")
          : empty("No watchlist face is close enough.")
      }<div class="muted" style="margin-top:6px">⚠ ${esc(r.note)}</div></div></div>`;
    render();
  } catch (e) {
    if (box) box.innerHTML = "";
    toast("❌ " + e.message);
  }
}
async function wlDetails(id) {
  const w = (DATA.wl || []).find((x) => x.id == id) || (await A.get("watchlist/" + id + "/track").then((r) => r.entry).catch(() => null));
  if (!w) return;
  const f = (k, l) => `<input class="fi" id="wd_${k}" placeholder="${l}" aria-label="${l}" value="${esc(w[k] ?? "")}">`;
  modal(
    '<i class="fas fa-user-shield"></i> ' + esc(w.name || w.plate),
    `${w.has_photo || w.photo ? `<img id="wd_img" alt="Enrolled photo" style="width:120px;border-radius:10px;margin-bottom:8px;display:none">` : ""}${f("nin", "NIN")}${f("phone", "Phone")}${f("ref_no", "Reference (e.g. INTERPOL notice, EFCC case)")}${f("last_seen", "Last seen (place)")}<select class="fi" id="wd_source">${["local", "interpol", "efcc", "nimc", "dss", "police"].map((s) => `<option ${w.source == s ? "selected" : ""}>${s}</option>`).join("")}</select><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-primary" onclick="act('watchlist/${id}/details',{nin:wd_nin.value,phone:wd_phone.value,ref_no:wd_ref_no.value,last_seen:wd_last_seen.value,source:wd_source.value},'Saved');closeM()">Save</button><button class="btn btn-outline" onclick="faceEnroll(${id})"><i class="fas fa-face-smile"></i> ${w.has_face ? "Replace" : "Add"} face photo</button><button class="btn btn-outline" onclick="bountyDlg(${id},${w.bounty || 0})"><i class="fas fa-sack-dollar"></i> Bounty</button></div>`,
  );
  if (w.has_photo || w.photo)
    A.get("watchlist/" + id + "/photo")
      .then((b) => {
        const i = $("#wd_img");
        if (i && b instanceof Blob) (i.src = URL.createObjectURL(b)), (i.style.display = "");
      })
      .catch(() => {});
}
async function faceEnroll(id) {
  const f = await FACE.pick(true);
  if (!f) return;
  toast("Analysing the photo…");
  try {
    const d = await FACE.describe(f);
    if (!d.descriptor) throw new Error("No face found in that photo");
    if (d.faces > 1) toast("Several faces found — the largest one was used");
    await A.post("watchlist/" + id + "/face", { descriptor: d.descriptor, photo: d.photo });
    toast("✅ Face photo enrolled");
    closeM();
    loadAll();
  } catch (e) {
    toast("❌ " + e.message);
  }
}
function provDlg(id) {
  const p = (X.prov || []).find((x) => x.id == id) || {};
  modal(
    '<i class="fas fa-plug"></i> ' + (id ? "Edit" : "Connect") + " a database",
    `<select class="fi" id="pv_k">${["interpol", "efcc", "nimc", "dss", "police", "custom"].map((k) => `<option ${p.kind == k ? "selected" : ""}>${k}</option>`).join("")}</select><input class="fi" id="pv_n" placeholder="Name (e.g. EFCC wanted list)" value="${esc(p.name || "")}"><input class="fi" id="pv_u" placeholder="Search URL (https://…)" value="${esc(p.url || "")}"><input class="fi" id="pv_key" type="password" placeholder="${p.has_key ? "API key (leave empty to keep)" : "API key / token"}"><label class="muted" style="display:block;margin-bottom:8px"><input type="checkbox" id="pv_e" ${p.enabled !== false ? "checked" : ""}> Enabled</label><div class="muted" style="margin-bottom:8px">The system POSTs <span class="mono">{"query":"…","mode":"exact|fuzzy"}</span> with <span class="mono">Authorization: Bearer &lt;key&gt;</span> and expects <span class="mono">{"matches":[{name,alias,plate,reason,danger,ref_no}]}</span>. Ask the agency for this, or put a small adapter in front of their API.</div><button class="btn btn-primary" onclick="act('intel/providers',{id:${id ? `'${esc(id)}'` : "undefined"},kind:pv_k.value,name:pv_n.value,url:pv_u.value,key:pv_key.value,enabled:pv_e.checked},'Saved','prov');closeM()">Save</button>`,
  );
}

// ====================== FIELD OFFICERS ======================
function cOfficers() {
  const offs = need("offs", "field/officers", 15000) || [],
    lb = need("lb", "leaderboard", 60000) || [],
    inv = need("inv", "invites", 60000) || [],
    ev = need("ev", "evidence", 30000) || [];
  const pend = offs.filter((o) => o.verified === false);
  const list = offs.length
    ? `<div class="tw"><table class="stack"><tr><th>Officer</th><th>Unit / post</th><th>Duty</th><th>Status</th><th>Points</th><th>Last seen</th><th></th></tr>${offs
        .map(
          (o) =>
            `<tr><td data-label="Officer"><b>${esc((o.rank ? o.rank + " " : "") + o.name)}</b><br><span class="muted mono">${esc(o.code)}</span>${o.verified === false ? ' <span class="pill r">pending</span>' : ""}</td><td data-label="Unit">${esc(o.unit || "")}${o.post ? " · " + esc(o.post) : ""}</td><td data-label="Duty"><span class="pill ${o.duty == "on" ? "g" : "s"}">${o.duty == "on" ? "on" : "off"}</span></td><td data-label="Status">${esc(o.avail || "")}${o.live ? " 📍" : ""}</td><td data-label="Points">${o.points | 0} · ${esc(o.badge)}</td><td data-label="Seen">${ago(o.pos_at || o.seen)}</td><td><button class="btn btn-sm btn-outline" onclick="officerProfile(${o.id})">Profile</button></td></tr>`,
        )
        .join("")}</table></div>`
    : empty("No field officers yet. Invite them below, or add officers under Situation Rooms.");
  const invHtml = `<div class="muted" style="margin-bottom:8px">An invite code lets an officer sign up in the app (/signup). You approve them before they can sign in.</div><div class="search-bar"><input id="iv_n" placeholder="Note (e.g. Division 3 patrol)"><input id="iv_d" type="number" value="14" min="1" max="90" style="max-width:90px" aria-label="Days valid"><button class="btn btn-primary" onclick="newInvite()"><i class="fas fa-plus"></i> Create invite</button></div>${inv
    .slice(0, 8)
    .map((i) => `<div class="contact-item"><div class="info"><div class="role mono">${esc(i.code)}</div><div class="loc">${esc(i.note || "")} · ${i.used_by ? "used by " + esc(i.used_name || "#" + i.used_by) : new Date(i.expires) < new Date() ? "expired" : "valid until " + new Date(i.expires).toLocaleDateString()}</div></div>${i.used_by ? "" : `<button class="btn btn-sm btn-outline" onclick="inviteShow('${esc(i.code)}')"><i class="fas fa-qrcode"></i></button>`}</div>`)
    .join("")}`;
  const lbHtml = lb.length ? lb.slice(0, 10).map((o, n) => `<div class="histogram-row"><div class="party-name" style="width:24px">${n + 1}</div><div style="flex:1">${esc((o.rank ? o.rank + " " : "") + o.name)}</div><span class="tag">${esc(o.badge)}</span><div class="pct">${o.points} pts</div></div>`).join("") : empty("Points come from resolved incidents, arrests, confirmed sightings and awards.");
  const evHtml = ev.length
    ? `<div class="tw"><table><tr><th>When</th><th>Officer</th><th>Kind</th><th>Note</th><th></th></tr>${ev.map((e) => `<tr><td>${DT(e.ts)}</td><td>${esc(e.officer || "")}</td><td>${esc(e.kind)}</td><td>${esc(e.note || "")}${e.incident_id ? " · #" + e.incident_id : ""}</td><td><button class="btn btn-sm btn-outline" onclick="A.dl('evidence/${e.id}/file','evidence-${e.id}.${(e.mime || "").includes("video") ? "webm" : "jpg"}')">Open</button></td></tr>`).join("")}</table></div>`
    : empty("Photos and videos that officers capture in the field app appear here.");
  return (
    banner("Field Officers", offs.filter((o) => o.duty == "on").length + " on duty · " + offs.length + " total" + (pend.length ? " · " + pend.length + " awaiting approval" : ""), `<button class="btn btn-sm" style="background:rgba(255,255,255,.15);color:#fff" onclick="dispPhoneDlg()"><i class="fas fa-phone"></i> Dispatch phone</button><a class="btn btn-sm" style="background:rgba(255,255,255,.15);color:#fff" href="/officer/" target="_blank"><i class="fas fa-mobile-screen"></i> Officer app</a>`) +
    (pend.length ? card("user-clock", "Awaiting approval", pend.map((o) => `<div class="contact-item"><div class="info"><div class="role">${esc((o.rank ? o.rank + " " : "") + o.name)}</div><div class="loc">${esc(o.phone || "")} · ${esc(o.service_no || "no service no.")}</div></div><div style="display:flex;gap:4px"><button class="btn btn-sm btn-success" onclick="act('officers/${o.id}/approve',{approve:true},'Approved','offs')">Approve</button><button class="btn btn-sm btn-danger" onclick="act('officers/${o.id}/approve',{approve:false},'Rejected','offs')">Reject</button></div></div>`).join("")) + "<div style='height:20px'></div>" : "") +
    `<div class="dashboard-grid"><div class="col">${card("people-group", "Officer Status", list)}${card("photo-film", "Field Evidence", evHtml)}</div><div class="col">${card("envelope-open-text", "Invite Officers", invHtml)}${card("trophy", "Leaderboard", lbHtml)}</div></div>`
  );
}
async function newInvite() {
  const r = await act("invites", { note: $("#iv_n").value, days: +$("#iv_d").value || 14 }, null, "inv");
  if (r) inviteShow(r.code);
}
function inviteShow(code) {
  const link = ORIGIN + "/signup#invite=" + code;
  credModal({ title: "Officer invite", lines: [["Invite code", code], ["Sign up at", link.replace(/^https?:\/\//, "")]], link, note: "Share this with the officer. They sign up with the code, then you approve them on Field Officers." });
}
function dispPhoneDlg() {
  modal('<i class="fas fa-phone"></i> Dispatch phone', `<div class="muted" style="margin-bottom:8px">The number the officer app's "Call Dispatch" button rings.</div><input class="fi" id="dp_n" placeholder="+234…" inputmode="tel"><button class="btn btn-primary" onclick="act('settings/dispatch-phone',{phone:dp_n.value},'Saved');closeM()">Save</button>`);
}

// ====================== BOUNTIES & REWARDS ======================
function cRewards() {
  const tips = need("tips", "tips", 15000) || [],
    rw = need("rw", "rewards", 15000) || [],
    pc = need("pc", "payouts/config", 60000) || {};
  const sum = (s) => rw.filter((x) => s.includes(x.status)).reduce((a, x) => a + x.amount, 0);
  const newTips = tips.filter((t) => (t.status || "new") == "new");
  const tipHtml = newTips.length
    ? newTips
        .map(
          (t) =>
            `<div class="contact-item"><div class="info"><div class="role">${t.kind == "vehicle" ? "🚗 " + esc(t.plate || "") : "👤 " + esc(t.name || "")} ${t.bounty ? `<span class="pill g">${naira(t.bounty)}</span>` : ""}</div><div class="loc">${esc(t.note || "")} · ${esc(t.citizen_name || t.by_who || "")}${t.citizen_phone ? " · " + esc(t.citizen_phone) : ""} · ${ago(t.ts)}${t.lat != null ? ` · <a target="_blank" rel="noopener" href="https://www.google.com/maps?q=${t.lat},${t.lng}">map</a>` : ""}</div></div><div style="display:flex;gap:4px">${t.has_photo ? `<button class="btn btn-sm btn-outline" title="Photo the sender took" onclick="tipPhoto(${t.id})"><i class="fas fa-camera"></i> Photo</button>` : ""}<button class="btn btn-sm btn-success" onclick="confirm('Confirm this tip was right? The sender earns the bounty.')&&act('tips/${t.id}/review',{decision:'confirm'},(r)=>r.reward?'✅ Confirmed · reward queued':'✅ Confirmed','tips','rw')">Confirm</button><button class="btn btn-sm btn-danger" onclick="act('tips/${t.id}/review',{decision:'reject'},'Rejected','tips')">Reject</button></div></div>`,
        )
        .join("")
    : empty("No new tips. Citizens and informants send them from Bounty Hunt.");
  const bl = (DATA.wl || []).filter((w) => w.status == "active");
  const bHtml = bl.length ? `<div class="contact-list">${bl.map((w) => `<div class="contact-item"><div class="info"><div class="role">${w.kind == "vehicle" ? "🚗 " + esc(w.plate || "") : "👤 " + esc(w.name || "")} ${dpill(w.danger)}</div><div class="loc">${esc(w.reason || "")}</div></div><div style="display:flex;gap:6px;align-items:center"><b>${w.bounty ? naira(w.bounty) : "no bounty"}</b><button class="btn btn-sm btn-outline" onclick="bountyDlg(${w.id},${w.bounty || 0})">Set</button></div></div>`).join("")}</div>` : empty("Add BOLO entries on the Watchlist tab, then set a bounty here.");
  const czr = (DATA.cz || []).filter((c) => c.citizen_id && !c.reward).slice(0, 10);
  const czHtml = czr.length ? czr.map((c) => `<div class="contact-item"><div class="info"><div class="role">${esc(c.type)} · ${esc(c.lga || "")}</div><div class="loc">${esc(c.note || "")} · ${ago(c.ts)} · ${esc(c.status)}</div></div><button class="btn btn-sm btn-success" onclick="reportReward(${c.id})">Reward</button></div>`).join("") : empty("Reports sent by signed-in citizens that proved true can be rewarded here.");
  const rwHtml = rw.length
    ? `<div class="tw"><table class="stack"><tr><th>Earner</th><th>For</th><th>Amount</th><th>Account</th><th>Status</th><th></th></tr>${rw
        .map(
          (r) =>
            `<tr><td data-label="Earner"><b>${esc(r.earner_name || r.earner)}</b><br><span class="muted">${esc(r.earner_phone || "")}</span></td><td data-label="For">${esc(r.note || r.kind)}</td><td data-label="Amount"><b>${naira(r.amount)}</b></td><td data-label="Account">${r.account ? esc(r.account.bank + " " + r.account.account_no) + "<br><span class='muted'>" + esc(r.account.account_name || "") + "</span>" : '<span class="muted">not added yet</span>'}</td><td data-label="Status"><span class="pill ${r.status == "paid" ? "g" : r.status == "rejected" ? "s" : r.status == "approved" ? "b" : r.status == "failed" ? "r" : "a"}">${esc(r.status)}</span>${r.pay_ref ? "<br><span class='muted mono'>" + esc(r.pay_ref) + "</span>" : ""}${r.pay_err ? "<br><span class='muted'>" + esc(r.pay_err) + "</span>" : ""}</td><td>${r.status == "pending" ? `<button class="btn btn-sm btn-success" onclick="act('rewards/${r.id}/approve',{},'Approved','rw')">Approve</button><button class="btn btn-sm btn-danger" onclick="act('rewards/${r.id}/reject',{},'Rejected','rw')">Reject</button>` : ""}${r.status == "approved" || r.status == "failed" ? `<button class="btn btn-sm btn-primary" onclick="payDlg(${r.id})">Pay</button>` : ""}</td></tr>`,
        )
        .join("")}</table></div>`
    : empty("Rewards appear here when you confirm a tip or reward a report. Officers earn points, not cash.");
  const pcHtml = `<div class="muted" style="margin-bottom:8px">Pay rewards to bank accounts through Paystack or Flutterwave transfers, or pay by hand and record the reference.</div>${kv("Rail", esc(pc.rail || "manual"))}${kv("Connected", pc.connected ? "yes" + (pc.own_key ? " (your key)" : " (platform key)") : "no")}<button class="btn btn-outline" style="margin-top:10px" onclick="payCfgDlg()"><i class="fas fa-gear"></i> Payout settings</button>`;
  return (
    banner("Bounties & Rewards", "Citizens and informants earn cash for confirmed tips and true reports · officers earn points and awards", `<span class="tag" style="background:rgba(255,255,255,.15);color:#fff">Pending ${naira(sum(["pending", "approved"]))}</span><span class="tag" style="background:rgba(255,255,255,.15);color:#fff">Paid ${naira(sum(["paid"]))}</span>`) +
    `<div class="dashboard-grid"><div class="col">${card("bullseye", "Tips to review", tipHtml, `<span class="tag">${newTips.length}</span>`)}${card("money-check-dollar", "Payout queue", rwHtml)}</div><div class="col">${card("sack-dollar", "Bounties on BOLO entries", bHtml)}${card("phone-volume", "Report & Earn", czHtml)}${card("building-columns", "Payout rail", pcHtml)}</div></div>`
  );
}
function bountyDlg(id, cur) {
  modal('<i class="fas fa-sack-dollar"></i> Bounty', `<div class="muted" style="margin-bottom:8px">Paid to the citizen or informant whose tip you confirm. 0 removes the bounty.</div><input class="fi" id="bn_a" type="number" min="0" step="1000" value="${cur}" aria-label="Amount in naira"><button class="btn btn-primary" onclick="act('watchlist/${id}/bounty',{amount:+bn_a.value},'Bounty saved');closeM()">Save</button>`);
}
function reportReward(id) {
  const a = prompt("Reward for this report (₦):", "5000");
  if (a != null) act("citizen/reports/" + id + "/reward", { amount: +a }, "✅ Reward queued for approval", "rw");
}
function payDlg(id) {
  const pc = X.pc || {};
  modal(
    '<i class="fas fa-money-bill-transfer"></i> Pay reward',
    `${pc.connected && pc.rail != "manual" ? `<button class="btn btn-primary" style="width:100%;margin-bottom:12px" onclick="act('rewards/${id}/pay',{},(r)=>'✅ Paid · '+r.rail+' '+r.ref,'rw');closeM()"><i class="fas fa-bolt"></i> Send now via ${esc(pc.rail)}</button><div class="muted" style="text-align:center;margin-bottom:12px">— or —</div>` : ""}<input class="fi" id="py_r" placeholder="Reference of a payment you made by hand"><button class="btn btn-outline" onclick="act('rewards/${id}/pay',{ref:py_r.value},'✅ Recorded as paid','rw');closeM()">Record manual payment</button>`,
  );
}
function payCfgDlg() {
  const pc = X.pc || {};
  modal(
    '<i class="fas fa-building-columns"></i> Payout settings',
    `<select class="fi" id="pr_r">${["manual", "paystack", "flutterwave"].map((r) => `<option ${pc.rail == r ? "selected" : ""}>${r}</option>`).join("")}</select><input class="fi" id="pr_k" type="password" placeholder="Secret key (sk_live_… / FLWSECK-…) — empty keeps the current one"><div class="muted" style="margin-bottom:8px">Platform keys available: Paystack ${pc.platform?.paystack ? "✅" : "—"} · Flutterwave ${pc.platform?.flutterwave ? "✅" : "—"}. Your own key overrides the platform's. Stored encrypted.</div><button class="btn btn-primary" onclick="act('payouts/config',{rail:pr_r.value,key:pr_k.value},'Saved','pc');closeM()">Save</button>`,
  );
}

// ====================== COMMUNITY & CITIZENS ======================
function cCommunity() {
  const com = need("com", "community", 30000) || [],
    cz = need("cz", "citizens", 30000) || [];
  X.cz = cz;
  const form = `<div class="search-bar" style="flex-direction:column"><div style="display:flex;gap:8px;flex-wrap:wrap"><select id="cm_k" aria-label="Kind"><option value="alert">⚠ Safety alert</option><option value="news">📰 News / update</option></select><select id="cm_l" aria-label="Level"><option value="amber">Amber</option><option value="red">Red</option><option value="info">Info</option></select><input id="cm_p" placeholder="Place (e.g. Kano Municipal)"></div><input id="cm_t" placeholder="Title"><textarea id="cm_b" class="fi" rows="3" placeholder="Message to citizens"></textarea><button class="btn btn-primary" onclick="act('community',{kind:cm_k.value,level:cm_l.value,place:cm_p.value,title:cm_t.value,body:cm_b.value},'📣 Posted','com')"><i class="fas fa-bullhorn"></i> Post</button></div>`;
  const list = com.length ? com.map((p) => `<div class="incident-item ${p.level == "red" ? "" : p.level == "amber" ? "yellow" : "blue"}" style="${p.active ? "" : "opacity:.55"}"><div class="incident-info"><div class="title">${p.kind == "alert" ? "⚠ " : "📰 "}${esc(p.title)}</div><div class="meta">${esc(p.body || "")}</div><div class="meta">${esc(p.place || p.lga || p.state || "")} · ${DT(p.ts)}</div></div><button class="btn btn-sm btn-outline" onclick="act('community/${p.id}/active',{active:${!p.active}},'Saved','com')">${p.active ? "Hide" : "Show"}</button></div>`).join("") : empty("Nothing posted yet. Posts appear in the citizen app.");
  const czl = cz.length
    ? `<div class="tw"><table class="stack"><tr><th>Citizen</th><th>Phone</th><th>Area</th><th>Reports</th><th>Points</th><th>Status</th><th></th></tr>${cz.map((c) => `<tr><td data-label="Citizen"><b>${esc(c.name || "")}</b></td><td data-label="Phone">${esc(c.phone)}</td><td data-label="Area">${esc(c.lga || c.state || "")}</td><td data-label="Reports">${c.reports ?? ""}</td><td data-label="Points">${c.points | 0} · ${esc(c.badge)}</td><td data-label="Status">${pill(c.active ? "active" : "inactive")}</td><td><button class="btn btn-sm btn-outline" onclick="citizenProfile(${c.id})">Profile</button></td></tr>`).join("")}</table></div>`
    : empty("Citizens sign up at /signup or in the report app.");
  return banner("Community", "Safety alerts and news for citizens · citizen accounts", `<a class="btn btn-sm" style="background:rgba(255,255,255,.15);color:#fff" href="/report" target="_blank"><i class="fas fa-mobile-screen"></i> Citizen app</a>`) + `<div class="dashboard-grid"><div class="col">${card("bullhorn", "New post", form)}${card("newspaper", "Alerts & News", list)}</div><div class="col">${card("users", "Citizens (" + cz.length + ")", czl)}</div></div>`;
}

// ====================== ORGANIZATION ======================
function cOrg() {
  const o = need("org", "org", 60000) || {},
    inv = need("inv", "invites", 60000) || [];
  const pct = o.seats ? Math.min(100, Math.round((100 * (o.used || 0)) / o.seats)) : 0;
  return (
    banner(esc(o.name || ME.tenant || "Organization"), "Organization admin · plan, seats, staff and activity") +
    `<div class="dashboard-grid"><div class="col">${card(
      "id-card",
      "Plan & seats",
      kv("Plan", esc(o.plan || "Standard")) + kv("Type", esc(o.org_type || "")) + kv("Region", esc(o.region || o.state || "")) + kv("Status", esc(o.status || "active")) +
        `<div style="margin:12px 0 4px" class="muted">Seats used ${o.used || 0} / ${o.seats || "—"} (${o.operators || 0} operators · ${o.officers || 0} officers${o.pending ? " · " + o.pending + " pending" : ""})</div><div class="bar-bg"><div class="bar-fill" style="width:${pct}%;background:${pct > 90 ? "#e53e3e" : "#2b6cb0"}"></div></div><div class="muted" style="margin-top:8px">More seats or a different plan: ask the platform administrator.</div>`,
    )}${card(
      "user-tie",
      "Staff & officers",
      `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px"><button class="btn btn-primary" onclick="TAB='off';render()"><i class="fas fa-people-group"></i> Field officers</button><button class="btn btn-outline" onclick="TAB='set';render()"><i class="fas fa-user-gear"></i> Operators</button><button class="btn btn-outline" onclick="newInvite2()"><i class="fas fa-envelope-open-text"></i> Invite officer</button></div>${inv.slice(0, 6).map((i) => `<div class="muted">🎟 <span class="mono">${esc(i.code)}</span> · ${esc(i.note || "")} · ${i.used_by ? "used" : "open"}</div>`).join("")}`,
    )}</div><div class="col">${card("clock-rotate-left", "Activity", `<div class="contact-list" style="max-height:520px">${(DATA.aud || []).slice(0, 60).map((a) => `<div class="contact-item"><div class="info"><div class="role">${esc(a.action)}</div><div class="loc">${esc(a.who)} · ${DT(a.ts)}</div></div></div>`).join("") || empty("No activity yet.")}</div>`)}</div></div>`
  );
}
async function newInvite2() {
  const r = await act("invites", { note: "", days: 14 }, null, "inv");
  if (r) inviteShow(r.code);
}

// ====================== PLATFORM (Super Admin) ======================
function cPlatform() {
  const orgs = need("orgs", "admin/orgs", 30000) || [],
    us = need("users", "admin/users", 60000) || { users: [], counts: {} },
    hl = need("health", "admin/health", 30000) || { components: [] },
    sec = need("sec", "admin/security", 30000) || [],
    po = need("po", "admin/payouts", 60000) || { rewards: [] };
  X.utab = X.utab || "all";
  const pend = orgs.filter((o) => o.status == "pending");
  const orgHtml = orgs.length
    ? `<div class="tw"><table class="stack"><tr><th>Organization</th><th>Type</th><th>Region</th><th>Contact</th><th>Seats</th><th>Status</th><th></th></tr>${orgs
        .map(
          (o) =>
            `<tr><td data-label="Organization"><b>${esc(o.name)}</b><br><span class="muted">${esc(o.plan || "")}</span></td><td data-label="Type">${esc(o.org_type || "")}</td><td data-label="Region">${esc(o.region || o.state || "")}</td><td data-label="Contact">${esc(o.contact_name || "")}<br><span class="muted">${esc(o.contact_phone || "")} ${esc(o.contact_email || "")}</span></td><td data-label="Seats">${o.used} / ${o.seats || "—"}</td><td data-label="Status"><span class="pill ${o.status == "pending" ? "a" : o.status == "rejected" ? "s" : o.active ? "g" : "s"}">${esc(o.status)}</span></td><td>${o.status == "pending" ? `<button class="btn btn-sm btn-success" onclick="orgApprove(${o.id})">Approve</button><button class="btn btn-sm btn-danger" onclick="confirm('Reject ${esc(o.name).replace(/'/g, "")}?')&&act('admin/orgs/${o.id}/reject',{},'Rejected','orgs')">Reject</button>` : `<button class="btn btn-sm btn-outline" onclick="planDlg(${o.id},'${esc(o.plan || "Standard")}',${o.seats || 50})">Plan</button>`}</td></tr>`,
        )
        .join("")}</table></div>`
    : empty("No organizations.");
  const ul = us.users.filter((u) => X.utab == "all" || u.type.toLowerCase().includes(X.utab));
  const uHtml = `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">${["all", "admin", "officer", "citizen"].map((k) => `<button class="btn btn-sm ${X.utab == k ? "btn-primary" : "btn-outline"}" onclick="X.utab='${k}';render()">${k[0].toUpperCase() + k.slice(1)}</button>`).join("")}<span class="muted" style="align-self:center">${us.counts.ops || 0} operators · ${us.counts.officers || 0} officers · ${us.counts.citizens || 0} citizens · ${us.counts.informants || 0} informants</span></div><div class="tw" style="max-height:420px;overflow:auto"><table><tr><th>Type</th><th>Name</th><th>Organization</th><th>Status</th><th></th></tr>${ul
    .slice(0, 300)
    .map((u) => `<tr><td>${esc(u.type)}</td><td>${esc(u.name || "")}${u.phone ? "<br><span class='muted'>" + esc(u.phone) + "</span>" : ""}</td><td>${esc(u.org || "")}</td><td>${pill(u.status == "active" ? "active" : u.status == "pending" ? "suspended" : "inactive")}</td><td>${u.type == "Officer" && u.status == "pending" ? `<button class="btn btn-sm btn-success" onclick="act('admin/officers/${u.id}/verify',{},'Verified','users')">Verify</button>` : ""}${u.type == "Citizen" ? `<button class="btn btn-sm btn-outline" onclick="act('admin/citizens/${u.id}/active',{active:${u.status != "active"}},'Saved','users')">${u.status == "active" ? "Disable" : "Enable"}</button>` : ""}</td></tr>`)
    .join("")}</table></div>`;
  const hHtml = hl.components.map((c) => `<div class="contact-item"><div class="info"><div class="role">${c.ok ? "🟢" : "🔴"} ${esc(c.name)}</div><div class="loc">${esc(c.detail)}</div></div></div>`).join("") + (hl.disk ? `<div class="muted" style="margin-top:8px">Disk ${Math.round(hl.disk.free / 1e9)} GB free of ${Math.round(hl.disk.total / 1e9)} GB · memory ${Math.round(hl.mem.used / 1e9)} / ${Math.round(hl.mem.total / 1e9)} GB · last backup ${hl.last_backup ? ago(hl.last_backup) : "never"}</div>` : "");
  const sHtml = `<div class="tw" style="max-height:360px;overflow:auto"><table><tr><th>Time</th><th>Who</th><th>Organization</th><th>Event</th></tr>${sec.map((a) => `<tr><td>${DT(a.ts)}</td><td>${esc(a.who)}</td><td>${esc(a.org || "")}</td><td style="white-space:normal">${esc(a.action)}</td></tr>`).join("")}</table></div>`;
  const pHtml = `${row(stat(naira(po.pending), "Pending / approved", "#d69e2e"), stat(naira(po.paid), "Paid", "#38a169"))}<div class="tw" style="max-height:300px;overflow:auto"><table><tr><th>Organization</th><th>Earner</th><th>For</th><th>Amount</th><th>Status</th></tr>${po.rewards.map((r) => `<tr><td>${esc(r.org || "")}</td><td>${esc(r.earner_name || "")}</td><td>${esc(r.note || r.kind)}</td><td>${naira(r.amount)}</td><td>${esc(r.status)}${r.pay_rail ? " · " + esc(r.pay_rail) : ""}</td></tr>`).join("")}</table></div><div class="muted" style="margin-top:6px">Each Command Center approves and pays its own rewards.</div>`;
  return (
    banner("Platform Administration", orgs.length + " organizations" + (pend.length ? " · " + pend.length + " awaiting approval" : ""), `<a class="btn btn-sm" style="background:rgba(255,255,255,.15);color:#fff" href="/signup" target="_blank"><i class="fas fa-user-plus"></i> Sign-up page</a>`) +
    `${card("building", "Organizations", orgHtml)}<div style="height:20px"></div><div class="dashboard-grid"><div class="col">${card("users", "Users", uHtml)}${card("money-check-dollar", "Payouts (all organizations)", pHtml)}</div><div class="col">${card("heart-pulse", "System health", hHtml)}${card("shield-halved", "Security log", sHtml)}</div></div>`
  );
}
async function orgApprove(id) {
  const o = (X.orgs || []).find((x) => x.id == id) || {};
  const seats = prompt("Approve " + o.name + ". Number of seats:", o.seats || 50);
  if (seats == null) return;
  const r = await act("admin/orgs/" + id + "/approve", { seats: +seats, plan: o.plan || "Standard" }, null, "orgs", "users");
  if (r) credModal({ title: "Organization approved: " + o.name, lines: [["Operator", r.operator], ["Passcode", r.passcode || "the password chosen at sign-up"], ["Sign in at", ORIGIN.replace(/^https?:\/\//, "") + "/command/"]], link: r.passcode ? loginLink("cmd", r.operator, r.passcode) : "", note: r.note || "" });
}
function planDlg(id, plan, seats) {
  modal('<i class="fas fa-id-card"></i> Plan & seats', `<select class="fi" id="pl_p">${["Starter", "Standard", "Enterprise", "Government"].map((p) => `<option ${p == plan ? "selected" : ""}>${p}</option>`).join("")}</select><input class="fi" id="pl_s" type="number" min="1" value="${seats}" aria-label="Seats"><button class="btn btn-primary" onclick="act('admin/orgs/${id}/plan',{plan:pl_p.value,seats:+pl_s.value},'Saved','orgs');closeM()">Save</button>`);
}

// the photo a citizen or informant attached to a tip, shown full size
async function tipPhoto(id) {
  try {
    const u = URL.createObjectURL(await A.get("tips/" + id + "/photo")), bg = document.createElement("div");
    bg.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.8);z-index:9600;display:grid;place-items:center;padding:20px;cursor:zoom-out";
    bg.innerHTML = `<img src="${u}" alt="Photo sent with the tip" style="max-width:100%;max-height:90vh;border-radius:10px">`;
    bg.onclick = () => { URL.revokeObjectURL(u); bg.remove(); };
    document.body.appendChild(bg);
  } catch (e) { toast("❌ " + e.message); }
}
