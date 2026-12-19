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
