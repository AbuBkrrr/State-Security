const next = new URLSearchParams(location.search).get("next") || "/admin";
const safeNext = /^\/(?!\/)/.test(next) ? next : "/admin";
const m = /^\/c\/(K\d{4})/i.exec(safeNext);
if (m) { $("#scanned").classList.remove("hidden"); $("#scode").textContent = "Card scanned: " + m[1].toUpperCase(); }
$("#f").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#go").disabled = true; $("#err").classList.add("hidden");
  const r = await api("login", { body: { username: $("#u").value, password: $("#p").value }, noRedirect: true });
  if (r.ok) return location.replace(safeNext);
  $("#go").disabled = false;
  $("#err").textContent = r.data.error || "Could not sign in."; $("#err").classList.remove("hidden");
});
