const LK = (() => {
  try {
    return require("livekit-server-sdk");
  } catch {
    return null;
  }
})();
const { AsyncLocalStorage } = require("async_hooks"),
  als = new AsyncLocalStorage();
const express = require("express"),
  { Pool } = require("pg"),
  jwt = require("jsonwebtoken"),
  bcrypt = require("bcryptjs"),
  http = require("http"),
  https = require("https"),
  fs = require("fs"),
  path = require("path"),
  crypto = require("crypto");
const E = process.env,
  PORT = +E.PORT || 3000,
  DATA = path.resolve(E.DATA_DIR || "./data");
fs.mkdirSync(DATA, { recursive: true });
// JWT secret: env, else a random secret persisted on this PC so restarts keep sessions valid
const SECRET =
  E.JWT_SECRET ||
  (() => {
    const f = path.join(DATA, ".jwt_secret");
    if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(48).toString("hex"), { mode: 0o600 });
    return fs.readFileSync(f, "utf8").trim();
  })();
// A guessable JWT secret lets anyone forge a token and mint any session. If JWT_SECRET is set, it must
// be long and not an obvious placeholder. In production (NODE_ENV=production or a DOMAIN set) this is
// fatal; in dev/test it only warns. Leave JWT_SECRET unset to auto-generate a strong one.
if (E.JWT_SECRET && (E.JWT_SECRET.length < 24 || /change|changeme|example|placeholder|your-?secret/i.test(E.JWT_SECRET))) {
  const msg =
    "JWT_SECRET is weak or a placeholder. Set a long random value (openssl rand -hex 32) or leave it unset to auto-generate one.";
  if (E.NODE_ENV === "production" || E.DOMAIN) {
    console.error("FATAL: " + msg);
    process.exit(1);
  } else console.warn("WARNING: " + msg);
}

// Security agencies an account can belong to (chosen at account creation). Federal first, then state outfits.
const AGENCIES = [
  "Nigeria Police Force", "Nigeria Security and Civil Defence Corps (NSCDC)", "Department of State Services (DSS)", "Nigerian Army", "Nigerian Navy",
  "Nigerian Air Force", "National Drug Law Enforcement Agency (NDLEA)", "Nigeria Immigration Service", "Nigeria Customs Service", "Federal Road Safety Corps (FRSC)",
  "Nigerian Correctional Service", "Federal Fire Service", "National Emergency Management Agency (NEMA)", "Economic and Financial Crimes Commission (EFCC)",
  "Independent Corrupt Practices Commission (ICPC)", "National Agency for the Prohibition of Trafficking in Persons (NAPTIP)", "Nigeria Police Mobile Force",
  "State Drugs Taskforce", "Hisbah Board", "Traffic Management Agency (KAROTA / KASTLEA / LASTMA)", "State Vigilance Service", "Vigilante Group",
  "Neighbourhood Watch", "Hunters Association", "Civilian Joint Task Force (CJTF)", "State Fire Service", "State Emergency Management Agency (SEMA)",
  "Regional Security Network (Amotekun / Ebube Agu)", "Forest Guards", "Ministry of Internal Security", "Private Security Company", "Other",
];
// what the person does day to day (separate from the supervisory level: field / ward / LGA / state / federal)
const DUTY_ROLES = [
  "Field / patrol officer", "Investigator / detective", "Intelligence officer", "Radio / dispatch operator", "Situation Room operator", "Command operator",
  "Supervisor", "Commander", "Traffic officer", "Narcotics officer", "Tactical / rapid response", "Medical / first responder", "Fire and rescue",
  "Analyst", "ICT / technical support", "Administrator",
];
const STATES = [
  "Abia",
  "Adamawa",
  "Akwa Ibom",
  "Anambra",
  "Bauchi",
  "Bayelsa",
  "Benue",
  "Borno",
  "Cross River",
  "Delta",
  "Ebonyi",
  "Edo",
  "Ekiti",
  "Enugu",
  "FCT",
  "Gombe",
  "Imo",
  "Jigawa",
  "Kaduna",
  "Kano",
  "Katsina",
  "Kebbi",
  "Kogi",
  "Kwara",
  "Lagos",
  "Nasarawa",
  "Niger",
  "Ogun",
  "Ondo",
  "Osun",
  "Oyo",
  "Plateau",
  "Rivers",
  "Sokoto",
  "Taraba",
  "Yobe",
  "Zamfara",
];
const pool = new Pool({
  max: +E.PG_POOL || 40,
  connectionString: E.DATABASE_URL || "postgres://postgres:postgres@localhost:5432/collation",
});
// qsys: system query (owner role, bypasses row-level security) - logins, boot, platform admin, jobs.
const qsys = (s, a) => pool.query(s, a).then((r) => r.rows);
// qx/q: inside an authenticated request the query runs as the restricted role "collation_app" with the
// caller's Command Center (and room) set, so PostgreSQL row-level security enforces isolation as a
// second wall behind the per-route checks.
async function qx(s, a) {
  const st = als.getStore();
  if (!st || !st.tn) return pool.query(s, a);
  const c = await pool.connect();
  try {
    await c.query(
      "begin; set local role collation_app; select set_config('app.tenant'," +
        c.escapeLiteral(st.tn) +
        ",true),set_config('app.room'," +
        c.escapeLiteral(st.room || "") +
        ",true)",
    );
    const r = await c.query(s, a);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
const q = (s, a) => qx(s, a).then((r) => r.rows);
const rnd = (n) => {
  const c = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.randomBytes(n), (b) => c[b % c.length]).join("");
};
// INEC two-letter state codes (unique: Kano KN, Kaduna KD, Katsina KT, Kebbi KB ...)
const SCODE = { Abia: "AB", Adamawa: "AD", "Akwa Ibom": "AK", Anambra: "AN", Bauchi: "BA", Bayelsa: "BY", Benue: "BE", Borno: "BO", "Cross River": "CR", Delta: "DE", Ebonyi: "EB", Edo: "ED", Ekiti: "EK", Enugu: "EN", FCT: "FC", Gombe: "GO", Imo: "IM", Jigawa: "JI", Kaduna: "KD", Kano: "KN", Katsina: "KT", Kebbi: "KB", Kogi: "KG", Kwara: "KW", Lagos: "LA", Nasarawa: "NA", Niger: "NI", Ogun: "OG", Ondo: "ON", Osun: "OS", Oyo: "OY", Plateau: "PL", Rivers: "RI", Sokoto: "SO", Taraba: "TA", Yobe: "YO", Zamfara: "ZA" };
const abbr = (s) => SCODE[s] || String(s).slice(0, 2).toUpperCase();
const aud = (w, a, tn) => {
  const st = als.getStore();
  // under silent oversight the entry goes to the Main Command Center's log, never to the watched Command Center's
  if (st?.ov) {
    const who = w == "CMD" && st.name ? "CMD:" + st.name : w;
    return qsys("insert into audit(who,action,tenant) values($1,$2,$3)", [who, "[Oversight · " + st.ov.name + "] " + a, st.ov.home]).catch((e) => console.error("audit log failed:", e.message));
  }
  return q(
    "insert into audit(who,action,tenant) values($1,$2,coalesce($3,(select tenant from rooms where id=$1),(select r.tenant from observers o join rooms r on r.id=o.room_id where o.code=$1)))",
    [w == "CMD" && st?.name ? "CMD:" + st.name : w, a, tn || st?.tn || null],
  ).catch((e) => console.error("audit log failed:", e.message)); // a failed log entry must never take the server down
};
const h = (f) => (req, res) =>
  f(req, res).catch((e) => {
    console.error(e);
    res.status(500).json({ error: e.message });
  });
const SCHEMA = `create table if not exists settings(k text primary key,v text);
create table if not exists rooms(id text primary key,name text,state text,scope text,operator text,pass_hash text,status text default 'inactive',activated_at timestamptz,last_seen timestamptz);
create table if not exists observers(code text primary key,room_id text references rooms(id),name text,state text,lga text,ward text,pu text,reg int default 500,active bool default true,lat float8,lng float8,seen timestamptz,streaming bool default false);
create table if not exists incidents(id serial primary key,code text,room_id text,lga text,pu text,lat float8,lng float8,type text,note text,status text default 'new',unit text,ts timestamptz default now());
create table if not exists messages(id serial primary key,from_id text,to_scope text,text text,cmd text,ts timestamptz default now(),ack jsonb default '[]');
create table if not exists contacts(id serial primary key,room_id text,name text,phone text,role text,level text,state text,loc text);
create table if not exists audit(id serial primary key,ts timestamptz default now(),who text,action text);
create table if not exists units(id serial primary key,room_id text,name text,lat float8,lng float8,st text default 'free');
create table if not exists clips(id serial primary key,code text,room_id text,kind text,path text,ts timestamptz default now());
create table if not exists radio(id serial primary key,room_id text,ts timestamptz default now(),text text,alert bool default false);
create table if not exists locations(state text,lga text,ward text,pu text,reg int);
create index if not exists loc_i on locations(state,lga,ward);
alter table locations add column if not exists name text;alter table observers add column if not exists pu_name text;alter table observers add column if not exists pend int default 0;
create table if not exists officers(id serial primary key,tenant text,level text,name text,phone text,state text,lga text,ward text,code text unique,pass_hash text,active bool default true,seen timestamptz,ts timestamptz default now());
alter table officers add column if not exists pass_enc text;
alter table rooms add column if not exists pass_enc text;alter table observers add column if not exists via text;create table if not exists mesh_seen(code text,id text,ts timestamptz default now(),primary key(code,id));
create table if not exists cmd_users(id serial primary key,name text unique,pass_hash text,active bool default true);
alter table cmd_users add column if not exists pass_enc text;
create table if not exists radio_keys(room_id text primary key,key_hash text);
create table if not exists tenants(id text primary key,name text,active bool default true);
alter table tenants add column if not exists state text;
alter table cmd_users add column if not exists tenant text,add column if not exists su bool default false;
alter table rooms add column if not exists tenant text;alter table contacts add column if not exists tenant text;alter table messages add column if not exists tenant text;alter table audit add column if not exists tenant text;
alter table radio add column if not exists freq text,add column if not exists talkgroup text,add column if not exists unit text,add column if not exists audio_path text,add column if not exists code text;
alter table observers add column if not exists device_hash text,add column if not exists pin_hash text,add column if not exists live_req bool default false;
alter table cmd_users add column if not exists totp text,add column if not exists totp_pending text;
create index if not exists obs_room_i on observers(room_id);create index if not exists obs_pu_i on observers(state,lga,ward,pu);
create index if not exists inc_room_i on incidents(room_id);
create index if not exists clip_room_i on clips(room_id);create index if not exists radio_room_i on radio(room_id,id);
create index if not exists msg_tn_i on messages(tenant,id);create index if not exists aud_tn_i on audit(tenant,id);
alter table observers add column if not exists acc float8;
alter table radio add column if not exists source text,add column if not exists system text;
create table if not exists pitch_views(id serial primary key,ts timestamptz default now(),ref text,device text,os text,browser text,ua text,referrer text,screen text,tz text,iph text);
create index if not exists pitch_ts on pitch_views(ts);
create table if not exists pitch_leads(id serial primary key,ts timestamptz default now(),ref text,name text,phone text,org text,note text,device text,os text,browser text,iph text);
create index if not exists pitch_leads_ts on pitch_leads(ts);
create table if not exists shares(token text primary key,tenant text,room_id text,label text,pass_hash text,codes text[],talkback bool default false,active bool default true,created_by text,created_at timestamptz default now(),expires_at timestamptz);
create index if not exists shares_tn on shares(tenant);
alter table tenants add column if not exists pool bool default true;
alter table rooms add column if not exists kind text;
alter table tenants add column if not exists archived bool default false;alter table rooms add column if not exists archived bool default false;
alter table pitch_views add column if not exists vid text,add column if not exists dsig text;alter table pitch_leads add column if not exists vid text;
create table if not exists watch_views(sid text primary key,ts timestamptz default now(),updated timestamptz default now(),ref text,vid text,dsig text,device text,os text,browser text,referrer text,iph text,played bool default false,secs real default 0,max_pos real default 0,dur real default 0,cta bool default false);
create index if not exists watch_ts on watch_views(ts);
create table if not exists room_storage(room_id text primary key references rooms(id) on delete cascade,kind text default 'local',local_base text,local_sub text,s3_endpoint text,s3_region text,s3_bucket text,s3_prefix text,s3_key_id text,s3_secret text,quality text default 'standard',rec_video bool default true,rec_loc bool default true,loc_exp int default 0,last_ok timestamptz,last_err text,last_err_at timestamptz,last_export timestamptz,updated_at timestamptz default now());
alter table room_storage add column if not exists oauth_provider text;alter table room_storage add column if not exists oauth_refresh text;alter table room_storage add column if not exists oauth_account text;
alter table clips add column if not exists dest text default 'legacy',add column if not exists rkey text,add column if not exists bytes int default 0,add column if not exists seq int,add column if not exists started timestamptz;
create table if not exists loc_trail(id serial primary key,ts timestamptz default now(),code text,room_id text,lat float8,lng float8,acc int);
create index if not exists loc_trail_room on loc_trail(room_id,id);
create table if not exists radio_ctl(room_id text primary key references rooms(id),power bool default false,freq float8,mode text default 'fm',squelch int default 40,presets jsonb default '[]',updated_at timestamptz default now(),updated_by text,gw_seen timestamptz,gw_status jsonb);
create table if not exists citizen_reports(id serial primary key,tenant text,state text,lga text,type text,note text,name text,phone text,lat float8,lng float8,status text default 'new',incident_id int,ts timestamptz default now());create index if not exists cr_tn on citizen_reports(tenant,ts);
create table if not exists watchlist(id serial primary key,tenant text,kind text default 'person',name text,alias text,plate text,descr text,reason text,danger text default 'medium',status text default 'active',created_by text,ts timestamptz default now());create index if not exists wl_tn on watchlist(tenant,status);
create table if not exists watch_hits(id serial primary key,tenant text,watch_id int references watchlist(id) on delete cascade,by_who text,note text,lat float8,lng float8,ts timestamptz default now());create index if not exists wh_tn on watch_hits(tenant,ts);
create table if not exists id_checks(id serial primary key,tenant text,subject_name text,doc_type text,doc_ref text,method text,result text,watch_id int,by_who text,note text,lat float8,lng float8,ts timestamptz default now());create index if not exists ic_tn on id_checks(tenant,ts);
-- inter-agency integration: one row per connected partner (government system etc.).
-- in_token: public id in the inbound URL; key_hash: bcrypt of the inbound API key;
-- hmac_enc: sealed shared HMAC secret (signs out, verifies in); auth_enc: sealed JSON of
-- outbound creds (their key / OAuth / mTLS refs). direction in|out|both; transport rest|soap|email_sftp.
create table if not exists integration_partners(id serial primary key,tenant text,name text,agency text,direction text default 'both',transport text default 'rest',auth_type text default 'apikey',endpoint text,field_map jsonb default '{}',scopes jsonb default '["incidents"]',in_token text unique,key_hash text,hmac_enc text,auth_enc text,enabled bool default true,created_by text,created_at timestamptz default now(),last_in timestamptz,last_out timestamptz);
create index if not exists integ_partner_tn on integration_partners(tenant);
alter table integration_partners add column if not exists scopes jsonb default '["incidents"]';
create table if not exists integration_outbox(id serial primary key,tenant text,partner_id int references integration_partners(id) on delete cascade,event text,payload jsonb,status text default 'pending',attempts int default 0,next_at timestamptz default now(),last_code int,last_error text,created_at timestamptz default now(),delivered_at timestamptz);
create index if not exists integ_outbox_due on integration_outbox(status,next_at);
create table if not exists integration_inbox(id serial primary key,tenant text,partner_id int references integration_partners(id) on delete cascade,ext_id text,incident_id int,ok bool,note text,ts timestamptz default now());
-- ===== operations picture (overview, field officers, citizens, community, intelligence, sign-up, bounties and rewards) =====
alter table units add column if not exists kind text default 'patrol',add column if not exists officer_id int,add column if not exists seen timestamptz;
alter table citizen_reports add column if not exists incident_id int;
alter table incidents add column if not exists priority text default 'normal',add column if not exists arrests int default 0,add column if not exists dispatched_at timestamptz,add column if not exists arrived_at timestamptz,add column if not exists resolved_at timestamptz,add column if not exists officer_id int,add column if not exists accepted_at timestamptz,add column if not exists source text;
alter table officers add column if not exists rank text,add column if not exists service_no text,add column if not exists ap_no text,add column if not exists unit text,add column if not exists post text,add column if not exists supervisor text,add column if not exists years int,add column if not exists duty text default 'off',add column if not exists avail text default 'available',add column if not exists lat float8,add column if not exists lng float8,add column if not exists acc float8,add column if not exists pos_at timestamptz,add column if not exists verified bool default true,add column if not exists email text,add column if not exists room_id text,add column if not exists pass_set bool default false;
create table if not exists citizens(id serial primary key,name text,phone text unique,email text,pass_hash text,nin text,state text,lga text,address text,points int default 0,active bool default true,seen timestamptz,ts timestamptz default now());
alter table citizen_reports add column if not exists citizen_id int,add column if not exists media jsonb default '[]',add column if not exists awarded bool default false;
create table if not exists community_posts(id serial primary key,tenant text,kind text default 'news',title text,body text,place text,state text,lga text,level text default 'info',starts timestamptz,active bool default true,created_by text,ts timestamptz default now());create index if not exists cp_tn on community_posts(tenant,active,ts);
alter table watchlist add column if not exists nin text,add column if not exists phone text,add column if not exists ref_no text,add column if not exists source text default 'local',add column if not exists photo text,add column if not exists face jsonb,add column if not exists last_seen text;
create table if not exists evidence(id serial primary key,tenant text,officer_id int,incident_id int,kind text,path text,mime text,note text,lat float8,lng float8,ts timestamptz default now());create index if not exists ev_tn on evidence(tenant,ts);
alter table tenants add column if not exists status text default 'active',add column if not exists org_type text,add column if not exists region text,add column if not exists seats int default 50,add column if not exists plan text default 'Standard',add column if not exists contact_name text,add column if not exists contact_phone text,add column if not exists contact_email text,add column if not exists created_at timestamptz default now(),add column if not exists signup_pass text;
alter table watchlist add column if not exists bounty int default 0;
alter table watch_hits add column if not exists citizen_id int,add column if not exists status text default 'new',add column if not exists photo text,add column if not exists reviewed_by text;
alter table citizen_reports add column if not exists reward int default 0;
create table if not exists rewards(id serial primary key,tenant text,kind text,watch_id int,hit_id int,report_id int,earner text,earner_name text,earner_phone text,amount int default 0,status text default 'pending',note text,approved_by text,approved_at timestamptz,paid_at timestamptz,pay_ref text,pay_rail text,pay_err text,ts timestamptz default now());create index if not exists rw_tn on rewards(tenant,status);
create table if not exists payout_accounts(earner text primary key,bank text,bank_code text,account_no text,account_name text,updated timestamptz default now());
alter table officers add column if not exists points int default 0;
alter table officers add column if not exists photo text;
-- agency (Police, NSCDC, DSS, Hisbah, ...) and duty role chosen at account creation
alter table officers add column if not exists agency text,add column if not exists duty_role text;
alter table cmd_users add column if not exists agency text,add column if not exists duty_role text;
alter table tenants add column if not exists agency text;
-- ===== Android Enterprise device management (state-issued handsets) =====
create table if not exists mdm_enroll(token text primary key,tenant text,room_id text,app text default 'officer',label text,kiosk bool default false,uses int default 0,max_uses int default 1,expires timestamptz,created_by text,ts timestamptz default now());
create table if not exists mdm_devices(id serial primary key,tenant text,room_id text,label text,app text,token_hash text unique,model text,android text,battery int,charging bool,lat float8,lng float8,acc int,pos_at timestamptz,owner bool,kiosk bool default false,camera_off bool default false,app_installed bool,app_version text,agent_version text,assigned text,seen timestamptz,enrolled timestamptz default now(),status text default 'active');
create table if not exists mdm_cmds(id serial primary key,tenant text,device_id int,cmd text,args jsonb,status text default 'pending',by_who text,ts timestamptz default now(),sent timestamptz,done timestamptz,result text);
create index if not exists mdm_cmds_dev on mdm_cmds(device_id,status);
create table if not exists mdm_events(id serial primary key,tenant text,device_id int,type text,msg text,ts timestamptz default now());
create table if not exists officer_awards(id serial primary key,tenant text,officer_id int,title text,points int default 0,note text,by_who text,ts timestamptz default now());create index if not exists oa_tn on officer_awards(tenant,officer_id);
create table if not exists invites(code text primary key,tenant text,role text default 'officer',note text,created_by text,used_by int,ts timestamptz default now(),expires timestamptz);
create table if not exists signup_seen(k text primary key,ts timestamptz default now());`;
// Row-level security: applied to the restricted role used inside authenticated requests.
const RLS = `do $$ begin if not exists(select 1 from pg_roles where rolname='collation_app') then create role collation_app nologin; end if; end $$;
do $$ begin execute format('grant collation_app to %I', current_user); exception when others then null; end $$;
grant usage on schema public to collation_app;
grant select,insert,update,delete on all tables in schema public to collation_app;
grant usage,select on all sequences in schema public to collation_app;
create or replace function app_tn() returns text language sql stable as $f$ select nullif(current_setting('app.tenant',true),'') $f$;
create or replace function app_main_tns() returns setof text language sql stable security definer set search_path=public as $f$ select distinct tenant from cmd_users where su and tenant is not null $f$;
create or replace function app_room() returns text language sql stable as $f$ select nullif(current_setting('app.room',true),'') $f$;
-- Tamper-evident audit log: each Command Center's entries form a hash chain (seq, prev, hash). Changing or removing any
-- entry breaks every hash after it, which /api/audit/verify detects. Entries can never be edited; they can only be
-- removed when a whole Command Center is permanently deleted (app.purge), which removes its entire chain.
alter table audit add column if not exists seq bigint;alter table audit add column if not exists prev text;alter table audit add column if not exists hash text;
create index if not exists aud_chain_i on audit(coalesce(tenant,''),seq);
create or replace function audit_chain() returns trigger language plpgsql security definer set search_path=public as $f$
declare p record;
begin
  perform pg_advisory_xact_lock(7311, hashtext(coalesce(new.tenant,'')));
  select seq,hash into p from audit where coalesce(tenant,'')=coalesce(new.tenant,'') and seq is not null order by seq desc limit 1;
  new.ts := coalesce(new.ts, now());
  new.seq := coalesce(p.seq,0)+1;
  new.prev := coalesce(p.hash,'GENESIS');
  new.hash := encode(sha256(convert_to(concat_ws('|',new.prev,new.seq,to_char(new.ts at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US'),coalesce(new.who,''),coalesce(new.action,''),coalesce(new.tenant,'')),'UTF8')),'hex');
  return new;
end $f$;
create or replace function audit_lock() returns trigger language plpgsql as $f$
begin
  if tg_op='DELETE' and coalesce(current_setting('app.purge',true),'')='1' then return old; end if;
  raise exception 'The audit log cannot be changed';
end $f$;
drop trigger if exists audit_chain_t on audit;create trigger audit_chain_t before insert on audit for each row execute function audit_chain();
drop trigger if exists audit_lock_t on audit;create trigger audit_lock_t before update or delete on audit for each row execute function audit_lock();
${[
  ["rooms", "tenant=app_tn() and (app_room() is null or id=app_room())"],
  ["tenants", "id=app_tn()"],
  // per-Command-Center settings are keyed "name:TENANT"; platform-wide ones have no colon
  ["settings", "k !~ ':' or split_part(k,':',2)=coalesce(app_tn(),'')"],
  ["officers", "tenant=app_tn()"],
  ["cmd_users", "tenant=app_tn()"],
  ["messages", "tenant=app_tn()"],
  ["audit", "tenant=app_tn()"],
  ["shares", "tenant=app_tn() and (app_room() is null or room_id=app_room())"],
  ["contacts", "tenant=app_tn() and (app_room() is null or room_id is null or room_id=app_room())"],
  ...["observers", "incidents", "units", "clips", "radio", "radio_keys", "radio_ctl", "room_storage", "loc_trail"].map((t) => [
    t,
    "room_id in (select id from rooms)",
  ]),
  ["citizen_reports", "tenant=app_tn()"],
  ["watchlist", "tenant=app_tn()"],
  ["watch_hits", "tenant=app_tn()"],
  ["id_checks", "tenant=app_tn()"],
  ["integration_partners", "tenant=app_tn()"],
  ["integration_outbox", "tenant=app_tn()"],
  ["integration_inbox", "tenant=app_tn()"],
  ["community_posts", "tenant=app_tn()"],
  ["mdm_enroll", "tenant=app_tn() and (app_room() is null or room_id=app_room())"],
  ["mdm_devices", "tenant=app_tn() and (app_room() is null or room_id=app_room())"],
  ["mdm_cmds", "tenant=app_tn()"],
  ["mdm_events", "tenant=app_tn()"],
  ["evidence", "tenant=app_tn()"],
  ["invites", "tenant=app_tn()"],
  ["rewards", "tenant=app_tn()"],
  ["officer_awards", "tenant=app_tn()"],
]
  .map(
    ([t, p]) =>
      `alter table ${t} enable row level security;drop policy if exists iso on ${t};create policy iso on ${t} to collation_app using (${p}) with check (${p});`,
  )
  .join("\n")}
-- the Main Command Center's BOLO / wanted list is READ by every client Command Center, its rooms and field officers
-- (search, ID checks, the officer app). Only its own Command Center can change those entries.
drop policy if exists main_bolo on watchlist;create policy main_bolo on watchlist for select to collation_app using (tenant in (select app_main_tns()));`;
const app = express();
app.use(require("compression")());
app.set("trust proxy", 1);
app.use(
  express.json({
    limit: "1mb",
    type: (req) =>
      !req.url.startsWith("/api/locations/import") && /json/.test(req.headers["content-type"] || ""),
  }),
);
// only the location import takes a big CSV; no other (or unauthenticated) route may make the server buffer 100 MB
app.use("/api/locations/import", express.text({ type: "text/csv", limit: "100mb" }));
// CORS for the Android app (Capacitor serves the bundled observer app from https://localhost) and any extra
// origins in CORS_ORIGINS. Auth is a bearer token (no cookies), so this exposes nothing without a login.
const ORIGINS = new Set(["https://localhost", "capacitor://localhost", "http://localhost", ...String(E.CORS_ORIGINS || "").split(",").map((x) => x.trim()).filter(Boolean)]);
app.use((req, res, next) => {
  const o = req.headers.origin;
  if (o && ORIGINS.has(o)) {
    res.set({
      "Access-Control-Allow-Origin": o,
      Vary: "Origin",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Gateway-Key",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "Access-Control-Max-Age": "86400",
    });
    if (req.method == "OPTIONS") return res.sendStatus(204);
  }
  next();
});
app.disable("x-powered-by"); // don't advertise the framework
// Content-Security-Policy. Scripts/styles load only from our own origin (an injected <script src=evil>
// is blocked), framing/objects/base-tag/forms are locked down, and the few external needs are named:
// map tiles (img https:), Google Fonts (pitch page), LiveKit/WS (connect wss:), workers (blob:).
// Inline scripts/handlers and inline styles are used throughout the UI, so those keep 'unsafe-inline';
// user-supplied text is still HTML-escaped at render. Override or relax with CSP=... / CSP_OFF=1.
const CSP =
  E.CSP ||
  [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'self'",
    "form-action 'self' https://wa.me https://api.whatsapp.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    "font-src 'self' data: https://fonts.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:", // wasm: the on-device OCR and face engines
    "worker-src 'self' blob:",
    "connect-src 'self' https: wss:",
    "frame-src 'self'",
  ].join("; ");
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "same-origin",
    "Permissions-Policy": "camera=(self), microphone=(self), geolocation=(self)",
    "Cross-Origin-Opener-Policy": "same-origin",
  });
  if (!E.CSP_OFF) res.set("Content-Security-Policy", CSP);
  // HSTS once we're on HTTPS (ignored by browsers over plain HTTP, but only send it when secure)
  if (req.secure || req.headers["x-forwarded-proto"] === "https")
    res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  if (req.path.startsWith("/api/")) res.set("Cache-Control", "no-store");
  next();
});
// Login rate limit: 15 attempts/min per IP and 8 per account (code / operator / room id).
const lim = new Map();
const hit = (k, max, win) => {
  const n = Date.now(),
    a = (lim.get(k) || []).filter((t) => n - t < win);
  a.push(n);
  lim.set(k, a);
  return a.length > max;
};
setInterval(() => {
  const n = Date.now();
  for (const [k, a] of lim) if (!a.length || n - a[a.length - 1] > 900000) lim.delete(k);
}, 60000).unref();
// counts FAILED attempts only, so many observers behind one mobile-carrier IP are not blocked
const rate = (req, res, next) => {
  const acct = String(req.body?.code || req.body?.user || req.body?.id || req.body?.phone || "").toUpperCase(),
    n = Date.now(),
    cnt = (k, win) => (lim.get(k) || []).filter((t) => n - t < win).length;
  if (cnt("ip:" + req.ip, 60000) >= 60 || (acct && cnt("ac:" + acct, 300000) >= 8))
    return res.status(429).json({ error: "Too many failed attempts, wait a few minutes" });
  res.on("finish", () => {
    if (res.statusCode == 401 || res.statusCode == 403) {
      // security log: every failed sign-in, with the account tried and where from (never the passcode)
      if (/\/login\//.test(req.originalUrl || ""))
        qsys("insert into audit(who,action,tenant) values($1,$2,null)", ["SECURITY", "Failed sign-in" + (acct ? " as " + acct.slice(0, 40) : "") + " (" + String(req.originalUrl).split("/").pop().split("?")[0] + ") from " + req.ip]).catch(() => {});
      hit("ip:" + req.ip, 1e9, 60000);
      if (acct) hit("ac:" + acct, 1e9, 300000);
    }
  });
  next();
};
const auth =
  (...roles) =>
  async (req, res, next) => {
    try {
      const t = (req.headers.authorization || "").slice(7) || req.query.t,
        u = jwt.verify(t, SECRET);
      if (roles.length && !roles.includes(u.role)) return res.status(403).json({ error: "Forbidden" });
      // a route open to "any signed-in user" means Command Center / Situation Room / Observer; an officer must be named explicitly
      if (!roles.length && (u.role == "officer" || u.role == "citizen")) return res.status(403).json({ error: "Forbidden" });
      if (u.role == "cmd") {
        u.name = u.name || "admin";
        const [c] = await q(
          "select c.active,c.su,c.tenant,t.active ta from cmd_users c join tenants t on t.id=c.tenant where lower(c.name)=lower($1)",
          [u.name],
        );
        if (!c || !c.active || !c.ta)
          return res.status(401).json({ error: "Operator or Command Center disabled" });
        u.tn = c.tenant;
        u.su = c.su;
        // oversight: the Main Command Center (platform) administrator inside a client Command Center with FULL control —
        // speak, view and manage everything down to the field officers. A short-lived token. It is SILENT: nothing is
        // written to the client's audit log; every action is logged in the Main Command Center's own log instead.
        if (u.ov) {
          if (!c.su) return res.status(401).json({ error: "Oversight needs the platform administrator" });
          const [t] = await qsys("select id,name from tenants where id=$1", [u.ov]);
          if (!t) return res.status(401).json({ error: "That Command Center no longer exists" });
          u.tn = u.ov;
          u.su = false; // platform-wide powers stay in the Super Admin app; inside the client it is that Command Center's full admin
          u.oversight = true;
          u.ovHome = c.tenant;
          u.ovName = t.name;
        }
      }
      if (u.role == "room") {
        // "last seen" is a presence indicator: refresh it at most every 20 s instead of writing a row on every request
        const [r] = await q("select status,tenant,(last_seen is null or last_seen < now() - interval '20 seconds') stale from rooms where id=$1", [u.id]);
        if (r?.stale) q("update rooms set last_seen=now() where id=$1", [u.id]).catch(() => {});
        if (!r || r.status != "active") return res.status(401).json({ error: "Room not active" });
        u.tn = r.tenant;
        u.room = u.id;
      }
      if (u.role == "obs") {
        const [o] = await q(
          "select o.active,o.device_hash,o.room_id,r.status,r.tenant from observers o join rooms r on r.id=o.room_id where code=$1",
          [u.id],
        );
        if (!o || !o.active || o.status != "active") return res.status(401).json({ error: "Access revoked" });
        // a device reset by the room ends sessions on the old phone
        if (!u.dh || !o.device_hash || !o.device_hash.startsWith(u.dh))
          return res.status(401).json({ error: "Session ended: this code was reset to another device" });
        u.room = o.room_id;
        u.tn = o.tenant;
      }
      if (u.role == "officer") {
        const [o] = await q("select o.*,t.active ta from officers o join tenants t on t.id=o.tenant where o.id=$1", [u.id]);
        if (!o || !o.active || !o.ta) return res.status(401).json({ error: "Access revoked" });
        u.tn = o.tenant;
        u.off = o;
        u.name = o.name || o.code;
      }
      if (u.role == "citizen") {
        const [c] = await qsys("select * from citizens where id=$1", [u.id]);
        if (!c || !c.active) return res.status(401).json({ error: "Account switched off" });
        u.cz = c;
        u.name = c.name || c.phone;
      }
      req.u = u;
      als.run({ name: u.name, tn: u.tn, room: u.role == "cmd" ? "" : u.room, ov: u.oversight ? { home: u.ovHome, name: u.ovName } : null }, () => next());
    } catch (e) {
      res.status(401).json({ error: "Unauthorized" });
    }
  };
const su = (req, res, next) =>
  req.u.su ? next() : res.status(403).json({ error: "Platform administrator only" });
const own = async (u, code) => {
  const [o] = await q("select o.*,r.tenant from observers o join rooms r on r.id=o.room_id where o.code=$1", [
    code,
  ]);
  return o &&
    ((u.role == "cmd" && o.tenant == u.tn) ||
      (u.role == "room" && o.room_id == u.id) ||
      (u.role == "obs" && o.code == u.id))
    ? o
    : null;
};
const mine = async (u, rid) =>
  (await q("select 1 from rooms where id=$1 and tenant=$2", [rid, u.tn])).length > 0;
const tnOf = async (u) =>
  u.role == "cmd"
    ? u.ov
      ? (await qsys("select 1 from cmd_users where lower(name)=lower($1) and su and active", [u.name || "admin"])).length ? u.ov : null
      : (await q("select tenant from cmd_users where lower(name)=lower($1)", [u.name || "admin"]))[0]?.tenant
    : u.role == "room"
      ? (await q("select tenant from rooms where id=$1", [u.id]))[0]?.tenant
      : u.role == "officer"
        ? (await qsys("select tenant from officers where id=$1", [u.id]))[0]?.tenant
        : u.role == "citizen"
          ? null
          : (
          await q("select r.tenant from observers o join rooms r on r.id=o.room_id where o.code=$1", [u.id])
        )[0]?.tenant;
// notify/dirty/push: live WebSocket pushes (set in ws.js). incident: fan-out to integration
// partners (set in routes/integrations.js). All are no-ops until their module loads.
const bus = { notify: () => {}, dirty: () => {}, incident: () => {}, push: () => 0 };
app.use("/api", (req, res, next) => {
  if (req.method != "GET" && !req.path.startsWith("/observer/heartbeat"))
    res.on("finish", () => {
      if (res.statusCode >= 400) return;
      bus.dirty();
      bus.notify(req.u && req.u.tn);
    });
  next();
});
const cfgTenant = async (req) => {
  try {
    return await tnOf(jwt.verify((req.headers.authorization || "").slice(7), SECRET));
  } catch {
    return null;
  }
};
const roomScope = (u, col = "room_id") =>
  u.role == "cmd"
    ? [" where " + col + " in (select id from rooms where tenant=$1)", [u.tn]]
    : u.role == "room"
      ? [" where " + col + "=$1", [u.id]]
      : [" where code=$1", [u.id]];
const getS = async (k) => (await q("select v from settings where k=$1", [k]))[0]?.v,
  setS = (k, v) => q("insert into settings values($1,$2) on conflict(k) do update set v=$2", [k, String(v)]);
const appName = async (tn) => {
  if (tn) {
    const own = await getS("app_name:" + tn);
    if (own) return own; // admin's custom name in App Settings
    const [t] = await qsys("select name from tenants where id=$1", [tn]);
    if (t?.name) return t.name; // the Command Center's name
  }
  return (await getS("app_name")) || E.APP_NAME || "State Security"; // platform name (login screens)
};
const clean = (v) => (v == null ? null : String(v).slice(0, 40));
// Credentials the platform hands out (Command Center / room / officer passcodes) are also kept ENCRYPTED so the person
// who issued them can show the sign-in card or QR again. The sign-in check itself still uses only the bcrypt hash.
const ckey_ = crypto.createHash("sha256").update("cred-v1:" + SECRET).digest();
const seal = (p) => {
  const iv = crypto.randomBytes(12),
    c = crypto.createCipheriv("aes-256-gcm", ckey_, iv),
    enc = Buffer.concat([c.update(String(p), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64");
};
const unseal = (x) => {
  try {
    if (!x) return null;
    const b = Buffer.from(x, "base64"),
      d = crypto.createDecipheriv("aes-256-gcm", ckey_, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
};
module.exports = {AGENCIES,DUTY_ROLES,seal,unseal,qsys,qx,RLS,hit,LK,als,express,jwt,bcrypt,http,https,fs,path,crypto,E,PORT,SECRET,DATA,STATES,pool,q,rnd,abbr,aud,h,SCHEMA,app,rate,auth,su,own,mine,tnOf,cfgTenant,roomScope,getS,setS,appName,clean,bus};
