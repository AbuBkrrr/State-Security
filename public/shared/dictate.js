// Dictation (speak and it types) for every report, note and message box in every app.
// Focus any text box and tap the microphone that appears at its right edge; speak, and the words are typed
// where the cursor is. Spoken punctuation works: "comma", "full stop" / "period", "question mark",
// "exclamation mark", "new line", "new paragraph". Tap the microphone again (or leave the box) to stop.
// Browsers: Web Speech API (Chrome, Edge, Safari). Android apps: the phone's own speech recogniser through the
// native Dictation plugin (Android WebView has no Web Speech API). Language: Nigerian English (en-NG).
// A box can opt out with data-nodictate.
(function () {
  if (window.DICTATE) return;
  const NATIVE = () => window.Capacitor?.Plugins?.Dictation;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const LANG = localStorage.getItem("dictate_lang") || "en-NG";
  const st = document.createElement("style");
  st.textContent = `
#dictb{position:absolute;z-index:9400;width:34px;height:34px;border-radius:50%;border:0;background:#1a365d;color:#fff;display:none;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.25);font-size:15px;padding:0}
#dictb:hover{background:#2b6cb0}#dictb.on{background:#e53e3e;animation:dictp 1.2s infinite}
@keyframes dictp{0%{box-shadow:0 0 0 0 rgba(229,62,62,.55)}70%{box-shadow:0 0 0 10px rgba(229,62,62,0)}100%{box-shadow:0 0 0 0 rgba(229,62,62,0)}}
#dicti{position:absolute;z-index:9400;max-width:min(420px,80vw);background:#1a202c;color:#fff;font:500 13px Inter,system-ui,sans-serif;padding:6px 10px;border-radius:8px;display:none;pointer-events:none;opacity:.92}`;
  document.head.appendChild(st);

  let field = null, // the box being dictated into
    active = false,
    rec = null,
    btn,
    tip;
  const ok = (el) =>
    el &&
    !el.disabled &&
    !el.readOnly &&
    !el.closest("[data-nodictate],#a11y") &&
    !el.hasAttribute("data-nodictate") &&
    !/^(numeric|tel|decimal|email|url)$/.test(el.inputMode || el.getAttribute("inputmode") || "") && // codes, phone numbers, PINs
    !(el.maxLength > 0 && el.maxLength <= 12) &&
    !/^(li|lp|lo|lc|tc)$/.test(el.id) && // sign-in boxes: typed, never spoken or scanned
    !/username|one-time-code|password/.test(el.autocomplete || "") &&
    (el.tagName == "TEXTAREA" || (el.tagName == "INPUT" && /^(text|search|)$/.test(el.type || "")) || el.isContentEditable);
  const supported = () => !!(NATIVE() || SR);

  function place() {
    if (!field || !btn) return;
    const r = field.getBoundingClientRect();
    if (!r.width) return hide();
    const top = scrollY + r.top + (field.tagName == "TEXTAREA" ? 4 : Math.max(0, (r.height - 34) / 2));
    btn.style.left = scrollX + r.right - 38 + "px";
    btn.style.top = top + "px";
    btn.style.display = "flex";
    tip.style.left = scrollX + r.left + "px";
    tip.style.top = scrollY + r.bottom + 4 + "px";
  }
  function hide() {
    if (btn) btn.style.display = "none";
    if (tip) tip.style.display = "none";
  }
  function show(t) {
    if (!t) return (tip.style.display = "none");
    tip.textContent = "🎙 " + t;
    tip.style.display = "block";
  }

  // turn spoken punctuation into marks, then tidy spacing and capitals
  function words(t) {
    return (" " + t + " ")
      .replace(/\s+(new paragraph)\s+/gi, "\n\n")
      .replace(/\s+(new line|next line)\s+/gi, "\n")
      .replace(/\s+(full stop|period) */gi, ". ")
      .replace(/\s+comma */gi, ", ")
      .replace(/\s+question mark */gi, "? ")
      .replace(/\s+(exclamation mark|exclamation point) */gi, "! ")
      .replace(/\s+colon */gi, ": ")
      .replace(/ +\n/g, "\n")
      .replace(/\n +/g, "\n")
      .replace(/ {2,}/g, " ")
      .replace(/^ +| +$/g, "");
  }
  function insert(raw) {
    const el = field;
    if (!el || !raw) return;
    let t = words(raw);
    if (!t) return;
    if (el.isContentEditable) {
      document.execCommand("insertText", false, t + " ");
      return;
    }
    const s = el.selectionStart ?? el.value.length,
      e = el.selectionEnd ?? s,
      before = el.value.slice(0, s),
      after = el.value.slice(e);
    // capitalise at the start or after a sentence end; add a space between words
    if (!before.trim() || /[.!?]\s*$|\n\s*$/.test(before)) t = t.charAt(0).toUpperCase() + t.slice(1);
    if (before && !/[\s\n]$/.test(before) && !/^[.,!?:\n]/.test(t)) t = " " + t;
    if (el.tagName == "INPUT") t = t.replace(/\n+/g, " ");
    const max = el.maxLength > 0 ? el.maxLength : Infinity;
    t = t.slice(0, Math.max(0, max - before.length - after.length));
    el.value = before + t + after;
    const p = before.length + t.length;
    try {
      el.setSelectionRange(p, p);
    } catch {}
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function start() {
    if (!field) return;
    active = true;
    btn.classList.add("on");
    btn.title = btn.ariaLabel = "Stop dictation";
    show("Listening… speak now");
    const N = NATIVE();
    if (N) {
      try {
        await N.start({ lang: LANG });
      } catch (e) {
        stop();
        window.A11Y?.say?.("Dictation is not available on this phone");
        return show("Dictation unavailable: " + (e?.message || e));
      }
      return;
    }
    rec = new SR();
    rec.lang = LANG;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) insert(r[0].transcript);
        else interim += r[0].transcript;
      }
      show(interim || "Listening…");
    };
    rec.onerror = (e) => {
      if (e.error == "no-speech" || e.error == "aborted") return;
      if (e.error == "not-allowed" || e.error == "service-not-allowed") {
        stop();
        show("Allow the microphone to use dictation");
      }
    };
    rec.onend = () => {
      // browsers close the session after a pause: keep going until the user stops
      if (active && rec) {
        try {
          return rec.start();
        } catch {}
      }
    };
    try {
      rec.start();
    } catch {
      stop();
    }
  }
  function stop() {
    active = false;
    if (btn) {
      btn.classList.remove("on");
      btn.title = btn.ariaLabel = "Dictate (speak and it types)";
    }
    if (tip) tip.style.display = "none";
    try {
      NATIVE()?.stop();
    } catch {}
    if (rec) {
      const r = rec;
      rec = null;
      try {
        r.stop();
      } catch {}
    }
  }

  function init() {
    if (!supported()) return; // no speech engine: no button, nothing changes
    btn = document.createElement("button");
    btn.type = "button";
    btn.id = "dictb";
    btn.innerHTML = '<i class="fas fa-microphone"></i>';
    btn.title = btn.ariaLabel = "Dictate (speak and it types)";
    tip = document.createElement("div");
    tip.id = "dicti";
    tip.setAttribute("aria-live", "polite");
    document.body.append(btn, tip);
    // keep the cursor in the box when the button is pressed
    btn.addEventListener("pointerdown", (e) => e.preventDefault());
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => (active ? stop() : start()));
    const N = NATIVE();
    if (N) {
      N.addListener("partial", (d) => show(d.text || "Listening…"));
      N.addListener("final", (d) => (insert(d.text), show("Listening…")));
      N.addListener("error", (d) => {
        if (/permission/i.test(d.error || "")) stop(), show("Allow the microphone to use dictation");
      });
    }
    document.addEventListener("focusin", (e) => {
      if (!ok(e.target)) {
        if (field && e.target != btn) stop(), hide(), (field = null);
        return;
      }
      if (active && field != e.target) stop();
      field = e.target;
      place();
    });
    document.addEventListener("focusout", (e) => {
      if (e.target != field) return;
      setTimeout(() => {
        if (document.activeElement == field) return;
        stop();
        hide();
        field = null;
      }, 150);
    });
    addEventListener("scroll", place, true);
    addEventListener("resize", place);
    // keyboard: Alt+D starts/stops dictation in the focused box
    addEventListener("keydown", (e) => {
      if (e.altKey && e.code == "KeyD" && field) (e.preventDefault(), active ? stop() : start());
    });
  }
  if (document.readyState == "loading") addEventListener("DOMContentLoaded", init);
  else init();
  window.DICTATE = { start, stop, insert, words };
})();
