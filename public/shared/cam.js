// CAM: take a photo or record a video with the device camera (front/back switch), on phones and on PCs with a webcam.
// CAM.take({video}) resolves with a File, or null if cancelled. "Choose a file instead" stays available, and a browser
// without camera access falls back to the system picker (which on phones opens the camera app).
(function () {
  const css = `.cam-ov{position:fixed;inset:0;background:rgba(10,20,35,.92);z-index:10050;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:14px}
.cam-ov video,.cam-ov img{max-width:min(96vw,900px);max-height:68vh;border-radius:14px;background:#000}
.cam-ov .cb{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}
.cam-ov button{border:0;border-radius:40px;padding:12px 20px;font:600 15px Inter,system-ui,sans-serif;cursor:pointer;background:#e2e8f0;color:#1a365d;display:inline-flex;gap:8px;align-items:center}
.cam-ov button.go{background:#2b6cb0;color:#fff}.cam-ov button.rec{background:#e53e3e;color:#fff}
.cam-ov .cm{color:#e2e8f0;font:500 14px Inter,system-ui,sans-serif;text-align:center}`;
  let st;
  function filePick(video) {
    return new Promise((res) => {
      const i = document.createElement("input");
      i.type = "file";
      i.accept = video ? "video/*" : "image/*";
      i.capture = "environment";
      i.onchange = () => res(i.files[0] || null);
      i.click();
    });
  }
  function take(o = {}) {
    const video = !!o.video;
    if (!navigator.mediaDevices?.getUserMedia || (video && !window.MediaRecorder)) return filePick(video);
    if (!st) { st = document.createElement("style"); st.textContent = css; document.head.appendChild(st); }
    return new Promise((done) => {
      let facing = "environment", stream = null, rec = null, chunks = [], finished = false;
      const ov = document.createElement("div");
      ov.className = "cam-ov";
      ov.setAttribute("role", "dialog");
      ov.setAttribute("aria-label", video ? "Record video" : "Take photo");
      ov.innerHTML = `<div class="cm" id="camMsg">${o.title || (video ? "Record a video" : "Take a photo")}</div><video id="camV" autoplay playsinline muted></video><div class="cb"><button class="${video ? "rec" : "go"}" id="camShot"><i class="fas fa-${video ? "circle" : "camera"}"></i> ${video ? "Start recording" : "Capture"}</button><button id="camFlip"><i class="fas fa-rotate"></i> Switch camera</button><button id="camFile"><i class="fas fa-folder-open"></i> Choose a file instead</button><button id="camX"><i class="fas fa-xmark"></i> Cancel</button></div>`;
      document.body.appendChild(ov);
      const v = ov.querySelector("#camV"), msg = ov.querySelector("#camMsg"), shot = ov.querySelector("#camShot");
      const stop = () => stream && stream.getTracks().forEach((t) => t.stop());
      const end = (f) => { if (finished) return; finished = true; stop(); ov.remove(); document.removeEventListener("keydown", esc); done(f); };
      const esc = (e) => e.key == "Escape" && end(null);
      document.addEventListener("keydown", esc);
      async function open() {
        stop();
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: video });
          v.srcObject = stream;
        } catch (e) {
          msg.textContent = "Camera not available (" + (e.name == "NotAllowedError" ? "permission refused — allow the camera in the browser" : e.message || e.name) + "). You can choose a file instead.";
          shot.disabled = true;
        }
      }
      ov.querySelector("#camX").onclick = () => end(null);
      ov.querySelector("#camFlip").onclick = () => { facing = facing == "environment" ? "user" : "environment"; open(); };
      ov.querySelector("#camFile").onclick = async () => { stop(); const f = await filePick(video); end(f); };
      shot.onclick = () => {
        if (!stream) return;
        if (!video) {
          const c = document.createElement("canvas");
          c.width = v.videoWidth || 1280;
          c.height = v.videoHeight || 720;
          c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
          c.toBlob((b) => end(b ? new File([b], "photo-" + Date.now() + ".jpg", { type: "image/jpeg" }) : null), "image/jpeg", 0.88);
          return;
        }
        if (!rec) {
          const mt = ["video/mp4", "video/webm;codecs=vp8,opus", "video/webm"].find((t) => MediaRecorder.isTypeSupported?.(t)) || "";
          rec = new MediaRecorder(stream, mt ? { mimeType: mt, videoBitsPerSecond: 1200000 } : undefined);
          chunks = [];
          rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
          rec.onstop = () => { const t = (rec.mimeType || "video/webm").split(";")[0]; end(new File([new Blob(chunks, { type: t })], "video-" + Date.now() + (t.includes("mp4") ? ".mp4" : ".webm"), { type: t })); };
          rec.start(1000);
          const t0 = Date.now(), max = (o.maxSec || 120) * 1000;
          shot.innerHTML = '<i class="fas fa-stop"></i> Stop';
          const tick = setInterval(() => { if (finished || rec.state != "recording") return clearInterval(tick); const s = Math.round((Date.now() - t0) / 1000); msg.textContent = "● Recording " + s + "s"; if (Date.now() - t0 > max) rec.stop(); }, 500);
        } else if (rec.state == "recording") rec.stop();
      };
      open();
    });
  }
  window.CAM = { take, filePick };
})();
