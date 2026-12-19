// Managed Handsets — state-issued phones enrolled with the State Security Device Manager (Android Enterprise device owner).
// Used by the Command Center and the Situation Room. Talks to /api/mdm/*.
let MDM = null, MDMQR = null, MDMBUSY = 0;
const MDM_APPS = { officer: "Field Officer", observer: "Informant", room: "Situation Room" };
async function mdmLoad() {
  if (MDMBUSY) return;
  MDMBUSY = 1;
  try {
    const [d, e] = await Promise.all([A.get("mdm/devices"), A.get("mdm/enroll")]);
    MDM = { ...d, enroll: e };
  } catch (x) {
    MDM = { err: x.message };
  }
  MDMBUSY = 0;
  render();
}
function mdmAgo(t) {
  if (!t) return "never";
  const s = Math.max(0, (Date.now() - new Date(t).getTime()) / 1000);
  return s < 60 ? Math.round(s) + " s ago" : s < 3600 ? Math.round(s / 60) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : new Date(t).toLocaleDateString();
}
function mdmM(title, body) {
  document.getElementById("mdmx")?.remove();
  const w = document.createElement("div");
  w.id = "mdmx";
  w.setAttribute("role", "dialog");
  w.setAttribute("aria-modal", "true");
  w.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.6);z-index:9000;display:flex;align-items:center;justify-content:center;padding:14px;overflow:auto";
  w.innerHTML = `<div class="card" style="max-width:620px;width:100%;margin:auto;max-height:94vh;overflow:auto"><div class="card-header"><h3>${title}</h3><button class="btn btn-outline btn-sm" onclick="document.getElementById('mdmx').remove()" aria-label="Close"><i class="fas fa-xmark"></i></button></div>${body}</div>`;
  w.onclick = (e) => {
    if (e.target == w) w.remove();
  };
  document.body.appendChild(w);
}
function cDevices() {
  if (!MDM) {
    mdmLoad();
    return `<div class="card"><div class="muted">Loading managed handsets…</div></div>`;
  }
  if (MDM.err) return `<div class="card"><div class="muted">⚠️ ${esc(MDM.err)}</div><button class="btn btn-outline" style="margin-top:10px" onclick="MDM=null;render()">Retry</button></div>`;
  const dv = MDM.devices || [],
    on = dv.filter((d) => d.online).length;
  const head = `<div class="card"><div class="card-header"><h3><i class="fas fa-mobile-screen-button"></i> Managed Handsets</h3><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-outline btn-sm" onclick="MDM=null;render()"><i class="fas fa-rotate"></i> Refresh</button><button class="btn btn-primary btn-sm" onclick="mdmEnrolDlg()"><i class="fas fa-qrcode"></i> Enrol handsets</button></div></div>
    <div class="muted" style="font-size:13px">State-issued phones run the <b>State Security Device Manager</b> as device owner: it installs the assigned app, grants its permissions, blocks its removal and takes commands from here. Personal phones are never enrolled — enrolment needs a factory reset and your QR code.</div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">${[["Enrolled", dv.length, "mobile-screen-button"], ["Online now", on, "signal"], ["Kiosk mode", dv.filter((d) => d.kiosk).length, "lock"], ["Commands waiting", dv.reduce((a, d) => a + (d.pending || 0), 0), "hourglass-half"]].map(([l, n, i]) => `<div style="flex:1;min-width:130px;background:#f7fafc;border:1px solid #e2e8f0;border-radius:12px;padding:10px 14px"><div class="muted" style="font-size:12px"><i class="fas fa-${i}"></i> ${l}</div><div style="font-size:22px;font-weight:700;color:#1a365d">${n}</div></div>`).join("")}</div>
    ${MDM.agent ? "" : `<div style="margin-top:12px;padding:10px 12px;border-radius:10px;background:#fffaf0;border:1px solid #fbd38d;font-size:13px"><b>The Device Manager app has not been published on this server yet.</b> It is built by the Android workflow into <code>apks/mdm-agent.apk</code>; redeploy after the build to enable enrolment.</div>`}</div>`;
  const list = dv.length
    ? `<div class="card"><div class="card-header"><h3>Handsets (${dv.length})</h3></div><div style="overflow-x:auto"><table class="table" style="width:100%"><thead><tr><th>Handset</th><th>App</th><th>Status</th><th>Battery</th><th>Last seen</th><th></th></tr></thead><tbody>${dv
        .map(
          (d) => `<tr><td><b>${esc(d.label || "Handset #" + d.id)}</b><div class="muted" style="font-size:12px">${esc(d.model || "")}${d.android ? " · Android " + esc(d.android) : ""}${d.room_id ? " · " + esc(d.room_id) : ""}</div></td>
        <td>${esc(MDM_APPS[d.app] || d.app || "—")}<div class="muted" style="font-size:12px">${d.app_installed ? "installed " + esc(d.app_version || "") : "not installed yet"}</div></td>
        <td><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${d.online ? "#38a169" : "#a0aec0"};margin-right:6px"></span>${d.online ? "Online" : "Offline"}${d.kiosk ? ' · <i class="fas fa-lock" title="Kiosk"></i>' : ""}${d.camera_off ? ' · <i class="fas fa-video-slash" title="Camera off"></i>' : ""}${d.pending ? ` · <span class="muted">${d.pending} waiting</span>` : ""}</td>
        <td>${d.battery == null ? "—" : d.battery + "%" + (d.charging ? " ⚡" : "")}</td><td>${mdmAgo(d.seen)}</td>
        <td style="white-space:nowrap"><button class="btn btn-sm btn-primary" onclick="mdmDev(${d.id})"><i class="fas fa-sliders"></i> Control</button></td></tr>`,
        )
        .join("")}</tbody></table></div></div>`
    : `<div class="card"><div class="muted">No handsets enrolled yet. Press <b>Enrol handsets</b>, factory-reset a state phone, tap its welcome screen six times and scan the code.</div></div>`;
  const codes = (MDM.enroll || []).length
    ? `<div class="card"><div class="card-header"><h3><i class="fas fa-qrcode"></i> Active enrolment codes</h3></div>${MDM.enroll
        .map((e) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid #edf2f7"><div><b>${esc(e.label || MDM_APPS[e.app])}</b> <span class="muted" style="font-size:12px">${esc(MDM_APPS[e.app] || e.app)} · used ${e.uses}/${e.max_uses}${e.kiosk ? " · kiosk" : ""}${e.expires ? " · until " + new Date(e.expires).toLocaleString() : ""}</span></div><button class="btn btn-sm btn-outline" onclick="mdmRevoke('${esc(e.token)}')"><i class="fas fa-ban"></i> Revoke</button></div>`)
        .join("")}</div>`
    : "";
  return head + list + codes;
}
function mdmEnrolDlg() {
  const rooms = A.role == "cmd" && window.DATA && DATA.rooms ? DATA.rooms : [];
  mdmM(
    '<i class="fas fa-qrcode"></i> Enrol state handsets',
    `<div style="display:grid;gap:10px">
    <label>App for these phones<select id="me_app" class="fi">${Object.entries(MDM_APPS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
    <label>Label (batch name)<input id="me_label" class="fi" maxlength="60" placeholder="e.g. Dala LGA patrol phones"></label>
    ${rooms.length ? `<label>Situation Room (optional)<select id="me_room" class="fi"><option value="">— Command Center —</option>${rooms.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("")}</select></label>` : ""}
    <div style="display:flex;gap:10px"><label style="flex:1">Phones this code can enrol<input id="me_uses" class="fi" type="number" min="1" max="500" value="20"></label><label style="flex:1">Valid for (hours)<input id="me_hours" class="fi" type="number" min="1" max="720" value="72"></label></div>
    <label style="display:flex;gap:8px;align-items:center"><input id="me_kiosk" type="checkbox"> Kiosk mode — the phone only runs the State Security app (recommended for duty phones)</label>
    <details><summary class="muted" style="cursor:pointer">Wi-Fi for setup (optional)</summary><div style="display:flex;gap:10px;margin-top:8px"><input id="me_ssid" class="fi" placeholder="Network name" data-nodictate><input id="me_pass" class="fi" type="password" placeholder="Password"></div></details>
    <button class="btn btn-primary" onclick="mdmMake()"><i class="fas fa-qrcode"></i> Make enrolment QR code</button></div><div id="me_out"></div>`,
  );
}
async function mdmMake() {
  const v = (id) => document.getElementById(id)?.value || "";
  try {
    const r = await A.post("mdm/enroll", { app: v("me_app"), label: v("me_label"), room_id: v("me_room") || undefined, max_uses: +v("me_uses"), hours: +v("me_hours"), kiosk: document.getElementById("me_kiosk").checked, wifi_ssid: v("me_ssid") || undefined, wifi_pass: v("me_pass") || undefined });
    MDMQR = r;
    document.getElementById("me_out").innerHTML = `<div style="text-align:center;margin-top:14px">${qrSvg(r.qr, 3)}</div>
      <ol style="font-size:13px;line-height:1.6;margin:10px 0 0 18px"><li>Factory-reset the phone (or take it out of the box).</li><li>On the first welcome screen, tap the same spot <b>six times</b>; a QR reader opens.</li><li>Scan this code. The phone connects, installs the Device Manager and the ${esc(MDM_APPS[r.app])} app, and appears in this list.</li></ol>
      <div class="muted" style="font-size:12px;margin-top:6px">Code ${esc(r.token)} · enrols up to ${r.max_uses} phones · valid ${r.hours} h. Revoke it from this page any time.${r.agent ? "" : " <b>The Device Manager is not published yet — phones cannot finish setup until it is.</b>"}</div>
      <button class="btn btn-outline btn-sm" style="margin-top:8px" onclick="mdmPrint()"><i class="fas fa-print"></i> Print</button>`;
    MDM = null;
    mdmLoad();
  } catch (e) {
    toast("❌ " + e.message);
  }
}
function mdmPrint() {
  const w = window.open("", "_blank");
  if (!w) return;
  w.document.write(`<title>Enrolment code</title><div style="font-family:sans-serif;text-align:center"><h2>State Security — handset enrolment</h2>${qrSvg(MDMQR.qr, 4)}<p>${esc(MDM_APPS[MDMQR.app])} · code ${esc(MDMQR.token)}</p><p>Factory-reset · tap the welcome screen 6 times · scan</p></div>`);
  w.document.close();
  w.print();
}
async function mdmRevoke(t) {
  if (!confirm("Revoke this enrolment code? Phones already enrolled stay managed.")) return;
  try {
    await A.del("mdm/enroll/" + encodeURIComponent(t));
    MDM = null;
    render();
  } catch (e) {
    toast("❌ " + e.message);
  }
}
async function mdmDev(id) {
  const d = (MDM.devices || []).find((x) => x.id == id);
  if (!d) return;
  let log = { cmds: [], events: [] };
  try {
    log = await A.get("mdm/devices/" + id + "/log");
  } catch (e) {}
  const safe = (MDM.commands || []).filter((c) => !c.danger),
    danger = (MDM.commands || []).filter((c) => c.danger);
  mdmM(
    `<i class="fas fa-mobile-screen-button"></i> ${esc(d.label || "Handset #" + d.id)}`,
    `<div style="display:grid;grid-template-columns:1fr 1fr;gap:4px 14px;font-size:13px">
      <div class="muted">Status</div><div>${d.online ? "🟢 Online" : "⚪ Offline"} · seen ${mdmAgo(d.seen)}</div>
      <div class="muted">Phone</div><div>${esc(d.model || "—")} · Android ${esc(d.android || "?")}</div>
      <div class="muted">App</div><div>${esc(MDM_APPS[d.app] || d.app || "—")} ${d.app_installed ? "✔ " + esc(d.app_version || "") : "(not installed)"}</div>
      <div class="muted">Battery</div><div>${d.battery == null ? "—" : d.battery + "%" + (d.charging ? " charging" : "")}</div>
      <div class="muted">Location</div><div>${d.lat ? `<a href="https://maps.google.com/?q=${d.lat},${d.lng}" target="_blank" rel="noopener">${(+d.lat).toFixed(5)}, ${(+d.lng).toFixed(5)}</a> · ${mdmAgo(d.pos_at)}` : "—"}</div>
      <div class="muted">Device owner</div><div>${d.owner ? "Yes — full control" : d.owner === false ? "No — limited control" : "—"}</div></div>
    <div style="display:flex;gap:8px;margin-top:12px"><input id="md_label" class="fi" value="${esc(d.label || "")}" placeholder="Label" maxlength="60"><button class="btn btn-outline btn-sm" onclick="mdmLabel(${id})">Save label</button></div>
    <h4 style="margin:14px 0 6px">Commands</h4><div style="display:flex;flex-wrap:wrap;gap:6px">${safe.map((c) => `<button class="btn btn-sm btn-outline" onclick="mdmCmd(${id},'${c.cmd}')">${esc(c.label)}</button>`).join("")}</div>
    ${danger.length ? `<h4 style="margin:14px 0 6px;color:#c53030">Command Center only</h4><div style="display:flex;flex-wrap:wrap;gap:6px">${danger.map((c) => `<button class="btn btn-sm btn-danger" onclick="mdmCmd(${id},'${c.cmd}')">${esc(c.label)}</button>`).join("")}${A.role == "cmd" ? `<button class="btn btn-sm btn-outline" onclick="mdmRemove(${id})"><i class="fas fa-trash"></i> Remove from list</button>` : ""}</div>` : ""}
    <div class="muted" style="font-size:12px;margin-top:8px">Commands run at the phone's next check-in, normally within 30 seconds.</div>
    <h4 style="margin:14px 0 6px">History</h4><div style="max-height:220px;overflow:auto;font-size:12.5px">${
      log.cmds.map((c) => `<div style="padding:5px 0;border-bottom:1px solid #edf2f7"><b>${esc(c.cmd)}</b> · ${esc(c.status)} · ${mdmAgo(c.ts)}${c.by_who ? " · " + esc(c.by_who) : ""}${c.result ? `<div class="muted">${esc(typeof c.result == "string" ? c.result : JSON.stringify(c.result)).slice(0, 160)}</div>` : ""}</div>`).join("") +
        log.events.map((e) => `<div style="padding:5px 0;border-bottom:1px solid #edf2f7" class="muted">${esc(e.type)} · ${esc(e.msg || "")} · ${mdmAgo(e.ts)}</div>`).join("") || '<div class="muted">Nothing yet.</div>'
    }</div>`,
  );
}
async function mdmCmd(id, cmd) {
  const b = { cmd };
  if (cmd == "message") {
    b.text = prompt("Message to show on the phone:");
    if (!b.text) return;
  }
  if (cmd == "ring") b.seconds = 30;
  if (cmd == "wipe" || cmd == "release") {
    const w = cmd.toUpperCase();
    b.confirm = prompt(cmd == "wipe" ? `This ERASES the phone completely. Type ${w} to confirm:` : `The phone leaves management and becomes an ordinary phone. Type ${w} to confirm:`);
    if (b.confirm != w) return toast("Cancelled");
  }
  try {
    const r = await A.post("mdm/devices/" + id + "/cmd", b);
    toast("✅ " + (r.note || "Sent"));
    MDM = null;
    mdmLoad();
    setTimeout(() => document.getElementById("mdmx") && mdmDev(id), 600);
  } catch (e) {
    toast("❌ " + e.message);
  }
}
async function mdmLabel(id) {
  try {
    await A.post("mdm/devices/" + id, { label: document.getElementById("md_label").value });
    toast("✅ Saved");
    MDM = null;
    mdmLoad();
  } catch (e) {
    toast("❌ " + e.message);
  }
}
async function mdmRemove(id) {
  if (!confirm("Remove this handset from the list? Its access is revoked; release or wipe it first if you still hold it.")) return;
  try {
    await A.del("mdm/devices/" + id);
    document.getElementById("mdmx")?.remove();
    MDM = null;
    render();
  } catch (e) {
    toast("❌ " + e.message);
  }
}
