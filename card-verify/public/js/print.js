const P = new URLSearchParams(location.search);
const W = Math.max(60, Math.min(300, Number(P.get("w")) || 150)), H = +(W * 642 / 1026).toFixed(2);
const layout = P.get("layout") === "a4" ? "a4" : "card", both = P.get("both") === "1";
// A4: 2 columns × 5 rows = 10 cards of 84 × 52.6 mm with a 5 mm cutting gap between them, centred (~7 mm margins).
const PER_SHEET = 10;
const cardW = layout === "a4" ? 84 : W, cardH = +(cardW * 642 / 1026).toFixed(2);
document.documentElement.style.setProperty("--w", cardW + "mm");
document.documentElement.style.setProperty("--h", cardH + "mm");
$("#pagesize").textContent = layout === "a4" ? "@page { size: A4; margin: 0 }" : `@page { size: ${W}mm ${H}mm; margin: 0 }`;

function qrSvg(text) {
  const q = qrcode(0, "Q");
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
