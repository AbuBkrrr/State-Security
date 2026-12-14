const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const D = require("./db");
const L = require("./lgas");

const PUB = path.join(__dirname, "..", "public");
const SESSION_HOURS = 14;

function createApp({ dataDir, baseUrl }) {
  const db = D.open(dataDir);
  D.ensureSuper(db, dataDir);
  const secret = D.cardSecret(dataDir);
  const BASE = (baseUrl || "https://tinubuagainmovement.com.ng").replace(/\/+$/, "");
  const PHOTOS = path.join(dataDir, "photos");
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback, uniquelocal");

  const tokenOf = (code) => D.cardToken(secret, code);
  // QR text is upper-case so the code can use the compact alphanumeric QR mode (bigger, easier-to-scan dots).
  const cardUrl = (code) => (BASE.toUpperCase() + "/C/" + code + "-" + tokenOf(code));
  const audit = (adminId, action, card, detail = "") =>
    db.prepare("INSERT INTO audit (admin_id, action, card_code, detail) VALUES (?, ?, ?, ?)").run(adminId, action, card || null, detail);

  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "X-Frame-Options": "DENY",
      "Permissions-Policy": "camera=(self), geolocation=()",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    });
    next();
  });
  app.use(express.json({ limit: "4mb" }));

  // ---- sessions ----
  const hash = (t) => crypto.createHash("sha256").update(t).digest("hex");
  const cookies = (req) => Object.fromEntries((req.headers.cookie || "").split(";").map((c) => c.trim().split("=")).filter((p) => p.length === 2));
  function currentAdmin(req) {
    const t = cookies(req).sid;
    if (!t) return null;
    const r = db.prepare(`SELECT a.id, a.username, a.full_name, a.role FROM sessions s JOIN admins a ON a.id = s.admin_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND a.active = 1`).get(hash(t), Date.now());
    return r ? { ...r } : null;
  }
  const auth = (role) => (req, res, next) => {
    const a = currentAdmin(req);
    if (!a) return res.status(401).json({ error: "Please sign in." });
    if (role === "super" && a.role !== "super") return res.status(403).json({ error: "Only the super admin can do this." });
    req.admin = a;
    next();
  };
  // Cross-site requests can't change anything: writes must come from this site's own pages.
  app.use("/api", (req, res, next) => {
    if (req.method === "GET") return next();
    const o = req.headers.origin;
    if (o && new URL(o).host !== req.headers.host) return res.status(403).json({ error: "Bad origin." });
    if (!req.is("application/json") && req.headers["content-length"] !== "0" && req.method !== "DELETE") return res.status(415).json({ error: "JSON only." });
    next();
  });

  const fails = new Map(); // ip|username -> [timestamps]
  app.post("/api/login", (req, res) => {
    const { username = "", password = "" } = req.body || {};
    const key = req.ip + "|" + String(username).toLowerCase();
    const recent = (fails.get(key) || []).filter((t) => t > Date.now() - 15 * 60e3);
    if (recent.length >= 8) return res.status(429).json({ error: "Too many wrong attempts. Wait 15 minutes and try again." });
    const a = db.prepare("SELECT * FROM admins WHERE username = ?").get(String(username).trim());
    if (!a || !a.active || !bcrypt.compareSync(String(password), a.pass_hash)) {
      fails.set(key, [...recent, Date.now()]);
      return res.status(401).json({ error: "Wrong username or password." });
    }
    fails.delete(key);
    const t = crypto.randomBytes(32).toString("base64url");
    db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
    db.prepare("INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES (?, ?, ?)").run(hash(t), a.id, Date.now() + SESSION_HOURS * 3600e3);
    const secure = req.secure ? "; Secure" : "";
    res.set("Set-Cookie", `sid=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_HOURS * 3600}${secure}`);
    audit(a.id, "login", null);
    res.json({ ok: true, role: a.role });
  });
  app.post("/api/logout", (req, res) => {
    const t = cookies(req).sid;
    if (t) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash(t));
    res.set("Set-Cookie", "sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    res.json({ ok: true });
  });
  app.get("/api/me", auth(), (req, res) => res.json(req.admin));
  app.post("/api/me/password", auth(), (req, res) => {
    const { current = "", next: nw = "" } = req.body || {};
    const a = db.prepare("SELECT pass_hash FROM admins WHERE id = ?").get(req.admin.id);
    if (!bcrypt.compareSync(String(current), a.pass_hash)) return res.status(400).json({ error: "Your current password is wrong." });
    if (String(nw).length < 8) return res.status(400).json({ error: "Use at least 8 characters." });
    db.prepare("UPDATE admins SET pass_hash = ? WHERE id = ?").run(bcrypt.hashSync(String(nw), 10), req.admin.id);
    audit(req.admin.id, "password", null, "changed own password");
    res.json({ ok: true });
  });

  // ---- cards ----
  const groupInfo = (lga) => {
    const g = db.prepare("SELECT max_bearers FROM groups_ WHERE name = ?").get(lga);
    const used = db.prepare("SELECT count(*) n FROM bearers WHERE lga = ?").get(lga).n;
    return { lga, max: g.max_bearers, used, left: Math.max(0, g.max_bearers - used), full: used >= g.max_bearers };
  };
  const bearerOut = (b) => b && {
    name: b.full_name, phone: b.phone, lga: b.lga, verifiedAt: b.verified_at + "Z", verifiedBy: b.verifier, via: b.via,
    photo: "/api/photos/" + b.card_code + "?v=" + encodeURIComponent(b.verified_at),
  };
  const bearerQ = `SELECT b.*, a.username verifier FROM bearers b JOIN admins a ON a.id = b.verified_by`;
  function cardOut(code) {
    const c = db.prepare("SELECT * FROM cards WHERE code = ?").get(code);
    if (!c) return null;
    const b = db.prepare(bearerQ + " WHERE b.card_code = ?").get(code);
    return { code: c.code, lga: c.lga, printedLga: c.printed_lga, status: b ? "verified" : "unused", bearer: bearerOut(b) || null, quota: groupInfo(c.lga) };
  }
  // Scanned QR: K0001-ABCD2345. A wrong token means the QR was not made by this system.
  app.get("/api/scan/:slug", auth(), (req, res) => {
    const m = /^(K\d{4})-([A-Z2-9]{8})$/i.exec(req.params.slug || "");
    const code = m && m[1].toUpperCase();
    const ok = m && crypto.timingSafeEqual(Buffer.from(m[2].toUpperCase()), Buffer.from(tokenOf(code)));
    const card = ok && cardOut(code);
    if (!card) {
      audit(req.admin.id, "fake_scan", m ? code : null, String(req.params.slug).slice(0, 40));
      return res.status(404).json({ error: "fake", message: "This QR code was not issued by Tinubu Again Movement. Do not admit." });
    }
    res.json(card);
  });
  // Typed card number (damaged QR): admins look at the physical card.
  app.get("/api/cards/:code", auth(), (req, res) => {
    const card = cardOut(String(req.params.code).toUpperCase());
    if (!card) return res.status(404).json({ error: "No card with that number." });
    res.json(card);
  });

  const normPhone = (p) => {
    let d = String(p || "").replace(/\D/g, "");
    if (d.startsWith("234")) d = "0" + d.slice(3);
    if (d.length === 10 && !d.startsWith("0")) d = "0" + d;
    return /^0[7-9][01]\d{8}$/.test(d) ? d : null;
  };
  app.post("/api/cards/:code/verify", auth(), (req, res) => {
    const code = String(req.params.code).toUpperCase();
    const { name, phone, photo, via, allowSamePhone, lga } = req.body || {};
    const fullName = String(name || "").replace(/\s+/g, " ").trim();
    const ph = normPhone(phone);
    if (fullName.length < 3) return res.status(400).json({ error: "Enter the bearer's full name." });
    if (!ph) return res.status(400).json({ error: "Enter a valid Nigerian phone number, e.g. 0803 123 4567." });
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(photo || ""));
    const img = m && Buffer.from(m[1], "base64");
    if (!img || img.length < 2000 || img[0] !== 0xff || img[1] !== 0xd8) return res.status(400).json({ error: "Take the bearer's photo." });
    // Any card can be given to anyone: the admin picks the bearer's LGA (or State Chapter) when verifying.
    const group = String(lga || "");
    if (!L.GROUPS.includes(group)) return res.status(400).json({ error: "Choose the bearer's LGA or State Chapter." });
    try {
      const out = D.tx(db, () => {
        const card = db.prepare("SELECT * FROM cards WHERE code = ?").get(code);
        if (!card) return { s: 404, body: { error: "No card with that number." } };
        if (db.prepare("SELECT 1 FROM bearers WHERE card_code = ?").get(code)) return { s: 409, body: { error: "already", card: cardOut(code) } };
        const q = groupInfo(group);
        if (q.full) {
          audit(req.admin.id, "quota_block", code, `${group} ${q.used}/${q.max}`);
          return { s: 409, body: { error: "quota", quota: q } };
        }
        const same = db.prepare("SELECT card_code, full_name FROM bearers WHERE phone = ?").get(ph);
        if (same && !allowSamePhone) return { s: 409, body: { error: "phone", other: { card: same.card_code, name: same.full_name } } };
        const file = code + "-" + crypto.randomBytes(4).toString("hex") + ".jpg";
        fs.writeFileSync(path.join(PHOTOS, file), img);
        db.prepare("INSERT INTO bearers (card_code, full_name, phone, lga, photo, verified_by, via) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(code, fullName, ph, group, file, req.admin.id, via === "manual" ? "manual" : "qr");
        db.prepare("UPDATE cards SET lga = ? WHERE code = ?").run(group, code);
        audit(req.admin.id, "verify", code, `${fullName} · ${ph} · ${group}` + (same ? ` · same phone as ${same.card_code}` : ""));
        return { s: 200, body: cardOut(code) };
      });
      res.status(out.s).json(out.body);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Could not save. Try again." });
    }
  });
  app.get("/api/photos/:code", auth(), (req, res) => {
    const b = db.prepare("SELECT photo FROM bearers WHERE card_code = ?").get(String(req.params.code).toUpperCase());
    if (!b) return res.status(404).end();
    res.set("Cache-Control", "private, max-age=86400").type("jpeg").sendFile(path.join(PHOTOS, b.photo));
  });

  // ---- lists and stats ----
  app.get("/api/stats", auth(), (req, res) => {
    const groups = db.prepare(`SELECT g.name lga, g.max_bearers max,
        (SELECT count(*) FROM bearers b WHERE b.lga = g.name) used,
        (SELECT count(*) FROM cards c WHERE c.lga = g.name) cards
      FROM groups_ g ORDER BY g.sort`).all().map((g) => ({ ...g, full: g.used >= g.max }));
    const verified = groups.reduce((s, g) => s + g.used, 0);
    res.json({ total: L.TOTAL, verified, unused: L.TOTAL - verified, quotaTotal: groups.reduce((s, g) => s + g.max, 0), fullGroups: groups.filter((g) => g.full).length, groups });
  });
  // The full list of bearers (names, phones, photos) is for the super admin only.
  app.get("/api/bearers", auth("super"), (req, res) => {
    const { lga, q } = req.query;
    let sql = bearerQ + " WHERE 1=1";
    const args = [];
    if (lga) { sql += " AND b.lga = ?"; args.push(String(lga)); }
    if (q) { sql += " AND (b.full_name LIKE ? OR b.phone LIKE ? OR b.card_code LIKE ?)"; const l = "%" + String(q).trim() + "%"; args.push(l, l, l); }
    sql += " ORDER BY b.verified_at DESC LIMIT 2000";
    res.json(db.prepare(sql).all(...args).map((b) => ({ code: b.card_code, ...bearerOut(b) })));
  });

  // ---- super admin ----
  const S = auth("super");
  app.put("/api/quotas", S, (req, res) => {
    const body = req.body || {};
    const up = db.prepare("UPDATE groups_ SET max_bearers = ? WHERE name = ?");
    const changes = [];
    for (const [g, v] of Object.entries(body)) {
      const n = Number(v);
      if (!L.GROUPS.includes(g) || !Number.isInteger(n) || n < 0 || n > 5000) return res.status(400).json({ error: `Bad limit for ${g}.` });
      const old = db.prepare("SELECT max_bearers FROM groups_ WHERE name = ?").get(g).max_bearers;
      if (old !== n) { up.run(n, g); changes.push(`${g}: ${old}→${n}`); }
    }
    if (changes.length) audit(req.admin.id, "quotas", null, changes.join(", "));
    res.json({ ok: true, changed: changes.length });
  });
  app.get("/api/cards", S, (req, res) => {
    const { lga } = req.query;
    const rows = db.prepare(`SELECT c.code, c.lga, c.printed_lga, b.full_name FROM cards c LEFT JOIN bearers b ON b.card_code = c.code
      ${lga ? "WHERE c.lga = ? OR c.printed_lga = ?" : ""} ORDER BY c.num`).all(...(lga ? [lga, lga] : []));
    res.json(rows.map((r) => ({ code: r.code, lga: r.lga, printedLga: r.printed_lga, bearer: r.full_name || null })));
  });
  app.put("/api/cards/:code/lga", S, (req, res) => {
    const code = String(req.params.code).toUpperCase();
    const lga = String((req.body || {}).lga || "");
    if (!L.GROUPS.includes(lga)) return res.status(400).json({ error: "Pick an LGA." });
    const c = db.prepare("SELECT lga FROM cards WHERE code = ?").get(code);
    if (!c) return res.status(404).json({ error: "No card with that number." });
    if (db.prepare("SELECT 1 FROM bearers WHERE card_code = ?").get(code))
      return res.status(409).json({ error: "This card is already verified. Undo the verification first to move it." });
    db.prepare("UPDATE cards SET lga = ? WHERE code = ?").run(lga, code);
    audit(req.admin.id, "move_card", code, `${c.lga} → ${lga}`);
    res.json(cardOut(code));
  });
  app.delete("/api/cards/:code/verification", S, (req, res) => {
    const code = String(req.params.code).toUpperCase();
    const b = db.prepare("SELECT * FROM bearers WHERE card_code = ?").get(code);
    if (!b) return res.status(404).json({ error: "This card is not verified." });
    db.prepare("DELETE FROM bearers WHERE card_code = ?").run(code);
    db.prepare("UPDATE cards SET lga = printed_lga WHERE code = ?").run(code);
    // the photo is kept on disk for the record; only the verification is undone
    audit(req.admin.id, "undo_verify", code, `${b.full_name} · ${b.phone} · photo ${b.photo}`);
    res.json(cardOut(code));
  });

  app.get("/api/admins", S, (req, res) => {
    res.json(db.prepare(`SELECT a.id, a.username, a.full_name, a.role, a.active, a.created_at,
      (SELECT count(*) FROM bearers b WHERE b.verified_by = a.id) verified FROM admins a ORDER BY a.role DESC, a.username`).all()
      .map((a) => ({ ...a, active: !!a.active })));
  });
  app.post("/api/admins", S, (req, res) => {
    const { username = "", fullName = "", password = "" } = req.body || {};
    const u = String(username).trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,32}$/.test(u)) return res.status(400).json({ error: "Username: 3–32 letters, numbers, dot, dash or underscore." });
    if (String(password).length < 8) return res.status(400).json({ error: "Password: at least 8 characters." });
    if (db.prepare("SELECT 1 FROM admins WHERE username = ?").get(u)) return res.status(409).json({ error: "That username is taken." });
    const r = db.prepare("INSERT INTO admins (username, full_name, pass_hash, role) VALUES (?, ?, ?, 'admin')")
      .run(u, String(fullName).trim().slice(0, 80), bcrypt.hashSync(String(password), 10));
    audit(req.admin.id, "add_admin", null, u);
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  });
  app.patch("/api/admins/:id", S, (req, res) => {
    const id = Number(req.params.id);
    const a = db.prepare("SELECT * FROM admins WHERE id = ?").get(id);
    if (!a) return res.status(404).json({ error: "No such admin." });
    if (a.role === "super") return res.status(400).json({ error: "Change the super admin's password from 'My password'." });
    const { active, password } = req.body || {};
    if (typeof active === "boolean") {
      db.prepare("UPDATE admins SET active = ? WHERE id = ?").run(active ? 1 : 0, id);
      if (!active) db.prepare("DELETE FROM sessions WHERE admin_id = ?").run(id);
      audit(req.admin.id, active ? "enable_admin" : "disable_admin", null, a.username);
    }
    if (password !== undefined) {
      if (String(password).length < 8) return res.status(400).json({ error: "Password: at least 8 characters." });
      db.prepare("UPDATE admins SET pass_hash = ? WHERE id = ?").run(bcrypt.hashSync(String(password), 10), id);
      db.prepare("DELETE FROM sessions WHERE admin_id = ?").run(id);
      audit(req.admin.id, "reset_password", null, a.username);
    }
    res.json({ ok: true });
  });
  app.get("/api/audit", S, (req, res) => {
    res.json(db.prepare(`SELECT l.at, l.action, l.card_code, l.detail, a.username FROM audit l LEFT JOIN admins a ON a.id = l.admin_id
      ORDER BY l.id DESC LIMIT 500`).all().map((r) => ({ ...r, at: r.at + "Z" })));
  });
  // Print data: every card's QR text. Only the super admin can see the QR codes of unprinted cards.
  app.get("/api/print", S, (req, res) => {
    const from = Math.max(1, Number(req.query.from) || 1), to = Math.min(L.TOTAL, Number(req.query.to) || L.TOTAL);
    const rows = db.prepare("SELECT code, printed_lga FROM cards WHERE num BETWEEN ? AND ? ORDER BY num").all(from, to);
    audit(req.admin.id, "print", null, `K${String(from).padStart(4, "0")}–K${String(to).padStart(4, "0")}`);
    res.json(rows.map((r) => ({ code: r.code, lga: r.printed_lga, qr: cardUrl(r.code) })));
  });
  app.get("/api/export.csv", S, (req, res) => {
    const rows = db.prepare(bearerQ + " ORDER BY b.lga, b.card_code").all();
    const esc = (v) => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
    const lines = [["Card", "Full name", "Phone", "LGA", "Verified at (UTC)", "Verified by", "Method"].join(",")]
      .concat(rows.map((b) => [b.card_code, b.full_name, "'" + b.phone, b.lga, b.verified_at, b.verifier, b.via].map(esc).join(",")));
    audit(req.admin.id, "export", null, rows.length + " bearers");
    res.set("Content-Disposition", `attachment; filename="verified-bearers-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.type("text/csv").send("﻿" + lines.join("\r\n"));
  });
  app.get("/api/groups", auth(), (req, res) => res.json(L.GROUPS));

  // ---- pages ----
  const page = (f) => (req, res) => res.sendFile(path.join(PUB, f));
  app.get("/c/:slug", page("verify.html")); // the QR on every card opens this (case-insensitive: /C/ works)
  app.get("/card/:code", page("verify.html"));
  app.get("/pass/:code", page("pass.html"));
  app.get("/login", page("login.html"));
  app.get("/admin", page("admin.html"));
  app.get("/print", page("print.html"));
  app.get("/", (req, res) => res.redirect(currentAdmin(req) ? "/admin" : "/login"));
  app.get("/vendor/qrcode.js", (req, res) => res.sendFile(require.resolve("qrcode-generator/qrcode.js")));
  // A higher-resolution card artwork can be dropped into the data folder to replace the bundled one.
  app.get("/img/card-qr-side.jpg", (req, res, next) => {
    const f = ["png", "jpg"].map((x) => path.join(dataDir, "card-qr-side." + x)).find((p) => fs.existsSync(p));
    f ? res.sendFile(f) : next();
  });
  app.use(express.static(PUB, { maxAge: "10m" }));
  app.get("/api/health", (req, res) => res.json({ ok: true }));

  app.locals.db = db;
  app.locals.cardUrl = cardUrl;
  return app;
}

module.exports = { createApp };
