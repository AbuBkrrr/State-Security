// P25 / TETRA / DMR / analog radio gateway for the State Security push-to-talk channel.
//
// A "donor" radio (a normal P25, TETRA, DMR or analog handset or mobile set to the talkgroup you want to bridge) is
// wired to a small Linux PC (Raspberry Pi or any mini PC) through a USB sound card. The PC runs this program:
//   radio -> system: when the radio receives a call, its speaker audio is recorded and posted to the Situation Room's
//                    push-to-talk channel (everyone in the Command Center, the rooms and the officer apps hears it, and
//                    it is kept in the radio log).
//   system -> radio: when someone talks on the push-to-talk channel, the gateway keys the radio (PTT) and plays it on air.
// Half duplex, like a radio: it never transmits while the radio is receiving.
//
// Needs: Node 18+ (Node 22 has WebSocket built in; on 18/20 run `npm i ws` here), alsa-utils (arecord / aplay), ffmpeg.
//   SERVER=https://command.example.com GATEWAY_KEY=GW.SR-KN-ABC.xxxx node ptt-bridge.js
// Options (environment):
//   AUDIO_IN / AUDIO_OUT  ALSA devices, e.g. plughw:1,0 (see `arecord -l`)          default: default
//   KEYING                cm108 | gpio | serial | vox | cmd                             default: cm108
//   HIDRAW                CM108/CM119 sound card HID device (KEYING=cm108)             default: first /dev/hidraw*
//   CM108_GPIO            CM108 GPIO pin used for PTT (1-4)                            default: 3
//   PTT_GPIO              Linux GPIO number (KEYING=gpio), e.g. 17 on a Raspberry Pi; PTT_ACTIVE_LOW=1 to invert
//   SERIAL                serial port whose RTS+DTR key the radio (KEYING=serial), e.g. /dev/ttyUSB0 (needs python3-serial)
//   KEY_ON / KEY_OFF      shell commands (KEYING=cmd)
//   COS                   vox | gpio   how a received call is detected                 default: vox
//   COS_GPIO              Linux GPIO number of the radio's carrier/squelch output (COS=gpio); COS_ACTIVE_LOW=1 to invert
//   VOX_LEVEL             0-32767 audio level that counts as a call (COS=vox)          default: 900  (find it with --levels)
//   HANG_MS               silence that ends a received call                           default: 1200
//   TX_DELAY_MS / TX_TAIL_MS  key-up delay before audio / hold after audio            default: 300 / 250
//   SYSTEM                P25 | TETRA | DMR | Analog (shown in the dashboard)          default: P25
//   NAME, FREQ, TALKGROUP shown in the dashboard's radio panel
// Commands: node ptt-bridge.js --levels   (show the receive level, to set VOX_LEVEL)
//           node ptt-bridge.js --test     (key the radio for 2 s with a tone, to check keying and transmit audio)
const { spawn, execSync } = require("child_process"),
  fs = require("fs"),
  crypto = require("crypto");
const E = process.env,
  VERSION = "1.0.0",
  SERVER = String(E.SERVER || "").replace(/\/$/, ""),
  KEY = E.GATEWAY_KEY,
  AIN = E.AUDIO_IN || "default",
  AOUT = E.AUDIO_OUT || "default",
  KEYING = (E.KEYING || "cm108").toLowerCase(),
  COS = (E.COS || "vox").toLowerCase(),
  VOX = +E.VOX_LEVEL || 900,
  HANG = +E.HANG_MS || 1200,
  TXD = +E.TX_DELAY_MS || 300,
  TXT = +E.TX_TAIL_MS || 250,
  RATE = 16000,
  MAXS = 60,
  SID = "gw-" + crypto.randomBytes(4).toString("hex");
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MODE = process.argv[2] || "";
if (!MODE && (!SERVER || !KEY)) {
  console.error("Set SERVER and GATEWAY_KEY (Command Center → Radio → gateway key for the Situation Room).");
  process.exit(1);
}

// ------------------------------------------------ keying (PTT) ------------------------------------------------
const PTT = (() => {
  if (KEYING == "vox") return { set: async () => {} }; // the radio keys itself on audio
  if (KEYING == "cmd") return { set: async (on) => execSync(on ? E.KEY_ON : E.KEY_OFF, { stdio: "ignore" }) };
  if (KEYING == "gpio") {
    const n = +E.PTT_GPIO,
      d = "/sys/class/gpio/gpio" + n,
      inv = E.PTT_ACTIVE_LOW == "1";
    if (!fs.existsSync(d)) fs.writeFileSync("/sys/class/gpio/export", String(n));
    fs.writeFileSync(d + "/direction", "out");
    return { set: async (on) => fs.writeFileSync(d + "/value", on != inv ? "1" : "0") };
  }
  if (KEYING == "serial") {
    // a tiny python helper holds the port open and sets RTS and DTR (most radio interface cables use one of them)
    const py = spawn("python3", ["-u", "-c", "import serial,sys\ns=serial.Serial(sys.argv[1])\ns.rts=s.dtr=False\nfor l in sys.stdin:\n  v=l.strip()=='1'\n  s.rts=s.dtr=v", E.SERIAL || "/dev/ttyUSB0"], { stdio: ["pipe", "inherit", "inherit"] });
    return { set: async (on) => py.stdin.write(on ? "1\n" : "0\n") };
  }
  // CM108 / CM119 USB sound cards (most radio interface boards): PTT on a GPIO pin through the HID interface
  const dev = E.HIDRAW || fs.readdirSync("/dev").filter((x) => /^hidraw\d+$/.test(x)).map((x) => "/dev/" + x)[0];
  if (!dev) throw new Error("No /dev/hidraw device: set HIDRAW, or KEYING=gpio / serial / vox");
  const bit = 1 << ((+E.CM108_GPIO || 3) - 1);
  return { set: async (on) => fs.writeFileSync(dev, Buffer.from([0, 0, bit, on ? bit : 0, 0])) };
})();
let keyed = false;
async function key(on) {
  if (keyed == on) return;
  keyed = on;
  try {
    await PTT.set(on);
  } catch (e) {
    log("⚠ keying failed:", e.message);
  }
}

// ------------------------------------------------ helpers ------------------------------------------------
function wav(pcm) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
const rms = (b) => {
  let s = 0;
  const n = b.length >> 1;
  for (let i = 0; i < n; i++) {
    const v = b.readInt16LE(i * 2);
    s += v * v;
  }
  return n ? Math.sqrt(s / n) : 0;
};
const H = () => ({ "X-Gateway-Key": KEY, "X-Radio-System": E.SYSTEM || "P25" });
const cosGpio = () => {
  if (COS != "gpio") return null;
  const d = "/sys/class/gpio/gpio" + +E.COS_GPIO;
  if (!fs.existsSync(d)) fs.writeFileSync("/sys/class/gpio/export", String(+E.COS_GPIO));
  fs.writeFileSync(d + "/direction", "in");
  return () => (fs.readFileSync(d + "/value", "utf8").trim() == "1") != (E.COS_ACTIVE_LOW == "1");
};

// ------------------------------------------------ radio -> system ------------------------------------------------
let rxBusy = false;
function receive() {
  const cos = cosGpio();
  const rec = spawn("arecord", ["-q", "-D", AIN, "-f", "S16_LE", "-r", String(RATE), "-c", "1", "-t", "raw"], { stdio: ["ignore", "pipe", "inherit"] });
  let call = null,
    quiet = 0;
  rec.stdout.on("data", (b) => {
    if (keyed) return; // our own transmission: never loop it back
    const lvl = rms(b),
      active = cos ? cos() : lvl > VOX;
    if (MODE == "--levels") return process.stdout.write("\rlevel " + String(Math.round(lvl)).padStart(6) + "  " + "█".repeat(Math.min(60, Math.round(lvl / 200))).padEnd(60) + (active ? " CALL" : "     "));
    if (active) {
      if (!call) (call = { t: Date.now(), parts: [] }), (rxBusy = true), log("📥 receiving…");
      quiet = 0;
    } else if (call) quiet += (b.length / 2 / RATE) * 1000;
    if (call) {
      call.parts.push(b);
      const secs = (Date.now() - call.t) / 1000;
      if (quiet >= HANG || secs >= MAXS) {
        const c = call;
        call = null;
        rxBusy = false;
        upload(c, secs);
      }
    }
  });
  rec.on("exit", (c) => {
    log("arecord stopped (" + c + "), restarting in 3 s");
    setTimeout(receive, 3000);
  });
}
async function upload(c, secs) {
  if (secs < 0.6) return; // a click, not a call
  const body = wav(Buffer.concat(c.parts));
  try {
    const qs = new URLSearchParams({ dur: Math.round(secs), sid: SID, talker: E.TALKGROUP ? "TG " + E.TALKGROUP : "" });
    const r = await fetch(SERVER + "/api/ptt/clip?" + qs, { method: "POST", headers: { ...H(), "Content-Type": "audio/wav" }, body });
    if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0, 120));
    log("📤 call sent to the channel (" + Math.round(secs) + " s)");
  } catch (e) {
    log("⚠ upload failed, keeping it for retry:", e.message);
    fs.mkdirSync("pending", { recursive: true });
    fs.writeFileSync("pending/" + Date.now() + "_" + Math.round(secs) + ".wav", body);
  }
}
// calls that could not be sent (network down) go out when the server is reachable again
async function retryPending() {
  if (!fs.existsSync("pending")) return;
  for (const f of fs.readdirSync("pending").sort()) {
    try {
      const r = await fetch(SERVER + "/api/ptt/clip?" + new URLSearchParams({ dur: f.split("_")[1]?.split(".")[0] || 0, sid: SID }), { method: "POST", headers: { ...H(), "Content-Type": "audio/wav" }, body: fs.readFileSync("pending/" + f) });
      if (!r.ok) break;
      fs.unlinkSync("pending/" + f);
      log("📤 sent a saved call");
    } catch {
      break;
    }
  }
}

// ------------------------------------------------ system -> radio ------------------------------------------------
const txq = [];
let txing = false;
async function play(src) {
  // decode whatever the app recorded (webm / ogg / m4a / wav) and play it into the radio's microphone input
  await new Promise((res) => {
    const ff = spawn("ffmpeg", ["-loglevel", "error", ...(Buffer.isBuffer(src) ? ["-i", "pipe:0"] : src), "-ac", "1", "-ar", "48000", "-f", "s16le", "pipe:1"], { stdio: ["pipe", "pipe", "inherit"] });
    const ap = spawn("aplay", ["-q", "-D", AOUT, "-f", "S16_LE", "-r", "48000", "-c", "1", "-t", "raw"], { stdio: ["pipe", "ignore", "inherit"] });
    ff.stdout.pipe(ap.stdin);
    ap.on("exit", res);
    if (Buffer.isBuffer(src)) ff.stdin.end(src);
    else ff.stdin.end();
  });
}
async function transmit() {
  if (txing) return;
  txing = true;
  while (txq.length) {
    while (rxBusy) await sleep(200); // half duplex: wait until the radio channel is clear
    const id = txq.shift();
    try {
      const r = await fetch(SERVER + "/api/ptt/clip/" + id + "/audio", { headers: H() });
      if (!r.ok) throw new Error("audio " + r.status);
      const audio = Buffer.from(await r.arrayBuffer());
      log("📡 transmitting clip", id);
      await key(true);
      await sleep(TXD);
      await play(audio);
      await sleep(TXT);
    } catch (e) {
      log("⚠ transmit failed:", e.message);
    } finally {
      await key(false);
    }
  }
  txing = false;
}
function channel() {
  const WS = globalThis.WebSocket || require("ws");
  const ws = new WS(SERVER.replace(/^http/, "ws") + "/ws?gk=" + encodeURIComponent(KEY));
  ws.onopen = () => log("🔗 connected to the push-to-talk channel");
  ws.onmessage = (e) => {
    let m;
    try {
      m = JSON.parse(e.data);
    } catch {
      return;
    }
    if (m.type == "ptt" && m.id && m.sender != SID && !/gateway/i.test(m.name || "")) {
      txq.push(m.id);
      transmit();
    }
  };
  ws.onclose = () => {
    log("channel closed, reconnecting in 3 s");
    setTimeout(channel, 3000);
  };
  ws.onerror = () => {};
}
async function heartbeat() {
  try {
    const r = await fetch(SERVER + "/api/ptt/gateway/status", {
      method: "POST",
      headers: { ...H(), "Content-Type": "application/json" },
      body: JSON.stringify({ system: E.SYSTEM || "P25", name: E.NAME || "", freq: E.FREQ || "", talkgroup: E.TALKGROUP || "", keying: KEYING, rx: true, tx: true, version: VERSION }),
    });
    if (r.status == 401) log("⚠ the server refused the gateway key — copy it again from Command Center → Radio");
    else if (r.ok) retryPending();
  } catch (e) {
    log("⚠ server unreachable:", e.message);
  }
}

// ------------------------------------------------ start ------------------------------------------------
(async () => {
  if (MODE == "--test") {
    log("keying for 2 s with a 1 kHz tone (" + KEYING + ")");
    await key(true);
    await sleep(TXD);
    await play(["-f", "lavfi", "-i", "sine=frequency=1000:duration=1.5"]);
    await key(false);
    return log("done — did the radio transmit and was the tone heard on another radio?");
  }
  if (MODE == "--levels") {
    log("speak into a second radio on this channel; set VOX_LEVEL a little below the level shown during speech. Ctrl+C to stop.");
    return receive();
  }
  log("State Security radio gateway " + VERSION + " · " + (E.SYSTEM || "P25") + " · keying " + KEYING + " · carrier detect " + COS);
  await key(false);
  receive();
  channel();
  heartbeat();
  setInterval(heartbeat, 20000);
})();
process.on("SIGINT", async () => {
  await key(false);
  process.exit(0);
});
