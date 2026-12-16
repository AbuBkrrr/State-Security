// Accessibility bar for every app: Voice Command, Read Aloud, Large Text, High Contrast (settings remembered on this device).
// Pages may add their own spoken commands: A11Y.cmd(/^(report|new report)/, () => ...).
(function () {
  const LS = localStorage,
    H = document.documentElement,
    st = document.createElement("style");
  st.textContent = `
#a11y{position:fixed;top:8px;right:8px;z-index:9500;display:flex;gap:4px;background:rgba(255,255,255,.96);border:1px solid #cbd5e0;border-radius:24px;padding:4px;box-shadow:0 2px 10px rgba(0,0,0,.15);font-family:Inter,system-ui,sans-serif}
#a11y button{border:0;background:transparent;color:#1a365d;border-radius:18px;padding:6px 10px;font-size:12px;font-weight:600;cursor:pointer;display:flex;align-items:center;gap:6px;min-height:32px}
#a11y button[aria-pressed=true]{background:#1a365d;color:#fff}
#a11y button:hover{background:#edf2f7}#a11y button[aria-pressed=true]:hover{background:#2b6cb0}
#a11y .x{display:none}#a11y.open .x{display:flex}
@media(max-width:700px){#a11y button span{display:none}#a11y{top:6px;right:6px;padding:2px}#a11y button{padding:5px 8px}}
#a11yv{position:fixed;top:56px;right:8px;z-index:9500;background:#1a365d;color:#fff;border-radius:12px;padding:10px 14px;font:600 13px Inter,system-ui,sans-serif;max-width:320px;display:none}
.skip{position:absolute;left:-9999px;top:8px;z-index:9600;background:#1a365d;color:#fff;padding:10px 14px;border-radius:8px}.skip:focus{left:8px}
:focus-visible{outline:3px solid #d69e2e!important;outline-offset:2px}
html.a11y-lg body{zoom:1.2}
html.a11y-hc{filter:contrast(1.45) saturate(1.15)}
html.a11y-hc a{text-decoration:underline!important}
html.a11y-hc .card,html.a11y-hc .nav-tab,html.a11y-hc .btn-outline,html.a11y-hc input,html.a11y-hc select,html.a11y-hc textarea{border-width:2px!important;border-color:#1a202c!important}
html.a11y-hc .muted{color:#1a202c!important}`;
  document.head.appendChild(st);
  const set = (k, on) => {
    LS.setItem("a11y_" + k, on ? "1" : "0");
    H.classList.toggle("a11y-" + k, on);
    paint();
  };
  ["lg", "hc"].forEach((k) => H.classList.toggle("a11y-" + k, LS.getItem("a11y_" + k) == "1"));
  const say = (t) => {
    if (!window.speechSynthesis) return;
    speechSynthesis.cancel();
    // long pages are read in chunks (some browsers stop after ~15 s of one utterance)
    String(t)
      .replace(/\s+/g, " ")
      .slice(0, 6000)
      .match(/.{1,220}(\s|$)/g)
      ?.forEach((c) => {
        const u = new SpeechSynthesisUtterance(c);
        u.lang = "en-NG";
        speechSynthesis.speak(u);
      });
  };
  const toastV = (t) => {
    const v = document.getElementById("a11yv");
    if (!v) return;
    v.textContent = t;
    v.style.display = "block";
    clearTimeout(v._t);
    v._t = setTimeout(() => (v.style.display = "none"), 3500);
  };
  const CMDS = [];
  const clickText = (re) => {
    const el = [...document.querySelectorAll(".nav-tab,nav button,button,a")].find((e) => e.offsetParent && re.test((e.textContent || "").trim()));
    if (el) {
      el.click();
      return true;
    }
  };
  // built-in phrases (the spec's list) plus "open <any tab or button name>"
  const BUILT = [
    [/^(read( aloud| this| page)?|read it)$/, () => A11Y.read()],
    [/^(stop|stop reading|be quiet)$/, () => speechSynthesis?.cancel()],
    [/^(large|larger|bigger) text$/, () => set("lg", true)],
    [/^(normal|smaller) text$/, () => set("lg", false)],
    [/^high contrast( on)?$/, () => set("hc", true)],
    [/^(normal contrast|high contrast off)$/, () => set("hc", false)],
    [/^(sos|emergency|help me|panic)$/, () => clickText(/^(SOS|🚨|Emergency)/i) || toastV("No SOS button on this page")],
    [/^(report( an)? incident|new report|make a report)$/, () => clickText(/^(Report|Send report|New report)/i)],
    [/^report (a |an )?(fire|robbery|kidnap|kidnapping|accident|fight|burglary|emergency|traffic|missing person|suspicious activity)$/, (m) => (window.quickReport ? quickReport(m[2]) : clickText(/^(Report|REPORT INCIDENT)/i))],
    [/^(call dispatch|call control|call the command)$/, () => clickText(/Call Dispatch/i) || toastV("No dispatch number on this page")],
    [/^(emergency (radio )?alert|radio emergency)$/, () => clickText(/^Emergency$/i) || toastV("No radio emergency button here")],
    [/^(go )?home$/, () => clickText(/^(Home|Overview)$/i)],
    [/^(log ?out|sign ?out)$/, () => clickText(/^(Logout|Sign out)/i)],
    [/^(search|find) (.+)$/, (m) => {
      const i = document.querySelector("input[id=q],input[id=iq],input[id=ov_q],input[type=search]");
      if (i) {
        i.value = m[2];
        i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      } else toastV("No search box here");
    }],
    [/^(open|show|go to) (.+)$/, (m) => clickText(new RegExp("^\\W*" + m[2].replace(/[^a-z0-9 ]/g, "").replace(/s$/, "") + "s?\\b", "i")) || toastV("Not found: " + m[2])],
  ];
  let rec = null;
  function listen() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return toastV("Voice commands need Chrome, Edge or the Android app");
    if (rec) {
      rec._on = false;
      rec.stop();
      toastV("🎙 Voice commands off");
      return;
    }
    rec = new SR();
    rec.lang = "en-NG";
    rec.continuous = true; // keeps listening until Voice Command is switched off
    rec.interimResults = false;
    rec.maxAlternatives = 3;
    rec.onresult = (e) => {
      const res = e.results[e.results.length - 1];
      const alts = [...res].map((a) => a.transcript.toLowerCase().trim().replace(/[.?!]$/, ""));
      for (const t of alts)
        for (const [re, fn] of [...CMDS, ...BUILT]) {
          const m = t.match(re);
          if (m) {
            toastV("🎙 “" + t + "”");
            // spoken confirmation, so a user who cannot see the screen knows it worked
            if (!/^(stop|read)/.test(t)) say("OK: " + t);
            fn(m);
            return;
          }
        }
      toastV("🎙 Didn't catch a command: “" + alts[0] + "”. Try “open incidents”, “report fire”, “read aloud”.");
      say("Sorry, I did not catch that.");
    };
    rec.onend = () => {
      // browsers end a session after a silence: restart while the user still has it switched on
      if (rec && rec._on) {
        try {
          return rec.start();
        } catch {}
      }
      rec = null;
      paint();
    };
    rec._on = true;
    rec.onerror = (e) => {
      if (e.error == "no-speech" || e.error == "aborted") return;
      if (e.error == "not-allowed") rec._on = false;
      toastV(e.error == "not-allowed" ? "Allow the microphone to use voice commands" : "Voice: " + e.error);
    };
    rec.start();
    toastV("🎙 Listening… say a command");
    paint();
  }
  function paint() {
    const b = document.getElementById("a11y");
    if (!b) return;
    const btn = (id, ic, l, on, x) => `<button data-a="${id}" aria-pressed="${!!on}" title="${l}" aria-label="${l}"${x ? ' class="x"' : ""}><i class="fas fa-${ic}"></i><span>${l}</span></button>`;
    b.innerHTML =
      btn("menu", "universal-access", "Accessibility", b.classList.contains("open")) +
      btn("voice", "microphone", "Voice Command", !!rec, 1) +
      btn("read", "volume-high", "Read Aloud", window.speechSynthesis?.speaking, 1) +
      btn("lg", "text-height", "Large Text", H.classList.contains("a11y-lg"), 1) +
      btn("hc", "circle-half-stroke", "High Contrast", H.classList.contains("a11y-hc"), 1);
  }
  window.A11Y = {
    cmd: (re, fn) => CMDS.push([re, fn]),
    read() {
      if (speechSynthesis?.speaking) return speechSynthesis.cancel(), paint();
      const sel = String(getSelection() || "").trim();
      const m = document.querySelector("#xm .card,#credm .card,main,#main,.view,#app") || document.body;
      say(sel || m.innerText);
      setTimeout(paint, 300);
    },
    say,
  };
  addEventListener("DOMContentLoaded", () => {
    const b = document.createElement("div");
    b.id = "a11y";
    b.setAttribute("role", "toolbar");
    b.setAttribute("aria-label", "Accessibility");
    if (LS.getItem("a11y_open") == "1") b.classList.add("open");
    b.onclick = (e) => {
      const a = e.target.closest("button")?.dataset.a;
      if (a == "menu") b.classList.toggle("open"), LS.setItem("a11y_open", b.classList.contains("open") ? "1" : "0"), paint();
      if (a == "voice") listen();
      if (a == "read") A11Y.read();
      if (a == "lg" || a == "hc") set(a, !H.classList.contains("a11y-" + a));
    };
    const v = document.createElement("div");
    v.id = "a11yv";
    v.setAttribute("role", "status");
    v.setAttribute("aria-live", "polite");
    document.body.append(b, v);
    paint();
    // keyboard: Alt+V voice, Alt+R read aloud
    addEventListener("keydown", (e) => {
      if (e.altKey && e.code == "KeyV") (e.preventDefault(), listen());
      if (e.altKey && e.code == "KeyR") (e.preventDefault(), A11Y.read());
    });
  });
})();
