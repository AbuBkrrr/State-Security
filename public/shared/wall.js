// Multi-screen wall: every polling unit of a ward / LGA at once. Streaming units play live (small, lowest-quality layer, SOUND OFF),
// the rest show why they are quiet. Click a tile to expand it (sound, hold-to-talk, request live video). Loaded on demand.
(() => {
  const W = {
    lga: "",
    ward: "",
    per: window.innerWidth < 700 ? 4 : 12, // how many tiles per page = how many live connections at most
    page: 0,
    liveFirst: true,
    tiles: {}, // code -> { el, room, vtrack, apub, atrack, muted }
    big: null,
    _vis: [],
  };
  const css = document.createElement("style");
  css.textContent = `
  .wgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px}
  @media(max-width:700px){.wgrid{grid-template-columns:repeat(2,1fr);gap:6px}}
  .wt{position:relative;aspect-ratio:16/9;background:#101827;border-radius:10px;overflow:hidden;cursor:pointer;border:2px solid #1f2a3d;color:#fff}
  .wt:hover{border-color:#63b3ed}
  .wt.wt-live{border-color:#e53e3e}
  .wt.wt-req{border-color:#d69e2e}
  .wslot{position:absolute;inset:0}
  .wslot video{width:100%;height:100%;object-fit:cover;display:block}
  .wph{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:8px;font-size:12px;color:#a0aec0}
  .wt.has-video .wph{display:none}
  .wb{position:absolute;top:6px;left:6px;font-size:10px;font-weight:700;letter-spacing:.05em;padding:2px 7px;border-radius:9px;background:#2d3748;color:#cbd5e0}
  .wt-live .wb{background:#e53e3e;color:#fff}
  .wt-req .wb{background:#d69e2e;color:#fff}
  .wm{position:absolute;top:4px;right:4px;border:0;border-radius:8px;background:rgba(0,0,0,.55);color:#fff;padding:3px 8px;font-size:13px;cursor:pointer}
  .wl{position:absolute;left:0;right:0;bottom:0;padding:14px 8px 5px;background:linear-gradient(transparent,rgba(0,0,0,.8));font-size:12px;line-height:1.25}
  .wl span{display:block;font-size:10px;color:#cbd5e0}
  #wbig{position:fixed;inset:0;background:rgba(5,10,20,.92);z-index:9500;display:flex;align-items:center;justify-content:center;padding:12px;overflow:auto}
  #wbig .wbc{width:100%;max-width:980px;background:#111b2e;border-radius:14px;padding:12px;color:#fff}
  #wbig video{width:100%;max-height:68vh;background:#000;border-radius:10px;display:block}
  #wbig .wbm{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
  #wbig button{border:0;border-radius:9px;padding:9px 13px;font-weight:600;font-size:13px;cursor:pointer;background:#26344f;color:#fff}
  #wbig button.on{background:#e53e3e}`;
  document.head.appendChild(css);

  const LV = () => window.LivekitClient;
  const key = (o) => [o.lga, o.ward, o.pu].join("|");
  const rank = (o) => (o.streaming ? 0 : o.live_req ? 1 : o.bound ? 2 : 3);
  const kindOf = (o) => (o.streaming ? "live" : o.live_req ? "req" : o.bound ? "off" : "nophone");
  const LABEL = { live: "● LIVE", req: "REQUESTED", off: "OFFLINE", nophone: "NO PHONE" };
  const TEXT = { live: "Connecting…", req: "Live video requested — waiting for the phone", off: "Not streaming", nophone: "No phone has signed in with this code yet" };

  function groups() {
    const m = new Map();
    for (const o of DATA.obs || []) {
      if (!o.active) continue;
      if (W.lga && o.lga != W.lga) continue;
      if (W.ward && o.ward != W.ward) continue;
      (m.get(key(o)) || m.set(key(o), []).get(key(o))).push(o);
    }
    // one tile per STREAMING observer (a polling unit with three phones live shows three pictures);
    // a unit with nobody streaming shows a single tile saying why
    const g = [];
    for (const all of m.values()) {
      all.sort((a, b) => rank(a) - rank(b));
      const live = all.filter((o) => o.streaming);
      (live.length ? live : [all[0]]).forEach((o) => g.push({ rep: o, all }));
    }
    g.sort(
      (a, b) =>
        (W.liveFirst ? rank(a.rep) - rank(b.rep) : 0) ||
        String(a.rep.lga).localeCompare(b.rep.lga) ||
        String(a.rep.ward).localeCompare(b.rep.ward) ||
        String(a.rep.pu).localeCompare(String(b.rep.pu), undefined, { numeric: true }),
    );
    return g;
  }

  const tileHtml = (g) => {
    const o = g.rep,
      k = kindOf(o);
    return `<div class="wt wt-${k}" data-code="${esc(o.code)}" onclick="Wall.open(this.dataset.code)" title="Click to expand"><div class="wslot"></div><div class="wph">${TEXT[k]}</div><span class="wb">${LABEL[k]}</span>${
      k == "live" ? `<button class="wm" data-code="${esc(o.code)}" title="Sound is off — click to listen" onclick="event.stopPropagation();Wall.mute(this.dataset.code)">🔇</button>` : ""
    }<div class="wl"><b>PU ${esc(o.pu)}</b> ${esc(o.pu_name || "")}<span>${esc(o.ward || "")}${g.all.length > 1 ? " · " + esc(o.name || o.code.slice(-9)) + " (" + g.all.length + " observers)" : ""}</span></div></div>`;
  };

  W.view = () => {
    const G = groups(),
      pages = Math.max(1, Math.ceil(G.length / W.per));
    W.page = Math.min(W.page, pages - 1);
    W._vis = G.slice(W.page * W.per, W.page * W.per + W.per);
    const all = DATA.obs || [],
      lgas = [...new Set(all.map((o) => o.lga).filter(Boolean))].sort(),
      wards = [...new Set(all.filter((o) => !W.lga || o.lga == W.lga).map((o) => o.ward).filter(Boolean))].sort(),
      live = G.filter((g) => g.rep.streaming).length,
      req = G.filter((g) => !g.rep.streaming && g.rep.live_req).length,
      opt = (v, cur, l) => `<option value="${esc(v)}" ${v == cur ? "selected" : ""}>${esc(l ?? v)}</option>`;
    return `<div class="card"><div class="card-header"><h3><i class="fas fa-table-cells"></i> Multi-screen · ${new Set(G.map((g) => key(g.rep))).size} polling unit${new Set(G.map((g) => key(g.rep))).size == 1 ? "" : "s"} · ${G.length} screen${G.length == 1 ? "" : "s"}</h3>
      <div style="display:flex;gap:6px;flex-wrap:wrap"><span class="pill g">${live} live</span><span class="pill a">${req} requested</span><span class="pill s">${G.length - live - req} not streaming</span></div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px">
        <select class="fi" style="width:auto;margin:0" onchange="Wall.set('lga',this.value)"><option value="">All LGAs</option>${lgas.map((l) => opt(l, W.lga)).join("")}</select>
        <select class="fi" style="width:auto;margin:0" onchange="Wall.set('ward',this.value)"><option value="">All wards</option>${wards.map((w) => opt(w, W.ward)).join("")}</select>
        <select class="fi" style="width:auto;margin:0" title="Tiles per page — only these connect for live video" onchange="Wall.set('per',+this.value)">${[4, 6, 9, 12, 16, 24].map((n) => opt(n, W.per, n + " per page")).join("")}</select>
        <label class="muted" style="display:flex;gap:4px;align-items:center"><input type="checkbox" ${W.liveFirst ? "checked" : ""} onchange="Wall.set('liveFirst',this.checked)"> live first</label>
        <button class="btn btn-sm btn-outline" onclick="Wall.muteAll()">🔇 Mute all</button>
        <button class="btn btn-sm btn-outline" onclick="Wall.requestOffline()"><i class="fas fa-video"></i> Request live from offline units</button>
      </div>
      ${CFG?.lk ? "" : '<div class="muted" style="margin-bottom:8px">⚠️ Live video is not set up on this server, so tiles show status only.</div>'}
      ${G.length ? `<div class="wgrid">${W._vis.map(tileHtml).join("")}</div>` : '<div class="muted">No observers here yet. Choose another ward or LGA.</div>'}
      <div style="display:flex;gap:8px;align-items:center;justify-content:center;margin-top:12px">
        <button class="btn btn-sm btn-outline" ${W.page ? "" : "disabled"} onclick="Wall.go(-1)">‹ Previous</button><span class="muted">Page ${W.page + 1} of ${pages}</span>
        <button class="btn btn-sm btn-outline" ${W.page < pages - 1 ? "" : "disabled"} onclick="Wall.go(1)">Next ›</button></div>
      <div class="muted" style="font-size:12px;margin-top:8px">All sound is off. Click 🔇 on a tile to listen to it, or click the tile to expand it. Only the units on this page connect for live video.</div></div>`;
  };

  W.set = (k, v) => {
    W[k] = v;
    if (k == "lga") W.ward = "";
    W.page = 0;
    render();
  };
  W.go = (d) => {
    W.page = Math.max(0, W.page + d);
    render();
  };

  // ---- one tile's live connection (video only; the observer's sound stays unsubscribed until asked for) ----
  const tileEl = (code) => document.querySelector(`.wt[data-code="${CSS.escape(code)}"]`);
  const badge = (code, txt) => {
    const d = tileEl(code);
    if (d) d.querySelector(".wph").textContent = txt;
  };
  const makeVideo = () => {
    const v = document.createElement("video");
    v.autoplay = true;
    v.muted = true;
    v.playsInline = true;
    return v;
  };
  const dropAudio = (t) => {
    document.querySelectorAll(`audio[data-wall="${CSS.escape(t.code)}"]`).forEach((a) => a.remove());
    t.atrack?.detach?.();
  };
  function attachAudio(t) {
    if (!t.atrack) return;
    dropAudio(t);
    const a = t.atrack.attach();
    a.dataset.wall = t.code;
    a.style.display = "none";
    document.body.appendChild(a);
    a.play?.().catch(() => {});
  }
  async function connect(code) {
    const t = (W.tiles[code] = W.tiles[code] || { code, el: makeVideo(), muted: true });
    if (t.room || t.connecting) return;
    t.connecting = true;
    badge(code, "Connecting…");
    try {
      if (!LV()) await loadScript("/vendor/livekit-client.umd.js");
      const { Room, RoomEvent, Track } = LV(),
        r = await A.post("livekit/token", { code }),
        room = new Room({ adaptiveStream: true, dynacast: true });
      t.room = room;
      room.on(RoomEvent.TrackSubscribed, (tr, pub, p) => {
        if (!String(p?.identity || "").startsWith("obs:")) return void pub?.setSubscribed?.(false); // never another viewer's microphone
        if (tr.kind == Track.Kind.Video) {
          t.vtrack = tr;
          tr.attach(t.el);
          t.el.play?.().catch(() => {});
          tileEl(code)?.classList.add("has-video");
        } else if (tr.kind == Track.Kind.Audio) {
          t.atrack = tr;
          t.apub = pub;
          if (t.muted) pub?.setSubscribed?.(false); // sound stays off until the operator asks for it
          else attachAudio(t);
        }
      });
      room.on(RoomEvent.TrackUnsubscribed, (tr) => {
        if (tr.kind == Track.Kind.Audio) dropAudio(t);
      });
      room.on(RoomEvent.Disconnected, () => {
        t.room = null;
        t.vtrack = null;
        tileEl(code)?.classList.remove("has-video");
        badge(code, "Disconnected");
      });
      await room.connect(r.url, r.token);
      if (!t.vtrack) setTimeout(() => !t.vtrack && W.tiles[code] && badge(code, "No picture yet"), 15000);
    } catch (e) {
      t.room = null;
      badge(code, "Video unavailable — " + (e.message || "could not connect"));
    }
    t.connecting = false;
  }
  function drop(code) {
    const t = W.tiles[code];
    if (!t) return;
    dropAudio(t);
    try {
      t.room?.disconnect();
    } catch {}
    t.el.srcObject = null;
    t.el.remove();
    delete W.tiles[code];
  }
  W.stopAll = () => {
    Object.keys(W.tiles).forEach(drop);
    W.close();
  };

  // called after every page draw: keep the right units connected, put each picture back in its tile
  W.mount = () => {
    if (typeof TAB === "undefined" || TAB !== "wall") return W.stopAll();
    const want = [...new Set(W._vis.filter((g) => g.rep.streaming).map((g) => g.rep.code))];
    Object.keys(W.tiles).forEach((c) => !want.includes(c) && drop(c));
    document.querySelectorAll(".wt").forEach((d) => {
      const t = W.tiles[d.dataset.code];
      if (!t) return;
      d.querySelector(".wslot").appendChild(t.el);
      t.el.play?.().catch(() => {});
      d.classList.toggle("has-video", !!t.vtrack);
      const m = d.querySelector(".wm");
      if (m) m.textContent = t.muted ? "🔇" : "🔊";
    });
    if (!CFG?.lk) {
      // live video is not set up on this server: say so instead of asking for connections that cannot exist
      document.querySelectorAll(".wt-live .wph").forEach((p) => (p.textContent = "Live video is not set up on this server"));
      return;
    }
    want.forEach((c, i) => !(W.tiles[c]?.room || W.tiles[c]?.connecting) && setTimeout(() => TAB == "wall" && connect(c), i * 120));
    // an expanded unit that has just started streaming: bring its picture in
    if (W.big && !W.big.live) {
      const o = (DATA.obs || []).find((x) => x.code == W.big.code);
      if (o?.streaming) {
        W.big.live = true;
        A.watch(W.big.code, W.big.el, false).catch(() => {});
      }
    }
  };

  // ---- sound: per tile, off by default ----
  W.mute = (code) => {
    const t = W.tiles[code];
    if (!t) return;
    t.muted = !t.muted;
    if (t.muted) {
      dropAudio(t);
      t.apub?.setSubscribed?.(false);
    } else if (t.atrack && t.apub?.isSubscribed) attachAudio(t);
    else t.apub?.setSubscribed?.(true); // the audio track arrives through TrackSubscribed and is attached there
    const m = document.querySelector(`.wm[data-code="${CSS.escape(code)}"]`);
    if (m) m.textContent = t.muted ? "🔇" : "🔊";
  };
  W.muteAll = () => {
    Object.values(W.tiles).forEach((t) => !t.muted && W.mute(t.code));
    toast("🔇 All sound off");
  };

  W.requestOffline = async () => {
    const list = groups().filter((g) => g.rep.bound && !g.rep.streaming && !g.rep.live_req).map((g) => g.rep.code);
    if (!list.length) return toast("ℹ️ Nothing to request: every unit with a phone is already streaming or asked.");
    if (!confirm("Ask " + list.length + " observer phone" + (list.length == 1 ? "" : "s") + " to start the camera now?")) return;
    let n = 0;
    for (const c of list.slice(0, 200)) {
      try {
        await A.post("obs/" + encodeURIComponent(c) + "/live", { on: true });
        n++;
      } catch {}
    }
    toast("📡 Live video requested from " + n + " phone" + (n == 1 ? "" : "s"));
    loadAll();
  };

  // ---- expanded view ----
  W.close = () => {
    if (!W.big) return;
    A.talking && pttUp(W.big.code);
    A.unwatch(W.big.code);
    W.big.el.srcObject = null;
    document.getElementById("wbig")?.remove();
    document.removeEventListener("keydown", W._esc);
    W.big = null;
  };
  W._esc = (e) => e.key == "Escape" && W.close();
  W.open = (code) => {
    W.close();
    const o = (DATA.obs || []).find((x) => x.code == code);
    if (!o) return;
    const sib = (DATA.obs || []).filter((x) => x.active && key(x) == key(o) && x.code != code),
      k = kindOf(o),
      m = document.createElement("div");
    m.id = "wbig";
    m.innerHTML = `<div class="wbc"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;margin-bottom:8px"><div><b style="font-size:16px">PU ${esc(o.pu)} ${esc(o.pu_name || "")}</b><div style="font-size:12px;color:#a0aec0">${esc(o.ward || "")} · ${esc(o.lga || "")} · ${esc(o.name || "")} <span class="mono">${esc(o.code)}</span></div></div><button id="wx">✕ Close</button></div>
      <div style="position:relative"><video autoplay playsinline muted></video><div id="wmsg" style="position:absolute;inset:0;display:${k == "live" ? "none" : "flex"};align-items:center;justify-content:center;color:#a0aec0;text-align:center;padding:16px">${TEXT[k]}</div></div>
      <div class="wbm"><button id="wsnd">🔇 Sound off</button><button id="wtalk" ${k == "live" ? "" : "disabled"}>🎤 Hold to talk</button>${
        o.streaming ? '<button id="wend">⏹ End live video</button>' : o.bound ? '<button id="wreq">📡 Request live video</button>' : ""
      }${sib.map((s) => `<button data-c="${esc(s.code)}" class="wsib">Other observer: ${esc(s.name || s.code)} ${s.streaming ? "🔴" : ""}</button>`).join("")}</div>
      <div style="margin-top:10px;font-size:12px;color:#a0aec0">${
        Object.keys(o.t || {}).length
          ? Object.entries(o.t).map(([p, v]) => `<b style="color:#fff">${esc(p)}</b> ${typeof v == "object" ? v.v : v}`).join(" &nbsp; ")
          : "No figures sent from this unit yet."
      }</div></div>`;
    document.body.appendChild(m);
    const el = m.querySelector("video");
    el._mute = true;
    W.big = { code, el, live: o.streaming };
    document.addEventListener("keydown", W._esc);
    m.querySelector("#wx").onclick = W.close;
    m.addEventListener("click", (e) => e.target === m && W.close());
    m.querySelectorAll(".wsib").forEach((b) => (b.onclick = () => W.open(b.dataset.c)));
    const snd = m.querySelector("#wsnd");
    snd.onclick = () => {
      el._mute = !el._mute;
      el.muted = el._mute || !!A.talking;
      snd.textContent = el._mute ? "🔇 Sound off" : "🔊 Sound on";
    };
    const talk = m.querySelector("#wtalk");
    talk.onpointerdown = (e) => {
      e.preventDefault();
      talk.classList.add("on");
      pttDown(code, el);
    };
    talk.onpointerup = talk.onpointerleave = () => {
      talk.classList.remove("on");
      pttUp(code);
    };
    talk.oncontextmenu = () => false;
    m.querySelector("#wreq")?.addEventListener("click", async () => {
      try {
        await A.post("obs/" + encodeURIComponent(code) + "/live", { on: true });
        toast("📡 Requested — the picture appears when the phone starts its camera.");
        loadAll();
      } catch (e) {
        toast("⚠️ " + e.message);
      }
    });
    m.querySelector("#wend")?.addEventListener("click", async () => {
      try {
        await A.post("obs/" + encodeURIComponent(code) + "/live", { on: false });
        toast("⏹ Live video ended");
        W.close();
        loadAll();
      } catch (e) {
        toast("⚠️ " + e.message);
      }
    });
    if (o.streaming) A.watch(code, el, false).catch((e) => (m.querySelector("#wmsg").textContent = "Video unavailable — " + (e.message || "")));
    el.addEventListener("playing", () => (m.querySelector("#wmsg").style.display = "none"));
  };

  window.Wall = W;
})();
