// ID + face verification at a stop (officer app). Three photos, one answer:
//   1. the ID card  -> its text is read on the phone (OCR) and its photo face is found
//   2. the person   -> their face
//   3. the BOLO     -> the wanted person's photo (one entry, or every active BOLO with a photo)
// Then: is the person's face the face on the ID? does it look like the wanted person? does the name / NIN on the ID match
// the BOLO (checked on the server)? The officer gets an immediate DETAIN / HOLD / PASS recommendation and records the
// decision (it goes to the Command Center and, for a detained match, to the radio net). A face or name match is a strong
// lead, not proof: the recommendation says so, and every check is logged. Needs FACE (face.js), OCR (ocr.js), A (api).
const VERIFY = {
  css: `.vf-ov{position:fixed;inset:0;background:rgba(10,20,35,.9);z-index:10050;display:flex;align-items:center;justify-content:center;padding:12px}
.vf-c{background:#fff;border-radius:16px;max-width:560px;width:100%;padding:16px;font:14px Inter,system-ui,sans-serif;color:#1a202c;max-height:94vh;overflow:auto}
.vf-c h3{margin:0 0 8px;color:#1a365d;font-size:17px}.vf-steps{display:flex;gap:6px;margin-bottom:10px}.vf-steps i{flex:1;height:5px;border-radius:3px;background:#e2e8f0}.vf-steps i.on{background:#2b6cb0}
.vf-pics{display:flex;gap:8px;margin:10px 0}.vf-pics figure{flex:1;margin:0;text-align:center;font-size:11px;color:#4a5568}.vf-pics img{width:100%;aspect-ratio:3/4;object-fit:cover;border-radius:10px;background:#edf2f7;display:block;margin-bottom:3px}
.vf-v{border-radius:12px;padding:14px;color:#fff;margin:6px 0 10px}.vf-v b{font-size:20px;display:block}.vf-v.r{background:#c53030}.vf-v.a{background:#c05621}.vf-v.g{background:#2f855a}
.vf-l{display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid #edf2f7}.vf-l span:last-child{font-weight:600;text-align:right}
.vf-b{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.vf-b button{flex:1;min-width:120px;border:0;border-radius:10px;padding:12px;font:700 14px Inter,system-ui,sans-serif;cursor:pointer}
.vf-x{background:#e2e8f0;color:#1a365d}.vf-r{background:#c53030;color:#fff}.vf-a{background:#dd6b20;color:#fff}.vf-g{background:#2f855a;color:#fff}.vf-p{background:#2b6cb0;color:#fff}
.vf-m{color:#4a5568;font-size:12px}`,
  open(html) {
    if (!document.getElementById("vfcss")) {
      const s = document.createElement("style");
      s.id = "vfcss";
      s.textContent = VERIFY.css;
      document.head.appendChild(s);
    }
    let ov = document.querySelector(".vf-ov");
    if (!ov) {
      ov = document.createElement("div");
      ov.className = "vf-ov";
      ov.setAttribute("role", "dialog");
      ov.setAttribute("aria-label", "Verify identity");
      document.body.appendChild(ov);
    }
    ov.innerHTML = `<div class="vf-c">${html}</div>`;
    return ov;
  },
  close() {
    document.querySelector(".vf-ov")?.remove();
  },
  step(n, title, body, btns) {
    return VERIFY.open(`<div class="vf-steps">${[1, 2, 3].map((i) => `<i class="${i <= n ? "on" : ""}"></i>`).join("")}</div><h3>${title}</h3>${body}<div class="vf-b">${btns}</div>`);
  },
  ask(n, title, body, go) {
    return new Promise((res) => {
      const ov = VERIFY.step(n, title, body, `<button class="vf-x" data-x>Cancel</button><button class="vf-p" data-go><i class="fas fa-camera"></i> ${go}</button>`);
      ov.querySelector("[data-x]").onclick = () => (VERIFY.close(), res(null));
      ov.querySelector("[data-go]").onclick = async () => {
        const f = await (window.CAM ? CAM.take({ title }) : FACE.pick(true));
        res(f || null);
      };
    });
  },
  busy(n, msg) {
    VERIFY.step(n, "Checking…", `<div aria-live="polite">${msg}</div><div class="vf-m" style="margin-top:6px">This takes a few seconds on the phone.</div>`, "");
  },
  url: (f) => (f ? URL.createObjectURL(f) : ""),
  sim: (d) => (d == null ? null : Math.round(Math.max(0, 1 - d / 1.2) * 100)),
  dist: (a, b) => (a && b ? Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0)) : null),
  docType(t) {
    t = String(t || "").toUpperCase();
    return /NATIONAL IDENTI|\bNIN\b|NIMC/.test(t) ? "NIN" : /DRIVER|LICEN[CS]E|FRSC/.test(t) ? "Driver's Licence" : /PASSPORT/.test(t) ? "Passport" : "Other";
  },
  // o: { watch_id, list (the BOLO entries the officer has), place }
  async run(o = {}) {
    const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
    const target = o.watch_id ? (o.list || []).find((w) => w.id == o.watch_id) : null;
    const who = target ? `“${esc(target.name || target.plate)}”` : "the BOLO list";
    try {
      const idf = await VERIFY.ask(1, "1 · Photograph the ID card", `<div>Lay the card flat, fill the frame, avoid glare. The name and number are read on this phone and the card photo is compared with the person.</div>`, "Photograph ID card");
      if (!idf) return;
      const pf = await VERIFY.ask(2, "2 · Photograph the person", `<div>One clear, front-facing photo of the person, with their knowledge. It is compared with the ID photo and with ${who}.</div>`, "Photograph the person");
      if (!pf) return VERIFY.close();
      VERIFY.busy(3, "Reading the ID card and comparing faces…");
      const [txt, idFace, pFace] = await Promise.all([OCR.read(idf).catch(() => ""), FACE.describe(idf).catch(() => ({})), FACE.describe(pf).catch(() => ({}))]);
      // the wanted faces: the chosen entry, else every active BOLO person with a photo (limited), described on this phone;
      // plus the server's enrolled face signatures
      const cands = (target ? [target] : (o.list || []).filter((w) => w.kind != "vehicle" && w.has_photo).slice(0, 30)).filter((w) => w.has_photo);
      const faces = [];
      for (const w of cands) {
        try {
          const b = await A.get("watchlist/" + w.id + "/photo");
          const d = await FACE.describe(b);
          if (d.descriptor) faces.push({ w, d: VERIFY.dist(pFace.descriptor, d.descriptor), photo: d.photo });
        } catch {}
      }
      let server = [];
      if (pFace.descriptor) server = (await A.post("intel/face", { descriptor: pFace.descriptor, place: o.place || "ID check" }).catch(() => ({ matches: [] }))).matches || [];
      const ids = await A.post("idmatch", { text: txt, watch_id: target?.id }).catch(() => ({ matches: [] }));
      // best face lead
      faces.sort((a, b) => (a.d ?? 9) - (b.d ?? 9));
      let best = faces[0] && faces[0].d != null ? { id: faces[0].w.id, name: faces[0].w.name, sim: VERIFY.sim(faces[0].d), d: faces[0].d, photo: faces[0].photo } : null;
      const sv = server.filter((m) => !target || m.id == target.id)[0];
      if (sv && (!best || sv.similarity > best.sim)) best = { id: sv.id, name: sv.name, sim: Math.round(sv.similarity), d: (1 - sv.similarity / 100) * 1.2, photo: best?.id == sv.id ? best.photo : null };
      const nm = (ids.matches || []).filter((m) => !target || m.id == target.id).sort((a, b) => b.number_match - a.number_match || b.name_score - a.name_score)[0];
      const idSame = VERIFY.dist(idFace.descriptor, pFace.descriptor);
      // the decision
      // face distance: 0 = identical. Strict on purpose — a face alone says DETAIN only when it is very close; a looser
      // resemblance only says HOLD unless the name or the ID number agrees
      const strongFace = best && best.d < 0.4, someFace = best && best.d < 0.5,
        nameHit = nm && nm.name_score >= 0.67, numHit = nm && nm.number_match,
        idOk = idSame != null && idSame < 0.6, idBad = idSame != null && idSame >= 0.6;
      const subject = (numHit || nameHit ? nm : null) || (someFace ? best : null);
      let v;
      if (numHit || strongFace || (someFace && nameHit)) v = ["r", "MATCH — DETAIN", "This person matches the BOLO" + (subject ? " for " + esc(subject.name) : "") + ". Hold them safely and confirm with the official registry / thumbprint before charging."];
      else if (!pFace.descriptor) v = ["a", "HOLD — NO FACE FOUND", "No face was found in the person's photo. Retake it, or hold and call Command."];
      else if (someFace || nameHit || idBad) v = ["a", "HOLD — CHECK FURTHER", [someFace ? "the face resembles " + esc(best.name) : "", nameHit ? "the name on the ID matches " + esc(nm.name) : "", idBad ? "the ID photo does not look like this person" : ""].filter(Boolean).join("; ") + ". Hold and call Command or check the registry."];
      else v = ["g", "NO MATCH — MAY PASS", "Not the wanted person" + (target ? " (" + esc(target.name) + ")" : "") + ": the face and the ID do not match the BOLO" + (idOk ? ", and the ID photo matches the person" : "") + "."];
      const line = (a, b) => `<div class="vf-l"><span>${a}</span><span>${b}</span></div>`;
      const firstLine = String(txt).split("\n").filter((x) => x.trim().length > 3).slice(0, 4).join(" · ");
      const html = `<h3><i class="fas fa-id-card"></i> Verification result</h3>
        <div class="vf-v ${v[0]}"><b>${v[1]}</b>${v[2]}</div>
        <div class="vf-pics"><figure><img src="${VERIFY.url(idf)}" alt="ID card">ID card</figure><figure><img src="${VERIFY.url(pf)}" alt="Person">Person</figure><figure><img src="${best?.photo || ""}" alt="BOLO photo">${best ? "BOLO · " + esc(best.name) : "No BOLO face"}</figure></div>
        ${line("Face vs BOLO", best && someFace ? best.sim + "% · " + (strongFace ? "strong match" : "possible match") : pFace.descriptor ? "no match" : "no face in the photo")}
        ${line("ID photo vs person", idSame == null ? "not compared (no face on the ID)" : idOk ? "same person" : "looks like a different person")}
        ${line("Name on ID vs BOLO", nm ? Math.round(nm.name_score * 100) + "% · " + esc(nm.name) : "no BOLO name found on the ID")}
        ${line("ID number vs BOLO", numHit ? "MATCHES the BOLO record" : "no match")}
        ${firstLine ? `<div class="vf-m" style="margin-top:8px">Read from the ID: ${esc(firstLine.slice(0, 200))}</div>` : `<div class="vf-m" style="margin-top:8px">The ID text could not be read — retake in better light if needed.</div>`}
        <div class="vf-m" style="margin-top:6px">Your decision is logged and sent to the Command Center.</div>
        <div class="vf-b"><button class="vf-g" data-d="pass"><i class="fas fa-check"></i> Let pass</button><button class="vf-a" data-d="hold"><i class="fas fa-hand"></i> Hold · call Command</button><button class="vf-r" data-d="detain"><i class="fas fa-user-lock"></i> Detain</button></div>
        <div class="vf-b" style="margin-top:6px"><button class="vf-x" data-d="again">Check again</button><button class="vf-x" data-d="close">Close</button></div>`;
      const ov = VERIFY.open(html);
      ov.querySelectorAll("[data-d]").forEach((b) =>
        (b.onclick = async () => {
          const d = b.dataset.d;
          if (d == "close") return VERIFY.close();
          if (d == "again") return VERIFY.run(o);
          const pos = await new Promise((r) => (navigator.geolocation ? navigator.geolocation.getCurrentPosition((p) => r(p.coords), () => r(null), { timeout: 6000 }) : r(null)));
          const subj = subject || target;
          const note = `${d.toUpperCase()} · ${v[1]} · face ${best ? best.sim + "%" : "n/a"} · ID photo ${idSame == null ? "n/a" : idOk ? "same" : "different"} · name ${nm ? Math.round(nm.name_score * 100) + "%" : "n/a"}${numHit ? " · ID number matches" : ""}`;
          try {
            await A.post("idcheck", {
              subject_name: (firstLine || "").slice(0, 120) || subj?.name || "(unread ID)",
              doc_type: VERIFY.docType(txt),
              method: "Face + ID card (assistive)",
              result: d == "detain" ? "confirmed" : d == "pass" ? "mismatch" : "unable",
              watch_id: subj?.id || null,
              note,
              lat: pos?.latitude,
              lng: pos?.longitude,
            });
            VERIFY.close();
            (window.toast || alert)(d == "detain" ? "🚨 Detention logged — Command and the radio net are alerted" : d == "pass" ? "✅ Logged — person allowed to pass" : "✋ Logged — Command alerted, hold the person");
          } catch (e) {
            (window.toast || alert)("⚠️ " + e.message);
          }
        }),
      );
    } catch (e) {
      VERIFY.step(3, "Could not finish the check", `<div>⚠️ ${esc(e.message)}</div>`, `<button class="vf-x" onclick="VERIFY.close()">Close</button>`);
    }
  },
};
window.VERIFY = VERIFY;
