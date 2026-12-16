const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
process.removeAllListeners("warning"); // node:sqlite prints an "experimental" warning on every start
const { DatabaseSync } = require("node:sqlite");
const L = require("./lgas");

function open(dataDir) {
  fs.mkdirSync(path.join(dataDir, "photos"), { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, "cards.db"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL COLLATE NOCASE, full_name TEXT NOT NULL DEFAULT '',
      pass_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('super','admin')), active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS groups_ (name TEXT PRIMARY KEY, max_bearers INTEGER NOT NULL, sort INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS cards (
      code TEXT PRIMARY KEY, num INTEGER UNIQUE NOT NULL, lga TEXT NOT NULL REFERENCES groups_(name),
      printed_lga TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bearers (
      card_code TEXT PRIMARY KEY REFERENCES cards(code), full_name TEXT NOT NULL, phone TEXT NOT NULL,
      lga TEXT NOT NULL, photo TEXT NOT NULL, verified_by INTEGER NOT NULL REFERENCES admins(id),
      verified_at TEXT NOT NULL DEFAULT (datetime('now')), via TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS bearers_lga ON bearers(lga);
    CREATE INDEX IF NOT EXISTS bearers_phone ON bearers(phone);
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY, at TEXT NOT NULL DEFAULT (datetime('now')), admin_id INTEGER, action TEXT NOT NULL,
      card_code TEXT, detail TEXT NOT NULL DEFAULT '');
  `);
  // Earlier version: K1201–K1300 were a "Reserve" group. They now belong to the State Chapter.
  if (db.prepare("SELECT 1 FROM groups_ WHERE name = 'Reserve'").get()) tx(db, () => {
    db.exec(`UPDATE cards SET printed_lga = '${L.STATE}' WHERE printed_lga = 'Reserve';
      UPDATE cards SET lga = '${L.STATE}' WHERE lga = 'Reserve';
      UPDATE bearers SET lga = '${L.STATE}' WHERE lga = 'Reserve';
      UPDATE groups_ SET max_bearers = max_bearers + 100 WHERE name = '${L.STATE}' AND max_bearers = 100;
      DELETE FROM groups_ WHERE name = 'Reserve';`);
  });
  const ins = db.prepare("INSERT OR IGNORE INTO groups_ (name, max_bearers, sort) VALUES (?, ?, ?)");
  L.GROUPS.forEach((g, i) => ins.run(g, L.defaultMax(g), i));
  if (db.prepare("SELECT count(*) n FROM cards").get().n < L.TOTAL) {
    const c = db.prepare("INSERT OR IGNORE INTO cards (code, num, lga, printed_lga) VALUES (?, ?, ?, ?)");
    tx(db, () => { for (let n = 1; n <= L.TOTAL; n++) c.run(L.code(n), n, L.groupFor(n), L.groupFor(n)); });
  }
  return db;
}

// Run fn inside one write transaction (BEGIN IMMEDIATE takes the write lock up front, so two gates
// verifying the last place in an LGA at the same moment cannot both succeed).
function tx(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try { const r = fn(); db.exec("COMMIT"); return r; }
  catch (e) { db.exec("ROLLBACK"); throw e; }
}

// The secret that signs every card's QR code. Kept in CARD_SECRET, or generated once into the data folder.
// Back it up: without it the printed cards can no longer be recognised.
function cardSecret(dataDir) {
  if (process.env.CARD_SECRET) return process.env.CARD_SECRET;
  const f = path.join(dataDir, "card-secret.txt");
  if (!fs.existsSync(f)) {
    fs.writeFileSync(f, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
    console.log("Generated a new card secret in " + f + ". Back this file up before printing cards.");
  }
  return fs.readFileSync(f, "utf8").trim();
}

const B32 = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
function cardToken(secret, code) {
  const h = crypto.createHmac("sha256", secret).update(code).digest();
  let s = "";
  for (let i = 0; i < 8; i++) s += B32[h[i] % 32];
  return s;
}

function ensureSuper(db, dataDir) {
  if (db.prepare("SELECT count(*) n FROM admins WHERE role='super'").get().n) return;
  const username = process.env.SUPER_ADMIN_USERNAME || "superadmin";
  let password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) {
    password = crypto.randomBytes(9).toString("base64url");
    const f = path.join(dataDir, "first-login.txt");
    fs.writeFileSync(f, `Super admin username: ${username}\nPassword: ${password}\nChange it after you sign in, then delete this file.\n`, { mode: 0o600 });
    console.log("Created super admin '" + username + "'. The password is in " + f);
  }
  db.prepare("INSERT INTO admins (username, full_name, pass_hash, role) VALUES (?, ?, ?, 'super')")
    .run(username, "Super Admin", bcrypt.hashSync(password, 10));
}

module.exports = { open, tx, cardSecret, cardToken, ensureSuper };
