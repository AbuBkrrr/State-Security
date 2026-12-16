const code = location.pathname.split("/").pop().toUpperCase();
let blob = null;
(async () => {
  const r = await api("cards/" + encodeURIComponent(code));
  if (!r.ok || r.data.status !== "verified") { $("#err").textContent = r.data.error || "This card has not been verified yet."; $("#err").classList.remove("hidden"); return; }
  const card = r.data;
  $("#sub").textContent = card.code + " · " + card.bearer.name;
  const cv = await drawPass(card);
  blob = await new Promise((res) => cv.toBlob(res, "image/png"));
  $("#img").src = URL.createObjectURL(blob);
  const file = () => new File([blob], `pass-${card.code}-${card.bearer.name.replace(/[^\w]+/g, "-")}.png`, { type: "image/png" });
  $("#dl").onclick = () => { const a = document.createElement("a"); a.href = $("#img").src; a.download = file().name; a.click(); };
  $("#share").onclick = async () => {
    const f = file();
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      try { await navigator.share({ files: [f], title: "Entry pass " + card.code, text: `Tinubu Again Movement Humanitarian: entry pass for ${card.bearer.name} (${card.code})` }); } catch (e) { /* cancelled */ }
    } else { toast("Sharing isn't supported on this browser. Download the pass and send it instead.", true); }
  };
})().catch((e) => { if (e.message !== "signin") toast("Could not load the pass.", true); });
