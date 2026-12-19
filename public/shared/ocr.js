// OCR: photograph text (a plate, an ID card, a document, a notice) and it is typed into the box.
// A small "scan text" button appears beside the dictation mic on every text box (opt-out: data-nodictate / data-noocr).
// In the Android apps the phone's own on-device text recognition (Google ML Kit, plugin "Ocr") reads it — fast, offline.
// In browsers, Tesseract (served from this server under /vendor/tesseract, loaded only on first use) reads it — offline too.
// The officer always sees and can correct the text before it goes into the box. Exposes window.OCR.
(function () {
  const css = `#ocrb{position:absolute;z-index:9400;width:34px;height:34px;border-radius:50%;border:0;background:#2f855a;color:#fff;display:none;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.25);font-size:14px;padding:0}
#ocrb:hover{background:#276749}
.ocr-ov{position:fixed;inset:0;background:rgba(10,20,35,.88);z-index:10060;display:flex;align-items:center;justify-content:center;padding:14px}
.ocr-ov .ocr-c{background:#fff;border-radius:16px;max-width:560px;width:100%;padding:18px;font:15px Inter,system-ui,sans-serif;color:#1a202c;max-height:92vh;overflow:auto}
.ocr-ov img{max-width:100%;max-height:30vh;border-radius:10px;display:block;margin:0 auto 10px}
.ocr-ov textarea{width:100%;min-height:120px;box-sizing:border-box;border:1px solid #cbd5e0;border-radius:10px;padding:10px;font:15px/1.4 Inter,system-ui,sans-serif}
.ocr-ov .ocr-b{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;margin-top:10px}
.ocr-ov button{border:0;border-radius:10px;padding:10px 16px;font:600 14px Inter,system-ui,sans-serif;cursor:pointer;background:#e2e8f0;color:#1a365d}
.ocr-ov button.go{background:#2b6cb0;color:#fff}
.ocr-bar{height:6px;background:#e2e8f0;border-radius:4px;overflow:hidden;margin:8px 0}.ocr-bar i{display:block;height:100%;width:5%;background:#2f855a;transition:width .3s}`;
  const NATIVE = () => window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.Ocr;
  let field = null, btn = null, worker = null, loading = null;

  function pick() {
    if (window.CAM) return CAM.take({ title: "Photograph the text — hold the phone steady, fill the frame" });
    return new Promise((res) => {
      const i = document.createElement("input");
      i.type = "file";
      i.accept = "image/*";
      i.capture = "environment";
      i.onchange = () => res(i.files[0] || null);
      i.click();
    });
  }
  // upright (EXIF applied), at most 2000 px — readable, and quick to process on a phone
  async function prep(file) {
    let bmp;
    try {
      bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      bmp = await new Promise((ok, no) => {
        const im = new Image();
        im.onload = () => ok(im);
        im.onerror = no;
        im.src = URL.createObjectURL(file);
      });
    }
    const w = bmp.width, h = bmp.height, k = Math.min(1, 2000 / Math.max(w, h));
    const c = document.createElement("canvas");
    c.width = Math.round(w * k);
    c.height = Math.round(h * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    return c;
  }
  function script(src) {
    return new Promise((ok, no) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = ok;
      s.onerror = () => no(new Error("Could not load the text reader"));
      document.head.appendChild(s);
    });
  }
  async function web(canvas, progress) {
    if (!worker) {
      loading =
        loading ||
        (async () => {
          if (!window.Tesseract) await script("/vendor/tesseract/tesseract.min.js");
          return Tesseract.createWorker("eng", 1, {
            workerPath: "/vendor/tesseract/worker.min.js",
            corePath: "/vendor/tesseract/core/",
            langPath: "/vendor/tesseract/lang",
            gzip: true,
            logger: (m) => OCR._p && OCR._p(m),
          });
        })();
      try {
        worker = await loading;
      } catch (e) {
        loading = null;
        throw e;
      }
    }
    OCR._p = (m) => m.status == "recognizing text" && progress(0.3 + 0.7 * m.progress, "Reading the text…");
    const r = await worker.recognize(canvas);
    return r.data.text || "";
  }
  async function native(canvas) {
    const r = await window.Capacitor.Plugins.Ocr.recognize({ image: canvas.toDataURL("image/jpeg", 0.9) });
    return r.text || "";
  }
  const clean = (t) =>
    String(t || "")
      .replace(/\r/g, "")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

  // scan({ into: element, title }) -> resolves with the confirmed text (or null). With `into`, the text is inserted there.
  async function scan(o = {}) {
    const into = o.into || null;
    const file = await pick();
    if (!file) return null;
    if (!document.getElementById("ocrcss")) {
      const s = document.createElement("style");
      s.id = "ocrcss";
      s.textContent = css;
      document.head.appendChild(s);
    }
    const ov = document.createElement("div");
    ov.className = "ocr-ov";
    ov.setAttribute("role", "dialog");
    ov.setAttribute("aria-label", "Scan text");
    const url = URL.createObjectURL(file);
    ov.innerHTML = `<div class="ocr-c"><b><i class="fas fa-file-lines"></i> ${o.title || "Scan text"}</b><img src="${url}" alt="Photo being read"><div id="ocrMsg" aria-live="polite">Preparing the photo…</div><div class="ocr-bar"><i id="ocrBar"></i></div><div class="ocr-b"><button id="ocrX">Cancel</button></div></div>`;
    document.body.appendChild(ov);
    let cancelled = false;
    const close = () => (ov.remove(), URL.revokeObjectURL(url));
    ov.querySelector("#ocrX").onclick = () => ((cancelled = true), close());
    const progress = (p, m) => {
      const b = ov.querySelector("#ocrBar");
      if (b) b.style.width = Math.round(Math.max(0.05, Math.min(1, p)) * 100) + "%";
      if (m) ov.querySelector("#ocrMsg").textContent = m;
    };
    let text = "";
    try {
      const c = await prep(file);
      progress(0.15, NATIVE() ? "Reading the text on this phone…" : worker ? "Reading the text…" : "Loading the text reader (first time only)…");
      text = clean(NATIVE() ? await native(c) : await web(c, progress));
    } catch (e) {
      if (cancelled) return null;
      ov.querySelector(".ocr-c").innerHTML = `<b>Could not read the text</b><div style="margin-top:8px">${String(e.message || e).replace(/[<>&]/g, "")}</div><div class="ocr-b"><button class="go" id="ocrX2">Close</button></div>`;
      return new Promise((res) => (ov.querySelector("#ocrX2").onclick = () => (close(), res(null))));
    }
    if (cancelled) return null;
    const single = into && into.tagName == "INPUT";
    return new Promise((res) => {
      ov.querySelector(".ocr-c").innerHTML = `<b><i class="fas fa-file-lines"></i> Text found — check and correct it</b><img src="${url}" alt=""><textarea id="ocrT" data-nodictate data-noocr aria-label="Text found">${text.replace(/[<>&]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[ch])}</textarea>${
        text ? (single ? '<div style="font-size:12px;color:#4a5568;margin-top:4px">Only the first line goes into this box — delete what you do not need.</div>' : "") : '<div style="color:#c05621;margin-top:6px">No text found. Try again closer, with more light, and the text straight on.</div>'
      }<div class="ocr-b"><button id="ocrAgain">Retake</button><button id="ocrC">Cancel</button><button class="go" id="ocrUse">${into ? "Use this text" : "Done"}</button></div>`;
      const t = ov.querySelector("#ocrT");
      t.focus();
      ov.querySelector("#ocrC").onclick = () => (close(), res(null));
      ov.querySelector("#ocrAgain").onclick = () => (close(), res(scan(o)));
      ov.querySelector("#ocrUse").onclick = () => {
        let v = clean(t.value);
        close();
        if (into && v) put(into, single ? v.split("\n").find((l) => l.trim()) || "" : v);
        res(v || null);
      };
    });
  }
  function put(el, v) {
    el.focus();
    if (el.isContentEditable) document.execCommand("insertText", false, v);
    else if (el.tagName == "INPUT") el.value = v.slice(0, el.maxLength > 0 ? el.maxLength : 1e6);
    else {
      const s = el.selectionStart ?? el.value.length, e = el.selectionEnd ?? s, pre = el.value.slice(0, s), add = (pre && !/\s$/.test(pre) ? "\n" : "") + v;
      el.value = (pre + add + el.value.slice(e)).slice(0, el.maxLength > 0 ? el.maxLength : 1e7);
      el.selectionStart = el.selectionEnd = (pre + add).length;
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // ---- the small button beside each text box ----
  const ok = (el) =>
    el &&
    !el.disabled &&
    !el.readOnly &&
    !el.closest("[data-nodictate],[data-noocr],#a11y,.ocr-ov,.cam-ov") &&
    !/^(numeric|tel|decimal|email|url)$/.test(el.inputMode || el.getAttribute("inputmode") || "") && // codes, phone numbers, PINs
    !(el.maxLength > 0 && el.maxLength <= 12) &&
    !/^(li|lp|lo|lc|tc)$/.test(el.id) && // sign-in boxes: typed, never spoken or scanned
    !/username|one-time-code|password/.test(el.autocomplete || "") &&
    (el.tagName == "TEXTAREA" || (el.tagName == "INPUT" && /^(text|search|)$/.test(el.type || "")) || el.isContentEditable);
  function place() {
    if (!field || !btn) return;
    const r = field.getBoundingClientRect();
    if (!r.width) return (btn.style.display = "none");
    const mic = document.getElementById("dictb"), off = mic ? 76 : 38;
    btn.style.left = scrollX + r.right - off + "px";
    btn.style.top = scrollY + r.top + (field.tagName == "TEXTAREA" ? 4 : Math.max(0, (r.height - 34) / 2)) + "px";
    btn.style.display = r.width > 150 ? "flex" : "none"; // narrow boxes: no room for two buttons
  }
  function init() {
    const s = document.createElement("style");
    s.textContent = css;
    s.id = "ocrcss";
    document.head.appendChild(s);
    btn = document.createElement("button");
    btn.type = "button";
    btn.id = "ocrb";
    btn.innerHTML = '<i class="fas fa-camera"></i>';
    btn.title = btn.ariaLabel = "Scan text with the camera (photo to text)";
    document.body.appendChild(btn);
    btn.addEventListener("pointerdown", (e) => e.preventDefault());
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => {
      const f = field;
      btn.style.display = "none";
      if (f) scan({ into: f });
    });
    document.addEventListener("focusin", (e) => {
      if (e.target == btn) return;
      if (!ok(e.target)) return (btn.style.display = "none"), (field = null);
      field = e.target;
      setTimeout(place, 0); // after the mic button has been placed
    });
    document.addEventListener("focusout", (e) => {
      if (e.target != field) return;
      setTimeout(() => {
        if (document.activeElement == field) return;
        btn.style.display = "none";
        field = null;
      }, 150);
    });
    addEventListener("scroll", place, true);
    addEventListener("resize", place);
  }
  if (document.readyState == "loading") addEventListener("DOMContentLoaded", init);
  else init();
  // read(file) -> the text in a photo, without the dialog (used by the ID verification, which shows its own steps)
  async function read(file, progress) {
    const c = await prep(file);
    return clean(NATIVE() ? await native(c) : await web(c, progress || (() => {})));
  }
  window.OCR = { scan, put, read };
})();
