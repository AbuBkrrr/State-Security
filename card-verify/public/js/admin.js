let me = null, groups = [];
const main = $("#main");
const isSuper = () => me && me.role === "super";

const tabs = {
  async overview() {
    const s = (await api("stats")).data;
    main.innerHTML = `
      <div class="h2" style="margin-top:0">Check a card <span class="tools findcard"><input id="code" placeholder="Card no. e.g. K0001" maxlength="5"><button class="btn sm" id="find">Open</button></span></div>
      <p class="note" style="text-align:left;margin:-4px 0 14px">Scan the QR on a card with your phone camera. If the QR is damaged, type the card number here.</p>
      <div class="stats">
        <div class="stat"><small>Verified</small><div>${s.verified}</div></div>
        <div class="stat"><small>LGAs full</small><div>${s.fullGroups}</div></div>
        <div class="stat"><small>Cards not used</small><div>${s.unused}</div></div>
        <div class="stat"><small>Total places</small><div>${s.quotaTotal.toLocaleString()}</div></div>
      </div>
      <div class="h2">Max bearers per LGA ${isSuper() ? `<span class="tools"><input id="all" type="number" min="0" placeholder="Set every LGA to…" style="width:170px"><button class="btn sm ghost" id="setall">Apply</button><button class="btn sm" id="save">Save limits</button></span>` : ""}</div>
      <div class="tablewrap"><table><thead><tr><th>LGA</th><th>Max bearers</th><th>Cards</th><th>Verified</th><th>Places left</th><th>Status</th></tr></thead><tbody>
      ${s.groups.map((g) => `<tr><td>${isSuper() ? `<a href="#bearers:${encodeURIComponent(g.lga)}">${esc(g.lga)}</a>` : esc(g.lga)}</td>
        <td>${isSuper() ? `<input type="number" min="0" data-lga="${esc(g.lga)}" value="${g.max}">` : g.max}</td>
        <td>${g.cards}</td><td>${g.used}</td><td>${Math.max(0, g.max - g.used)}</td>
        <td>${g.full ? '<span class="full">FULL</span>' : "Open"}</td></tr>`).join("")}
      </tbody></table></div>`;
    const go = () => { const c = $("#code").value.trim().toUpperCase().replace(/^K?0*(\d+)$/, (m, n) => "K" + n.padStart(4, "0")); if (/^K\d{4}$/.test(c)) location.href = "/card/" + c; else toast("Type a card number like K0001", true); };
    $("#find").onclick = go; $("#code").onkeydown = (e) => { if (e.key === "Enter") go(); };
    if (!isSuper()) return;
    $("#setall").onclick = () => { const v = $("#all").value; if (v !== "") main.querySelectorAll("input[data-lga]").forEach((i) => (i.value = v)); };
    $("#save").onclick = async () => {
      const body = {}; main.querySelectorAll("input[data-lga]").forEach((i) => (body[i.dataset.lga] = Number(i.value)));
      const r = await api("quotas", { method: "PUT", body });
      r.ok ? (toast(r.data.changed ? "Limits saved" : "No changes"), tabs.overview()) : toast(r.data.error, true);
    };
  },

  async bearers(arg) {
    main.innerHTML = `<div class="h2" style="margin-top:0">Verified bearers <span class="tools">
        <input id="q" placeholder="Search name, phone or card"><select id="lga"><option value="">All LGAs</option>${groups.map((g) => `<option ${g === arg ? "selected" : ""}>${esc(g)}</option>`).join("")}</select>
        ${isSuper() ? '<a class="btn sm" href="/api/export.csv">⬇ Download Excel (CSV)</a>' : ""}</span></div>
      <div class="tablewrap"><table><thead><tr><th></th><th>Card</th><th>Name</th><th>Phone</th><th>LGA</th><th>Verified</th><th>By</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>`;
    const load = async () => {
      const qs = new URLSearchParams({ q: $("#q").value, lga: $("#lga").value });
      const list = (await api("bearers?" + qs)).data;
      $("#rows").innerHTML = list.length ? list.map((b) => `<tr><td><img class="thumb" loading="lazy" src="${esc(b.photo)}" alt=""></td><td><b>${esc(b.code)}</b></td>
        <td>${esc(b.name)}</td><td>${esc(fmtPhone(b.phone))}</td><td>${esc(b.lga)}</td><td>${esc(fmtTime(b.verifiedAt))}</td><td>${esc(b.verifiedBy)}${b.via === "manual" ? " (typed)" : ""}</td>
        <td><a class="btn sm" href="/pass/${esc(b.code)}">Pass</a></td></tr>`).join("") : `<tr><td colspan="8" class="note">No verified bearers yet.</td></tr>`;
    };
    let t; $("#q").oninput = () => { clearTimeout(t); t = setTimeout(load, 250); };
    $("#lga").onchange = load;
    load();
  },

  async cards(arg) {
    main.innerHTML = `<div class="h2" style="margin-top:0">Cards <span class="tools"><select id="lga"><option value="">All 1,300 cards</option>${groups.map((g) => `<option ${g === arg ? "selected" : ""}>${esc(g)}</option>`).join("")}</select></span></div>
      <p class="note" style="text-align:left;margin:-4px 0 12px">Each card is locked to the LGA it was printed for. You can move an unused card to another LGA, or undo a verification made by mistake.</p>
      <div class="tablewrap"><table><thead><tr><th>Card</th><th>Printed for</th><th>LGA now</th><th>Bearer</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>`;
    const load = async () => {
      const list = (await api("cards?lga=" + encodeURIComponent($("#lga").value))).data;
      $("#rows").innerHTML = list.map((c) => `<tr><td><b>${c.code}</b></td><td>${esc(c.printedLga)}</td>
        <td>${c.bearer ? esc(c.lga) : `<select data-code="${c.code}">${groups.map((g) => `<option ${g === c.lga ? "selected" : ""}>${esc(g)}</option>`).join("")}</select>`}${c.lga !== c.printedLga ? ' <span class="pill gold">moved</span>' : ""}</td>
        <td>${c.bearer ? esc(c.bearer) : '<span style="color:#789">not used</span>'}</td>
        <td>${c.bearer ? `<a class="btn sm" href="/pass/${c.code}">Pass</a> <button class="btn sm red" data-undo="${c.code}">Undo</button>` : ""}</td></tr>`).join("");
    };
    $("#lga").onchange = load;
    main.onchange = async (e) => {
      const s = e.target.closest("select[data-code]"); if (!s) return;
      if (!confirm(`Move card ${s.dataset.code} to ${s.value}?`)) return load();
      const r = await api("cards/" + s.dataset.code + "/lga", { method: "PUT", body: { lga: s.value } });
      r.ok ? toast(`${s.dataset.code} moved to ${s.value}`) : toast(r.data.error, true); load();
    };
    main.onclick = async (e) => {
      const b = e.target.closest("[data-undo]"); if (!b) return;
      if (!confirm(`Undo the verification of card ${b.dataset.undo}? The bearer's record is removed and the card can be verified again.`)) return;
      const r = await api("cards/" + b.dataset.undo + "/verification", { method: "DELETE" });
      r.ok ? toast("Verification undone") : toast(r.data.error, true); load();
    };
    load();
  },

  async admins() {
    const list = (await api("admins")).data;
    main.innerHTML = `<div class="h2" style="margin-top:0">Admins</div>
      <form class="box" id="add" style="margin-top:0;max-width:640px"><b style="color:var(--gd)">Create an admin</b>
        <div class="row"><div><label>Username</label><input id="nu" autocapitalize="none" placeholder="e.g. gate.a"></div><div><label>Full name</label><input id="nn"></div></div>
        <label>Password (at least 8 characters)</label><input id="np" type="text" autocomplete="new-password">
        <button class="btn">Create admin</button></form>
      <div class="tablewrap" style="margin-top:16px"><table><thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Verified</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map((a) => `<tr><td><b>${esc(a.username)}</b></td><td>${esc(a.full_name)}</td><td>${a.role === "super" ? "Super admin" : "Admin"}</td><td>${a.verified}</td>
        <td>${a.active ? "Active" : '<span class="full">Disabled</span>'}</td>
        <td>${a.role === "super" ? "" : `<button class="btn sm ghost" data-pw="${a.id}" data-u="${esc(a.username)}">New password</button> <button class="btn sm ${a.active ? "red" : ""}" data-act="${a.id}" data-on="${a.active ? 0 : 1}">${a.active ? "Disable" : "Enable"}</button>`}</td></tr>`).join("")}
      </tbody></table></div>`;
    $("#add").onsubmit = async (e) => {
      e.preventDefault();
      const r = await api("admins", { body: { username: $("#nu").value, fullName: $("#nn").value, password: $("#np").value } });
      r.ok ? (toast("Admin created"), tabs.admins()) : toast(r.data.error, true);
    };
    main.onclick = async (e) => {
      const p = e.target.closest("[data-pw]"), a = e.target.closest("[data-act]");
      if (p) {
        const pw = prompt(`New password for ${p.dataset.u} (at least 8 characters):`); if (!pw) return;
        const r = await api("admins/" + p.dataset.pw, { method: "PATCH", body: { password: pw } });
        r.ok ? toast("Password changed. They must sign in again.") : toast(r.data.error, true);
      }
      if (a) {
        const r = await api("admins/" + a.dataset.act, { method: "PATCH", body: { active: a.dataset.on === "1" } });
        r.ok ? tabs.admins() : toast(r.data.error, true);
      }
    };
  },

  async print() {
    main.innerHTML = `<div class="h2" style="margin-top:0">Print cards</div>
      <div class="box" style="margin-top:0;max-width:700px">
        <p>Opens a print-ready page of cards with their own QR code and card number, using the QR side of the card artwork. In the print window choose <b>Save as PDF</b> to send to the printer.</p>
        <div class="row"><div><label>Which cards</label><select id="grp"><option value="1-1300">All 1,300 cards</option>
          <option value="1-100">State Chapter, part 1 (K0001–K0100)</option><option value="1201-1300">State Chapter, part 2 (K1201–K1300)</option>
          ${groups.slice(1).map((g, i) => { const from = 101 + i * 25, to = from + 24; return `<option value="${from}-${to}">${esc(g)} (K${String(from).padStart(4, "0")}–K${String(to).padStart(4, "0")})</option>`; }).join("")}</select></div>
        <div><label>Layout</label><select id="lay"><option value="a4">A4 sheet, 10 cards per page (84 × 52.6 mm), 5 mm cutting gaps</option><option value="card">One card per page (card size)</option></select></div></div>
        <div class="row"><div><label>Card width (mm, one-per-page only)</label><input id="w" type="number" value="150" min="60" max="300"></div>
        <div><label>Include the title side</label><select id="both"><option value="0">No, QR side only</option><option value="1">Yes, alternate pages (duplex)</option></select></div></div>
        <button class="btn" id="open">Open print page</button>
      </div>`;
    $("#open").onclick = () => {
      const [from, to] = $("#grp").value.split("-");
      window.open(`/print?from=${from}&to=${to}&layout=${$("#lay").value}&w=${$("#w").value}&both=${$("#both").value}`, "_blank");
    };
  },

  async log() {
    const list = (await api("audit")).data;
    const names = { login: "Signed in", verify: "Verified card", quota_block: "Blocked: LGA full", fake_scan: "Fake/unknown QR scanned", move_card: "Moved card", undo_verify: "Undid verification",
      quotas: "Changed limits", add_admin: "Created admin", disable_admin: "Disabled admin", enable_admin: "Enabled admin", reset_password: "Reset password", password: "Changed password", export: "Downloaded records", print: "Opened print page" };
    main.innerHTML = `<div class="h2" style="margin-top:0">Activity log (latest 500)</div><div class="tablewrap"><table><thead><tr><th>When</th><th>Admin</th><th>Action</th><th>Card</th><th>Details</th></tr></thead><tbody>
      ${list.map((l) => `<tr><td style="white-space:nowrap">${esc(fmtTime(l.at))}</td><td>${esc(l.username || "")}</td><td>${esc(names[l.action] || l.action)}</td><td>${esc(l.card_code || "")}</td><td>${esc(l.detail)}</td></tr>`).join("")}
      </tbody></table></div>`;
  },

  me() {
    main.innerHTML = `<div class="h2" style="margin-top:0">My password</div><form class="box" id="pw" style="margin-top:0;max-width:420px">
      <label>Current password</label><input id="c" type="password" autocomplete="current-password">
      <label>New password (at least 8 characters)</label><input id="n" type="password" autocomplete="new-password">
      <button class="btn">Change password</button></form>`;
    $("#pw").onsubmit = async (e) => {
      e.preventDefault();
      const r = await api("me/password", { body: { current: $("#c").value, next: $("#n").value } });
      r.ok ? (toast("Password changed"), ($("#c").value = $("#n").value = "")) : toast(r.data.error, true);
    };
  },
};

function route() {
  const [tab, arg] = (location.hash.slice(1) || "overview").split(":");
  const t = tabs[tab] && ($(`#nav [data-tab="${tab}"]`).classList.contains("hidden") ? null : tab) || "overview";
  document.querySelectorAll("#nav button").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
  main.onclick = main.onchange = null;
  tabs[t](arg && decodeURIComponent(arg)).catch((e) => { if (e.message !== "signin") toast("Could not load. Check your connection.", true); });
}
$("#nav").onclick = (e) => { const b = e.target.closest("button"); if (b) location.hash = b.dataset.tab; };
$("#out").onclick = logout;
window.onhashchange = route;
(async () => {
  me = (await api("me")).data;
  $("#who").textContent = `Signed in: ${me.username} · ${me.role === "super" ? "Super admin" : "Admin"}`;
  if (!isSuper()) document.querySelectorAll("[data-super]").forEach((b) => b.classList.add("hidden"));
  groups = (await api("groups")).data;
  route();
})().catch(() => {});
