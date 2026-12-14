const view = $("#view");
const parts = location.pathname.split("/").filter(Boolean); // ["c", "K0001-ABCD2345"] or ["card", "K0001"]
const manual = parts[0].toLowerCase() === "card";
let card = null, photo = null, me = null;

function serial(c, pill, cls = "") {
  return `<div class="serial"><span>CARD No. ${esc(c.code)}</span><span class="pill ${cls}">${pill}</span></div>`;
}
function quotaLine(q) {
  const pct = q.max ? Math.min(100, Math.round((q.used / q.max) * 100)) : 100;
  return `<div class="quota">${esc(q.lga)}: ${q.used} of ${q.max} verified · ${q.left} place${q.left === 1 ? "" : "s"} left</div>
    <div class="bar"><i class="${q.full ? "full" : ""}" style="width:${pct}%"></i></div>`;
}

function showFake(msg) {
  view.innerHTML = `<div class="alert"><div class="ic">✕</div><h2>NOT A VALID CARD</h2>
    <p>${esc(msg || "This QR code was not issued by Tinubu Again Movement.")}</p><p><b>Do not admit.</b></p></div>
    <a class="btn ghost" href="/admin">Back to dashboard</a>`;
}
function showQuota(c, q) {
  view.innerHTML = serial(c, "BLOCKED", "red") + `<div class="alert"><div class="ic">!</div><h2>LGA QUOTA REACHED</h2>
    <div class="big">${esc(q.lga)} ${q.used} / ${q.max}</div>
    <p>All places for <b>${esc(q.lga)}</b> have been filled. This bearer <b>cannot be admitted</b> on a ${esc(q.lga)} place.</p>
    <p style="font-size:13px;color:#666">Only the super admin can raise the limit for ${esc(q.lga)}.</p></div>
    ${me && me.role === "super" ? `<a class="btn ghost" href="/admin#bearers:${encodeURIComponent(q.lga)}">View the ${esc(q.lga)} bearers</a>` : ""}
    <a class="btn red" href="/admin">Back to dashboard</a>`;
}
function showVerified(c, fresh) {
  const b = c.bearer;
  view.innerHTML = (fresh ? "" : `<div class="alert warn" style="padding:14px"><h2 style="font-size:22px">CARD ALREADY USED</h2>
      <p>This card was verified earlier. <b>Compare the person in front of you with this photo</b> before admitting them.</p></div>`) +
    `<div class="pass"><div class="hd"><img class="badge sm" src="/img/badge.png" alt=""><div><b>ENTRY PASS · ${esc(c.code)}</b><br><small>Tinubu Again Movement Humanitarian</small></div></div>
     <div class="bd"><img class="photo" src="${esc(b.photo)}" alt="Bearer photo">
      <div class="kv"><b>Name</b>${esc(b.name)}<b>Phone</b>${esc(fmtPhone(b.phone))}<b>LGA</b>${esc(b.lga)}<b>Verified</b>${esc(fmtTime(b.verifiedAt))}<br>by ${esc(b.verifiedBy)}</div></div>
     <div class="ok">✔ VERIFIED</div></div>
    <a class="btn" href="/pass/${esc(c.code)}">Download or share pass</a>
    <a class="btn ghost" href="/admin">Back to dashboard</a>`;
}
let groups = [];
const groupOptions = () => `<option value="">Select LGA or State Chapter…</option>` + groups.map((g) =>
  `<option value="${esc(g.lga)}" ${g.full ? "disabled" : ""}>${esc(g.lga)} · ${g.full ? "FULL" : Math.max(0, g.max - g.used) + " left"}</option>`).join("");
function showForm(c) {
  view.innerHTML = serial(c, manual ? "TYPED IN · CHECK CARD" : "NOT YET VERIFIED", manual ? "gold" : "") +
    `<form id="f" novalidate>
      <label for="name">Bearer's full name</label><input id="name" autocomplete="off" autocapitalize="words" required>
      <label for="phone">Phone number</label><input id="phone" type="tel" inputmode="tel" placeholder="0803 123 4567" required>
      <label for="lga">Bearer's LGA or State Chapter</label><select id="lga" required>${groupOptions()}</select>
      <div id="q"></div>
      <label>Bearer's photo</label>
      <div class="cam" id="cam" role="button" tabindex="0"><div class="hint"><i>📷</i>Tap to take the bearer's photo</div></div>
      <input id="file" type="file" accept="image/*" capture="user" class="hidden">
      <div class="err hidden" id="err"></div>
      <button class="btn" id="go">✔ VERIFY &amp; SAVE</button>
    </form>`;
  $("#lga").onchange = () => {
    const g = groups.find((x) => x.lga === $("#lga").value);
    $("#q").innerHTML = g ? quotaLine({ lga: g.lga, used: g.used, max: g.max, left: Math.max(0, g.max - g.used), full: g.full }) : "";
  };
  $("#cam").onclick = () => $("#file").click();
  $("#cam").onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") $("#file").click(); };
  $("#file").onchange = async () => {
    const f = $("#file").files[0];
    if (!f) return;
    photo = await shrink(f);
    $("#cam").innerHTML = `<img src="${photo}" alt="Bearer photo">`;
  };
  $("#f").onsubmit = (e) => { e.preventDefault(); submit(false); };
}
function err(msg) { const e = $("#err"); e.innerHTML = msg; e.classList.remove("hidden"); e.scrollIntoView({ block: "center" }); }

// Shrink the camera photo to at most 800px before upload (a phone photo can be 5 MB).
function shrink(file) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, 800 / Math.max(img.width, img.height));
      const cv = document.createElement("canvas");
      cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(img.src);
      res(cv.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = rej;
    img.src = URL.createObjectURL(file);
  });
}

async function submit(allowSamePhone) {
  const name = $("#name").value.trim(), phone = $("#phone").value.trim(), lga = $("#lga").value;
  if (name.length < 3) return err("Enter the bearer's full name.");
  if (phone.replace(/\D/g, "").length < 10) return err("Enter the bearer's phone number.");
  if (!lga) return err("Choose the bearer's LGA or State Chapter.");
  if (!photo) return err("Take the bearer's photo.");
  $("#go").disabled = true; $("#go").textContent = "Saving…";
  const r = await api("cards/" + card.code + "/verify", { body: { name, phone, photo, lga, via: manual ? "manual" : "qr", allowSamePhone } });
  $("#go").disabled = false; $("#go").innerHTML = "✔ VERIFY &amp; SAVE";
  if (r.ok) { toast("Verified and saved"); card = r.data; return showVerified(card, true); }
  const d = r.data;
  if (d.error === "quota") return showQuota(card, d.quota);
  if (d.error === "already") return showVerified(d.card);
  if (d.error === "phone") {
    err(`This phone number is already registered to <b>${esc(d.other.name)}</b> (card ${esc(d.other.card)}).<br>
      Check that this is not the same person with a second card.
      <button type="button" class="btn sm red" id="anyway" style="margin-top:8px">It's a different person, save anyway</button>`);
    $("#anyway").onclick = () => submit(true);
    return;
  }
  err(esc(d.error || "Could not save. Check your connection and try again."));
}

(async () => {
  const meR = await api("me"); me = meR.data;
  $("#who").textContent = "Signed in: " + me.username;
  const r = await api(manual ? "cards/" + encodeURIComponent(parts[1] || "") : "scan/" + encodeURIComponent(parts[1] || ""));
  if (!r.ok) return manual ? showFake(r.data.error) : showFake(r.data.message);
  card = r.data;
  if (card.status === "verified") return showVerified(card);
  groups = (await api("stats")).data.groups;
  showForm(card);
})().catch((e) => { if (e.message !== "signin") view.innerHTML = `<div class="err">Could not load the card. Check your internet connection and reload.</div>`; });
