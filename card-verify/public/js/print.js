const P = new URLSearchParams(location.search);
const layout = P.get("layout") === "a4" ? "a4" : "card", both = P.get("both") === "1";
// Every card is ID-card size (ISO/IEC 7810 ID-1, like a bank card): 85.6 × 53.98 mm.
// A4: 2 columns × 5 rows = 10 cards with 4 mm cutting gaps, centred (~5.5 mm top/bottom margins).
const PER_SHEET = 10;
const cardW = 85.6, cardH = 53.98, W = cardW, H = cardH;
document.documentElement.style.setProperty("--w", cardW + "mm");
document.documentElement.style.setProperty("--h", cardH + "mm");
$("#pagesize").textContent = layout === "a4" ? "@page { size: A4; margin: 0 }" : `@page { size: ${W}mm ${H}mm; margin: 0 }`;

function qrSvg(text) {
  // Error correction M (15%): with this URL it gives a 29×29 code, so each dot is bigger than with Q (33×33).
  const q = qrcode(0, "M");
  q.addData(text, "Alphanumeric"); q.make();
  const n = q.getModuleCount(), m = 1; let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * m} ${n + 2 * m}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
(async () => {
  const list = (await api(`print?from=${P.get("from") || 1}&to=${P.get("to") || 1300}`)).data;
  const front = (c) => `<div class="card"><img src="/img/card-qr-side.jpg" alt=""><div class="qrbox">${qrSvg(c.qr)}<div class="no">No. ${c.code}</div></div></div>`;
  const back = `<div class="card"><img src="/img/card-title-side.jpg" alt=""></div>`;
  let html = "";
  if (layout === "a4") {
    // each sheet of 10 QR sides is followed, if asked, by a sheet of 10 title sides for duplex printing
    for (let i = 0; i < list.length; i += PER_SHEET) {
      const batch = list.slice(i, i + PER_SHEET);
      html += `<div class="a4">${batch.map(front).join("")}</div>`;
      if (both) html += `<div class="a4">${batch.map(() => back).join("")}</div>`;
    }
  } else html = `<div class="single">${list.flatMap((c) => (both ? [front(c), back] : [front(c)])).join("")}</div>`;
  $("#cards").innerHTML = html;
  await Promise.all([...document.images].map((i) => i.complete || new Promise((r) => (i.onload = i.onerror = r))));
  $("#status").textContent = `${list.length} cards ready (${list[0].code}–${list[list.length - 1].code})`;
  $("#go").disabled = false; $("#go").onclick = () => print();
})();
