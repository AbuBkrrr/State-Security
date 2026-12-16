// Demo seeder: fills the running system with a believable Kano security operation in progress, so a client
// demo looks live, not a blank screen. Safe and repeatable: it only touches the demo Command Center (CC-DEMO)
// and rewrites it each run. Never touches your real data.
//
//   DATABASE_URL=postgres://postgres@localhost:5432/collation node scripts/seed-demo.js [--live]
//
// Run it AFTER the system has started once (so the tables exist). Then log in at /command/ as
// operator "demo", passcode "demo1234".
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const pool = new Pool({ connectionString: process.env.DATABASE_URL || "postgres://postgres@localhost:5432/collation" });
const DATA = path.resolve(process.env.DATA_DIR || "./data");
const q = (s, a) => pool.query(s, a).then((r) => r.rows);
const rnd = (n) => { const c = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; return Array.from(crypto.randomBytes(n), (b) => c[b % c.length]).join(""); };
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const jit = (n) => (Math.random() - 0.5) * n;

// Kano LGAs used for the demo, each with an approximate map centre and a couple of wards.
const LGAS = [
  { lga: "Dala", lat: 12.015, lng: 8.515, wards: ["Gwammaja", "Kofar Mazugal"] },
  { lga: "Fagge", lat: 12.005, lng: 8.520, wards: ["Fagge A", "Sabon Gari"] },
  { lga: "Nassarawa", lat: 11.992, lng: 8.552, wards: ["Hotoro", "Gyadi-Gyadi"] },
  { lga: "Tarauni", lat: 11.972, lng: 8.560, wards: ["Unguwa Uku", "Kawaji"] },
  { lga: "Gwale", lat: 11.984, lng: 8.503, wards: ["Dorayi", "Gwale"] },
  { lga: "Kano Municipal", lat: 12.000, lng: 8.516, wards: ["Zango", "Shahuci"] },
];
const POSTS = ["Motor Park", "Central Market", "Checkpoint", "Bus Stop", "Health Centre", "Junction", "Town Hall", "Filling Station"];
const FIRST = ["Aisha", "Bello", "Ibrahim", "Fatima", "Musa", "Zainab", "Yusuf", "Halima", "Sani", "Maryam", "Abdullahi", "Amina"];

async function main() {
  // tables must already exist (created by the server on first start)
  await q("select 1 from rooms limit 1").catch(() => { throw new Error("Run the system once first so the database tables exist, then run this seeder."); });

  console.log("Clearing any previous demo data (CC-DEMO only)...");
  const inRooms = "room_id in (select id from rooms where tenant='CC-DEMO')";
  for (const t of ["incidents", "units", "radio", "observers"]) await q("delete from " + t + " where " + inRooms);
  await q("delete from radio_keys where " + inRooms);
  await q("delete from contacts where tenant='CC-DEMO'");
  await q("delete from messages where tenant='CC-DEMO'");
  await q("delete from audit where tenant='CC-DEMO'");
  await q("delete from rooms where tenant='CC-DEMO'");
  await q("delete from cmd_users where tenant='CC-DEMO'");
  await q("delete from tenants where id='CC-DEMO'");

  console.log("Creating the demo Command Center...");
  await q("insert into tenants(id,name,active,state) values('CC-DEMO','Kano State Command (Demo)',true,'Kano')");
  await q("insert into cmd_users(name,pass_hash,tenant,su,active) values('demo',$1,'CC-DEMO',false,true)", [await bcrypt.hash("demo1234", 10)]);

  const dh = crypto.createHash("sha256").update("demo-device").digest("hex");
  const TYPES = ["Armed robbery", "Kidnapping attempt", "Suspicious vehicle", "Communal clash", "Fire outbreak", "Road accident", "Suspicious package", "Theft"];
  let seq = 0;

  for (const L of LGAS) {
    const id = "SR-KN-" + rnd(3);
    await q("insert into rooms(id,name,state,scope,operator,pass_hash,status,activated_at,tenant,last_seen,kind) values($1,$2,'Kano',$3,$4,$5,'active',now(),'CC-DEMO',now(),'single')",
      [id, L.lga + " Division", L.lga, "Duty officer " + pick(FIRST), await bcrypt.hash("room1234", 10)]);

    // a handful of informants at posts around the Division
    const n = 4 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) {
      seq++;
      const pu = String(seq).padStart(3, "0"), code = "OBS-" + (1000 + Math.floor(Math.random() * 9000)) + "-P" + pu + "-KN";
      await q("insert into observers(code,room_id,name,state,lga,ward,pu,pu_name,active,lat,lng,seen,streaming,device_hash) values($1,$2,$3,'Kano',$4,$5,$6,$7,true,$8,$9,now()-($10||' seconds')::interval,$11,$12)",
        [code, id, pick(FIRST) + " " + pick(["A.", "M.", "S.", "B.", "I."]), L.lga, pick(L.wards), pu, pick(POSTS),
         L.lat + jit(0.03), L.lng + jit(0.03), Math.floor(Math.random() * 25), Math.random() < 0.18, dh]);
    }

    // one or two patrol units and an incident per Division
    await q("insert into units(room_id,name,lat,lng,st) values($1,$2,$3,$4,'free')", [id, "Patrol " + (1 + Math.floor(Math.random() * 9)), L.lat + jit(0.02), L.lng + jit(0.02)]);
    if (Math.random() < 0.7)
      await q("insert into incidents(code,room_id,lga,pu,lat,lng,type,note,status) values(null,$1,$2,$3,$4,$5,$6,$7,$8)",
        [id, L.lga, String(seq).padStart(3, "0"), L.lat + jit(0.02), L.lng + jit(0.02), pick(TYPES), "Reported by informant", pick(["new", "dispatched", "resolved"])]);
    // a couple of radio log lines
    await q("insert into radio(room_id,text,alert,freq,talkgroup) values($1,$2,$3,'154.3500','Command')",
      [id, pick(["Patrol en route to " + L.lga, "All units maintain vigilance", "BOLO: suspicious vehicle near market", "Checkpoint set up at " + L.lga + " junction"]), Math.random() < 0.3]);
    // contacts
    await q("insert into contacts(room_id,name,phone,role,level,state,loc,tenant) values($1,$2,$3,'Security','LGA','Kano',$4,'CC-DEMO')",
      [id, "DPO " + L.lga, "+23480" + (10000000 + Math.floor(Math.random() * 8999999)), L.lga]);
  }

  const [{ o }] = await q("select count(*)::int o from observers where " + inRooms);
  const [{ i }] = await q("select count(*)::int i from incidents where " + inRooms);
  console.log("\n✓ Demo data ready.");
  console.log("  " + LGAS.length + " Divisions · " + o + " informants (live on the map) · " + i + " incidents · patrol units, radio, contacts.");
  console.log("\n  Log in at  /command/");
  console.log("    operator: demo");
  console.log("    passcode: demo1234\n");

  if (process.argv.includes("--live")) {
    console.log("  LIVE MODE: informants stay online and new incidents arrive every few seconds during your demo.");
    console.log("  Leave this running; press Ctrl+C to stop.\n");
    const rooms = (await q("select id,scope from rooms where tenant='CC-DEMO'"));
    setInterval(async () => {
      try {
        await q("update observers set seen=now() where " + inRooms); // keep everyone green on the map
        if (Math.random() < 0.25) {
          const r = pick(rooms), L = LGAS.find((x) => x.lga == r.scope) || LGAS[0];
          await q("insert into incidents(code,room_id,lga,lat,lng,type,note,status) values(null,$1,$2,$3,$4,$5,'Reported by informant','new')",
            [r.id, L.lga, L.lat + jit(0.02), L.lng + jit(0.02), pick(TYPES)]);
        }
      } catch (e) { console.log("live tick:", e.message); }
    }, 4000);
    return; // keep the connection open
  }
  await pool.end();
}
main().catch((e) => { console.error("Seed failed:", e.message); process.exit(1); });
