// Assistive face matching. The browser turns ONE photo that an officer chose or took into a 128-number face descriptor;
// the server compares it with the watchlist photos that the Command Center enrolled. Nothing scans camera feeds,
// and a match is only a lead: the person's ID document or the official registry confirms it.
const FACE = {
  base: (window.MCC_BASE || "").replace(/\/$/, "") + "/vendor/face-api",
  ok: null,
  load(src) {
    return new Promise((res, rej) => {
      if (window.faceapi) return res();
      const s = document.createElement("script");
      s.src = src;
      s.onload = res;
      s.onerror = () => rej(new Error("Face matching could not be loaded"));
      document.head.appendChild(s);
    });
  },
  async ready() {
    if (FACE.ok) return FACE.ok;
    FACE.ok = (async () => {
      await FACE.load(FACE.base + "/face-api.js");
      await faceapi.nets.tinyFaceDetector.loadFromUri(FACE.base);
      await faceapi.nets.faceLandmark68TinyNet.loadFromUri(FACE.base);
      await faceapi.nets.faceRecognitionNet.loadFromUri(FACE.base);
    })().catch((e) => {
      FACE.ok = null;
      throw e;
    });
    return FACE.ok;
  },
  // a picture file -> a small JPEG (fits the 1 MB request limit) and an <img> to analyse
  async shrink(file, max = 640) {
    const url = URL.createObjectURL(file);
    try {
      const im = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = () => rej(new Error("That file is not a picture"));
        i.src = url;
      });
      const k = Math.min(1, max / Math.max(im.width, im.height)),
        c = document.createElement("canvas");
      c.width = Math.round(im.width * k);
      c.height = Math.round(im.height * k);
      c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
      return { canvas: c, photo: c.toDataURL("image/jpeg", 0.85) };
    } finally {
      URL.revokeObjectURL(url);
    }
  },
  // the single largest face in the picture; null when there is none
  async describe(file) {
    await FACE.ready();
    const { canvas, photo } = await FACE.shrink(file);
    const r = await faceapi
      .detectAllFaces(canvas, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.4 }))
      .withFaceLandmarks(true)
      .withFaceDescriptors();
    if (!r.length) return { photo, descriptor: null, faces: 0 };
    const best = r.sort((a, b) => b.detection.box.area - a.detection.box.area)[0];
    return { photo, descriptor: Array.from(best.descriptor), faces: r.length };
  },
  // Face check in a pop-up (Situation Room and Informant apps). The informant sees only "possible match — Command alerted";
  // suspect details are never shown to informants. Every check is logged as an ID check and a match alerts the Command Center.
  async check(o = {}) {
    const f = await FACE.pick(true);
    if (!f) return;
    const e = (t) => String(t ?? "").replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);
    const ov = document.createElement("div");
    ov.setAttribute("role", "dialog");
    ov.setAttribute("aria-label", "Face check");
    ov.style.cssText = "position:fixed;inset:0;background:rgba(10,20,35,.88);z-index:10060;display:flex;align-items:center;justify-content:center;padding:14px";
    ov.innerHTML = `<div style="background:#fff;color:#1a202c;border-radius:16px;max-width:520px;width:100%;padding:18px;font:15px Inter,system-ui,sans-serif;max-height:92vh;overflow:auto"><b><i class="fas fa-face-smile"></i> Face check</b><div id="fcB" style="margin-top:10px">Analysing the photo…</div><div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px"><button id="fcX" style="border:0;border-radius:10px;padding:10px 16px;font:600 14px Inter,system-ui,sans-serif;background:#2b6cb0;color:#fff;cursor:pointer">Close</button></div></div>`;
    document.body.appendChild(ov);
    ov.querySelector("#fcX").onclick = () => ov.remove();
    const B = ov.querySelector("#fcB");
    try {
      const d = await FACE.describe(f);
      if (!d.descriptor) throw new Error("No face found — take a clear, front-facing photo in good light");
      let c = null;
      try {
        c = await new Promise((ok, no) => navigator.geolocation ? navigator.geolocation.getCurrentPosition((p) => ok(p.coords), no, { timeout: 6000, maximumAge: 60000 }) : no());
      } catch {}
      const r = await A.post("intel/face", { descriptor: d.descriptor, lat: c?.latitude, lng: c?.longitude, place: o.place || "" });
      const img = `<img src="${d.photo}" alt="Photo checked" style="width:110px;border-radius:10px;float:left;margin:0 12px 8px 0">`;
      if (r.matches) {
        B.innerHTML = img + (r.matches.length
          ? r.matches.map((m) => `<div style="padding:6px 0;border-bottom:1px solid #edf2f7"><b>${e(m.name)}</b>${m.alias ? " (" + e(m.alias) + ")" : ""} · <b>${m.similarity}%</b>${m.danger ? " · " + e(m.danger) + " danger" : ""}<div style="color:#4a5568;font-size:13px">${e(m.reason || "")}${m.ref_no ? " · Ref " + e(m.ref_no) : ""}</div></div>`).join("")
          : '<div>No watchlist face is close enough.</div>') + `<div style="clear:both;color:#4a5568;font-size:12.5px;margin-top:8px">⚠ ${e(r.note)}</div>`;
      } else
        B.innerHTML = img + (r.lead
          ? '<div style="color:#c05621;font-weight:700">Possible match — the Command Center has been alerted.</div><div style="margin-top:6px">Do not approach or confront the person. Stay safe, keep your distance and send any details you can through the app.</div>'
          : "<div>No match with the wanted list.</div>") + `<div style="clear:both;color:#4a5568;font-size:12.5px;margin-top:8px">${e(r.note)}</div>`;
    } catch (x) {
      B.innerHTML = `<div style="color:#c53030">⚠️ ${e(x.message)}</div>`;
    }
  },
  // a file picker / camera, resolved with the chosen file (or null)
  pick(camera) {
    if (camera && window.CAM) return CAM.take({ title: "Take a clear, front-facing photo" });
    return new Promise((res) => {
      const i = document.createElement("input");
      i.type = "file";
      i.accept = "image/*";
      if (camera) i.capture = "environment";
      i.onchange = () => res(i.files[0] || null);
      i.click();
    });
  },
};
