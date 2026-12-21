import { requestHeroTrustDriverChallenge } from "./hero-trust-client.mjs";
// HeroTaksi — statik uygulama + yolcu/sürücü eşleştirme API'si (D1)
const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=31536000'
};

const ACTIVE = ['searching', 'accepted', 'arriving', 'arrived', 'riding'];

// Çağrı ayarları: bir sürücüye tanınan süre (saniye) ve tur sayısı.
// Bu değerler uygulamanın içindeki "Çağrı ayarları" ekranından değiştirilir ve D1'de saklanır.
const DEFAULT_ACCEPT_SEC = 20;
const DEFAULT_ROUNDS = 4;
const MIN_ACCEPT_SEC = 5;
const MAX_ACCEPT_SEC = 120;
const MIN_ROUNDS = 1;
const MAX_ROUNDS_LIMIT = 10;

function clampInt(v, min, max, def) {
  if (v === null || v === undefined || v === '') return def;
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

let cfgCache = { value: null, at: 0 };

async function getCfg(env) {
  if (cfgCache.value && Date.now() - cfgCache.at < 4000) return cfgCache.value;
  let row = null;
  try {
    row = await env.DB.prepare('SELECT accept_sec, rounds FROM settings WHERE id = 1').first();
  } catch (e) {
    row = null;
  }
  const value = {
    acceptSec: clampInt(row && row.accept_sec, MIN_ACCEPT_SEC, MAX_ACCEPT_SEC, DEFAULT_ACCEPT_SEC),
    rounds: clampInt(row && row.rounds, MIN_ROUNDS, MAX_ROUNDS_LIMIT, DEFAULT_ROUNDS)
  };
  cfgCache = { value, at: Date.now() };
  return value;
}

async function saveCfg(env, acceptSec, rounds) {
  const value = {
    acceptSec: clampInt(acceptSec, MIN_ACCEPT_SEC, MAX_ACCEPT_SEC, DEFAULT_ACCEPT_SEC),
    rounds: clampInt(rounds, MIN_ROUNDS, MAX_ROUNDS_LIMIT, DEFAULT_ROUNDS)
  };
  await env.DB.prepare(
    `INSERT INTO settings (id, accept_sec, rounds, updated) VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       accept_sec = excluded.accept_sec, rounds = excluded.rounds, updated = excluded.updated`
  ).bind(value.acceptSec, value.rounds, Date.now()).run();
  cfgCache = { value, at: Date.now() };
  return value;
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });
}

function haversineKm(la1, lo1, la2, lo2) {
  const R = 6371, r = Math.PI / 180;
  const a = Math.sin((la2 - la1) * r / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin((lo2 - lo1) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function coord(v, lim) {
  const n = Number(v);
  return Number.isFinite(n) && Math.abs(n) <= lim ? n : null;
}

function str(v, max = 60) {
  return String(v == null ? '' : v).trim().slice(0, max);
}

function num(v, def = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

let schemaReady = false, schemaRun = null;
// Şema sürümü: ensureFull yüzlerce sorgu çalıştırır (tablolar, sütunlar, tek seferlik geçişler). Her istekte ya da her yeni
// Worker örneğinde baştan çalışırsa ilk istek 20 sn'yi aşıp zaman aşımına düşer; istemci bağlantıyı kesince iş yarıda kalır ve
// bir sonraki istek yine baştan başlar (2026-12-14 kesintisi). Bu yüzden: tam kurulum dağıtım başına bir kez yapılır, bittiğinde
// migrations tablosuna sürüm yazılır; sonraki istekler tek sorguyla geçer. Kurulum ctx.waitUntil ile istemciden bağımsız sürer.
// ŞEMAYA (ensureFull, ensureWallet, ensureReferral) SÜTUN / TABLO EKLEYİNCE BU SÜRÜMÜ DEĞİŞTİR.
const SCHEMA_VERSION = 'sema-2026-12-20-face-session';
async function ensure(env, ctx) {
  if (schemaReady) return;
  try {
    const r = await env.DB.prepare('SELECT 1 AS ok FROM migrations WHERE name = ?').bind(SCHEMA_VERSION).first();
    if (r) { schemaReady = true; return; }
  } catch (e) { /* migrations tablosu henüz yok: ilk kurulum */ }
  if (!schemaRun) {
    schemaRun = ensureFull(Object.assign({}, env, { DB: schemaDB(env.DB) })).then(async () => {
      await env.DB.prepare('INSERT OR IGNORE INTO migrations (name, at) VALUES (?, ?)').bind(SCHEMA_VERSION, Date.now()).run();
      schemaReady = true;
    }).finally(() => { schemaRun = null; });
  }
  const run = schemaRun;
  if (ctx && ctx.waitUntil) ctx.waitUntil(run.catch(() => {}));
  await run;
}
// Kurulumda "ALTER TABLE x ADD COLUMN y" sorgularını hızlandırır: tablonun sütunları bir kez okunur, var olan sütun için
// veritabanına gidilmez (her ALTER D1'e ayrı bir gidiş-dönüştür; yüz kadarı kurulumu saniyelerce uzatıyordu).
function schemaDB(db) {
  const cols = new Map();
  const colsOf = async table => {
    if (!cols.has(table)) {
      const r = await db.prepare('SELECT name FROM pragma_table_info(?)').bind(table).all();
      cols.set(table, new Set((r.results || []).map(x => String(x.name).toLowerCase())));
    }
    return cols.get(table);
  };
  return {
    prepare(sql) {
      const m = /^\s*ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)/i.exec(sql);
      if (!m) return db.prepare(sql);
      const table = m[1], col = m[2].toLowerCase();
      let args = null;
      const st = {
        bind(...a) { args = a; return st; },
        async run() {
          const set = await colsOf(table);
          if (set.has(col)) throw new Error('duplicate column name: ' + col);   // çağıranlar zaten yakalıyor
          const q = db.prepare(sql);
          const res = await (args ? q.bind(...args) : q).run();
          set.add(col);
          return res;
        }
      };
      return st;
    },
    batch: (...a) => db.batch(...a),
    exec: (...a) => db.exec(...a)
  };
}
async function ensureFull(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS rides (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      status TEXT NOT NULL,
      pickup TEXT,
      dest_label TEXT,
      vehicle TEXT,
      fare INTEGER DEFAULT 0,
      dist REAL DEFAULT 0,
      dur REAL DEFAULT 0,
      client TEXT,
      driver_name TEXT,
      driver_plate TEXT,
      driver_car TEXT,
      driver_rating REAL DEFAULT 0,
      verify TEXT,
      tip INTEGER DEFAULT 0,
      stars INTEGER DEFAULT 0,
      payment TEXT DEFAULT '',
      paid INTEGER DEFAULT 0,
      created INTEGER,
      updated INTEGER
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_rides_code ON rides(code)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_rides_status ON rides(status)').run();
  // Kuyruk çağrıları ayrı tabloda tutulur; rides.status ve mevcut taksimetre akışı değiştirilmez.
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS ride_queue (
      id TEXT PRIMARY KEY,
      driver_id TEXT NOT NULL,
      ride_id TEXT NOT NULL,
      current_ride_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'accepted',
      eta_min_seconds INTEGER,
      eta_max_seconds INTEGER,
      eta_updated INTEGER,
      created INTEGER NOT NULL,
      updated INTEGER NOT NULL,
      cancel_reason TEXT DEFAULT ''
    )`
  ).run();
  // SQLite partial unique indexes: aynı sürücü ve çağrı için tek bekleyen kuyruk kaydı.
  await env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_ride_queue_driver_active ON ride_queue(driver_id) WHERE status IN ('accepted','approaching')").run();
  await env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_ride_queue_ride_active ON ride_queue(ride_id) WHERE status IN ('accepted','approaching')").run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_ride_queue_current ON ride_queue(current_ride_id, status)').run();
  await env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_ride_queue_current_active ON ride_queue(current_ride_id) WHERE status IN ('accepted','approaching')").run();
  try {
    await env.DB.prepare('ALTER TABLE rides ADD COLUMN rounds INTEGER DEFAULT 0').run();
  } catch (e) {
    /* kolon zaten varsa yoksay */
  }
  try {
    await env.DB.prepare("ALTER TABLE rides ADD COLUMN payment TEXT DEFAULT ''").run();
  } catch (e) {
    /* kolon zaten varsa yoksay */
  }
  try {
    await env.DB.prepare('ALTER TABLE rides ADD COLUMN paid INTEGER DEFAULT 0').run();
  } catch (e) {
    /* kolon zaten varsa yoksay */
  }
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY,
      accept_sec INTEGER DEFAULT 20,
      rounds INTEGER DEFAULT 4,
      updated INTEGER
    )`
  ).run();
  try {
    await env.DB.prepare('ALTER TABLE settings ADD COLUMN driver_hash TEXT').run();
  } catch (e) {
    /* kolon zaten varsa yoksay */
  }
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS visits (
      id TEXT PRIMARY KEY,
      kind TEXT,
      first_seen INTEGER,
      last_seen INTEGER
    )`
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS admin (
      id INTEGER PRIMARY KEY,
      hash TEXT,
      updated INTEGER
    )`
  ).run();
  // ---- sürücü hesapları, araçlar, belgeler, kayıp eşya ----
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS drivers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT DEFAULT '',
      pw TEXT NOT NULL,
      status TEXT DEFAULT 'active',
      nav TEXT DEFAULT 'google',
      payout_method TEXT DEFAULT 'iban',
      payout_name TEXT DEFAULT '',
      iban TEXT DEFAULT '',
      papara TEXT DEFAULT '',
      payout_note TEXT DEFAULT '',
      note TEXT DEFAULT '',
      free_rides INTEGER DEFAULT 0,
      last_lat REAL, last_lon REAL, last_at INTEGER,
      created INTEGER, updated INTEGER
    )`
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS vehicles (
      id TEXT PRIMARY KEY,
      driver_id TEXT NOT NULL,
      plate TEXT NOT NULL,
      brand TEXT DEFAULT '', model TEXT DEFAULT '', color TEXT DEFAULT '',
      year INTEGER DEFAULT 0,
      class TEXT DEFAULT 'standart',
      active INTEGER DEFAULT 1,
      approval_status TEXT NOT NULL DEFAULT 'approved',
      review_note TEXT DEFAULT '',
      reviewed_at INTEGER,
      created INTEGER, updated INTEGER
    )`
  ).run();
  try { await env.DB.prepare("ALTER TABLE vehicles ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved'").run(); } catch (e) { /* column exists */ }
  try { await env.DB.prepare("ALTER TABLE vehicles ADD COLUMN review_note TEXT DEFAULT ''").run(); } catch (e) { /* column exists */ }
  try { await env.DB.prepare('ALTER TABLE vehicles ADD COLUMN reviewed_at INTEGER').run(); } catch (e) { /* column exists */ }
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_vehicles_driver ON vehicles(driver_id)').run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      driver_id TEXT NOT NULL,
      vehicle_id TEXT DEFAULT '',
      kind TEXT DEFAULT '',
      name TEXT DEFAULT '',
      mime TEXT DEFAULT '',
      size INTEGER DEFAULT 0,
      expires TEXT DEFAULT '',
      data TEXT,
      created INTEGER
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_documents_driver ON documents(driver_id)').run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS lost_items (
      id TEXT PRIMARY KEY,
      ride_id TEXT,
      driver_id TEXT,
      contact TEXT DEFAULT '',
      description TEXT DEFAULT '',
      status TEXT DEFAULT 'yeni',
      admin_note TEXT DEFAULT '',
      created INTEGER, updated INTEGER
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_lost_driver ON lost_items(driver_id)').run();
  for (const col of ['driver_id TEXT', 'pickup_lat REAL', 'pickup_lon REAL', 'dest_lat REAL', 'dest_lon REAL',
    'pay_pref TEXT', 'drv_lat REAL', 'drv_lon REAL', 'drv_at INTEGER', 'client_phone TEXT', 'client_ip TEXT', 'pay_ref TEXT', 'pay_status TEXT', 'stops TEXT', 'stop_idx INTEGER DEFAULT 0', 'end_req INTEGER DEFAULT 0', 'early INTEGER DEFAULT 0',
    'board_lat REAL', 'board_lon REAL', 'board_at INTEGER', 'drop_lat REAL', 'drop_lon REAL', 'drop_at INTEGER',
    'trip_lat REAL', 'trip_lon REAL', 'trip_at INTEGER', 'trip_km REAL DEFAULT 0', 'trip_wait INTEGER DEFAULT 0',
    'tolls REAL DEFAULT 0', "toll_json TEXT DEFAULT ''",
    'trip_pts INTEGER DEFAULT 0', 'trip_gps INTEGER DEFAULT 0', 'trip_gap REAL DEFAULT 0', 'meter_max INTEGER DEFAULT 0']) {
    try { await env.DB.prepare('ALTER TABLE rides ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_rides_driver ON rides(driver_id)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_rides_phone ON rides(client_phone)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_rides_created ON rides(created)').run();
  try { await env.DB.prepare('ALTER TABLE settings ADD COLUMN token_secret TEXT').run(); } catch (e) { /* var */ }
  // ---- yolcu üyeliği, şifre sıfırlama, SMS (kapalı) ----
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS passengers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT DEFAULT '',
      phone_verified INTEGER DEFAULT 0,
      pw TEXT NOT NULL,
      status TEXT DEFAULT 'active',
      tok_ver INTEGER DEFAULT 0,
      kvkk_notice_version TEXT DEFAULT '',
      kvkk_notice_at INTEGER,
      terms_accepted_at INTEGER,
      created INTEGER, updated INTEGER
    )`
  ).run();
  for (const col of ["kvkk_notice_version TEXT DEFAULT ''", 'kvkk_notice_at INTEGER', 'terms_accepted_at INTEGER']) {
    try { await env.DB.prepare('ALTER TABLE passengers ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_passengers_phone ON passengers(phone)').run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS resets (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      uid TEXT NOT NULL,
      exp INTEGER NOT NULL,
      used INTEGER DEFAULT 0,
      ip TEXT DEFAULT '',
      created INTEGER
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_resets_uid ON resets(kind, uid)').run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS sms_codes (
      phone TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL,
      exp INTEGER NOT NULL,
      tries INTEGER DEFAULT 0,
      created INTEGER
    )`
  ).run();
  for (const [t, col] of [['drivers', 'tok_ver INTEGER DEFAULT 0'], ['admin', "email TEXT DEFAULT ''"],
    ['rides', 'passenger_id TEXT'], ['settings', 'sms_enabled INTEGER DEFAULT 0']]) {
    try { await env.DB.prepare('ALTER TABLE ' + t + ' ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_rides_passenger ON rides(passenger_id)').run();
  // yolcu ↔ sürücü uygulama içi mesajlar (yalnız yolculuk sürerken)
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS ride_msgs (id TEXT PRIMARY KEY, ride_id TEXT NOT NULL, sender TEXT NOT NULL, body TEXT NOT NULL, created INTEGER)`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_ride_msgs ON ride_msgs(ride_id, created)').run();
  for (const col of ['msg_n INTEGER DEFAULT 0', 'msg_at INTEGER DEFAULT 0', "pax_lang TEXT DEFAULT ''", "drv_lang TEXT DEFAULT ''"]) {
    try { await env.DB.prepare('ALTER TABLE rides ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  // mesaj çevirisi: mesajın yazıldığı dil ve alıcının diline çevirisi (bir kez çevrilir, saklanır)
  try { await env.DB.prepare("ALTER TABLE ride_msgs ADD COLUMN lang TEXT DEFAULT ''").run(); } catch (e) { /* var */ }
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS ride_msg_tr (msg_id TEXT NOT NULL, lang TEXT NOT NULL, body TEXT NOT NULL, created INTEGER, PRIMARY KEY (msg_id, lang))`
  ).run();
  // yolcu ↔ sürücü uygulama içi sesli arama (internet üzerinden, WebRTC). Sunucu yalnız aramayı eşleştirir:
  // teklif/cevap (SDP) burada kısa süre durur, ses doğrudan iki telefon arasında akar, kaydedilmez.
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS ride_calls (id TEXT PRIMARY KEY, ride_id TEXT NOT NULL, caller TEXT NOT NULL, status TEXT NOT NULL,
      offer TEXT, answer TEXT, reason TEXT DEFAULT '', created INTEGER, answered INTEGER, ended INTEGER)`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_ride_calls ON ride_calls(ride_id, created)').run();
  for (const col of ['call_id TEXT', "call_from TEXT DEFAULT ''", "call_status TEXT DEFAULT ''", 'call_at INTEGER DEFAULT 0']) {
    try { await env.DB.prepare('ALTER TABLE rides ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  // Hero Destek: yolcu ve sürücünün destek talepleri (konu + yazışma) ve destek hattı bilgileri
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS support_tickets (id TEXT PRIMARY KEY, code TEXT, role TEXT NOT NULL, uid TEXT NOT NULL, name TEXT DEFAULT '',
      contact TEXT DEFAULT '', topic TEXT NOT NULL, ride_id TEXT DEFAULT '', status TEXT DEFAULT 'acik', urgent INTEGER DEFAULT 0,
      user_unread INTEGER DEFAULT 0, admin_unread INTEGER DEFAULT 1, last_body TEXT DEFAULT '', last_at INTEGER, created INTEGER, updated INTEGER)`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_support_user ON support_tickets(uid, role, last_at)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_support_status ON support_tickets(status, last_at)').run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS support_msgs (id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL, sender TEXT NOT NULL, body TEXT NOT NULL, created INTEGER)`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_support_msgs ON support_msgs(ticket_id, created)').run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS support_config (id INTEGER PRIMARY KEY, phone TEXT DEFAULT '', hours TEXT DEFAULT '', email TEXT DEFAULT '',
      whatsapp TEXT DEFAULT '', updated INTEGER)`
  ).run();
  // ---- sürücü fotoğrafı, sürücü başvuruları ----
  for (const col of ['photo TEXT', 'photo_at INTEGER']) {
    try { await env.DB.prepare('ALTER TABLE drivers ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY,
      akey TEXT NOT NULL,
      status TEXT DEFAULT 'taslak',
      name TEXT, email TEXT, phone TEXT, birth_year INTEGER DEFAULT 0, city TEXT DEFAULT '',
      license_year INTEGER DEFAULT 0, driver_card INTEGER DEFAULT 0, driver_card_number TEXT DEFAULT '', src INTEGER DEFAULT 0, psycho INTEGER DEFAULT 0,
      vehicle_status TEXT DEFAULT '', plate TEXT DEFAULT '', class TEXT DEFAULT 'standart',
      brand TEXT DEFAULT '', model TEXT DEFAULT '', year INTEGER DEFAULT 0,
      experience TEXT DEFAULT '', message TEXT DEFAULT '',
      admin_note TEXT DEFAULT '', driver_id TEXT DEFAULT '', ip TEXT DEFAULT '',
      created INTEGER, updated INTEGER
    )`
  ).run();
  try { await env.DB.prepare("ALTER TABLE applications ADD COLUMN driver_card_number TEXT DEFAULT ''").run(); } catch (e) { /* var */ }
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_app_status ON applications(status)').run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS app_docs (
      id TEXT PRIMARY KEY,
      app_id TEXT NOT NULL,
      kind TEXT DEFAULT '',
      name TEXT DEFAULT '',
      mime TEXT DEFAULT '',
      size INTEGER DEFAULT 0,
      data TEXT,
      created INTEGER
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_app_docs ON app_docs(app_id)').run();
  // ---- sürücü vardiyası, plaka ortaklığı ve kimlik selfie incelemesi ----
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS driver_shifts (
    id TEXT PRIMARY KEY, driver_id TEXT NOT NULL, vehicle_id TEXT NOT NULL, plate TEXT NOT NULL,
    started_at INTEGER NOT NULL, ended_at INTEGER, status TEXT DEFAULT 'active',
    end_reason TEXT DEFAULT '', identity_check_id TEXT DEFAULT '', created INTEGER, updated INTEGER
  )`).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_driver_shifts_driver ON driver_shifts(driver_id, started_at)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_driver_shifts_plate ON driver_shifts(plate, status)').run();
  await env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_driver_shifts_one_active_driver ON driver_shifts(driver_id) WHERE status='active'").run();
  await env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_driver_shifts_one_active_plate ON driver_shifts(REPLACE(REPLACE(upper(plate),' ',''),'-','')) WHERE status='active'").run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS driver_identity_checks (
    id TEXT PRIMARY KEY, driver_id TEXT NOT NULL, status TEXT DEFAULT 'pending',
    image_enc TEXT NOT NULL, image_iv TEXT NOT NULL, created INTEGER NOT NULL,
    reviewed_at INTEGER, reviewed_by TEXT DEFAULT '', review_note TEXT DEFAULT ''
  )`).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_driver_identity_pending ON driver_identity_checks(status, created)').run();
  for (const col of ['shift_max_minutes INTEGER DEFAULT 600', 'shift_warn_minutes INTEGER DEFAULT 480', 'shift_rest_minutes INTEGER DEFAULT 480']) {
    try { await env.DB.prepare('ALTER TABLE settings ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  // ---- otomatik selfie onayı (kendi yüz eşleştirme motorumuz; dış servis yok) ----
  for (const col of ['face_ref TEXT', 'face_ref_at INTEGER', 'face_consent_at INTEGER']) {
    try { await env.DB.prepare('ALTER TABLE drivers ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  for (const col of ['face_dist REAL', 'face_live INTEGER DEFAULT 0', 'face_desc TEXT', "face_flag TEXT DEFAULT ''", 'auto INTEGER DEFAULT 0', 'motion_speed REAL', 'motion_m REAL', 'renewed_at INTEGER']) {
    try { await env.DB.prepare('ALTER TABLE driver_identity_checks ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  for (const col of ['face_auto INTEGER DEFAULT 1', 'face_threshold REAL DEFAULT 0.5', 'face_reject REAL DEFAULT 0.65']) {
    try { await env.DB.prepare('ALTER TABLE settings ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  // Selfie oturumu: sunucunun verdiği tek kullanımlık anahtar (kayıttan oynatmaya ve eski isteklerin tekrarına karşı)
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS driver_face_sessions (
    id TEXT PRIMARY KEY, driver_id TEXT NOT NULL, created INTEGER NOT NULL, used_at INTEGER
  )`).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_face_sessions_driver ON driver_face_sessions(driver_id, created)').run();
  try { await env.DB.prepare("ALTER TABLE driver_identity_checks ADD COLUMN face_session TEXT DEFAULT ''").run(); } catch (e) { /* var */ }

  // ---- sürücü güvenliği: acil durum kişisi, acil durum bildirimleri, canlı konum paylaşımı ----
  for (const col of ["sos_name TEXT DEFAULT ''", "sos_phone TEXT DEFAULT ''"]) {
    try { await env.DB.prepare('ALTER TABLE drivers ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS sos_alerts (
    id TEXT PRIMARY KEY, driver_id TEXT NOT NULL, ride_id TEXT DEFAULT '', lat REAL, lon REAL,
    created INTEGER NOT NULL, status TEXT DEFAULT 'open', handled_at INTEGER, note TEXT DEFAULT ''
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS live_shares (
    token TEXT PRIMARY KEY, driver_id TEXT NOT NULL, created INTEGER NOT NULL, until INTEGER NOT NULL,
    stopped_at INTEGER, views INTEGER DEFAULT 0
  )`).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_live_shares_driver ON live_shares(driver_id)').run();

  // ---- yolcu yönetimi: durum gerekçesi, yönetici notu; sürücü şikâyetleri; uygulama içi bildirimler ----
  for (const col of ["note TEXT DEFAULT ''", "status_reason TEXT DEFAULT ''", 'status_at INTEGER']) {
    try { await env.DB.prepare('ALTER TABLE passengers ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  // T.C. kimlik numarası: yalnızca iyzico kart ödemesinde gerekir; şifreli ve maskeli saklanır (düz metin yok)
  for (const col of ["identity_enc TEXT DEFAULT ''", "identity_iv TEXT DEFAULT ''", "identity_mask TEXT DEFAULT ''", 'identity_saved_at INTEGER']) {
    try { await env.DB.prepare('ALTER TABLE passengers ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS complaints (
      id TEXT PRIMARY KEY,
      ride_id TEXT NOT NULL,
      driver_id TEXT NOT NULL,
      passenger_id TEXT NOT NULL,
      reason TEXT DEFAULT 'diger',
      text TEXT DEFAULT '',
      status TEXT DEFAULT 'yeni',
      admin_note TEXT DEFAULT '',
      created INTEGER, updated INTEGER
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_complaints_pax ON complaints(passenger_id)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_complaints_ride ON complaints(ride_id)').run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      sender TEXT DEFAULT 'admin',
      sender_id TEXT DEFAULT '',
      sender_name TEXT DEFAULT '',
      ride_id TEXT DEFAULT '',
      reason TEXT DEFAULT '',
      title TEXT DEFAULT '',
      body TEXT DEFAULT '',
      read_at INTEGER,
      created INTEGER,
      role TEXT NOT NULL DEFAULT 'p'
    )`
  ).run();
  try { await env.DB.prepare("ALTER TABLE notifications ADD COLUMN role TEXT NOT NULL DEFAULT 'p'").run(); } catch (e) { /* column exists */ }
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_notif_uid ON notifications(uid, created)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_notif_role_uid ON notifications(role, uid, created)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_notif_ride ON notifications(ride_id)').run();
  // APNs device registrations are bound to authenticated passenger/driver sessions.
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS push_devices (
    device_token TEXT NOT NULL, bundle_id TEXT NOT NULL, uid TEXT NOT NULL,
    role TEXT NOT NULL, platform TEXT DEFAULT 'ios', lang TEXT DEFAULT 'tr', created INTEGER NOT NULL, updated INTEGER NOT NULL,
    PRIMARY KEY (device_token, bundle_id)
  )`).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_push_devices_user ON push_devices(uid, role)').run();
  try { await env.DB.prepare("ALTER TABLE push_devices ADD COLUMN lang TEXT DEFAULT 'tr'").run(); } catch (e) { /* column exists */ }
  // ---- kartla ödeme (Sipay) ----
  for (const col of ['discount INTEGER DEFAULT 0', 'charged INTEGER DEFAULT 0', 'pay_id TEXT', 'pay_at INTEGER', "pay_error TEXT DEFAULT ''"]) {
    try { await env.DB.prepare('ALTER TABLE rides ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_rides_payref ON rides(pay_ref)').run();
  // tek seferlik geçişler
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, at INTEGER)').run();
  const mig = await env.DB.prepare('INSERT OR IGNORE INTO migrations (name, at) VALUES (?, ?)').bind('kampanya-2026-12', Date.now()).run();
  if (mig.meta && mig.meta.changes) {
    // (eski) ilk 10 yolculuk komisyonsuz kampanyası; 2026-12 davet kampanyasıyla kaldırıldı (bkz. ensureReferral). Eski varsayılan (50) hakkı olan sürücüler 10'a çekilir;
    // yöneticinin elle verdiği farklı haklar korunur.
    await env.DB.prepare('UPDATE drivers SET free_rides = 10 WHERE free_rides = 50').run();
  }
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS settlements (
      id TEXT PRIMARY KEY, driver_id TEXT NOT NULL, dir TEXT NOT NULL, amount REAL NOT NULL,
      method TEXT DEFAULT '', note TEXT DEFAULT '', created INTEGER
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_settle_drv ON settlements(driver_id)').run();
  // ---- sürücü hakedişleri (dönemlik ödeme, vergi kesintileri) ----
  try { await env.DB.prepare("ALTER TABLE settlements ADD COLUMN payout_id TEXT DEFAULT ''").run(); } catch (e) { /* var */ }
  try { await env.DB.prepare("ALTER TABLE rides ADD COLUMN payout_id TEXT DEFAULT ''").run(); } catch (e) { /* var */ }
  for (const col of ["tax_type TEXT DEFAULT 'basit'", "tax_no TEXT DEFAULT ''", "tax_office TEXT DEFAULT ''", "tax_title TEXT DEFAULT ''"]) {
    try { await env.DB.prepare('ALTER TABLE drivers ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS payout_config (
      id INTEGER PRIMARY KEY, period TEXT DEFAULT 'gunluk', pay_weekday INTEGER DEFAULT 2, pay_day INTEGER DEFAULT 5,
      min_payout REAL DEFAULT 100, stopaj_rate REAL DEFAULT 1, fare_kdv REAL DEFAULT 20, comm_kdv REAL DEFAULT 20,
      comm_kdv_mode TEXT DEFAULT 'dahil', updated INTEGER
    )`
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS payouts (
      id TEXT PRIMARY KEY, seq INTEGER, no TEXT, driver_id TEXT NOT NULL, driver_name TEXT DEFAULT '',
      period TEXT DEFAULT '', period_start INTEGER, period_end INTEGER, cutoff INTEGER, due_date INTEGER,
      trips INTEGER DEFAULT 0, card_trips INTEGER DEFAULT 0, cash_trips INTEGER DEFAULT 0, free_trips INTEGER DEFAULT 0,
      fares REAL DEFAULT 0, tips REAL DEFAULT 0, gross REAL DEFAULT 0, card REAL DEFAULT 0, cash REAL DEFAULT 0, discount REAL DEFAULT 0,
      commission REAL DEFAULT 0, comm_rate REAL DEFAULT 0, comm_kdv REAL DEFAULT 0, comm_kdv_rate REAL DEFAULT 0, comm_kdv_mode TEXT DEFAULT 'dahil',
      tax_type TEXT DEFAULT '', tax_no TEXT DEFAULT '', tax_office TEXT DEFAULT '', tax_title TEXT DEFAULT '',
      stopaj_base REAL DEFAULT 0, stopaj_rate REAL DEFAULT 0, stopaj REAL DEFAULT 0, fare_kdv REAL DEFAULT 0,
      carry_in REAL DEFAULT 0, adjust REAL DEFAULT 0, adjust_note TEXT DEFAULT '', net REAL DEFAULT 0,
      status TEXT DEFAULT 'taslak', carried_to TEXT DEFAULT '',
      pay_to_method TEXT DEFAULT '', pay_to_name TEXT DEFAULT '', pay_to_account TEXT DEFAULT '',
      pay_method TEXT DEFAULT '', pay_ref TEXT DEFAULT '', paid_at INTEGER, approved_at INTEGER,
      note TEXT DEFAULT '', created INTEGER, updated INTEGER
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_payouts_drv ON payouts(driver_id)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_rides_payout ON rides(payout_id)').run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS driver_wallets (
    driver_id TEXT PRIMARY KEY, balance REAL NOT NULL DEFAULT 0, updated INTEGER
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS driver_wallet_tx (
    id TEXT PRIMARY KEY, driver_id TEXT NOT NULL, kind TEXT NOT NULL, delta REAL NOT NULL,
    balance_after REAL NOT NULL, source_type TEXT DEFAULT '', source_id TEXT DEFAULT '',
    idempotency_key TEXT UNIQUE, note TEXT DEFAULT '', created INTEGER
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS driver_withdrawals (
    id TEXT PRIMARY KEY, driver_id TEXT NOT NULL, request_amount REAL NOT NULL,
    fee_amount REAL NOT NULL DEFAULT 10, transfer_amount REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', due_at INTEGER, iban TEXT DEFAULT '',
    payee_name TEXT DEFAULT '', idempotency_key TEXT UNIQUE, bank_ref TEXT DEFAULT '',
    failure_reason TEXT DEFAULT '', created INTEGER, updated INTEGER, processed_at INTEGER
  )`).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_driver_wallet_tx ON driver_wallet_tx(driver_id, created)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_driver_withdrawals ON driver_withdrawals(status, due_at, created)').run();
  // ---- iptal ücreti (yolcu gelmedi) ve yolcu cari hesabı ----
  for (const col of ['arrived_at INTEGER', "cancel_by TEXT DEFAULT ''", "cancel_reason TEXT DEFAULT ''", 'no_show INTEGER DEFAULT 0',
    'extra_due REAL DEFAULT 0', "debt_ids TEXT DEFAULT ''"]) {
    try { await env.DB.prepare('ALTER TABLE rides ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  for (const col of ['accept_lat REAL', 'accept_lon REAL', 'accept_dist REAL']) {
    try { await env.DB.prepare('ALTER TABLE rides ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  for (const col of ["card_user_key TEXT DEFAULT ''", "card_token TEXT DEFAULT ''", "card_last4 TEXT DEFAULT ''", "card_brand TEXT DEFAULT ''", 'card_saved_at INTEGER']) {
    try { await env.DB.prepare('ALTER TABLE passengers ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  for (const col of ['fees REAL DEFAULT 0', 'fees_n INTEGER DEFAULT 0', 'fees_held REAL DEFAULT 0', "notified TEXT DEFAULT ''"]) {
    try { await env.DB.prepare('ALTER TABLE payouts ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  for (const col of ['notify_mail INTEGER DEFAULT 1', 'notify_sms INTEGER DEFAULT 1']) {
    try { await env.DB.prepare('ALTER TABLE payout_config ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS fee_config (
      id INTEGER PRIMARY KEY, cancel_fee REAL DEFAULT 90, wait_min INTEGER DEFAULT 5, max_dist INTEGER DEFAULT 250,
      driver_share REAL DEFAULT 100, enabled INTEGER DEFAULT 1, updated INTEGER
    )`
  ).run();
  for (const col of ['pax_enabled INTEGER DEFAULT 1', 'pax_progress INTEGER DEFAULT 75',
    'res_enabled INTEGER DEFAULT 1', 'res_fee REAL DEFAULT 30', 'res_cancel_fee REAL DEFAULT 90', 'res_free_min INTEGER DEFAULT 60']) {
    try { await env.DB.prepare('ALTER TABLE fee_config ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  // rezervasyonlu (ileri tarihli) yolculuk: sched_at = binme saati, res_fee = rezervasyon ücreti
  for (const col of ['sched_at INTEGER', 'res_fee REAL DEFAULT 0', 'res_claimed_at INTEGER']) {
    try { await env.DB.prepare('ALTER TABLE rides ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  // site sayacı: sayfa görüntüleme ve APK indirme olayları (çerezsiz; kişi yerine günlük anonim iz)
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS site_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, app TEXT DEFAULT '', via TEXT DEFAULT '',
      page TEXT DEFAULT '', ref TEXT DEFAULT '', src TEXT DEFAULT '',
      city TEXT DEFAULT '', region TEXT DEFAULT '', country TEXT DEFAULT '',
      device TEXT DEFAULT '', os TEXT DEFAULT '', browser TEXT DEFAULT '', lang TEXT DEFAULT '', vh TEXT DEFAULT ''
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_site_events_day ON site_events(day, kind)').run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS pax_charges (
      id TEXT PRIMARY KEY, passenger_id TEXT NOT NULL, ride_id TEXT DEFAULT '', ride_code TEXT DEFAULT '', driver_id TEXT DEFAULT '',
      kind TEXT DEFAULT 'iptal', title TEXT DEFAULT '', amount REAL NOT NULL, driver_share REAL DEFAULT 0,
      status TEXT DEFAULT 'acik', method TEXT DEFAULT '', provider TEXT DEFAULT '', pay_ref TEXT DEFAULT '', pay_id TEXT DEFAULT '',
      error TEXT DEFAULT '', collector_driver_id TEXT DEFAULT '', collect_ride_id TEXT DEFAULT '',
      payout_id TEXT DEFAULT '', collect_payout_id TEXT DEFAULT '', note TEXT DEFAULT '',
      created INTEGER, paid_at INTEGER, updated INTEGER
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_pch_pax ON pax_charges(passenger_id)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_pch_drv ON pax_charges(driver_id)').run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS pax_payments (
      id TEXT PRIMARY KEY, passenger_id TEXT NOT NULL, provider TEXT DEFAULT '', pay_ref TEXT DEFAULT '', amount REAL NOT NULL,
      charge_ids TEXT DEFAULT '', status TEXT DEFAULT 'pending', pay_id TEXT DEFAULT '', error TEXT DEFAULT '', created INTEGER, updated INTEGER
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_ppay_ref ON pax_payments(pay_ref)').run();
  // Hakediş sistemi öncesi yolculuklar elle hesaplaşılmıştı (Ödeme ve hesap › Hesaplaşma); ikinci kez ödenmesin diye
  // hakedişe girmezler. Bakiyeleri sürücünün hesap bakiyesinde görünmeye devam eder.
  const migP = await env.DB.prepare('INSERT OR IGNORE INTO migrations (name, at) VALUES (?, ?)').bind('hakedis-baslangic', Date.now()).run();
  if (migP.meta && migP.meta.changes) {
    await env.DB.prepare("UPDATE rides SET payout_id = 'eski' WHERE status = 'done' AND (payout_id IS NULL OR payout_id = '')").run();
  }
  // Resmî tatiller (dinî bayramlar ve elle eklenenler; sabit millî bayramlar koddadır, bkz. FIXED_HOLIDAYS)
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS payout_holidays (day TEXT PRIMARY KEY, name TEXT DEFAULT '', kind TEXT DEFAULT 'elle', created INTEGER)`
  ).run();
  const migH = await env.DB.prepare('INSERT OR IGNORE INTO migrations (name, at) VALUES (?, ?)').bind('tatil-dini-2026-2027', Date.now()).run();
  if (migH.meta && migH.meta.changes) {
    for (const [day, name] of RELIGIOUS_HOLIDAYS) {
      await env.DB.prepare("INSERT OR IGNORE INTO payout_holidays (day, name, kind, created) VALUES (?, ?, 'dini', ?)").bind(day, name, Date.now()).run();
    }
  }
  // Ödeme planı haftalıktan günlüğe geçti (03:00–03:00 dilimi, ertesi gün ödeme; cuma–pazar pazartesi)
  const migD = await env.DB.prepare('INSERT OR IGNORE INTO migrations (name, at) VALUES (?, ?)').bind('hakedis-gunluk', Date.now()).run();
  if (migD.meta && migD.meta.changes) {
    await env.DB.prepare("UPDATE payout_config SET period = 'gunluk' WHERE id = 1").run();
  }
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS pay_config (
      id INTEGER PRIMARY KEY, provider TEXT DEFAULT '', iyzico_key TEXT DEFAULT '', iyzico_secret TEXT DEFAULT '',
      iyzico_live INTEGER DEFAULT 0, updated INTEGER
    )`
  ).run();
  try { await env.DB.prepare("ALTER TABLE rides ADD COLUMN pay_provider TEXT DEFAULT ''").run(); } catch (e) { /* var */ }
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS rate_hits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, at INTEGER NOT NULL)').run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS mail_config (
      id INTEGER PRIMARY KEY, host TEXT DEFAULT '', port INTEGER DEFAULT 465, user TEXT DEFAULT '', pass TEXT DEFAULT '',
      from_name TEXT DEFAULT 'HeroTaksi', from_addr TEXT DEFAULT '', updated INTEGER
    )`
  ).run();
  // sürücünün yolcuya verdiği puan · kabul anındaki sürücü seviyesi
  for (const col of ['pax_stars INTEGER DEFAULT 0', 'pax_rated_at INTEGER', "driver_level TEXT DEFAULT ''"]) {
    try { await env.DB.prepare('ALTER TABLE rides ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  try { await env.DB.prepare('ALTER TABLE drivers ADD COLUMN level_idx INTEGER DEFAULT 0').run(); } catch (e) { /* var */ }
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_rides_pax_stars ON rides(passenger_id, pax_stars)').run();
  await ensureWallet(env);
  await ensureReferral(env);
  schemaReady = true;
}

// ---- yönetim paneli: şifre, oturum, CORS ----
const ADMIN_SALT = 'hoptaksi-admin-v1';
// Üretimde varsayılan/fabrika parolası yoktur; testlerde yalnız ADMIN_FACTORY_TEST kullanılabilir.
const ADMIN_ORIGINS = [
  'https://herotaksi.com.tr',
  'https://www.herotaksi.com.tr',
  'https://app.herotaksi.com.tr',
];

function corsHeaders(origin) {
  const allow = ADMIN_ORIGINS.indexOf(origin) >= 0 ? origin : ADMIN_ORIGINS[0];
  return {
    'access-control-allow-origin': allow,
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'content-type,x-admin-token,x-driver-token,x-passenger-token',
    'access-control-max-age': '600',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'x-frame-options': 'DENY',
    'strict-transport-security': 'max-age=31536000',
    'vary': 'Origin'
  };
}

function jsonC(obj, status, origin) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: Object.assign({}, JSON_HEADERS, corsHeaders(origin))
  });
}

async function sha256hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

function b64url(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function adminHash(env) {
  const row = await env.DB.prepare('SELECT hash FROM admin WHERE id = 1').first();
  if (row && row.hash) return row.hash;
  // İlk kurulum: şifre ortam değişkeniyle (ADMIN_PASSWORD) verildiyse o geçerli; panelden değiştirilince veritabanındaki kullanılır
  if (env.ADMIN_PASSWORD) return sha256hex(ADMIN_SALT + ':' + String(env.ADMIN_PASSWORD));
  return factoryHash(env);
}

// Test-only: üretimde ADMIN_FACTORY_TEST tanımlanmaz; boş kurulum parola kabul etmez.
async function factoryHash(env) {
  return env.ADMIN_FACTORY_TEST ? sha256hex(ADMIN_SALT + ':' + String(env.ADMIN_FACTORY_TEST)) : '';
}

function sameStr(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

async function saveAdminPassword(env, pw) {
  await env.DB.prepare(
    `INSERT INTO admin (id, hash, updated) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET hash = excluded.hash, updated = excluded.updated`
  ).bind(await hashPassword(pw), Date.now()).run();
}

// Yönetici şifresini doğrular. Dönüş: 'ok' | 'default' (fabrika şifresi: önce değiştirilmeli) | ''
// Eski SHA-256 özetleri doğru girişte PBKDF2'ye çevrilir.
async function adminVerify(env, pw) {
  pw = String(pw == null ? '' : pw).slice(0, 200);
  if (!pw) return '';
  const row = await env.DB.prepare('SELECT hash FROM admin WHERE id = 1').first();
  const stored = row && row.hash;
  if (stored && stored.startsWith('pbkdf2$')) return (await verifyPassword(pw, stored)) ? 'ok' : '';
  const legacy = await sha256hex(ADMIN_SALT + ':' + pw);
  if (stored) {
    if (!sameStr(legacy, stored)) return '';
    await saveAdminPassword(env, pw);
    return 'ok';
  }
  if (env.ADMIN_PASSWORD) {
    if (!sameStr(pw, String(env.ADMIN_PASSWORD))) return '';
    await saveAdminPassword(env, pw);
    return 'ok';
  }
  return sameStr(legacy, await factoryHash(env)) ? 'default' : '';
}

async function hmacKey(env) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode('sig:' + (await adminHash(env))),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

// scope 'admin': tam yetki · 'setup': yalnızca şifre belirleme (fabrika şifresiyle girişte, 15 dk)
// "Bu cihazda oturumu açık tut": 7 gün; panel açıldıkça yenilenir. Şifre değişince tüm oturumlar düşer (anahtar şifreden türer).
const ADMIN_TTL = 12 * 3600 * 1000, ADMIN_TTL_REMEMBER = 7 * 86400000;
async function makeToken(env, scope, remember) {
  scope = scope === 'setup' ? 'setup' : 'admin';
  const exp = Date.now() + (scope === 'setup' ? 15 * 60 * 1000 : remember ? ADMIN_TTL_REMEMBER : ADMIN_TTL);
  const key = await hmacKey(env);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(scope + '|' + exp));
  return (scope === 'setup' ? 's' : '') + exp + '.' + b64url(sig);
}

async function checkToken(env, token, allowSetup) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return false;
  let scope = 'admin', e = parts[0];
  if (e[0] === 's') { if (!allowSetup) return false; scope = 'setup'; e = e.slice(1); }
  const exp = Number(e);
  if (!/^\d+$/.test(e) || exp < Date.now()) return false;
  const key = await hmacKey(env);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(scope + '|' + exp));
  return sameStr(b64url(sig), parts[1]);
}

// ---- hız sınırı ve hatalı giriş sayacı: D1'de tutulur (Worker örnekleri arasında ortak) ----
const FAIL_WINDOW = 10 * 60 * 1000, FAIL_MAX = 8;
async function bump(env, k, windowMs) {
  const now = Date.now();
  const r = await env.DB.prepare(
    `INSERT INTO rate_hits (k, n, at) VALUES (?, 1, ?)
     ON CONFLICT(k) DO UPDATE SET
       n = CASE WHEN rate_hits.at < ? THEN 1 ELSE rate_hits.n + 1 END,
       at = CASE WHEN rate_hits.at < ? THEN excluded.at ELSE rate_hits.at END
     RETURNING n`
  ).bind(k, now, now - windowMs, now - windowMs).first();
  if (Math.random() < 0.02) await env.DB.prepare('DELETE FROM rate_hits WHERE at < ?').bind(now - 86400000).run();
  return (r && r.n) || 1;
}
// max: IP için 8; hesap (e-posta) için 20 — başkasının hesabını kilitlemeyi zorlaştırmak için daha yüksek
async function tooManyFails(env, key, max) {
  const r = await env.DB.prepare('SELECT n FROM rate_hits WHERE k = ? AND at >= ?').bind('f:' + key, Date.now() - FAIL_WINDOW).first();
  return !!(r && r.n >= (max || FAIL_MAX));
}
async function noteFail(env, key) { await bump(env, 'f:' + key, FAIL_WINDOW); }
async function clearFails(env, key) { await env.DB.prepare('DELETE FROM rate_hits WHERE k = ?').bind('f:' + key).run(); }


// ---- "Yakında" dönemi: uygulama ekranları tarayıcıdan açılmaz (WEB_GATE=1, yalnızca app.toml) ----
// Android/iOS uygulamaları (kullanıcı aracısında HeroTaksi) ve kapı şifresiyle giriş yapmış tarayıcı (ht_gate çerezi,
// herotaksi.com.tr/_giris ile alınır; imza Cloudflare Worker Secret GATE_HASH'ten) etkilenmez. Yasal sayfalar, şifre yenileme,
// hesap silme, API ve APK indirmeleri her zaman açıktır.
const WEB_GATE_PAGES = ['/', '/index.html', '/sofor', '/sofor.html', '/surucu', '/surucu.html', '/kampanyalar', '/kampanyalar.html'];
// iPhone kurulumu (Safari › Ana Ekrana Ekle): indirme sayfasındaki bağlantı ?kur=1 ile gelir ve ht_app çerezini bırakır;
// ana ekrandaki simge de manifestteki start_url (?kur=1) ile açılır.
async function webGateBlocks(request, env, path) {
  if (request.method !== 'GET' || !WEB_GATE_PAGES.includes(path)) return false;
  if (/HeroTaksi|HopTaksi/i.test(request.headers.get('user-agent') || '')) return false;
  if (new URL(request.url).searchParams.get('kur') === '1') return false;
  if (/(?:^|;\s*)ht_app=1(?:;|$)/.test(request.headers.get('cookie') || '')) return false;
  if (!env.GATE_HASH) return true;
  const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)ht_gate=(\d+)\.([A-Za-z0-9_-]+)/);
  if (!m || Number(m[1]) < Date.now()) return true;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('gate:' + env.GATE_HASH), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('gate|' + m[1]));
  return !sameStr(b64url(sig), m[2]);
}

// ---- sürücü hesapları: şifre, oturum ----
// Yeni şifreler için PBKDF2 iterasyonu. Eski kayıtlar kendi iterasyon değerini taşır
// (pbkdf2$iter$salt$hash), bu yüzden mevcut kullanıcıların şifreleri bozulmaz.
const PBKDF2_ITER = 100000;
function hex(buf) { return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join(''); }
function randHex(n) { const a = new Uint8Array(n); crypto.getRandomValues(a); return hex(a); }
async function pbkdf2(pw, saltHex, iter) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(pw)), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g).map(h => parseInt(h, 16)));
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}
async function hashPassword(pw) {
  const salt = randHex(16);
  return 'pbkdf2$' + PBKDF2_ITER + '$' + salt + '$' + (await pbkdf2(pw, salt, PBKDF2_ITER));
}
async function verifyPassword(pw, stored) {
  const p = String(stored || '').split('$');
  if (p.length !== 4 || p[0] !== 'pbkdf2') return false;
  return (await pbkdf2(pw, p[2], Number(p[1]))) === p[3];
}
// Doğru şifreyle girişte eski (düşük iterasyonlu) hash sessizce güçlendirilir.
// Hata olursa giriş akışı bozulmaz.
async function upgradeHash(env, table, id, pw, stored) {
  try {
    const it = Number(String(stored || '').split('$')[1]);
    if (!(it > 0) || it >= PBKDF2_ITER) return;
    await env.DB.prepare('UPDATE ' + table + ' SET pw = ? WHERE id = ?').bind(await hashPassword(pw), id).run();
  } catch (e) { /* yoksay */ }
}
function normEmail(v) { return String(v == null ? '' : v).trim().toLowerCase().slice(0, 120); }
function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); }

let secretCache = null;
async function tokenSecret(env) {
  if (secretCache) return secretCache;
  let row = null;
  try { row = await env.DB.prepare('SELECT token_secret FROM settings WHERE id = 1').first(); } catch (e) { row = null; }
  if (row && row.token_secret) return (secretCache = row.token_secret);
  const s = randHex(32);
  await env.DB.prepare(
    `INSERT INTO settings (id, token_secret, updated) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET token_secret = COALESCE(settings.token_secret, excluded.token_secret)`
  ).bind(s, Date.now()).run();
  row = await env.DB.prepare('SELECT token_secret FROM settings WHERE id = 1').first();
  return (secretCache = row.token_secret);
}
async function signDrv(env, msg) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('drv:' + (await tokenSecret(env))),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg)));
}
// Anahtar, hesabın tok_ver değerine bağlıdır: şifre sıfırlanınca tok_ver artar ve eski oturumlar düşer.
// tok_ver = 0 iken eski biçim (sürüm eki olmadan) imzalanır; böylece mevcut oturumlar bozulmaz.
function verMsg(base, ver) { return num(ver) > 0 ? base + '|v' + num(ver) : base; }
async function makeDriverToken(env, driverId, ver) {
  const exp = Date.now() + 60 * 24 * 3600 * 1000;
  return 'd.' + driverId + '.' + exp + '.' + (await signDrv(env, verMsg('driver|' + driverId + '|' + exp, ver)));
}
// Geçerli anahtar → etkin sürücü kaydı; değilse null
// Selfie onayı 7 gün geçerlidir; bu sürede sürücüden yeniden selfie istenmez.
// Sistem 12 saatte bir arka planda onayı yeniden denetler (sürücü aktif mi, onay geri alınmış mı,
// profil fotoğrafı onaydan sonra değişmiş mi) ve geçerliyse kendiliğinden yeniler.
const IDENT_VALID_MS = 7 * 86400000, IDENT_RENEW_MS = 12 * 3600000;
async function validIdentity(env, d, now) {
  const c = await env.DB.prepare("SELECT id,status,created,reviewed_at,review_note,auto,renewed_at FROM driver_identity_checks WHERE driver_id=? AND status IN ('approved','consumed') AND reviewed_at>=? ORDER BY reviewed_at DESC LIMIT 1")
    .bind(d.id, now - IDENT_VALID_MS).first();
  if (!c || !c.reviewed_at) return null;
  // Otomatik onay eski profil fotoğrafına göre verildiyse ve fotoğraf sonradan değiştiyse onay düşer.
  if (c.auto && num(d.photo_at) > num(c.reviewed_at)) return null;
  const last = Math.max(num(c.renewed_at), num(c.reviewed_at));
  let renewed = last;
  if (now - last >= IDENT_RENEW_MS) {
    renewed = now;
    try { await env.DB.prepare('UPDATE driver_identity_checks SET renewed_at=? WHERE id=?').bind(now, c.id).run(); } catch (e) { renewed = last; }
  }
  return Object.assign({}, c, { valid_until: num(c.reviewed_at) + IDENT_VALID_MS, renewed_at: renewed, next_renew_at: renewed + IDENT_RENEW_MS });
}
async function checkDriver(env, token) {
  const p = String(token || '').split('.');
  if (p.length !== 4 || p[0] !== 'd') return null;
  const exp = Number(p[2]);
  if (!Number.isFinite(exp) || exp < Date.now()) return null;
  const d = await env.DB.prepare('SELECT * FROM drivers WHERE id = ?').bind(p[1]).first();
  if (!d || (await signDrv(env, verMsg('driver|' + p[1] + '|' + exp, d.tok_ver))) !== p[3]) return null;
  return d.status === 'active' ? d : null;
}
// ---- yolcu oturumu (90 gün) ----
async function makePassengerToken(env, id, ver) {
  const exp = Date.now() + 90 * 24 * 3600 * 1000;
  return 'p.' + id + '.' + exp + '.' + (await signDrv(env, verMsg('passenger|' + id + '|' + exp, ver)));
}
// İmzası geçerli anahtarın yolcusu (durumu ne olursa olsun); geçersizse null
async function passengerOfToken(env, token) {
  const p = String(token || '').split('.');
  if (p.length !== 4 || p[0] !== 'p') return null;
  const exp = Number(p[2]);
  if (!Number.isFinite(exp) || exp < Date.now()) return null;
  const u = await env.DB.prepare('SELECT * FROM passengers WHERE id = ?').bind(p[1]).first();
  if (!u || (await signDrv(env, verMsg('passenger|' + p[1] + '|' + exp, u.tok_ver))) !== p[3]) return null;
  return u.status === 'deleted' ? null : u;
}
async function checkPassenger(env, token) {
  const u = await passengerOfToken(env, token);
  return u && u.status === 'active' ? u : null;
}
// Yolcu hesap durumları: aktif · pasif (geçici olarak kapalı) · engelli (kalıcı)
const PAX_STATUS = ['active', 'passive', 'blocked'];
function inactiveMessage(u) {
  const why = u && u.status_reason ? ' Gerekçe: ' + u.status_reason + '.' : '';
  return u && u.status === 'blocked'
    ? 'Hesabın engellendi.' + why + ' İtiraz için destek@herotaksi.com.tr adresine yaz.'
    : 'Hesabın geçici olarak pasif.' + why + ' Destekle iletişime geç: destek@herotaksi.com.tr';
}
// Giriş gerektiren yolcu ucu: aktif yolcuyu ya da hazır hata yanıtını döner.
// Pasif / engelli hesap 403 + blocked:true alır; uygulama oturumu kapatıp gerekçeyi gösterir.
async function paxGate(env, request, body, msg401) {
  const tok = passengerTokenOf(request, body);
  const u = await passengerOfToken(env, tok);
  if (u && u.status === 'active') return { u };
  if (u) return { res: json({ ok: false, blocked: true, account: u.status, error: inactiveMessage(u) }, 403) };
  return { res: json({ ok: false, error: msg401 || 'Giriş yapman gerekiyor', login: true }, 401) };
}
// Yolculuk işlemlerinde sahiplik denetimi: üyeli bir çağrıda yalnız çağrı sahibi işlem yapabilir.
// passenger_id boş olan eski/üyeliksiz kayıtlarda davranış değişmez (çalışan akış bozulmasın).
// Yetkisiz denemeler sunucu kaydına (console) yazılır.
async function rideOwnerGate(env, request, body, row, what) {
  if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);
  const u = await checkPassenger(env, passengerTokenOf(request, body));
  // Sahibi doğrulanamayan eski/üyeliksiz yolculuklara ID tahminiyle işlem yapılamaz.
  if (u && row.passenger_id && u.id === row.passenger_id) return null;
  const msg = !row.passenger_id
    ? 'Bu eski yolculuk bir yolcu hesabına bağlı değil; işlem yapılamaz'
    : u ? 'Bu çağrı senin hesabına ait değil' : 'Bu çağrı için giriş yapmalısın';
  try { console.warn('yetkisiz yolculuk işlemi:', what); } catch (e) {}
  return json({ ok: false, error: msg, login: !u }, u ? 403 : 401);
}
function passengerTokenOf(request, body) {
  return request.headers.get('x-passenger-token') || (body && body.passenger_token) || '';
}
function publicPassenger(u) {
  // identity_enc / identity_iv asla istemciye dönmez; yalnızca maskeli değer ve kayıt durumu döner.
  return { id: u.id, name: u.name, email: u.email, phone: u.phone, phone_verified: !!u.phone_verified, created: u.created,
    identity: u.identity_mask || '', identity_saved: !!u.identity_saved_at };
}
// Türkiye cep numarası → 05XXXXXXXXX; geçersizse ''
function normPhone(v) {
  let d = String(v == null ? '' : v).replace(/\D/g, '');
  if (d.startsWith('90') && d.length === 12) d = '0' + d.slice(2);
  if (d.length === 10 && d[0] === '5') d = '0' + d;
  return /^05\d{9}$/.test(d) ? d : '';
}

// ---- e-posta gönderimi ----
// 1) SMTP (önerilen): yönetim panelinden girilen posta kutusu, örn. Natro Kurumsal E-posta (noreply@herotaksi.com.tr).
//    Cloudflare Worker TCP soketiyle (cloudflare:sockets) 465/SSL ya da 587/STARTTLS üzerinden gönderir.
// 2) Resend: RESEND_API_KEY gizli değişkeni (MAIL_FROM isteğe bağlı).
// Hiçbiri yoksa e-posta gönderilmez; uçlar yine aynı yanıtı verir (hesabın var olup olmadığı belli olmasın diye).
let mailCache = { v: null, at: 0 };
async function mailCfg(env) {
  if (mailCache.v && Date.now() - mailCache.at < 5000) return mailCache.v;
  let row = null;
  try { row = await env.DB.prepare('SELECT * FROM mail_config WHERE id = 1').first(); } catch (e) { row = null; }
  const v = row && row.host && row.user && row.pass
    ? { host: row.host, port: num(row.port, 465), user: row.user, pass: row.pass, from_name: row.from_name || 'HeroTaksi', from: row.from_addr || row.user }
    : null;
  mailCache = { v, at: Date.now() };
  return v;
}
function mailReady(env) { return !!((mailCache.v) || env.RESEND_API_KEY || typeof env.MAIL_HOOK === 'function'); }
function b64utf8(s) { const b = new TextEncoder().encode(String(s)); let r = ''; for (let i = 0; i < b.length; i += 0x8000) r += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(r); }
function mimeWord(s) { return /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + b64utf8(s) + '?='; }
function wrap76(s) { return s.replace(/.{1,76}/g, '$&\r\n'); }
function buildMime(m) {
  const bnd = 'ht' + randHex(12);
  const from = mimeWord(m.fromName) + ' <' + m.from + '>';
  const head = [
    'From: ' + from, 'To: <' + m.to + '>', 'Subject: ' + mimeWord(m.subject), 'Date: ' + new Date().toUTCString().replace('GMT', '+0000'),
    'Message-ID: <' + randHex(16) + '@' + (m.from.split('@')[1] || 'herotaksi.com.tr') + '>', 'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + bnd + '"'
  ].join('\r\n');
  const part = (type, body) => '--' + bnd + '\r\nContent-Type: ' + type + '; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + wrap76(b64utf8(body || ''));
  return head + '\r\n\r\n' + part('text/plain', m.text) + part('text/html', m.html || '<pre>' + (m.text || '') + '</pre>') + '--' + bnd + '--\r\n';
}
// Asgari SMTP istemcisi: EHLO → (STARTTLS) → AUTH LOGIN → MAIL FROM → RCPT TO → DATA → QUIT
async function smtpSend(env, c, m) {
  if (typeof env.SMTP_HOOK === 'function') return env.SMTP_HOOK(c, m);
  let connect = env.SOCKET_CONNECT;   // testlerde yerel soket taklidi
  if (!connect) {
    try { ({ connect } = await import('cloudflare:sockets')); } catch (e) { throw new Error('Bu sunucuda SMTP bağlantısı desteklenmiyor'); }
  }
  const ssl = Number(c.port) === 465;
  let sock = connect({ hostname: c.host, port: Number(c.port) }, { secureTransport: ssl ? 'on' : 'starttls', allowHalfOpen: false });
  const enc = new TextEncoder(), dec = new TextDecoder();
  let reader = sock.readable.getReader(), writer = sock.writable.getWriter(), buf = '';
  const deadline = Date.now() + 20000;
  const read = async () => {   // tek ya da çok satırlı yanıtın tamamını oku: "250-..." … "250 ..."
    for (;;) {
      const lines = buf.split('\r\n');
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i])) { const out = lines.slice(0, i + 1); buf = lines.slice(i + 1).join('\r\n'); return { code: Number(lines[i].slice(0, 3)), text: out.join(' ') }; }
      }
      if (Date.now() > deadline) throw new Error('SMTP sunucusu yanıt vermedi');
      const { value, done } = await reader.read();
      if (done) throw new Error('SMTP bağlantısı kapandı');
      buf += dec.decode(value, { stream: true });
    }
  };
  const cmd = async (line, ok, what) => {
    if (line != null) await writer.write(enc.encode(line + '\r\n'));
    const r = await read();
    if (!ok.includes(r.code)) throw new Error((what || 'SMTP') + ': ' + r.text.slice(0, 160));
    return r;
  };
  try {
    await cmd(null, [220], 'Bağlantı');
    const ehlo = await cmd('EHLO herotaksi.com.tr', [250], 'EHLO');
    if (!ssl) {
      if (!/STARTTLS/i.test(ehlo.text)) throw new Error('Sunucu STARTTLS desteklemiyor; 465 portunu dene');
      await cmd('STARTTLS', [220], 'STARTTLS');
      reader.releaseLock(); writer.releaseLock();
      sock = sock.startTls();
      reader = sock.readable.getReader(); writer = sock.writable.getWriter(); buf = '';
      await cmd('EHLO herotaksi.com.tr', [250], 'EHLO');
    }
    await cmd('AUTH LOGIN', [334], 'Giriş');
    await cmd(b64utf8(c.user), [334], 'Giriş');
    await cmd(b64utf8(c.pass), [235], 'Kullanıcı adı ya da şifre');
    await cmd('MAIL FROM:<' + c.from + '>', [250], 'Gönderen');
    await cmd('RCPT TO:<' + m.to + '>', [250, 251], 'Alıcı');
    await cmd('DATA', [354], 'DATA');
    const data = buildMime({ ...m, from: c.from, fromName: c.from_name }).replace(/\r\n\./g, '\r\n..');
    await cmd(data + '\r\n.', [250], 'Gönderim');
    try { await writer.write(enc.encode('QUIT\r\n')); } catch (e) { /* önemsiz */ }
    return true;
  } finally {
    try { await sock.close(); } catch (e) { /* önemsiz */ }
  }
}
async function sendMail(env, to, subject, text, html) {
  const c = await mailCfg(env);
  if (c) {
    try { return await smtpSend(env, c, { to, subject, text, html }); }
    catch (e) { console.warn('E-posta gönderilemedi (SMTP)'); return false; }
  }
  if (typeof env.MAIL_HOOK === 'function') {
    await env.MAIL_HOOK({ from: env.MAIL_FROM || 'HeroTaksi <noreply@herotaksi.com.tr>', to: [to], subject, text, html });
    return true;
  }
  if (!env.RESEND_API_KEY) { console.warn('E-posta gönderilmedi: sağlayıcı yapılandırılmamış'); return false; }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'authorization': 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM || 'HeroTaksi <noreply@herotaksi.com.tr>', to: [to], subject, text, html })
  });
  if (!r.ok) console.warn('E-posta gönderilemedi: HTTP ' + r.status);
  return r.ok;
}
const MAIL_LOGO = '<p style="margin:0 0 18px"><img src="https://app.herotaksi.com.tr/brand/herotaksi-logo.png" width="240" height="58" alt="Herotaksi" style="display:block"></p>';
function appUrl(env) { return String(env.APP_URL || 'https://app.herotaksi.com.tr').replace(/\/+$/, ''); }
const RESET_MIN = 30;
const KIND_LABEL = { p: 'HeroTaksi', d: 'HeroTaksi Sürücü', a: 'HeroTaksi Yönetim Paneli' };
function resetMail(kind, name, link) {
  const hi = name ? 'Merhaba ' + name + ',' : 'Merhaba,';
  const text = hi + '\n\n' + KIND_LABEL[kind] + ' hesabın için şifre yenileme isteği aldık. Yeni şifreni belirlemek için ' +
    RESET_MIN + ' dakika içinde şu bağlantıyı aç:\n\n' + link + '\n\nBu isteği sen yapmadıysan bu e-postayı yok say; şifren değişmez.\n\nHeroTaksi';
  const e = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#0b0f14">' +
    '' + MAIL_LOGO + '' +
    '<p>' + e(hi) + '</p><p>' + e(KIND_LABEL[kind]) + ' hesabın için şifre yenileme isteği aldık. Bağlantı ' + RESET_MIN + ' dakika geçerli ve tek kullanımlık.</p>' +
    '<p style="margin:24px 0"><a href="' + e(link) + '" style="background:#FFD21F;color:#0b0f14;padding:13px 22px;border-radius:12px;text-decoration:none;font-weight:800">Yeni şifre belirle</a></p>' +
    '<p style="color:#667;font-size:13px">Bu isteği sen yapmadıysan bu e-postayı yok say; şifren değişmez.</p></div>';
  return { subject: 'Şifre yenileme · ' + KIND_LABEL[kind], text, html };
}
// Basit hız sınırı: pencere içinde en fazla `max` istek (D1'de, tüm Worker örnekleri için ortak)
async function limited(env, key, max, windowMs) {
  return (await bump(env, 'l:' + key, windowMs)) > max;
}

// ---- SMS (Netgsm) · şimdilik KAPALI ----
// Açmak için: NETGSM_USER, NETGSM_PASS, NETGSM_HEADER gizli değişkenleri eklenir, sonra yönetim panelinden "SMS ile giriş" açılır.
// Sağlayıcı tanımlı değilse panelden açılamaz; uçlar "şu an kapalı" yanıtı verir ve hiçbir SMS gönderilmez (ücret çıkmaz).
function smsConfigured(env) {
  return !!(typeof env.SMS_HOOK === 'function' || (env.NETGSM_USER && env.NETGSM_PASS && env.NETGSM_HEADER));
}
async function smsEnabled(env) {
  if (!smsConfigured(env)) return false;
  let row = null;
  try { row = await env.DB.prepare('SELECT sms_enabled FROM settings WHERE id = 1').first(); } catch (e) { row = null; }
  return !!(row && row.sms_enabled);
}
async function sendSms(env, phone, text) {
  if (typeof env.SMS_HOOK === 'function') { await env.SMS_HOOK({ phone, text }); return true; }
  // Netgsm XML/GET API — etkinleştirmeden önce Netgsm hesabındaki güncel API belgesiyle doğrulanmalı
  const q = new URLSearchParams({ usercode: env.NETGSM_USER, password: env.NETGSM_PASS, gsmno: phone.replace(/^0/, ''),
    message: text, msgheader: env.NETGSM_HEADER, dil: 'TR' });
  const r = await fetch('https://api.netgsm.com.tr/sms/send/get?' + q.toString());
  const t = (await r.text()).trim();
  return r.ok && /^(00|01|02)\b/.test(t);
}
// ---- kartla ödeme: Sipay ödeme sayfası (/ccpayment/purchase/link, 3D Secure) ----
// Kart bilgisi HeroTaksi'ye hiç gelmez: yolcu Sipay'in ödeme sayfasında kartını girer. Sipay yolcuyu
// /api/pay/sipay/return adresine döndürür; sunucu sonucu Sipay'den (checkstatus) sorgulayıp tutar eşleşirse onaylar.
// Gerekli gizli değişkenler: SIPAY_APP_ID, SIPAY_APP_SECRET, SIPAY_MERCHANT_KEY.
// SIPAY_BASE_URL: test için https://provisioning.sipay.com.tr (varsayılan), canlı için https://app.sipay.com.tr
const PAYMENTS = ['nakit', 'kart', 'bakiye'];
const PAY_NAMES = { nakit: 'Nakit', kart: 'Kredi kartı', bakiye: 'Hero Cüzdan' };
// Ödeme kilidi: açıkken ödeme yöntemi sürücü çağrıyı kabul edene kadar değiştirilebilir, kabulden sonra kilitlenir.
// 2026-12-13: yönetici kararıyla şimdilik KAPALI; yolcu yöntemi yolculuk sırasında ve sonunda değiştirebilir.
// Yeniden açmak için PAY_LOCK = true yap (yolcu uygulamasında index.html PAY_LOCK de true olmalı).
const PAY_LOCK = false;
function payLocked(r) { return PAY_LOCK && !(r.status === 'searching' || (r.status === 'scheduled' && !r.driver_id)); }
// Kilitli yöntemden yalnız şu durumda çıkılabilir: seçilen yöntemle ödeme denendi ve başarısız oldu / yöntem kapalı
// (sürücü parasız kalmasın) ya da cüzdandan karta geçiliyor (iki yöntemi de HeroTaksi tahsil eder; kayıp yok).
function payAllowed(r, payment) {
  if (!PAY_LOCK) return true;
  if (!r.pay_pref || payment === r.pay_pref) return true;
  if (r.pay_status === 'failed') return true;
  if (r.pay_pref === 'bakiye' && payment === 'kart') return true;
  return false;
}
const PROMO_PCT = 20, PROMO_MAX = 100; // ilk yolculuk kampanyası (yalnız kartla ödemede, farkı HeroTaksi karşılar)
function sipayReady(env) { return !!(typeof env.SIPAY_HOOK === 'function' || (env.SIPAY_APP_ID && env.SIPAY_APP_SECRET && env.SIPAY_MERCHANT_KEY)); }
function sipayBase(env) { return String(env.SIPAY_BASE_URL || 'https://provisioning.sipay.com.tr').replace(/\/+$/, ''); }
function sipayLive(env) { return /\/\/app\.sipay\.com\.tr/.test(sipayBase(env)); }
async function hexDigest(alg, str) { return hex(await crypto.subtle.digest(alg, new TextEncoder().encode(str))); }
function b64(bytes) { let x = ''; const a = new Uint8Array(bytes); for (let i = 0; i < a.length; i++) x += String.fromCharCode(a[i]); return btoa(x); }
// Sipay hash_key: AES-256-CBC( "p1|p2|…" ), anahtar = sha256(sha1(app_secret) + salt) ilk 32 karakteri, iv = 16 karakter;
// çıktı "iv:salt:base64" ve "/" yerine "__" (Sipay belgesindeki örnekle aynı)
async function sipayHash(appSecret, parts) {
  const iv = (await hexDigest('SHA-1', randHex(16))).slice(0, 16);
  const salt = (await hexDigest('SHA-1', randHex(16))).slice(0, 4);
  const keyStr = (await hexDigest('SHA-256', (await hexDigest('SHA-1', appSecret)) + salt)).slice(0, 32);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(keyStr), { name: 'AES-CBC' }, false, ['encrypt']);
  const enc = await crypto.subtle.encrypt({ name: 'AES-CBC', iv: new TextEncoder().encode(iv) }, key, new TextEncoder().encode(parts.join('|')));
  return (iv + ':' + salt + ':' + b64(enc)).replace(/\//g, '__');
}
// Dönüşteki hash_key'i çözer → "durum|tutar|invoice_id|order_id|para birimi"; çözülemezse null
async function sipayUnhash(appSecret, hashKey) {
  try {
    const parts = String(hashKey || '').replace(/__/g, '/').split(':');
    if (parts.length < 3) return null;
    const [iv, salt, msg] = parts;
    const keyStr = (await hexDigest('SHA-256', (await hexDigest('SHA-1', appSecret)) + salt)).slice(0, 32);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(keyStr), { name: 'AES-CBC' }, false, ['decrypt']);
    const bin = atob(msg), arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const out = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: new TextEncoder().encode(iv) }, key, arr);
    return new TextDecoder().decode(out).split('|');
  } catch (e) { return null; }
}
let sipayTok = { v: '', at: 0 };
async function sipay(env, uri, body) {
  if (typeof env.SIPAY_HOOK === 'function') return env.SIPAY_HOOK(uri, body);
  if (!sipayTok.v || Date.now() - sipayTok.at > 100 * 60000) { // jeton 2 saat geçerli; 100 dakikada yenilenir
    const t = await fetch(sipayBase(env) + '/ccpayment/api/token', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ app_id: env.SIPAY_APP_ID, app_secret: env.SIPAY_APP_SECRET })
    }).then(r => r.json()).catch(() => ({}));
    if (!t || !t.data || !t.data.token) return { status: false, status_code: t && t.status_code, success_message: (t && t.status_description) || 'Sipay oturumu açılamadı' };
    sipayTok = { v: t.data.token, at: Date.now() };
  }
  const r = await fetch(sipayBase(env) + uri, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', authorization: 'Bearer ' + sipayTok.v },
    body: JSON.stringify(body)
  });
  if (r.status === 401) sipayTok = { v: '', at: 0 };
  return r.json().catch(() => ({ status: false, success_message: 'Ödeme sağlayıcısının yanıtı okunamadı (' + r.status + ')' }));
}
// ---- kartla ödeme: iyzico Ödeme Formu (Checkout Form, 3D Secure) ----
// Anahtarlar yönetim panelinden girilir (pay_config tablosu); girilmemişse IYZICO_API_KEY / IYZICO_SECRET_KEY
// gizli değişkenleri kullanılır. Kart bilgisi HeroTaksi'ye hiç gelmez: yolcu iyzico'nun ödeme sayfasında kartını girer,
// iyzico sonucu /api/pay/iyzico/callback adresine "token" olarak döndürür, sunucu sonucu iyzico'dan sorgulayıp doğrular.
const IYZICO_SANDBOX = 'https://sandbox-api.iyzipay.com', IYZICO_LIVE = 'https://api.iyzipay.com';
let payCache = { v: null, at: 0 };
async function payCfg(env) {
  if (payCache.v && Date.now() - payCache.at < 5000) return payCache.v;
  let row = null;
  try { row = await env.DB.prepare('SELECT * FROM pay_config WHERE id = 1').first(); } catch (e) { row = null; }
  const fromDb = !!(row && row.iyzico_key && row.iyzico_secret);
  const key = fromDb ? row.iyzico_key : String(env.IYZICO_API_KEY || '');
  const secret = fromDb ? row.iyzico_secret : String(env.IYZICO_SECRET_KEY || '');
  const base = fromDb ? (row.iyzico_live ? IYZICO_LIVE : IYZICO_SANDBOX)
    : String(env.IYZICO_BASE_URL || IYZICO_SANDBOX).replace(/\/+$/, '');
  const iyz = { key, secret, base, live: base === IYZICO_LIVE, fromDb, fromEnv: !fromDb && !!(key && secret),
    ready: typeof env.IYZICO_HOOK === 'function' || !!(key && secret) };
  const sip = { ready: sipayReady(env), live: sipayLive(env) };
  const want = (row && row.provider) || '';
  // Seçilen sağlayıcı hazırsa o; seçilmemişse önce iyzico, sonra Sipay
  let provider = '';
  if (want === 'iyzico' && iyz.ready) provider = 'iyzico';
  else if (want === 'sipay' && sip.ready) provider = 'sipay';
  else if (want !== 'kapali') provider = iyz.ready ? 'iyzico' : sip.ready ? 'sipay' : '';
  const v = { provider, want, iyzico: iyz, sipay: sip };
  payCache = { v, at: Date.now() };
  return v;
}
async function cardReady(env) { return !!(await payCfg(env)).provider; }
async function cardStatus(env) {
  const c = await payCfg(env);
  return { ready: !!c.provider, provider: c.provider, live: c.provider === 'iyzico' ? c.iyzico.live : c.provider === 'sipay' ? c.sipay.live : false };
}
async function iyzicoCall(env, iyz, uri, body, httpMethod) {
  if (typeof env.IYZICO_HOOK === 'function') return env.IYZICO_HOOK(uri, body, { key: iyz.key, secret: iyz.secret, method: httpMethod || 'POST' });
  const raw = JSON.stringify(body);
  const rnd = String(Date.now()) + randHex(4);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(iyz.secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rnd + uri + raw)));
  const auth = btoa('apiKey:' + iyz.key + '&randomKey:' + rnd + '&signature:' + sig);
  const r = await fetch(iyz.base + uri, {
    method: httpMethod || 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', authorization: 'IYZWSv2 ' + auth, 'x-iyzi-rnd': rnd },
    body: raw
  });
  return r.json().catch(() => ({ status: 'failure', errorMessage: 'Ödeme sağlayıcısının yanıtı okunamadı (' + r.status + ')' }));
}
// iyzico'nun dönüşü: sonucu iyzico'dan sorgula, tutar ve sepet eşleşirse yolculuğu ödendi say, uygulamaya yönlendir
// Kartla tamamlanan yolculukta ödeme, kampanya hakkı ve önceki iptal borçlarını
// tek transaction içinde kesinleştir. Böylece callback tekrarlandığında hak/borç iki kez işlenmez.
async function finalizeRideCardPayment(env, row, provider, payId, now) {
  const statements = [
    env.DB.prepare("UPDATE rides SET paid = 1, pay_status = 'success', pay_id = ?, pay_at = ?, pay_error = '', updated = ? WHERE id = ? AND paid = 0")
      .bind(payId || '', now, now, row.id)
  ];
  if (row.perk_id) {
    // changes() yalnızca hemen önceki yolculuk ödeme UPDATE'i yeni satır değiştirdiyse 1 olur.
    statements.push(env.DB.prepare("UPDATE pax_perks SET rides_left = rides_left - 1, updated = ? WHERE id = ? AND rides_left > 0 AND changes() > 0")
      .bind(now, row.perk_id));
  }
  for (const chargeId of parseIds(row.debt_ids)) {
    statements.push(env.DB.prepare("UPDATE pax_charges SET status = 'odendi', method = 'sonraki_kart', provider = ?, pay_id = ?, collector_driver_id = '', collect_ride_id = ?, error = '', paid_at = ?, updated = ? WHERE id = ? AND status = 'acik' AND EXISTS (SELECT 1 FROM rides WHERE id = ? AND paid = 1 AND pay_id = ?)")
      .bind(provider, payId || '', row.id, now, now, chargeId, row.id, payId || ''));
  }
  const results = await env.DB.batch(statements);
  return !!(results[0] && results[0].meta && results[0].meta.changes);
}

async function iyzicoCallback(request, env, url, ctx) {
  let token = url.searchParams.get('token') || '';
  if (request.method === 'POST') {
    try {
      const ct = request.headers.get('content-type') || '';
      if (/json/.test(ct)) token = (await request.json()).token || token;
      else token = String((await request.formData()).get('token') || token);
    } catch (e) { /* boş */ }
  }
  token = String(token).trim().slice(0, 200);
  const back = (ok, id, msg) => Response.redirect(appUrl(env) + '/?odeme=' + (ok ? 'ok' : 'hata') + (id ? '&ride=' + encodeURIComponent(id) : '') +
    (msg ? '&m=' + encodeURIComponent(String(msg).slice(0, 160)) : ''), 303);
  if (!token) return back(false, '', 'Ödeme sonucu alınamadı');
  const row = await env.DB.prepare("SELECT * FROM rides WHERE pay_ref = ? AND payment = 'kart' AND pay_provider = 'iyzico'").bind(token).first();
  if (!row) {
    // yolcunun cari hesabındaki borcu Ödeme ekranından kartla ödemesi
    const pp = await env.DB.prepare("SELECT * FROM pax_payments WHERE pay_ref = ? AND provider = 'iyzico'").bind(token).first();
    if (!pp) return back(false, '', 'Ödeme kaydı bulunamadı');
    const debtBack = (ok, msg) => Response.redirect(appUrl(env) + '/?odeme=' + (ok ? 'ok' : 'hata') + '&borc=1' + (msg ? '&m=' + encodeURIComponent(String(msg).slice(0, 160)) : ''), 303);
    if (pp.status === 'success') return pp.kind === 'bakiye' ? topupBack(env, true) : debtBack(true);
    let dd;
    try { dd = await iyzicoCall(env, (await payCfg(env)).iyzico, '/payment/iyzipos/checkoutform/auth/ecom/detail', { locale: 'tr', conversationId: pp.id, token }); }
    catch (e) { dd = { status: 'failure', errorMessage: 'Ödeme sağlayıcısına ulaşılamadı' }; }
    const okD = dd && dd.status === 'success' && dd.paymentStatus === 'SUCCESS' && String(dd.fraudStatus) === '1' &&
      (!dd.basketId || dd.basketId === pp.id) && Math.abs(Number(dd.paidPrice) - num(pp.amount)) < 0.01;
    const whyD = okD ? '' : ((dd && (dd.errorMessage || (dd.paymentStatus && dd.paymentStatus !== 'SUCCESS' ? 'Ödeme onaylanmadı' : ''))) || 'Ödeme doğrulanamadı');
    if (pp.kind === 'bakiye') {
      await finishTopup(env, pp, okD, String((dd && dd.paymentId) || ''), whyD);
      if (okD) await rememberCard(env, pp.passenger_id, dd);
      return topupBack(env, okD, whyD);
    }
    await finishDebtPayment(env, token, 'iyzico', okD, String((dd && dd.paymentId) || ''), whyD, dd);
    return debtBack(okD, whyD);
  }
  if (row.paid) return back(true, row.id);
  const cfg = await payCfg(env);
  let d;
  try { d = await iyzicoCall(env, cfg.iyzico, '/payment/iyzipos/checkoutform/auth/ecom/detail', { locale: 'tr', conversationId: row.id, token }); }
  catch (e) { d = { status: 'failure', errorMessage: 'Ödeme sağlayıcısına ulaşılamadı' }; }
  const paidOk = d && d.status === 'success' && d.paymentStatus === 'SUCCESS' && String(d.fraudStatus) === '1' &&
    (!d.basketId || d.basketId === row.id) && Math.abs(Number(d.paidPrice) - num(row.charged)) < 0.01;
  const now = Date.now();
  if (!paidOk) {
    const why = (d && (d.errorMessage || (d.paymentStatus && d.paymentStatus !== 'SUCCESS' ? 'Ödeme onaylanmadı' : ''))) || 'Ödeme doğrulanamadı';
    await env.DB.prepare("UPDATE rides SET pay_status = 'failed', pay_error = ?, updated = ? WHERE id = ? AND paid = 0").bind(String(why).slice(0, 300), now, row.id).run();
    return back(false, row.id, why);
  }
  const paymentId = String(d.paymentId || '');
  const finalized = await finalizeRideCardPayment(env, row, 'iyzico', paymentId, now);
  if (!finalized) {
    const latest = await env.DB.prepare('SELECT paid FROM rides WHERE id = ?').bind(row.id).first();
    if (!latest || !latest.paid) return back(false, row.id, 'Ödeme kaydı tamamlanamadı; lütfen destekle iletişime geç');
  }
  await activatePaidQueuedRide(env, ctx, row.id, now);
  // Davet kampanyası: ödül hatası tahsilatı geri çevirmez
  try { await refOnCardRide(env, row.id); } catch (e) { console.error('davet', e && e.message); }
  // Kartı saklamak isteğe bağlıdır; kayıt hatası başarılı tahsilatı geri çevirmemeli.
  try { await rememberCard(env, row.passenger_id, d); } catch (e) { /* tahsilat tamamlandı; kart saklama başarısız olabilir */ }
  return back(true, row.id);
}
// Anahtarları dener: iyzico'nun taksit sorgusu imzalı istek ister; yanlış anahtarda hata döner, ücret çıkmaz
async function iyzicoTest(env, iyz) {
  try {
    const r = await iyzicoCall(env, iyz, '/payment/iyzipos/installment', { locale: 'tr', conversationId: 'baglanti-testi', binNumber: '554960', price: '100.00' });
    if (r && r.status === 'success') return { ok: true };
    return { ok: false, error: (r && (r.errorMessage || r.errorCode)) || 'iyzico yanıt vermedi' };
  } catch (e) { return { ok: false, error: 'iyzico\'ya ulaşılamadı' }; }
}
const money2 = n => (Math.round(Number(n) * 100) / 100).toFixed(2);
// Yolcunun daha önce ödenmiş yolculuğu yoksa ilk yolculuk indirimi uygulanır
// 2026-12: ilk yolculuk indirimi kaldırıldı; yerine davet kampanyası geldi (refOnCardRide). Kod yolu kapalı kalır.
const PROMO_ENABLED = false;
async function promoFor(env, passengerId, rideId) {
  if (!PROMO_ENABLED || !passengerId) return false;
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM rides WHERE passenger_id = ? AND paid = 1 AND id != ?').bind(passengerId, rideId || '').first();
  return !(r && r.n);
}
function promoAmount(fare) { return Math.min(PROMO_MAX, Math.round(num(fare) * PROMO_PCT / 100)); }

// ===================== Davet kampanyası (sürücü ve yolcu davet kodları) =====================
// Her sürücü ve yolcunun kendine ait, değişmeyen bir davet kodu vardır (ör. AHMET-7K2); link: herotaksi.com.tr/d/KOD.
// Sürücü daveti: davet edilen sürücü ilk sayılan yolculuğundan sonraki 30 gün içinde 5 farklı yolcuyla 5 kartlı yolculuk
//   tamamlarsa davet eden sürücüye 250 ₺, yeni sürücüye 100 ₺ hakedişine eklenir (settlements dir = 'ref').
// Yolcu daveti: yeni yolcunun üyelikten sonraki 30 gün içindeki 1. ve 2. kartlı yolculuğunda iki tarafa da 50'şer ₺
//   (toplam 100 + 100). Yolcuya Hero Cüzdan hediye bakiyesi; davet eden sürücüyse hakedişine eklenir.
// Kurallar: yalnız kredi kartıyla ödenen yolculuk sayılır; davet eden sürücünün kendi yolculukları sayılmaz; kendi kodunu
//   kullanmak yok; davet kodu üyelikten sonra en geç 14 gün içinde ve ilk yolculuktan önce girilir; aylık kontenjan:
//   bir kişi ayda en fazla 10 sürücü ve 100 yolcu davet edebilir; davet ödülü diğer kampanyalarla birleşmez.
const REF = { D_INVITER: 250, D_INVITEE: 100, D_RIDES: 5, D_DAYS: 30, P_STEP: 50, P_RIDES: 2, P_DAYS: 30, CAP_D: 10, CAP_P: 100, APPLY_DAYS: 14 };
const REF_ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const DAY_MS = 86400000;
function refRules() {
  return { driver: { inviter: REF.D_INVITER, invitee: REF.D_INVITEE, rides: REF.D_RIDES, days: REF.D_DAYS },
    passenger: { step: REF.P_STEP, rides: REF.P_RIDES, days: REF.P_DAYS, total: REF.P_STEP * REF.P_RIDES },
    caps: { drivers: REF.CAP_D, passengers: REF.CAP_P }, applyDays: REF.APPLY_DAYS };
}
function refPrefix(name) {
  const map = { 'Ç': 'C', 'Ğ': 'G', 'İ': 'I', 'Ö': 'O', 'Ş': 'S', 'Ü': 'U', 'ç': 'C', 'ğ': 'G', 'ı': 'I', 'i': 'I', 'ö': 'O', 'ş': 'S', 'ü': 'U' };
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  const s = first.replace(/[ÇĞİÖŞÜçğıiöşü]/g, c => map[c]).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6);
  return s.length >= 2 ? s : 'HERO';
}
function refNorm(v) {
  return String(v == null ? '' : v).replace(/ı/g, 'I').replace(/i/g, 'I').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 14);
}
// Kişinin davet kodu (yoksa bir kez üretilir, sonra hiç değişmez)
async function refCodeOf(env, uid, role, name) {
  const has = await env.DB.prepare('SELECT code FROM ref_codes WHERE uid = ?').bind(uid).first();
  if (has) return has.code;
  for (let i = 0; i < 12; i++) {
    const rnd = crypto.getRandomValues(new Uint8Array(i < 6 ? 3 : 4));
    const code = refPrefix(name) + '-' + Array.from(rnd).map(b => REF_ALPHA[b % REF_ALPHA.length]).join('');
    const r = await env.DB.prepare('INSERT OR IGNORE INTO ref_codes (code, uid, role, created) VALUES (?, ?, ?, ?)').bind(code, uid, role, Date.now()).run();
    if (r.meta && r.meta.changes) return code;
    const again = await env.DB.prepare('SELECT code FROM ref_codes WHERE uid = ?').bind(uid).first();
    if (again) return again.code;
  }
  throw new Error('Davet kodu üretilemedi');
}
async function refLookup(env, raw) {
  const k = refNorm(raw);
  if (k.length < 4) return null;
  return await env.DB.prepare("SELECT * FROM ref_codes WHERE REPLACE(code, '-', '') = ?").bind(k).first();
}
function istMonthStart(now) { const d = new Date(now + IST); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - IST; }
// Davet kodunu doğrular; dry değilse davet kaydını yazar. invitee: { id, role: 'p'|'d', phone, email }
async function refAttach(env, raw, invitee, dry) {
  const c = await refLookup(env, raw);
  if (!c) return { ok: false, error: 'Davet kodu bulunamadı. Kodu kontrol edip tekrar yaz.' };
  if (invitee.id && c.uid === invitee.id) return { ok: false, error: 'Kendi davet kodunu kullanamazsın' };
  if (invitee.role === 'd' && c.role !== 'd') return { ok: false, error: 'Sürücü daveti yalnızca bir Hero sürücüsünün koduyla yapılır' };
  const inv = await env.DB.prepare('SELECT id, name, phone, email, status FROM ' + (c.role === 'd' ? 'drivers' : 'passengers') + ' WHERE id = ?').bind(c.uid).first();
  if (!inv || inv.status !== 'active') return { ok: false, error: 'Bu davet kodu artık geçerli değil' };
  const same = (a, b) => a && b && String(a).toLowerCase() === String(b).toLowerCase();
  if (same(inv.phone, invitee.phone) || same(inv.email, invitee.email)) return { ok: false, error: 'Kendi davet kodunu kullanamazsın' };
  if (invitee.id && await env.DB.prepare('SELECT id FROM referrals WHERE invitee_id = ?').bind(invitee.id).first()) {
    return { ok: false, error: 'Zaten bir davet kodu kullandın' };
  }
  const kind = invitee.role === 'd' ? 'surucu' : 'yolcu';
  const now = Date.now();
  const used = await env.DB.prepare('SELECT COUNT(*) AS n FROM referrals WHERE inviter_id = ? AND kind = ? AND created >= ?')
    .bind(c.uid, kind, istMonthStart(now)).first();
  if (num(used && used.n) >= (kind === 'surucu' ? REF.CAP_D : REF.CAP_P)) {
    return { ok: false, error: 'Bu davet kodunun bu ayki kontenjanı doldu' };
  }
  const first = String(inv.name || '').trim().split(/\s+/)[0] || '';
  if (dry) return { ok: true, code: c.code, inviter: first, inviterRole: c.role };
  const id = crypto.randomUUID();
  const r = await env.DB.prepare(
    `INSERT OR IGNORE INTO referrals (id, code, inviter_id, inviter_role, invitee_id, invitee_role, kind, status, progress, created)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'bekliyor', 0, ?)`
  ).bind(id, c.code, c.uid, c.role, invitee.id, invitee.role, kind, now).run();
  if (!r.meta || !r.meta.changes) return { ok: false, error: 'Zaten bir davet kodu kullandın' };
  return { ok: true, id, code: c.code, inviter: first, inviterRole: c.role };
}
// Ödülü bir kez yazar: yolcuya Hero Cüzdan hediye bakiyesi, sürücüye hakediş alacağı
async function refGrant(env, ref, uid, role, step, amount, rideId, title, body) {
  const id = crypto.randomUUID(), now = Date.now();
  const ins = env.DB.prepare('INSERT OR IGNORE INTO ref_rewards (id, referral_id, uid, role, step, amount, ride_id, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, ref.id, uid, role, step, amount, rideId || '', now);
  let res;
  if (role === 'p') {
    res = await env.DB.batch([ins,
      env.DB.prepare("UPDATE passengers SET wallet_bonus = ROUND(COALESCE(wallet_bonus, 0) + ?, 2) WHERE id = ? AND status = 'active' AND changes() > 0").bind(amount, uid),
      env.DB.prepare(`INSERT INTO wallet_tx (id, passenger_id, kind, cash, bonus, ride_id, ride_code, ref, campaign_id, title, note, by, created)
        SELECT ?, ?, 'hediye', 0, ?, ?, '', ?, 'davet', ?, '', '', ? WHERE changes() > 0`).bind(crypto.randomUUID(), uid, amount, rideId || '', ref.id, title, now)]);
  } else {
    res = await env.DB.batch([ins,
      env.DB.prepare("INSERT INTO settlements (id, driver_id, dir, amount, method, note, created, payout_id) SELECT ?, ?, 'ref', ?, 'davet', ?, ?, '' WHERE changes() > 0")
        .bind(crypto.randomUUID(), uid, amount, title, now)]);
  }
  const done = !!(res[0] && res[0].meta && res[0].meta.changes);
  if (done) {
    await env.DB.prepare('UPDATE referrals SET earned = ROUND(COALESCE(earned, 0) + ?, 2) WHERE id = ? AND inviter_id = ?').bind(amount, ref.id, uid).run();
    try {
      await env.DB.prepare(`INSERT INTO notifications (id, uid, sender, sender_name, ride_id, reason, title, body, created) VALUES (?, ?, 'system', 'HeroTaksi', ?, 'davet', ?, ?, ?)`)
        .bind(crypto.randomUUID(), uid, rideId || '', title, body, now).run();
    } catch (e) { /* bildirim isteğe bağlı */ }
  }
  return done;
}
// Kartla ödenen yolculuk tamamlandı: davet ilerlemesini ve ödülleri işler (tekrar çağrılması güvenlidir)
async function refOnCardRide(env, rideId) {
  const r = await env.DB.prepare('SELECT id, passenger_id, driver_id, payment, paid, status, pay_at FROM rides WHERE id = ?').bind(rideId).first();
  if (!r || r.payment !== 'kart' || !r.paid || r.status !== 'done') return;
  const now = Date.now();
  if (r.passenger_id) {
    const ref = await env.DB.prepare("SELECT * FROM referrals WHERE invitee_id = ? AND kind = 'yolcu' AND status = 'bekliyor'").bind(r.passenger_id).first();
    if (ref && !(r.driver_id && r.driver_id === ref.inviter_id)) {
      const until = num(ref.created) + REF.P_DAYS * DAY_MS;
      const rows = (await env.DB.prepare(
        `SELECT id FROM rides WHERE passenger_id = ? AND payment = 'kart' AND paid = 1 AND status = 'done' AND COALESCE(driver_id, '') != ?
           AND pay_at >= ? AND pay_at <= ? ORDER BY pay_at ASC, id ASC LIMIT ?`
      ).bind(r.passenger_id, ref.inviter_id, num(ref.created), until, REF.P_RIDES).all()).results || [];
      const step = rows.findIndex(x => x.id === r.id) + 1;
      if (step > 0) {
        const pax = await env.DB.prepare('SELECT name FROM passengers WHERE id = ?').bind(r.passenger_id).first();
        const nm = String(pax && pax.name || '').trim().split(/\s+/)[0] || 'Davet ettiğin yolcu';
        await refGrant(env, ref, r.passenger_id, 'p', step, REF.P_STEP, r.id, 'Davet hediyesi · ' + step + '. yolculuk',
          step + '. kartlı yolculuğun için Hero Cüzdan\'ına ' + REF.P_STEP + ' ₺ hediye eklendi.');
        await refGrant(env, ref, ref.inviter_id, ref.inviter_role, step, REF.P_STEP, r.id, 'Davet ödülü · ' + nm + ' ' + step + '. yolculuk',
          nm + ' ' + step + '. kartlı yolculuğunu yaptı, sana ' + REF.P_STEP + ' ₺ ' + (ref.inviter_role === 'd' ? 'hakedişine' : 'Hero Cüzdan\'ına') + ' eklendi.');
        await env.DB.prepare("UPDATE referrals SET progress = MAX(progress, ?), started = COALESCE(started, ?), status = CASE WHEN ? >= ? THEN 'tamam' ELSE status END, done_at = CASE WHEN ? >= ? THEN ? ELSE done_at END WHERE id = ?")
          .bind(step, now, step, REF.P_RIDES, step, REF.P_RIDES, now, ref.id).run();
      }
    }
  }
  if (r.driver_id) {
    const ref = await env.DB.prepare("SELECT * FROM referrals WHERE invitee_id = ? AND kind = 'surucu' AND status = 'bekliyor'").bind(r.driver_id).first();
    if (ref) {
      const rows = (await env.DB.prepare(
        `SELECT passenger_id, pay_at FROM rides WHERE driver_id = ? AND payment = 'kart' AND paid = 1 AND status = 'done' AND pay_at >= ?
         ORDER BY pay_at ASC LIMIT 500`
      ).bind(r.driver_id, num(ref.created)).all()).results || [];
      const start = num(ref.started) || (rows[0] && num(rows[0].pay_at)) || now;
      const end = start + REF.D_DAYS * DAY_MS;
      const pax = new Set(rows.filter(x => x.passenger_id && num(x.pay_at) <= end).map(x => x.passenger_id));
      pax.delete(ref.inviter_id);
      const n = Math.min(REF.D_RIDES, pax.size);
      await env.DB.prepare('UPDATE referrals SET progress = ?, started = COALESCE(started, ?) WHERE id = ?').bind(n, start, ref.id).run();
      if (n >= REF.D_RIDES) {
        const me = await env.DB.prepare('SELECT name FROM drivers WHERE id = ?').bind(r.driver_id).first();
        const nm = String(me && me.name || '').trim().split(/\s+/)[0] || 'Davet ettiğin sürücü';
        await refGrant(env, ref, ref.inviter_id, 'd', 1, REF.D_INVITER, r.id, 'Davet ödülü · ' + nm + ' görevi tamamladı',
          nm + ' ' + REF.D_RIDES + ' kartlı yolculuğu tamamladı. ' + REF.D_INVITER + ' ₺ hakedişine eklendi.');
        await refGrant(env, ref, r.driver_id, 'd', 1, REF.D_INVITEE, r.id, 'Hoş geldin ödülü',
          'İlk ' + REF.D_RIDES + ' kartlı yolculuğunu tamamladın. ' + REF.D_INVITEE + ' ₺ hakedişine eklendi.');
        await env.DB.prepare("UPDATE referrals SET status = 'tamam', done_at = ? WHERE id = ? AND status = 'bekliyor'").bind(now, ref.id).run();
      } else if (now > end && rows.length) {
        await env.DB.prepare("UPDATE referrals SET status = 'suresi_doldu' WHERE id = ? AND status = 'bekliyor'").bind(ref.id).run();
      }
    }
  }
}
// Davet ekranı verisi (sürücü ya da yolcu uygulaması)
async function refSummary(env, uid, role, name, created, hasRide) {
  const code = await refCodeOf(env, uid, role, name);
  const now = Date.now();
  // süresi dolan yolcu davetlerini kapat (ekranda doğru durum görünsün)
  await env.DB.prepare("UPDATE referrals SET status = 'suresi_doldu' WHERE inviter_id = ? AND kind = 'yolcu' AND status = 'bekliyor' AND created < ?")
    .bind(uid, now - REF.P_DAYS * DAY_MS).run();
  const list = (await env.DB.prepare(
    `SELECT r.id, r.kind, r.status, r.progress, r.earned, r.created, r.started, r.invitee_id,
            COALESCE(d.name, p.name, '') AS name
     FROM referrals r LEFT JOIN drivers d ON r.invitee_role = 'd' AND d.id = r.invitee_id
       LEFT JOIN passengers p ON r.invitee_role = 'p' AND p.id = r.invitee_id
     WHERE r.inviter_id = ? ORDER BY r.created DESC LIMIT 200`
  ).bind(uid).all()).results || [];
  const short = n => { const w = String(n || '').trim().split(/\s+/).filter(Boolean); return w.length ? w[0] + (w[1] ? ' ' + w[1][0] + '.' : '') : 'Yeni üye'; };
  const ms = istMonthStart(now);
  const earned = (await env.DB.prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM ref_rewards WHERE uid = ?').bind(uid).first()) || {};
  const mine = await env.DB.prepare('SELECT r.status, r.progress, r.kind, r.code, r.created, r.started FROM referrals r WHERE r.invitee_id = ?').bind(uid).first();
  return {
    code, link: 'https://herotaksi.com.tr/d/' + code, rules: refRules(),
    invited: list.map(x => ({ id: x.id, kind: x.kind, name: x.name === 'Silinmiş üye' ? 'Silinmiş üye' : short(x.name), status: x.status,
      progress: num(x.progress), goal: x.kind === 'surucu' ? REF.D_RIDES : REF.P_RIDES, earned: r2(x.earned), created: x.created,
      until: x.kind === 'surucu' ? (x.started ? num(x.started) + REF.D_DAYS * DAY_MS : null) : num(x.created) + REF.P_DAYS * DAY_MS })),
    month: { drivers: list.filter(x => x.kind === 'surucu' && x.created >= ms).length, passengers: list.filter(x => x.kind === 'yolcu' && x.created >= ms).length },
    earned: r2(earned.s),
    mine: mine ? { status: mine.status, progress: num(mine.progress), kind: mine.kind, goal: mine.kind === 'surucu' ? REF.D_RIDES : REF.P_RIDES,
      until: mine.kind === 'surucu' ? (mine.started ? num(mine.started) + REF.D_DAYS * DAY_MS : null) : num(mine.created) + REF.P_DAYS * DAY_MS } : null,
    canApply: !mine && !hasRide && (now - num(created)) <= REF.APPLY_DAYS * DAY_MS
  };
}

// ===================== yolcu bakiyesi (cüzdan) ve yükleme kampanyaları =====================
// Yolcu uygulamadan kartla bakiye yükler (iyzico / Sipay ödeme sayfası ya da iyzico'da kayıtlı kart).
// Bakiye iki kısımdır: "yüklenen" (yolcunun ödediği para, iade edilebilir) ve "hediye" (kampanyadan, HeroTaksi karşılar,
// iade edilmez). Yolculuk bakiyeden ödenirken önce hediye bakiye kullanılır.
// Kampanya, yükleme tutarı bir eşiği (min_amount) geçince uygulanır; yolcunun yüklediği tutara uyan en yüksek eşikli kampanya seçilir:
//   - hediye bakiye: sabit tutar (bonus) ve/veya yükleme tutarının yüzdesi (bonus_pct, en fazla bonus_max)
//   - yolculuk indirimi: sonraki disc_rides yolculukta %disc_pct (yolculuk başı en fazla disc_max ₺), disc_days gün geçerli
// Yolculuk indirimi uygulamadan ödenen (bakiye ya da kart) yolculuklarda geçerlidir; ilk yolculuk indirimiyle birleşmez, büyük olan uygulanır.
// Bakiyeyle ödenen yolculuk kartla ödenmiş gibi HeroTaksi'de tahsil edilmiş sayılır: sürücü taksimetre tutarının tamamını hakedişinde alır,
// indirim ve hediye bakiye farkını HeroTaksi karşılar.
// Üyeyi siler: kişisel bilgiler, şifre, kayıtlı kart, bildirimler silinir; yolculuk ve ödeme kayıtları muhasebe
// (vergi mevzuatı) için "Silinmiş üye" adıyla kalır. Hediye bakiye ve indirim hakları sona erer.
async function erasePassenger(env, id, reason) {
  // Yerel tokenı silmeden önce kartı ödeme kuruluşundan da kaldır; başarısızsa kişisel veri silme işlemini yarım bırakma.
  const card = await env.DB.prepare('SELECT id, card_user_key, card_token FROM passengers WHERE id = ?').bind(id).first();
  const cardRemoval = await deleteSavedCardAtProvider(env, card);
  if (!cardRemoval.ok) throw new Error(cardRemoval.error);
  const now = Date.now();
  const res = await env.DB.prepare("UPDATE rides SET status = 'cancelled', updated = ? WHERE passenger_id = ? AND status = 'scheduled'").bind(now, id).run();
  await env.DB.prepare(
    `UPDATE passengers SET status = 'deleted', status_reason = ?, name = 'Silinmiş üye', email = ?, phone = '', phone_verified = 0,
       pw = '', tok_ver = COALESCE(tok_ver, 0) + 1, note = '', card_user_key = '', card_token = '', card_last4 = '', card_brand = '',
       identity_enc = '', identity_iv = '', identity_mask = '', identity_saved_at = NULL,
       wallet_bonus = 0, updated = ?
     WHERE id = ?`
  ).bind(reason, 'silindi-' + id + '@silindi.invalid', now, id).run();
  await env.DB.prepare("UPDATE rides SET client = 'Silinmiş üye', client_phone = '' WHERE passenger_id = ?").bind(id).run();
  // Gizlilik metninde belirtildiği gibi mesaj içeriği ve çevirileri silinir; muhasebe için yolculuk kaydı kalır.
  await env.DB.prepare("DELETE FROM ride_msg_tr WHERE msg_id IN (SELECT id FROM ride_msgs WHERE ride_id IN (SELECT id FROM rides WHERE passenger_id = ?))").bind(id).run();
  await env.DB.prepare("DELETE FROM ride_msgs WHERE ride_id IN (SELECT id FROM rides WHERE passenger_id = ?)").bind(id).run();
  await env.DB.prepare("DELETE FROM notifications WHERE uid = ? AND role = 'p'").bind(id).run();
  try { await env.DB.prepare('UPDATE pax_perks SET rides_left = 0, updated = ? WHERE passenger_id = ?').bind(now, id).run(); } catch (e) { /* yoksay */ }
  try { await env.DB.prepare("DELETE FROM resets WHERE uid = ? AND kind != 'd'").bind(id).run(); } catch (e) { /* yoksay */ }
  return (res.meta && res.meta.changes) || 0;
}
// Hesap silme talepleri (Google Play: uygulamayı açamayan da web'den silme isteyebilmeli) ve yolcunun kendi sildiği,
// iade bekleyen cüzdan bakiyesi olan hesaplar
async function ensureDeletion(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS deletion_requests (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, email TEXT NOT NULL, phone TEXT DEFAULT '', note TEXT DEFAULT '', source TEXT DEFAULT 'web',
      account_id TEXT DEFAULT '', refund REAL DEFAULT 0, status TEXT DEFAULT 'yeni', admin_note TEXT DEFAULT '', created INTEGER, updated INTEGER
    )`
  ).run();
}
async function ensureWallet(env) {
  await ensureDeletion(env);
  for (const col of ['wallet_cash REAL DEFAULT 0', 'wallet_bonus REAL DEFAULT 0']) {
    try { await env.DB.prepare('ALTER TABLE passengers ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  for (const col of ["perk_id TEXT DEFAULT ''", 'perk_disc REAL DEFAULT 0', 'wallet_cash REAL DEFAULT 0', 'wallet_bonus REAL DEFAULT 0']) {
    try { await env.DB.prepare('ALTER TABLE rides ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  for (const col of ["kind TEXT DEFAULT 'borc'", "campaign_id TEXT DEFAULT ''", "grant_json TEXT DEFAULT ''"]) {
    try { await env.DB.prepare('ALTER TABLE pax_payments ADD COLUMN ' + col).run(); } catch (e) { /* var */ }
  }
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS wallet_config (
      id INTEGER PRIMARY KEY, enabled INTEGER DEFAULT 1, min_topup REAL DEFAULT 100, max_topup REAL DEFAULT 5000,
      max_balance REAL DEFAULT 10000, presets TEXT DEFAULT '[250,500,1000]', updated INTEGER
    )`
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS wallet_campaigns (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, note TEXT DEFAULT '', min_amount REAL NOT NULL,
      bonus REAL DEFAULT 0, bonus_pct REAL DEFAULT 0, bonus_max REAL DEFAULT 0,
      disc_pct REAL DEFAULT 0, disc_rides INTEGER DEFAULT 0, disc_max REAL DEFAULT 0, disc_days INTEGER DEFAULT 30,
      once INTEGER DEFAULT 0, active INTEGER DEFAULT 1, deleted INTEGER DEFAULT 0, starts_at INTEGER, ends_at INTEGER,
      created INTEGER, updated INTEGER
    )`
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS wallet_tx (
      id TEXT PRIMARY KEY, passenger_id TEXT NOT NULL, kind TEXT NOT NULL, cash REAL DEFAULT 0, bonus REAL DEFAULT 0,
      ride_id TEXT DEFAULT '', ride_code TEXT DEFAULT '', ref TEXT DEFAULT '', campaign_id TEXT DEFAULT '',
      title TEXT DEFAULT '', note TEXT DEFAULT '', by TEXT DEFAULT '', created INTEGER
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_wtx_pax ON wallet_tx(passenger_id, created)').run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS pax_perks (
      id TEXT PRIMARY KEY, passenger_id TEXT NOT NULL, campaign_id TEXT DEFAULT '', ref TEXT DEFAULT '', title TEXT DEFAULT '',
      pct REAL NOT NULL, max_per_ride REAL DEFAULT 0, rides_total INTEGER NOT NULL, rides_left INTEGER NOT NULL,
      expires_at INTEGER, created INTEGER, updated INTEGER
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_perk_pax ON pax_perks(passenger_id)').run();
  // örnek kampanyalar (yönetim paneli › Bakiye ve kampanyalar'dan değiştirilir, kapatılır ya da silinir)
  const mig = await env.DB.prepare('INSERT OR IGNORE INTO migrations (name, at) VALUES (?, ?)').bind('bakiye-kampanya-ornek', Date.now()).run();
  if (mig.meta && mig.meta.changes) {
    const now = Date.now();
    const seed = [
      ['300 ₺ yükle, 20 ₺ hediye', 300, 20, 0, 0, 0, 0],
      ['500 ₺ yükle, 50 ₺ hediye', 500, 50, 0, 0, 0, 0],
      ['1.000 ₺ yükle, 100 ₺ hediye + 5 yolculukta %10 indirim', 1000, 100, 10, 5, 50, 30]
    ];
    for (const [title, min, bonus, dp, dr, dm, dd] of seed) {
      await env.DB.prepare(
        `INSERT INTO wallet_campaigns (id, title, min_amount, bonus, disc_pct, disc_rides, disc_max, disc_days, active, created, updated)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      ).bind(crypto.randomUUID(), title, min, bonus, dp, dr, dm, dd || 30, now, now).run();
    }
  }
}
async function walletCfg(env) {
  const c = await env.DB.prepare('SELECT * FROM wallet_config WHERE id = 1').first() || {};
  let presets = [];
  try { presets = JSON.parse(c.presets || '[250,500,1000]'); } catch (e) { presets = []; }
  presets = (Array.isArray(presets) ? presets : []).map(x => Math.round(num(x))).filter(x => x > 0).slice(0, 6);
  return {
    enabled: c.enabled == null ? true : !!c.enabled,
    min_topup: c.min_topup != null ? num(c.min_topup, 100) : 100,
    max_topup: c.max_topup != null ? num(c.max_topup, 5000) : 5000,
    max_balance: c.max_balance != null ? num(c.max_balance, 10000) : 10000,
    presets: presets.length ? presets : [250, 500, 1000]
  };
}
const trMoney = v => num(v).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + ' ₺';
// Kampanyanın yolcuya gösterilen tek satırlık özeti
function campaignSummary(c) {
  const parts = [];
  if (num(c.bonus) > 0) parts.push('+' + trMoney(c.bonus) + ' hediye bakiye');
  if (num(c.bonus_pct) > 0) parts.push('yüklediğinin %' + num(c.bonus_pct) + "'i kadar hediye" + (num(c.bonus_max) > 0 ? ' (en fazla ' + trMoney(c.bonus_max) + ')' : ''));
  if (num(c.disc_pct) > 0 && num(c.disc_rides) > 0) {
    parts.push('sonraki ' + num(c.disc_rides) + ' yolculukta %' + num(c.disc_pct) + ' indirim' +
      (num(c.disc_max) > 0 ? ' (yolculuk başı en fazla ' + trMoney(c.disc_max) + ')' : '') + ' · ' + num(c.disc_days || 30) + ' gün geçerli');
  }
  return trMoney(c.min_amount) + ' ve üzeri yüklemede ' + parts.join(' + ');
}
function publicCampaign(c) {
  return { id: c.id, title: c.title, note: c.note || '', min_amount: num(c.min_amount), bonus: num(c.bonus), bonus_pct: num(c.bonus_pct),
    bonus_max: num(c.bonus_max), disc_pct: num(c.disc_pct), disc_rides: num(c.disc_rides), disc_max: num(c.disc_max), disc_days: num(c.disc_days || 30),
    once: !!c.once, ends_at: c.ends_at || null, summary: campaignSummary(c) };
}
// Şu an geçerli kampanyalar; yolcu verilirse "yolcu başına bir kez" kampanyalardan kullandıkları çıkarılır
async function liveCampaigns(env, paxId, now) {
  now = now || Date.now();
  const rows = (await env.DB.prepare(
    `SELECT * FROM wallet_campaigns WHERE active = 1 AND deleted = 0 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?)
     ORDER BY min_amount ASC`
  ).bind(now, now).all()).results || [];
  if (!paxId || !rows.some(c => c.once)) return rows;
  const used = (await env.DB.prepare(
    "SELECT DISTINCT campaign_id FROM pax_payments WHERE passenger_id = ? AND kind = 'bakiye' AND status = 'success' AND campaign_id != ''"
  ).bind(paxId).all()).results || [];
  const u = new Set(used.map(x => x.campaign_id));
  return rows.filter(c => !(c.once && u.has(c.id)));
}
// Yükleme tutarına uyan kampanya: eşiği tutarı geçmeyenlerin en yüksek eşiklisi (eşitse hediyesi büyük olan)
function grantFor(list, amount) {
  let best = null;
  for (const c of list) {
    if (num(c.min_amount) > amount) continue;
    if (!best || num(c.min_amount) > num(best.min_amount) || (num(c.min_amount) === num(best.min_amount) && bonusOf(c, amount) > bonusOf(best, amount))) best = c;
  }
  if (!best) return null;
  const disc = num(best.disc_pct) > 0 && num(best.disc_rides) > 0;
  return { campaign_id: best.id, title: best.title, bonus: bonusOf(best, amount),
    disc_pct: disc ? num(best.disc_pct) : 0, disc_rides: disc ? Math.round(num(best.disc_rides)) : 0,
    disc_max: disc ? num(best.disc_max) : 0, disc_days: disc ? clampInt(best.disc_days, 1, 365, 30) : 0 };
}
async function ensureReferral(env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS ref_codes (code TEXT PRIMARY KEY, uid TEXT NOT NULL UNIQUE, role TEXT NOT NULL, created INTEGER)').run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS referrals (
      id TEXT PRIMARY KEY, code TEXT NOT NULL, inviter_id TEXT NOT NULL, inviter_role TEXT NOT NULL,
      invitee_id TEXT NOT NULL UNIQUE, invitee_role TEXT NOT NULL, kind TEXT NOT NULL, status TEXT DEFAULT 'bekliyor',
      progress INTEGER DEFAULT 0, earned REAL DEFAULT 0, started INTEGER, done_at INTEGER, note TEXT DEFAULT '', created INTEGER
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_ref_inviter ON referrals(inviter_id, kind, created)').run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS ref_rewards (
      id TEXT PRIMARY KEY, referral_id TEXT NOT NULL, uid TEXT NOT NULL, role TEXT NOT NULL, step INTEGER NOT NULL,
      amount REAL NOT NULL, ride_id TEXT DEFAULT '', created INTEGER, UNIQUE (referral_id, uid, step)
    )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_refrw_uid ON ref_rewards(uid)').run();
  try { await env.DB.prepare("ALTER TABLE applications ADD COLUMN ref_code TEXT DEFAULT ''").run(); } catch (e) { /* var */ }
  try { await env.DB.prepare('ALTER TABLE payouts ADD COLUMN ref_bonus REAL DEFAULT 0').run(); } catch (e) { /* var */ }
  // Eski kampanyalar kaldırıldı: yolcuya ilk yolculuk indirimi (kodda kapalı), sürücüye ilk 10 yolculuk komisyonsuz,
  // Hero Cüzdan yükleme kampanyaları. Sürücünün zaten kullandığı komisyonsuz yolculuklar geriye dönük değişmez;
  // kullanılmamış haklar kalkar. Daha önce verilmiş bakiye ve indirim hakları korunur.
  const mig = await env.DB.prepare('INSERT OR IGNORE INTO migrations (name, at) VALUES (?, ?)').bind('davet-kampanyasi-2026-12', Date.now()).run();
  if (mig.meta && mig.meta.changes) {
    await env.DB.prepare("UPDATE drivers SET free_rides = MIN(COALESCE(free_rides, 0), (SELECT COUNT(*) FROM rides WHERE rides.status = 'done' AND rides.driver_id = drivers.id))").run();
    await env.DB.prepare('UPDATE wallet_campaigns SET active = 0, updated = ? WHERE active = 1').bind(Date.now()).run();
  }
}
function bonusOf(c, amount) {
  let pct = r2(amount * num(c.bonus_pct) / 100);
  if (num(c.bonus_max) > 0) pct = Math.min(pct, num(c.bonus_max));
  return r2(num(c.bonus) + pct);
}
async function walletTx(env, t) {
  await env.DB.prepare(
    `INSERT INTO wallet_tx (id, passenger_id, kind, cash, bonus, ride_id, ride_code, ref, campaign_id, title, note, by, created)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(crypto.randomUUID(), t.pax, t.kind, r2(t.cash || 0), r2(t.bonus || 0), t.ride || '', t.code || '', t.ref || '', t.campaign || '',
    str(t.title, 120), str(t.note, 300), t.by || '', Date.now()).run();
}
async function walletCredit(env, paxId, cash, bonus) {
  await env.DB.prepare(
    'UPDATE passengers SET wallet_cash = ROUND(COALESCE(wallet_cash, 0) + ?, 2), wallet_bonus = ROUND(COALESCE(wallet_bonus, 0) + ?, 2) WHERE id = ?'
  ).bind(r2(cash), r2(bonus), paxId).run();
}
// Bakiyeden düşer (önce hediye, sonra yüklenen); yetmiyorsa hiçbir şey düşmez
async function walletDebit(env, paxId, amount) {
  amount = r2(amount);
  const p = await env.DB.prepare('SELECT COALESCE(wallet_cash, 0) AS cash, COALESCE(wallet_bonus, 0) AS bonus FROM passengers WHERE id = ?').bind(paxId).first();
  if (!p) return { ok: false, balance: 0 };
  const balance = r2(num(p.cash) + num(p.bonus));
  const bonus = r2(Math.min(num(p.bonus), amount)), cash = r2(amount - bonus);
  if (cash > num(p.cash) + 0.001) return { ok: false, balance };
  const r = await env.DB.prepare(
    `UPDATE passengers SET wallet_bonus = ROUND(COALESCE(wallet_bonus, 0) - ?, 2), wallet_cash = ROUND(COALESCE(wallet_cash, 0) - ?, 2)
     WHERE id = ? AND COALESCE(wallet_bonus, 0) >= ? - 0.001 AND COALESCE(wallet_cash, 0) >= ? - 0.001`
  ).bind(bonus, cash, paxId, bonus, cash).run();
  if (!r.meta || !r.meta.changes) return { ok: false, balance };
  return { ok: true, cash, bonus };
}
async function activePerks(env, paxId, now) {
  return (await env.DB.prepare(
    'SELECT * FROM pax_perks WHERE passenger_id = ? AND rides_left > 0 AND (expires_at IS NULL OR expires_at > ?) ORDER BY expires_at ASC'
  ).bind(paxId, now || Date.now()).all()).results || [];
}
function perkAmount(p, fare) {
  let d = Math.round(num(fare) * num(p.pct) / 100);
  if (num(p.max_per_ride) > 0) d = Math.min(d, num(p.max_per_ride));
  return Math.max(0, d);
}
// Uygulamadan (bakiye ya da kart) ödenen yolculuğun indirimi: ilk yolculuk indirimi ile yolculuk indirimi hakkının büyüğü
async function rideDiscount(env, paxId, rideId, fare) {
  const promo = (await promoFor(env, paxId, rideId)) ? promoAmount(fare) : 0;
  let perk = null, pd = 0;
  for (const p of await activePerks(env, paxId)) { const a = perkAmount(p, fare); if (a > pd) { pd = a; perk = p; } }
  if (perk && pd > promo) return { discount: pd, perk_id: perk.id, kind: 'perk', title: perk.title, pct: num(perk.pct) };
  return { discount: promo, perk_id: '', kind: promo ? 'ilk' : '', pct: PROMO_PCT };
}
async function walletOf(env, paxId) {
  const p = await env.DB.prepare('SELECT COALESCE(wallet_cash, 0) AS cash, COALESCE(wallet_bonus, 0) AS bonus FROM passengers WHERE id = ?').bind(paxId).first() || {};
  const perks = (await activePerks(env, paxId)).map(x => ({ id: x.id, title: x.title, pct: num(x.pct), max: num(x.max_per_ride),
    rides_left: x.rides_left, rides_total: x.rides_total, expires_at: x.expires_at }));
  return { cash: r2(p.cash), bonus: r2(p.bonus), total: r2(num(p.cash) + num(p.bonus)), perks };
}
// Yükleme ödemesi tamamlandı: bakiyeyi ve kampanya haklarını bir kez yaz
async function finishTopup(env, pp, ok, payId, err) {
  const now = Date.now();
  if (!ok) {
    await env.DB.prepare("UPDATE pax_payments SET status = 'failed', error = ?, updated = ? WHERE id = ? AND status = 'pending'").bind(String(err || '').slice(0, 300), now, pp.id).run();
    return false;
  }
  let g = null;
  try { g = pp.grant_json ? JSON.parse(pp.grant_json) : null; } catch (e) { g = null; }
  const amount = r2(pp.amount), bonus = g ? r2(g.bonus) : 0;
  const cashTxId = crypto.randomUUID();
  const statements = [
    env.DB.prepare("UPDATE pax_payments SET status = 'success', pay_id = ?, error = '', updated = ? WHERE id = ? AND status != 'success' AND EXISTS (SELECT 1 FROM passengers WHERE id = ?)")
      .bind(payId || '', now, pp.id, pp.passenger_id),
    env.DB.prepare("UPDATE passengers SET wallet_cash = ROUND(COALESCE(wallet_cash, 0) + ?, 2), wallet_bonus = ROUND(COALESCE(wallet_bonus, 0) + ?, 2) WHERE id = ? AND changes() > 0")
      .bind(amount, bonus, pp.passenger_id),
    env.DB.prepare("INSERT INTO wallet_tx (id, passenger_id, kind, cash, bonus, ride_id, ride_code, ref, campaign_id, title, note, by, created) SELECT ?, ?, 'yukleme', ?, 0, '', '', ?, '', ?, ?, '', ? WHERE changes() > 0")
      .bind(cashTxId, pp.passenger_id, amount, pp.id, "Hero Cüzdan'a yükleme · kartla", pp.provider || '', now)
  ];
  if (bonus > 0) {
    statements.push(env.DB.prepare("INSERT INTO wallet_tx (id, passenger_id, kind, cash, bonus, ride_id, ride_code, ref, campaign_id, title, note, by, created) SELECT ?, ?, 'hediye', 0, ?, '', '', ?, ?, ?, '', '', ? WHERE EXISTS (SELECT 1 FROM wallet_tx WHERE id = ?)")
      .bind(crypto.randomUUID(), pp.passenger_id, bonus, pp.id, g && g.campaign_id || '', 'Kampanya hediyesi · ' + String(g && g.title || ''), now, cashTxId));
  }
  if (g && g.disc_pct > 0 && g.disc_rides > 0) {
    statements.push(env.DB.prepare("INSERT INTO pax_perks (id, passenger_id, campaign_id, ref, title, pct, max_per_ride, rides_total, rides_left, expires_at, created, updated) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM wallet_tx WHERE id = ?)")
      .bind(crypto.randomUUID(), pp.passenger_id, g.campaign_id, pp.id, g.title, g.disc_pct, g.disc_max || 0, g.disc_rides, g.disc_rides,
        now + g.disc_days * 86400000, now, now, cashTxId));
  }
  // Ödeme durumu, cüzdan bakiyesi, hareket defteri ve kampanya hakları birlikte yazılır.
  const results = await env.DB.batch(statements);
  if (!results[0] || !results[0].meta || !results[0].meta.changes) {
    const latest = await env.DB.prepare('SELECT status FROM pax_payments WHERE id = ?').bind(pp.id).first();
    return !!(latest && latest.status === 'success');
  }
  return true;
}
function topupBack(env, ok, msg) {
  return Response.redirect(appUrl(env) + '/?odeme=' + (ok ? 'ok' : 'hata') + '&bakiye=1' + (msg ? '&m=' + encodeURIComponent(String(msg).slice(0, 160)) : ''), 303);
}
// Kartla tek kalemlik ödeme sayfası açar (iyzico Ödeme Formu ya da Sipay ödeme bağlantısı)
async function startCardPage(env, pc, u, ipAddr, o) {
  if (pc.provider === 'iyzico') {
    if (!iyzPhone(u)) return { error: 'iyzico ile kart ödemesi için hesap ayarlarından geçerli cep telefonu ekle.' };
    const b = iyzBuyer(env, await withIdentity(env, u), ipAddr, '');
    if (b.error) return { error: b.error, code: b.code };
    const reqI = { locale: 'tr', conversationId: o.pid, price: money2(o.amount), paidPrice: money2(o.amount), currency: 'TRY', basketId: o.pid,
      paymentGroup: 'PRODUCT', callbackUrl: appUrl(env) + '/api/pay/iyzico/callback', enabledInstallments: [1], buyer: b.buyer, billingAddress: b.billingAddress,
      basketItems: [{ id: o.item, name: o.label, category1: 'Ulaşım', itemType: 'VIRTUAL', price: money2(o.amount) }] };
    let ri;
    try { ri = await iyzicoCall(env, pc.iyzico, '/payment/iyzipos/checkoutform/initialize/auth/ecom', reqI); } catch (e) { ri = null; }
    if (!ri || ri.status !== 'success' || !ri.token || !ri.paymentPageUrl) return { error: 'Ödeme başlatılamadı: ' + ((ri && ri.errorMessage) || 'bilinmeyen hata') };
    return { url: ri.paymentPageUrl, ref: ri.token };
  }
  const invoiceId = o.prefix + Date.now().toString(36) + randHex(3);
  const back = appUrl(env) + '/api/pay/sipay/return';
  const invoice = { invoice_id: invoiceId, invoice_description: 'HeroTaksi ' + o.label, total: money2(o.amount), discount: 0, coupon: null,
    return_url: back + '?r=ok', cancel_url: back + '?r=iptal', response_method: 'POST',
    items: [{ name: o.label, price: money2(o.amount), quantity: 1, description: o.desc || o.label }],
    bill_address1: 'İstanbul', bill_city: 'İstanbul', bill_country: 'Türkiye', bill_email: u.email, bill_phone: u.phone || '' };
  const parts = String(u.name || '').trim().split(/\s+/).filter(Boolean);
  let r;
  try {
    r = await sipay(env, '/ccpayment/purchase/link', { merchant_key: env.SIPAY_MERCHANT_KEY || '', invoice: JSON.stringify(invoice), currency_code: 'TRY',
      name: parts.slice(0, -1).join(' ') || parts[0] || 'HeroTaksi', surname: parts.length > 1 ? parts[parts.length - 1] : 'Yolcu',
      bill_address1: 'İstanbul', bill_city: 'İstanbul', bill_country: 'Türkiye', bill_email: u.email, bill_phone: u.phone || '',
      max_installment: 1, order_type: 0, app_lang: 'tr' });
  } catch (e) { r = null; }
  if (!r || !r.status || Number(r.status_code) !== 100 || !r.link) return { error: 'Ödeme başlatılamadı: ' + ((r && r.success_message) || 'bilinmeyen hata') };
  return { url: r.link, ref: invoiceId };
}
// ===================== iptal ücreti (yolcu gelmedi) · yolcu cari hesabı =====================
// Sürücü binme noktasına gelip "geldim" dedikten sonra en az wait_min dakika bekler ve yolcu gelmezse
// "Yolcu gelmedi" ile iptal eder. Sürücü binme noktasına max_dist metreden yakın olmalıdır.
// Ücret yolcunun kayıtlı kartından (iyzico kart saklama) 3D'siz çekilir; kart yoksa ya da çekilemezse
// yolcunun cari hesabına borç yazılır. Borç; Ödeme ekranından kartla, bir sonraki yolculukta (kart ya da
// nakit) ya da yönetici tarafından elden tahsil edilerek kapanır. Tahsil edilen ücretin sürücü payı,
// bekleyen sürücünün hakedişine eklenir.
async function feeCfg(env) {
  const c = await env.DB.prepare('SELECT * FROM fee_config WHERE id = 1').first() || {};
  return {
    cancel_fee: c.cancel_fee != null ? num(c.cancel_fee, 90) : 90,
    wait_min: c.wait_min != null ? clampInt(c.wait_min, 0, 60, 5) : 5,
    max_dist: c.max_dist != null ? clampInt(c.max_dist, 50, 5000, 250) : 250,
    driver_share: c.driver_share != null ? num(c.driver_share, 100) : 100,
    enabled: c.enabled == null ? true : !!c.enabled,
    // yolcu kendi iptal ederse: sürücü gelmiş ya da kabul ettiği yerden binme noktasına olan yolun pax_progress %'ini gitmişse
    pax_enabled: c.pax_enabled == null ? true : !!c.pax_enabled,
    pax_progress: c.pax_progress != null ? clampInt(c.pax_progress, 10, 100, 75) : 75,
    // rezervasyon: sabit ücret taksimetreye eklenir; saatine res_free_min dakikadan az kala iptal (sürücü atandıysa) ücretli
    res_enabled: c.res_enabled == null ? true : !!c.res_enabled,
    res_fee: c.res_fee != null ? num(c.res_fee, 30) : 30,
    res_cancel_fee: c.res_cancel_fee != null ? num(c.res_cancel_fee, 90) : 90,
    res_free_min: c.res_free_min != null ? clampInt(c.res_free_min, 0, 1440, 60) : 60
  };
}
// Rezervasyonlu yolculukta yolcu iptali: sürücü atandıysa ve saatine res_free_min dakikadan az kaldıysa ücretli
function resCancelFee(row, fc, now) {
  if (!row.sched_at || !row.driver_id || !(fc.res_cancel_fee > 0)) return 0;
  return row.sched_at - now < fc.res_free_min * 60000 ? r2(fc.res_cancel_fee) : 0;
}
const PAX_FEE_MIN_DIST = 100;    // kabul anında 100 m'den yakın sürücüde yüzde kuralı uygulanmaz (yalnız "geldim")
const DRV_POS_FRESH = 3 * 60000; // sürücü konumu bundan eskiyse yüzde ölçülmez, yolcu lehine ücretsiz sayılır
// Yolcu şimdi iptal ederse iptal ücreti yansır mı?
function paxCancelFee(row, fc, now) {
  const off = { fee: 0, reason: '', progress: null, threshold: fc.pax_progress };
  if (!fc.pax_enabled || !(fc.cancel_fee > 0) || !row.passenger_id || !row.driver_id) return off;
  if (row.status === 'arrived') return { fee: r2(fc.cancel_fee), reason: 'arrived', progress: 100, threshold: fc.pax_progress };
  if (!['accepted', 'arriving'].includes(row.status)) return off;
  const d0 = num(row.accept_dist, 0);
  if (!(d0 >= PAX_FEE_MIN_DIST) || row.drv_lat == null || row.pickup_lat == null || !(now - num(row.drv_at) <= DRV_POS_FRESH)) return off;
  const left = haversineKm(row.drv_lat, row.drv_lon, row.pickup_lat, row.pickup_lon) * 1000;
  const progress = Math.max(0, Math.min(100, Math.round((1 - left / d0) * 100)));
  return progress >= fc.pax_progress ? { fee: r2(fc.cancel_fee), reason: 'progress', progress, threshold: fc.pax_progress }
    : { ...off, progress };
}
// İptal ücreti kalemi açar; kayıtlı kart varsa çeker, yoksa / reddedilirse cari hesapta bırakır
async function createFeeCharge(env, row, pax, fc, title, ipAddr) {
  const ch = { id: crypto.randomUUID(), amount: r2(fc.cancel_fee), title };
  const share = r2(fc.cancel_fee * Math.min(100, Math.max(0, fc.driver_share)) / 100);
  await env.DB.prepare(
    `INSERT INTO pax_charges (id, passenger_id, ride_id, ride_code, driver_id, kind, title, amount, driver_share, status, created, updated)
     VALUES (?, ?, ?, ?, ?, 'iptal', ?, ?, ?, 'acik', ?, ?)`
  ).bind(ch.id, pax.id, row.id, row.code, row.driver_id || '', ch.title, ch.amount, share, Date.now(), Date.now()).run();
  let charged = 'cari', err = '';
  if (savedCard(pax)) {
    const c = await chargeSavedCard(env, pax, ch, row.pickup, ipAddr || '');
    if (c.ok) { await settleCharges(env, [ch.id], 'kart_oto', { provider: 'iyzico', pay_id: c.pay_id }); charged = 'kart'; }
    else { err = c.error; await env.DB.prepare('UPDATE pax_charges SET error = ? WHERE id = ?').bind(err, ch.id).run(); }
  }
  return { fee: ch.amount, charged, driver_share: share, error: err };
}
async function paxDebt(env, paxId) {
  const rows = (await env.DB.prepare(
    "SELECT id, ride_id, ride_code, title, amount, created, error FROM pax_charges WHERE passenger_id = ? AND status = 'acik' ORDER BY created ASC"
  ).bind(paxId).all()).results || [];
  return { total: Math.round(rows.reduce((a, r) => a + num(r.amount), 0) * 100) / 100, items: rows };
}
function savedCard(u) {
  return u && u.card_user_key && u.card_token ? { last4: u.card_last4 || '', brand: u.card_brand || '', saved_at: u.card_saved_at || null } : null;
}
async function deleteSavedCardAtProvider(env, pax) {
  if (!pax || !pax.card_user_key || !pax.card_token) return { ok: true };
  const cfg = await payCfg(env);
  if (!cfg.iyzico.ready) return { ok: false, error: 'Kayıtlı kart ödeme kuruluşundan silinemedi: iyzico bağlantısı hazır değil.' };
  try {
    const result = await iyzicoCall(env, cfg.iyzico, '/cardstorage/card', {
      locale: 'tr', conversationId: pax.id, cardUserKey: pax.card_user_key, cardToken: pax.card_token
    }, 'DELETE');
    if (result && result.status === 'success') return { ok: true };
    return { ok: false, error: String((result && (result.errorMessage || result.errorCode)) || 'iyzico kartı silme işlemini onaylamadı') };
  } catch (e) {
    return { ok: false, error: 'iyzico kart silme servisine ulaşılamadı' };
  }
}
function iyzPhone(pax) {
  const phone = normPhone(pax && pax.phone);
  return phone ? '+90' + phone.slice(1) : '';
}
function validTckn(value) {
  const s = String(value || '').replace(/\D/g, '');
  if (!/^[1-9]\d{10}$/.test(s)) return false;
  const d = s.split('').map(Number);
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  return ((odd * 7 - even) % 10 + 10) % 10 === d[9] &&
    d.slice(0, 10).reduce((sum, digit) => sum + digit, 0) % 10 === d[10];
}
function iyzBuyer(env, pax, ipAddr, addr) {
  const suppliedIdentity = String(pax && (pax.identity_number || pax.identityNumber) || '').replace(/\D/g, '');
  const testHook = typeof env.IYZICO_HOOK === 'function';
  if (!validTckn(suppliedIdentity) && !testHook) {
    return { code: 'need_identity', error: 'Kartla ödeme için T.C. kimlik numarası gerekir. Hesap ekranından ekleyip tekrar dene; nakit veya Hero Cüzdan ile de ödeyebilirsin.' };
  }
  const fmt = ms => new Date(ms || Date.now()).toISOString().slice(0, 19).replace('T', ' ');
  const parts = String(pax.name || '').trim().split(/\s+/).filter(Boolean);
  const first = parts.length > 1 ? parts.slice(0, -1).join(' ') : (parts[0] || 'HeroTaksi');
  const last = parts.length > 1 ? parts[parts.length - 1] : 'Yolcu';
  const city = 'Istanbul', a = str(addr, 100) || 'İstanbul';
  const buyerIp = !ipAddr || ipAddr === 'x' ? undefined : String(ipAddr).slice(0, 50);
  return {
    buyer: { id: pax.id, name: first, surname: last, gsmNumber: iyzPhone(pax),
      email: pax.email, identityNumber: validTckn(suppliedIdentity) ? suppliedIdentity : (testHook ? '11111111111' : undefined), lastLoginDate: fmt(Date.now()), registrationDate: fmt(pax.created),
      registrationAddress: a, ip: buyerIp, city, country: 'Turkey' },
    billingAddress: { contactName: (first + ' ' + last).trim(), city, country: 'Turkey', address: a }
  };
}
// iyzico ödeme formunun sonucunda kart saklandıysa (iyzico'da kart saklama açık ve yolcu "kartımı kaydet" dediyse) kaydet
async function rememberCard(env, paxId, d) {
  if (!paxId || !d || !d.cardUserKey || !d.cardToken) return;
  await env.DB.prepare('UPDATE passengers SET card_user_key = ?, card_token = ?, card_last4 = ?, card_brand = ?, card_saved_at = ? WHERE id = ?')
    .bind(str(d.cardUserKey, 100), str(d.cardToken, 100), str(d.lastFourDigits, 4), str(d.cardAssociation || d.cardFamily, 30), Date.now(), paxId).run();
}
// Kayıtlı karttan 3D'siz çekim (iyzico /payment/auth · paymentCard: cardUserKey + cardToken)
async function chargeSavedCard(env, pax, ch, addr, ipAddr) {
  const cfg = await payCfg(env);
  if (!cfg.iyzico.ready) return { ok: false, error: 'iyzico tanımlı değil' };
  if (!savedCard(pax)) return { ok: false, error: 'Kayıtlı kart yok' };
  if (!iyzPhone(pax)) return { ok: false, error: 'Karttan çekim için hesabına geçerli cep telefonu ekle.' };
  const price = money2(ch.amount);
  const b = iyzBuyer(env, await withIdentity(env, pax), ipAddr, addr);
  if (b.error) return { ok: false, error: b.error, code: b.code };
  const req = {
    locale: 'tr', conversationId: ch.id, price, paidPrice: price, currency: 'TRY', installment: 1, basketId: ch.id,
    paymentChannel: 'WEB', paymentGroup: 'PRODUCT', paymentCard: { cardUserKey: pax.card_user_key, cardToken: pax.card_token },
    buyer: b.buyer, billingAddress: b.billingAddress,
    basketItems: [{ id: ch.item || 'iptal', name: ch.title || 'İptal ücreti', category1: 'Ulaşım', itemType: 'VIRTUAL', price }]
  };
  let d;
  try { d = await iyzicoCall(env, cfg.iyzico, '/payment/auth', req); } catch (e) { d = { status: 'failure', errorMessage: 'Ödeme sağlayıcısına ulaşılamadı' }; }
  const ok = d && d.status === 'success' && d.paymentStatus === 'SUCCESS' && String(d.fraudStatus) === '1' &&
    Math.abs(Number(d.paidPrice) - num(ch.amount)) < 0.01;
  return ok ? { ok: true, pay_id: String(d.paymentId || '') } : { ok: false, error: String((d && (d.errorMessage || d.errorCode)) || 'Kart çekimi onaylanmadı').slice(0, 300) };
}
// Borç kalemlerini ödendi say. method: kart_oto · kart · sonraki_kart · sonraki_nakit · yonetici_nakit
async function settleCharges(env, ids, method, o = {}) {
  const now = Date.now();
  if (!Array.isArray(ids) || !ids.length) return 0;
  // Tüm açık borç kalemlerini aynı transaction'da kapat; ödeme başarılıyken yarım
  // bir borç listesi bırakma. D1 ve Natro/SQLite aynı atomiklik garantisini sağlar.
  const stmts = ids.map(id => env.DB.prepare(
    `UPDATE pax_charges SET status = 'odendi', method = ?, provider = ?, pay_id = ?, collector_driver_id = ?, collect_ride_id = ?,
       note = CASE WHEN ? != '' THEN ? ELSE note END, error = '', paid_at = ?, updated = ? WHERE id = ? AND status = 'acik'`
  ).bind(method, o.provider || '', o.pay_id || '', o.collector || '', o.ride || '', o.note || '', o.note || '', now, now, id));
  const results = await env.DB.batch(stmts);
  let n = 0;
  for (let i = 0; i < ids.length; i++) {
    const r = results[i] || {};
    if (r.meta && r.meta.changes) n++;
    else {
      // Aynı borç daha önce başka bir yoldan ödendiyse olası mükerrer tahsilatı işaretle.
      await env.DB.prepare("UPDATE pax_charges SET note = 'Mükerrer ödeme olabilir (' || ? || ') · iade gerekebilir', updated = ? WHERE id = ? AND status = 'odendi' AND method != ?")
        .bind(method, now, ids[i], method).run();
    }
  }
  return n;
}
function parseIds(v) { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a.map(x => str(x, 60)).filter(Boolean) : []; } catch (e) { return []; } }
// Borç ödemesi (Ödeme ekranından) tamamlandıysa kalemleri kapat
async function finishDebtPayment(env, payRef, provider, ok, payId, err, d) {
  const p = await env.DB.prepare('SELECT * FROM pax_payments WHERE pay_ref = ? AND provider = ?').bind(payRef, provider).first();
  if (!p) return null;
  if (p.status === 'success') return p;
  const now = Date.now();
  if (!ok) {
    await env.DB.prepare("UPDATE pax_payments SET status = 'failed', error = ?, updated = ? WHERE id = ?").bind(String(err || '').slice(0, 300), now, p.id).run();
    return { ...p, status: 'failed' };
  }
  const ids = parseIds(p.charge_ids);
  const statements = [
    env.DB.prepare("UPDATE pax_payments SET status = 'success', pay_id = ?, error = '', updated = ? WHERE id = ? AND status != 'success'")
      .bind(payId || '', now, p.id),
    ...ids.map(id => env.DB.prepare("UPDATE pax_charges SET status = 'odendi', method = 'kart', provider = ?, pay_id = ?, collector_driver_id = '', collect_ride_id = '', error = '', paid_at = ?, updated = ? WHERE id = ? AND status = 'acik'")
      .bind(provider, payId || '', now, now, id))
  ];
  // Ödeme kaydı ve bağlı borçların tamamı aynı transaction'da kapanır.
  const results = await env.DB.batch(statements);
  if (!results[0] || !results[0].meta || !results[0].meta.changes) {
    const latest = await env.DB.prepare('SELECT status FROM pax_payments WHERE id = ?').bind(p.id).first();
    return { ...p, status: latest && latest.status || p.status };
  }
  for (let i = 0; i < ids.length; i++) {
    const r = results[i + 1] || {};
    if (!r.meta || !r.meta.changes) {
      await env.DB.prepare("UPDATE pax_charges SET note = 'Mükerrer ödeme olabilir (kart) · iade gerekebilir', updated = ? WHERE id = ? AND status = 'odendi' AND method != 'kart'")
        .bind(now, ids[i]).run();
    }
  }
  if (provider === 'iyzico') await rememberCard(env, p.passenger_id, d);
  return { ...p, status: 'success' };
}
// Sipay'in geri dönüşü (return_url / cancel_url): sonucu Sipay'den sorgula, tutar eşleşirse yolculuğu ödendi say, uygulamaya yönlendir
async function sipayReturn(request, env, url, ctx) {
  const f = {};
  url.searchParams.forEach((v, k) => { f[k] = v; });
  if (request.method === 'POST') {
    try {
      const ct = request.headers.get('content-type') || '';
      if (/json/.test(ct)) Object.assign(f, await request.json());
      else (await request.formData()).forEach((v, k) => { f[k] = String(v); });
    } catch (e) { /* boş */ }
  }
  const invoice = String(f.invoice_id || '').trim().slice(0, 80);
  const back = (ok, id, msg) => Response.redirect(appUrl(env) + '/?odeme=' + (ok ? 'ok' : 'hata') + (id ? '&ride=' + encodeURIComponent(id) : '') +
    (msg ? '&m=' + encodeURIComponent(String(msg).slice(0, 160)) : ''), 303);
  if (!invoice) return back(false, '', 'Ödeme sonucu alınamadı');
  let row = await env.DB.prepare("SELECT * FROM rides WHERE pay_ref = ? AND payment = 'kart' AND COALESCE(pay_provider, 'sipay') IN ('sipay', '')").bind(invoice).first();
  let pp = null;
  if (!row) {
    pp = await env.DB.prepare("SELECT * FROM pax_payments WHERE pay_ref = ? AND provider = 'sipay'").bind(invoice).first();
    if (!pp) return back(false, '', 'Ödeme kaydı bulunamadı');
    if (pp.status === 'success') return pp.kind === 'bakiye' ? topupBack(env, true) : Response.redirect(appUrl(env) + '/?odeme=ok&borc=1', 303);
    row = { id: '', charged: pp.amount, paid: 0 };
  }
  if (row.paid) return back(true, row.id);
  // Kesin sonuç her zaman sunucudan sunucuya sorgulanır; adres çubuğundaki "status" tek başına güvenilmez
  let d;
  try {
    d = await sipay(env, '/ccpayment/api/checkstatus', {
      merchant_key: env.SIPAY_MERCHANT_KEY || '', invoice_id: invoice, include_pending_status: true, app_lang: 'tr',
      hash_key: env.SIPAY_APP_SECRET ? await sipayHash(env.SIPAY_APP_SECRET, [invoice, env.SIPAY_MERCHANT_KEY]) : ''
    });
  } catch (e) { d = { status_code: 0, message: 'Ödeme sağlayıcısına ulaşılamadı' }; }
  const paidOk = d && Number(d.status_code) === 100 && String(d.transaction_status).toLowerCase() === 'completed' &&
    (!d.invoice_id || String(d.invoice_id) === invoice) && Math.abs(Number(d.transaction_amount) - num(row.charged)) < 0.01;
  const now = Date.now();
  if (pp) {
    const whyP = paidOk ? '' : (f.r === 'iptal' ? 'Ödeme iptal edildi' : (d && (d.original_bank_error_description || d.reason || d.message || d.status_description)) || 'Ödeme doğrulanamadı');
    if (pp.kind === 'bakiye') {
      await finishTopup(env, pp, paidOk, String((d && (d.order_id || d.transaction_id)) || ''), whyP);
      return topupBack(env, paidOk, whyP);
    }
    await finishDebtPayment(env, invoice, 'sipay', paidOk, String((d && (d.order_id || d.transaction_id)) || ''), whyP);
    return Response.redirect(appUrl(env) + '/?odeme=' + (paidOk ? 'ok' : 'hata') + '&borc=1' + (whyP ? '&m=' + encodeURIComponent(String(whyP).slice(0, 160)) : ''), 303);
  }
  if (!paidOk) {
    const pending = d && String(d.transaction_status).toLowerCase() === 'pending';
    const why = f.r === 'iptal' ? 'Ödeme iptal edildi'
      : (d && (d.original_bank_error_description || d.reason || d.message || d.status_description)) || 'Ödeme doğrulanamadı';
    await env.DB.prepare("UPDATE rides SET pay_status = ?, pay_error = ?, updated = ? WHERE id = ? AND paid = 0")
      .bind(pending ? 'pending' : 'failed', String(why).slice(0, 300), now, row.id).run();
    return back(false, row.id, why);
  }
  const paymentId = String(d.order_id || d.transaction_id || '');
  const finalized = await finalizeRideCardPayment(env, row, 'sipay', paymentId, now);
  if (!finalized) {
    const latest = await env.DB.prepare('SELECT paid FROM rides WHERE id = ?').bind(row.id).first();
    if (!latest || !latest.paid) return back(false, row.id, 'Ödeme kaydı tamamlanamadı; lütfen destekle iletişime geç');
  }
  await activatePaidQueuedRide(env, ctx, row.id, now);
  // Davet kampanyası: ödül hatası tahsilatı geri çevirmez
  try { await refOnCardRide(env, row.id); } catch (e) { console.error('davet', e && e.message); }
  return back(true, row.id);
}


function plateKey(v) { return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
async function shiftConfig(env) {
  const r = await env.DB.prepare('SELECT shift_max_minutes, shift_warn_minutes, shift_rest_minutes FROM settings WHERE id = 1').first();
  const maxMinutes = clampInt(r && r.shift_max_minutes, 60, 720, 600);
  return {
    maxMinutes,
    warnMinutes: clampInt(r && r.shift_warn_minutes, 30, maxMinutes, Math.min(480, maxMinutes)),
    // Geçici test anahtarı: '0' dinlenme kilidini pasife alır; '1' ile yeniden etkinleşir.
    restMinutes: env.DRIVER_REST_ENFORCED === '0' ? 0 : clampInt(r && r.shift_rest_minutes, 0, 1440, 480)
  };
}
// ===================== HeroTaksi yüz motoru (otomatik selfie onayı) =====================
// Yüz parmak izi (128 sayılık vektör) açık kaynak modelle cihazda çıkarılır (brand/yuz, MIT).
// Referans yalnızca yönetim panelinde, yöneticinin yüklediği profil fotoğrafından üretilir; sürücü referansı
// değiştiremez ve göremez. Eşleşme kararını sunucu verir. Fotoğraflar hiçbir dış servise gönderilmez.
const FACE_DIM = 128;
function parseFaceDesc(v) {
  if (!Array.isArray(v) || v.length !== FACE_DIM) return null;
  const out = new Array(FACE_DIM);
  let n2 = 0;
  for (let i = 0; i < FACE_DIM; i++) {
    const x = Number(v[i]);
    if (!Number.isFinite(x) || Math.abs(x) > 1) return null;
    out[i] = Math.round(x * 100000) / 100000;
    n2 += x * x;
  }
  const norm = Math.sqrt(n2);
  return norm >= 0.3 && norm <= 3 ? out : null;
}
function faceDist(a, b) {
  let s = 0;
  for (let i = 0; i < FACE_DIM; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}
function storedDesc(v) { try { return parseFaceDesc(JSON.parse(String(v || ''))); } catch (e) { return null; } }
async function faceConfig(env) {
  let r = null;
  try { r = await env.DB.prepare('SELECT face_auto, face_threshold, face_reject FROM settings WHERE id = 1').first(); } catch (e) { r = null; }
  const thr = Number(r && r.face_threshold), rej = Number(r && r.face_reject);
  const threshold = Number.isFinite(thr) && thr >= 0.3 && thr <= 0.6 ? thr : 0.5;
  return {
    auto: !(r && Number(r.face_auto) === 0),
    threshold,
    reject: Number.isFinite(rej) && rej >= threshold && rej <= 0.9 ? rej : Math.max(threshold, 0.65)
  };
}
// Selfie için otomatik karar: { status, auto, dist, flag }
//   approved/auto : canlılık geçti, rıza var, mesafe eşiğin altında
//   pending       : referans yok, rıza yok, belirsiz, eşleşmedi, şüpheli → yönetici incelemesi (bugünkü akış)
async function faceDecision(env, d, face, cfg) {
  const out = { status: 'pending', auto: 0, dist: null, flag: '' };
  if (!face) return out;
  if (!cfg.auto) { out.flag = 'kapali'; return out; }
  if (!face.consent) { out.flag = 'riza_yok'; return out; }
  const ref = storedDesc(d.face_ref);
  if (!ref) { out.flag = 'referans_yok'; return out; }
  out.dist = Math.round(faceDist(face.desc, ref) * 10000) / 10000;
  if (!face.live) { out.flag = 'canlilik'; return out; }
  // Otomatik onay yalnızca sunucunun bu selfie için verdiği, süresi dolmamış ve kullanılmamış oturumla verilir
  if (!face.session) { out.flag = 'oturum'; return out; }
  // Profil fotoğrafının kendisi ya da ondan üretilmiş vektör gönderildiyse canlı selfie değildir
  if (out.dist < 0.08) { out.flag = 'fazla_benzer'; return out; }
  // Aynı vektörün tekrar gönderilmesi (kayıttan oynatma) engellenir
  // Kısa süreli tekrar gönderim koruması: haftalar önceki aynı sürücü yüz vektörü yeni doğrulamayı engellememeli.
  const prev = (await env.DB.prepare('SELECT face_desc FROM driver_identity_checks WHERE driver_id = ? AND face_desc IS NOT NULL AND created > ? ORDER BY created DESC LIMIT 20')
    .bind(d.id,Date.now()-10*60000).all()).results || [];
  for (const p of prev) { const pd = storedDesc(p.face_desc); if (pd && faceDist(pd, face.desc) < 0.02) { out.flag = 'tekrar'; return out; } }
  if (out.dist <= cfg.threshold) { out.status = 'approved'; out.auto = 1; return out; }
  out.flag = out.dist > cfg.reject ? 'eslesmedi' : 'belirsiz';
  return out;
}
// ---- selfie sırasında araç durmuş olmalı ----
// Sürücü uygulaması selfie ekranı açıkken telefonun konumunu izler ve özetini gönderir:
// { first:{lat,lon,acc,t}, last:{lat,lon,acc,t}, max_speed (m/sn, bilinmiyorsa null), n (konum sayısı) }
const STILL_MAX_SPEED = 1.5;     // m/sn ≈ 5 km/sa: bunun üstü "hareket halinde"
const STILL_MIN_SPAN = 3000;     // en az 3 sn izlenmiş olmalı
const STILL_MAX_ACC = 100;       // son konum en çok 100 m hassasiyetli olmalı
function parseMotion(m) {
  if (!m || typeof m !== 'object') return null;
  const fix = f => {
    if (!f || typeof f !== 'object') return null;
    const lat = Number(f.lat), lon = Number(f.lon), acc = Number(f.acc), t = Number(f.t);
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && acc >= 0 && acc <= 5000 && t > 0)) return null;
    return { lat, lon, acc, t };
  };
  const a = fix(m.first), b = fix(m.last), n = Number(m.n);
  if (!a || !b || !(n >= 2) || b.t < a.t) return null;
  const sp = m.max_speed == null ? 0 : Number(m.max_speed);
  if (!Number.isFinite(sp) || sp < 0) return null;
  const moved = haversineKm(a.lat, a.lon, b.lat, b.lon) * 1000;
  const slack = Math.max(20, Math.min(60, a.acc + b.acc));
  return {
    speed: Math.round(sp * 100) / 100, moved: Math.round(moved),
    weak: b.acc > STILL_MAX_ACC || b.t - a.t < STILL_MIN_SPAN,
    moving: sp > STILL_MAX_SPEED || moved > slack
  };
}

const FACE_FLAG_TEXT = {
  kapali: 'Otomatik onay kapalı', riza_yok: 'Sürücü otomatik eşleştirmeye rıza vermedi', referans_yok: 'Profil fotoğrafının yüz referansı yok',
  canlilik: 'Canlılık testi geçilmedi', fazla_benzer: 'Profil fotoğrafının kendisi olabilir', tekrar: 'Daha önce gönderilmiş görüntü',
  eslesmedi: 'Yüz eşleşmedi', belirsiz: 'Eşleşme belirsiz', oturum: 'Selfie oturumu geçersiz ya da süresi dolmuş'
};
// Selfie oturumu: canlılık testi en az 2 sn sürer, oturum en çok 3 dk geçerlidir ve bir kez kullanılır
const FACE_SESSION_MIN_MS = 2000, FACE_SESSION_TTL_MS = 3 * 60000;
async function claimFaceSession(env, driverId, sid, now) {
  sid = String(sid || '').slice(0, 60);
  if (!/^[0-9a-f-]{36}$/i.test(sid)) return false;
  const r = await env.DB.prepare('UPDATE driver_face_sessions SET used_at=? WHERE id=? AND driver_id=? AND used_at IS NULL AND created<=? AND created>=?')
    .bind(now, sid, driverId, now - FACE_SESSION_MIN_MS, now - FACE_SESSION_TTL_MS).run();
  return !!(r.meta && r.meta.changes);
}

async function activeShift(env, driverId) {
  return env.DB.prepare("SELECT * FROM driver_shifts WHERE driver_id = ? AND status = 'active' ORDER BY started_at DESC LIMIT 1").bind(driverId).first();
}
async function driverShiftUsage(env, driverId, now) {
  const dayStart = istanbulDayStart();
  const r = await env.DB.prepare(`SELECT COALESCE(SUM(
    CASE WHEN ended_at IS NULL THEN MAX(0, ? - MAX(started_at, ?))
    ELSE MAX(0, MIN(ended_at, ?) - MAX(started_at, ?)) END
  ), 0) AS ms FROM driver_shifts WHERE driver_id = ? AND started_at < ? AND (ended_at IS NULL OR ended_at > ?)`)
    .bind(now, dayStart, now, dayStart, driverId, now, dayStart).first();
  return Math.max(0, num(r && r.ms));
}
function b64Bytes(s) {
  const raw = atob(s), out = new Uint8Array(raw.length);
  for (let i=0;i<raw.length;i++) out[i]=raw.charCodeAt(i);
  return out;
}
function bytesB64(a) {
  let raw=''; for (const b of new Uint8Array(a)) raw+=String.fromCharCode(b);
  return btoa(raw);
}
async function selfieKey(env) {
  const raw = String(env.SELFIE_ENCRYPTION_KEY || '');
  if (!raw) throw new Error('SELFIE_ENCRYPTION_KEY tanımlı değil');
  const key = b64Bytes(raw);
  if (key.length !== 32) throw new Error('SELFIE_ENCRYPTION_KEY 32 bayt base64 olmalı');
  return crypto.subtle.importKey('raw', key, {name:'AES-GCM'}, false, ['encrypt','decrypt']);
}
async function encryptSelfie(env, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await selfieKey(env);
  const enc = await crypto.subtle.encrypt({name:'AES-GCM',iv}, key, b64Bytes(data));
  return { enc:bytesB64(enc), iv:bytesB64(iv) };
}
async function decryptSelfie(env, enc, iv) {
  const key = await selfieKey(env);
  const raw = await crypto.subtle.decrypt({name:'AES-GCM',iv:b64Bytes(iv)}, key, b64Bytes(enc));
  return bytesB64(raw);
}
// T.C. kimlik numarası ayrı anahtarla şifrelenir; selfie anahtarı kullanılmaz.
async function identityKeyOrNull(env) {
  const raw = String(env.IDENTITY_ENCRYPTION_KEY || '');
  if (!raw) return null;
  const key = b64Bytes(raw);
  if (key.length !== 32) return null;
  return crypto.subtle.importKey('raw', key, {name:'AES-GCM'}, false, ['encrypt','decrypt']);
}
async function encryptIdentity(env, value) {
  const key = await identityKeyOrNull(env);
  if (!key) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = await crypto.subtle.encrypt({name:'AES-GCM',iv}, key, new TextEncoder().encode(String(value)));
  return { enc: bytesB64(enc), iv: bytesB64(iv) };
}
async function decryptIdentity(env, enc, iv) {
  if (!enc || !iv) return '';
  const key = await identityKeyOrNull(env);
  if (!key) return '';
  try {
    const raw = await crypto.subtle.decrypt({name:'AES-GCM',iv:b64Bytes(iv)}, key, b64Bytes(enc));
    return new TextDecoder().decode(raw);
  } catch (e) { return ''; }
}
// Yalnızca son iki hane görünür; tam numara istemciye hiç dönmez.
function maskTckn(value) {
  const d = String(value == null ? '' : value).replace(/\D/g, '');
  return d.length === 11 ? '*********' + d.slice(-2) : '';
}
// iyzBuyer düz TCKN bekler; şifreli kaydı yalnızca bu yardımcı çözer.
async function withIdentity(env, pax) {
  if (!pax) return pax;
  const identity = await decryptIdentity(env, pax.identity_enc, pax.identity_iv);
  return identity ? Object.assign({}, pax, { identity_number: identity }) : pax;
}
async function hasActiveRide(env, driverId) {
  return !!(await env.DB.prepare("SELECT id FROM rides WHERE driver_id = ? AND status IN ('accepted','arriving','arrived','riding') LIMIT 1").bind(driverId).first());
}
async function requireActiveShift(env, driverId) {
  // Yerel otomasyon testleri eski sürücü akışlarını doğrular; bu bypass yalnız TRIP_TEST=1 test sunucusunda açıktır.
  if (env.TRIP_TEST === '1') return { ok:true, testBypass:true };
  const shift = await activeShift(env, driverId);
  if (!shift) return { ok:false, error:'Vardiyan başlamamış. Önce kimlik kontrolünü tamamlayıp çevrimiçi ol.', code:'shift_required' };
  const cfg = await shiftConfig(env), now = Date.now();
  const used = await driverShiftUsage(env, driverId, now);
  const continuous = Math.max(0, now - num(shift.started_at));
  if (used >= cfg.maxMinutes * 60000 || continuous >= cfg.maxMinutes * 60000) {
    if (!(await hasActiveRide(env, driverId))) {
      await env.DB.prepare("UPDATE driver_shifts SET status='ended', ended_at=?, end_reason='limit', updated=? WHERE id=? AND status='active'")
        .bind(now, now, shift.id).run();
      return { ok:false, error:'Günlük vardiya süren doldu. Yeni çağrı alamazsın.', code:'shift_limit' };
    }
  }
  return { ok:true, shift, used, config:cfg };
}

async function activeVehicle(env, driverId) {
  return env.DB.prepare("SELECT * FROM vehicles WHERE driver_id = ? AND active = 1 AND approval_status = 'approved' ORDER BY updated DESC LIMIT 1").bind(driverId).first();
}
function vehicleLabel(v) {
  if (!v) return '';
  return [[v.brand, v.model].filter(Boolean).join(' '), v.color].filter(Boolean).join(' · ');
}
const NAV_APPS = ['google', 'yandex', 'waze', 'apple'];
const PAYOUT_METHODS = ['iban', 'papara', 'nakit'];
const VEHICLE_CLASSES = ['standart', 'konfor', 'xl', 'luks'];
const DOC_KINDS = ['ehliyet', 'sofor_karti', 'ruhsat', 'ibb_taksi_ruhsati', 'sigorta', 'muayene', 'src', 'psikoteknik', 'adli_sicil', 'fotograf', 'diger'];
const DOC_MAX = 1500000; // base64 uzunluğu (~1,1 MB dosya)
const PHOTO_MAX = 200000; // sürücü profil fotoğrafı (base64, ~150 KB)
const B64_RE = /^[A-Za-z0-9+/=]+$/;
function cleanB64(v) { return String(v || '').replace(/^data:[^,]*,/, ''); }

// ---- sürücü başvurusu ----
// Diğer taksi uygulamalarının (BiTaksi, Uber Taksi) ve İBB şoför kartının istediği bilgiler esas alındı.
const APP_DOC_KINDS = ['fotograf', 'ehliyet', 'sofor_karti', 'adli_sicil', 'ruhsat', 'ibb_taksi_ruhsati', 'sigorta', 'src', 'psikoteknik'];
// Adli sicil, SRC ve psikoteknik başvuru sırasında isteğe bağlıdır. Şoför kartı belge veya numara ile sunulur.
const APP_REQUIRED = ['fotograf', 'ehliyet'];
const APP_VEHICLE = ['kendi', 'calisiyor', 'yok'];
const APP_STATUS = ['yeni', 'inceleniyor', 'onaylandi', 'reddedildi'];
// Gizlilik politikası: reddedilen başvuruların belgeleri 6 ay sonra silinir (yönetim paneli açıldıkça, günde bir kez)
let lastPurge = 0;
async function purgeOldApplications(env) {
  if (Date.now() - lastPurge < 86400000) return;
  lastPurge = Date.now();
  const cut = Date.now() - 183 * 86400000;
  await env.DB.prepare(
    "DELETE FROM app_docs WHERE app_id IN (SELECT id FROM applications WHERE status = 'reddedildi' AND updated < ?)"
  ).bind(cut).run();
  await env.DB.prepare(
    "UPDATE applications SET phone = '', email = '', message = '', ip = '' WHERE status = 'reddedildi' AND updated < ? AND email != ''"
  ).bind(cut).run();
}
function publicApplication(a) {
  if (!a) return null;
  const { akey, ip, ...rest } = a;
  return rest;
}

// ---- sürücünün yolcu hakkındaki şikâyeti ve yolcuya bildirimi ----
// ---- Hero Destek: konular, destek hattı, talepler ----
// Konu listesi rakiplerin (Uber, Bolt, BiTaksi) yardım bölümleri örnek alınarak hazırlandı.
// "guvenlik" konusu öncelikli: yönetim panelinde en üstte ve kırmızı görünür.
const SUPPORT_TOPICS = {
  p: [
    ['odeme', '💳', 'Ödeme ve ücret', 'Fazla ücret, kart çekimi, makbuz'],
    ['iptal', '↩️', 'İptal ve iptal ücreti', 'Yolculuk iptali, haksız iptal ücreti'],
    ['surucu', '🚕', 'Sürücü ve araç', 'Sürücü davranışı, araç, rota'],
    ['guvenlik', '🛡️', 'Yol güvenliği', 'Kaza, tehlikeli sürüş, kendini güvende hissetmeme'],
    ['kayip', '🎒', 'Kayıp eşya', 'Araçta bir şey unuttum'],
    ['cuzdan', '👛', 'Hero Cüzdan ve kampanyalar', 'Bakiye, indirim, kampanya'],
    ['hesap', '👤', 'Hesap ve giriş', 'Giriş, şifre, hesap silme'],
    ['uygulama', '📱', 'Uygulama sorunu', 'Hata, harita, bildirim'],
    ['oneri', '💡', 'Öneri ve görüş', 'Bize fikrini yaz'],
    ['diger', '💬', 'Diğer', 'Başka bir konu']
  ],
  d: [
    ['hakedis', '💰', 'Hakediş ve ödemeler', 'Kazanç, kesinti, banka ödemesi'],
    ['yolcu', '🙋', 'Yolcuyla ilgili sorun', 'Yolcu davranışı, gelmeyen yolcu, ödeme'],
    ['guvenlik', '🛡️', 'Yol güvenliği', 'Kaza, tehdit, kendini güvende hissetmeme'],
    ['belge', '📄', 'Belgeler ve araç', 'Ehliyet, ruhsat, plaka, araç değişikliği'],
    ['vardiya', '🪪', 'Vardiya ve kimlik doğrulama', 'Selfie, çevrimiçi olamama'],
    ['seviye', '⭐', 'Seviye ve puan', 'Kahraman seviyesi, yıldızlar'],
    ['hesap', '👤', 'Hesap ve giriş', 'Giriş, şifre, bilgilerim'],
    ['uygulama', '📱', 'Uygulama sorunu', 'Hata, harita, bildirim, navigasyon'],
    ['oneri', '💡', 'Öneri ve görüş', 'Bize fikrini yaz'],
    ['diger', '💬', 'Diğer', 'Başka bir konu']
  ]
};
const SUPPORT_STATUS = ['acik', 'yanitlandi', 'kapandi'];
function supportTopic(role, key) { const t = (SUPPORT_TOPICS[role] || []).find(x => x[0] === key); return t ? t[2] : ''; }
async function supportConfig(env) {
  const c = await env.DB.prepare('SELECT phone, hours, email, whatsapp FROM support_config WHERE id = 1').first().catch(() => null);
  return {
    phone: (c && c.phone) || '',
    hours: (c && c.hours) || '',
    email: (c && c.email) || 'info@herotaksi.com.tr',
    whatsapp: (c && c.whatsapp) || ''
  };
}
function supportBody(v) { return String(v || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, 1500); }
const COMPLAINT_REASONS = {
  gelmedi: 'Yolcu gelmedi / çok bekletti',
  iptal: 'Son anda iptal etti',
  odeme: 'Ödeme yapmadı / eksik ödedi',
  davranis: 'Kaba ya da saygısız davranış',
  hasar: 'Araca zarar verdi / kirletti',
  guvenlik: 'Güvenliğimi tehdit etti',
  diger: 'Diğer'
};
const COMPLAINT_STATUS = ['yeni', 'inceleniyor', 'kapandi'];
const NOTIFY_REASONS = {
  esya: 'Araçta eşyan kaldı',
  odeme: 'Ödeme hakkında',
  bekleme: 'Bekleme / gecikme hakkında',
  tesekkur: 'Teşekkürler',
  diger: 'Sürücünden mesaj'
};
const COMPLAINT_WINDOW = 7 * 86400000;  // şikâyet: yolculuktan sonra 7 gün
const NOTIFY_WINDOW = 24 * 3600000;     // yolcuya bildirim: yolculuktan sonra 24 saat
const NOTIFY_PER_RIDE = 3;

// Komisyon: sabit %8. (Eski "ilk 10 yolculuk komisyonsuz" kampanyası 2026-12'de kaldırıldı; yönetici bir sürücüye
// elle komisyonsuz yolculuk hakkı tanımlayabilir: drivers.free_rides.)
const COMMISSION_RATE = 8;
const FREE_RIDES = 0;
// ---- Kahraman seviyeleri: son 90 gündeki tamamlanan yolculuk sayısı ve yolcu puanı ortalamasına göre ----
// Puan şartı en az LEVEL_MIN_RATED puanlı yolculuktan sonra aranır (yeni sürücü az puanla geri düşmesin).
const LEVEL_DAYS = 90, LEVEL_MIN_RATED = 10;
const LEVELS = [
  { key: 'acemi', name: 'Acemi Kahraman', icon: '🌱', trips: 0, rating: 0 },
  { key: 'kahraman', name: 'Kahraman', icon: '🦸', trips: 25, rating: 4.5 },
  { key: 'super', name: 'Süper Kahraman', icon: '⚡', trips: 100, rating: 4.7 },
  { key: 'ultra', name: 'Ultra Kahraman', icon: '🔥', trips: 300, rating: 4.8 },
  { key: 'efsane', name: 'Efsane Kahraman', icon: '👑', trips: 600, rating: 4.9 }
];
function levelOf(trips, rating, rated) {
  const okRating = (need) => !need || rated < LEVEL_MIN_RATED || rating >= need;
  let i = 0;
  for (let k = LEVELS.length - 1; k > 0; k--) { if (trips >= LEVELS[k].trips && okRating(LEVELS[k].rating)) { i = k; break; } }
  const cur = LEVELS[i], next = LEVELS[i + 1] || null;
  return {
    key: cur.key, name: cur.name, icon: cur.icon, idx: i, trips, rating: Math.round(rating * 100) / 100, rated, days: LEVEL_DAYS,
    next: next ? { key: next.key, name: next.name, icon: next.icon, trips: next.trips, rating: next.rating,
      tripsLeft: Math.max(0, next.trips - trips), ratingOk: okRating(next.rating) } : null,
    progress: next ? Math.max(0, Math.min(1, (trips - cur.trips) / Math.max(1, next.trips - cur.trips))) : 1
  };
}
// ---- Seviye ayrıcalığı: çağrı önceliği ----
// Yeni çağrı ilk saniyelerde yalnızca belirli seviyedeki yakın sürücülere görünür; yakında böyle boşta bir sürücü
// yoksa çağrı beklemeden herkese açılır (yolcu bekletilmez). Gece öncelik daha uzun ve Ultra + Efsane'ye.
const PRIORITY = {
  night: { from: 22, to: 6, minLevel: 3, sec: 15 },   // 22:00–06:00 İstanbul · Ultra ve Efsane Kahraman · 15 sn
  day: { minLevel: 4, sec: 5 }                          // gündüz · Efsane Kahraman · 5 sn
};
LEVELS[3].perk = 'Gece çağrılarında öncelik';
LEVELS[4].perk = 'Gece ve gündüz çağrılarında öncelik';
function priorityNow(ms) {
  const h = new Date((ms || Date.now()) + IST).getUTCHours();
  const n = PRIORITY.night;
  return (n.from > n.to ? (h >= n.from || h < n.to) : (h >= n.from && h < n.to)) ? Object.assign({ night: true }, n) : Object.assign({ night: false }, PRIORITY.day);
}
// çağrının binme noktasına yakın (ilk tur yarıçapı), çevrim içi ve boşta, yeterli seviyede sürücü var mı
async function priorityDriverNear(env, r, minLevel, km) {
  if (r.pickup_lat == null) return false;
  const dLat = km / 111, dLon = km / (111 * Math.cos(r.pickup_lat * Math.PI / 180));
  const rows = (await env.DB.prepare(
    `SELECT d.id, d.last_lat, d.last_lon FROM drivers d
     WHERE d.status = 'active' AND COALESCE(d.level_idx, 0) >= ? AND d.last_at > ?
       AND d.last_lat BETWEEN ? AND ? AND d.last_lon BETWEEN ? AND ?
       AND EXISTS (SELECT 1 FROM vehicles v WHERE v.driver_id = d.id AND v.active = 1 AND v.approval_status = 'approved' AND v.class = ?)
       AND NOT EXISTS (SELECT 1 FROM rides x WHERE x.driver_id = d.id AND x.status IN ('accepted', 'arriving', 'arrived', 'riding'))
     LIMIT 20`
  ).bind(minLevel, Date.now() - 90000, r.pickup_lat - dLat, r.pickup_lat + dLat, r.pickup_lon - dLon, r.pickup_lon + dLon, r.vehicle || 'standart').all()).results || [];
  return rows.some(d => haversineKm(d.last_lat, d.last_lon, r.pickup_lat, r.pickup_lon) <= km);
}

async function driverLevel(env, driverId) {
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS trips, COALESCE(AVG(CASE WHEN stars > 0 THEN stars END), 0) AS rating,
            COALESCE(SUM(CASE WHEN stars > 0 THEN 1 ELSE 0 END), 0) AS rated
     FROM rides WHERE status = 'done' AND driver_id = ? AND updated >= ?`
  ).bind(driverId, Date.now() - LEVEL_DAYS * 86400000).first();
  const lv = levelOf(num(r && r.trips), num(r && r.rating), num(r && r.rated));
  try { await env.DB.prepare('UPDATE drivers SET level_idx = ? WHERE id = ? AND COALESCE(level_idx, -1) != ?').bind(lv.idx, driverId, lv.idx).run(); } catch (e) { /* yoksay */ }
  return lv;
}
// yolcu puanı (sürücülerin verdiği): ortalama ve sayı
async function paxRatings(env, ids) {
  const out = {};
  ids = Array.from(new Set(ids.filter(Boolean))).slice(0, 50);
  if (!ids.length) return out;
  const rows = (await env.DB.prepare(
    `SELECT passenger_id AS id, AVG(pax_stars) AS rating, COUNT(*) AS n FROM rides
     WHERE pax_stars > 0 AND passenger_id IN (${ids.map(() => '?').join(',')}) GROUP BY passenger_id`
  ).bind(...ids).all()).results || [];
  for (const r of rows) out[r.id] = { rating: Math.round(num(r.rating) * 100) / 100, n: num(r.n) };
  return out;
}

async function driverSummary(env, d) {
  const all = await env.DB.prepare(
    `SELECT COUNT(*) AS trips, COALESCE(SUM(fare), 0) AS fares, COALESCE(SUM(tip), 0) AS tips,
            COALESCE(AVG(CASE WHEN stars > 0 THEN stars END), 0) AS rating,
            COALESCE(SUM(CASE WHEN payment IN ('kart', 'bakiye') AND paid = 1 THEN fare + tip ELSE 0 END), 0) AS card
     FROM rides WHERE status = 'done' AND driver_id = ?`
  ).bind(d.id).first();
  const free = num(d.free_rides, FREE_RIDES);
  const paidRides = await env.DB.prepare(
    `SELECT COALESCE(SUM(fare), 0) AS f FROM (
       SELECT fare - COALESCE(tolls, 0) AS fare FROM rides WHERE status = 'done' AND driver_id = ? ORDER BY updated ASC LIMIT -1 OFFSET ?)`
  ).bind(d.id, free).first();
  const commission = Math.round(num(paidRides && paidRides.f) * COMMISSION_RATE / 100);
  // Hesap: kartla tahsil edilen HeroTaksi'de, nakit sürücüde. Bakiye > 0 → HeroTaksi sürücüye borçlu; < 0 → sürücü HeroTaksi'ye borçlu.
  const st = await env.DB.prepare(
    `SELECT COALESCE(SUM(CASE WHEN dir = 'out' THEN amount ELSE 0 END), 0) AS paidOut,
            COALESCE(SUM(CASE WHEN dir = 'in' THEN amount ELSE 0 END), 0) AS paidIn,
            COALESCE(SUM(CASE WHEN dir = 'tax' THEN amount ELSE 0 END), 0) AS taxes,
            COALESCE(SUM(CASE WHEN dir = 'adj' THEN amount ELSE 0 END), 0) AS adjust,
            COALESCE(SUM(CASE WHEN dir = 'ref' THEN amount ELSE 0 END), 0) AS refs
     FROM settlements WHERE driver_id = ?`
  ).bind(d.id).first();
  const card = all.card || 0, paidOut = num(st && st.paidOut), paidIn = num(st && st.paidIn), taxes = num(st && st.taxes);
  const adjust = num(st && st.adjust); // hakediş düzeltmeleri (+ sürücü lehine, − aleyhine)
  const refs = num(st && st.refs); // davet kampanyası ödülleri (HeroTaksi öder)
  // iptal ücretleri: bekleyen sürücünün payı (+) · başka sürücü adına yolcudan nakit alınan (−, HeroTaksi'ye ait)
  const fe = await env.DB.prepare(
    `SELECT COALESCE(SUM(CASE WHEN driver_id = ? THEN driver_share ELSE 0 END), 0) AS earned,
            COALESCE(SUM(CASE WHEN collector_driver_id = ? THEN amount ELSE 0 END), 0) AS held
     FROM pax_charges WHERE status = 'odendi' AND (driver_id = ? OR collector_driver_id = ?)`
  ).bind(d.id, d.id, d.id, d.id).first();
  const feesEarned = num(fe && fe.earned), feesHeld = num(fe && fe.held);
  return {
    trips: all.trips || 0, fares: all.fares || 0, tips: all.tips || 0,
    rating: Math.round((all.rating || 0) * 100) / 100,
    freeLeft: Math.max(0, free - (all.trips || 0)), rate: COMMISSION_RATE, commission, card,
    net: (all.fares || 0) + (all.tips || 0) - commission,
    paidOut, paidIn, taxes, adjust, refs, feesEarned, feesHeld,
    balance: Math.round((card + feesEarned - feesHeld - commission - taxes + adjust + refs - paidOut + paidIn) * 100) / 100
  };
}
function publicDriver(d) {
  if (!d) return null;
  const { pw, photo, face_ref, ...rest } = d;
  rest.photo = photo ? 'data:image/jpeg;base64,' + photo : '';
  rest.has_face_ref = !!face_ref;
  return rest;
}

// ===================== sürücü hakedişleri =====================
// Sürücüye ödeme dönemlik yapılır (BiTaksi vb. gibi): dönem kapanınca hakediş belgesi kesilir,
// kartla tahsil edilen tutardan komisyon (+ KDV'si) ve %1 gelir vergisi stopajı düşülür, kalan
// belirlenen ödeme gününde IBAN / Papara ile gönderilir. Nakit yolculukta para zaten sürücüdedir;
// bu yolculukların komisyonu da hakedişten düşülür. Sonuç eksi ya da en düşük ödeme tutarının
// altındaysa bir sonraki döneme devreder.
// Stopaj: 7524 s. Kanun · 9284 s. CB Kararı · 330 s. GV Genel Tebliği — aracı hizmet sağlayıcıların
// hizmet sağlayıcılara yaptığı ödemelerden 1.1.2025'ten itibaren %1, matrah KDV hariç tutar.
// Varsayılan günlük: İstanbul saatiyle 03:00'ten ertesi gün 03:00'e 24 saatlik dilim. Dilimin kazancı ertesi gün
// bankaya gönderilir; cuma, cumartesi ve pazar dilimlerinin ödemesi pazartesiye kalır (hafta sonu banka ödemesi yok).
const PAYOUT_PERIODS = ['gunluk', 'haftalik', 'iki_haftalik', 'aylik'];
const DAY_CUTOFF_H = 3; // günlük dilimin kesim saati (03:00)
// Resmî tatiller: bu günlerde banka ödemesi yapılmaz, ödeme tatilden sonraki ilk iş gününe kayar.
// Arife ve 28 Ekim yarım gündür (öğleden sonra tatil); sabah bankalar açık olduğundan ödeme günü sayılır.
const FIXED_HOLIDAYS = [
  ['01-01', 'Yılbaşı'], ['04-23', 'Ulusal Egemenlik ve Çocuk Bayramı'], ['05-01', 'Emek ve Dayanışma Günü'],
  ['05-19', "Atatürk'ü Anma, Gençlik ve Spor Bayramı"], ['07-15', 'Demokrasi ve Millî Birlik Günü'],
  ['08-30', 'Zafer Bayramı'], ['10-29', 'Cumhuriyet Bayramı']
];
// Dinî bayramlar Diyanet takvimine göre; sonraki yıllar yönetim panelinden eklenir
const RELIGIOUS_HOLIDAYS = [
  ['2026-03-20', 'Ramazan Bayramı 1. gün'], ['2026-03-21', 'Ramazan Bayramı 2. gün'], ['2026-03-22', 'Ramazan Bayramı 3. gün'],
  ['2026-05-27', 'Kurban Bayramı 1. gün'], ['2026-05-28', 'Kurban Bayramı 2. gün'], ['2026-05-29', 'Kurban Bayramı 3. gün'], ['2026-05-30', 'Kurban Bayramı 4. gün'],
  ['2027-03-09', 'Ramazan Bayramı 1. gün'], ['2027-03-10', 'Ramazan Bayramı 2. gün'], ['2027-03-11', 'Ramazan Bayramı 3. gün'],
  ['2027-05-16', 'Kurban Bayramı 1. gün'], ['2027-05-17', 'Kurban Bayramı 2. gün'], ['2027-05-18', 'Kurban Bayramı 3. gün'], ['2027-05-19', 'Kurban Bayramı 4. gün']
];
function ymd(ms) { // İstanbul takvim günü 'YYYY-AA-GG'
  const d = new Date(ms + IST);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}
async function holidayMap(env) {
  const rows = (await env.DB.prepare('SELECT day, name, kind FROM payout_holidays').all()).results || [];
  const m = new Map(rows.map(r => [r.day, r]));
  return m;
}
function holidayName(cfg, ms) {
  const k = ymd(ms);
  const f = !cfg.noFixed && FIXED_HOLIDAYS.find(x => x[0] === k.slice(5));
  if (f) return f[1];
  const h = cfg.holidays && cfg.holidays.get(k);
  return h ? h.name || 'Resmî tatil' : '';
}
function isBankDay(cfg, ms) {
  const dow = new Date(ms + IST).getUTCDay(); // 0 pazar, 6 cumartesi
  return dow !== 0 && dow !== 6 && !holidayName(cfg, ms);
}
// ms (İstanbul gece yarısı) iş günü değilse sonraki ilk iş günü
function nextBankDay(cfg, ms) {
  let d = ms;
  for (let i = 0; i < 30 && !isBankDay(cfg, d); i++) d += DAY;
  return d;
}
const PAYOUT_STATUS = ['taslak', 'onaylandi', 'devredildi', 'odendi', 'tahsil_edildi', 'iptal'];
const TAX_TYPES = ['basit', 'gercek', 'sirket', 'muaf'];
const IST = 3 * 3600 * 1000; // Türkiye saati (UTC+3, yaz saati yok)
const DAY = 86400000;
const BIWEEK_ANCHOR = Date.UTC(2026, 0, 5) - IST; // 5 Ocak 2026 pazartesi 00:00 İstanbul
const r2 = v => Math.round(num(v) * 100) / 100;

async function payoutCfg(env) {
  const c = await env.DB.prepare('SELECT * FROM payout_config WHERE id = 1').first() || {};
  return {
    period: PAYOUT_PERIODS.includes(c.period) ? c.period : 'gunluk',
    pay_weekday: clampInt(c.pay_weekday, 0, 6, 2),   // 0 = pazartesi … 6 = pazar
    pay_day: clampInt(c.pay_day, 1, 28, 5),          // aylık dönemde ayın kaçı
    min_payout: c.min_payout != null ? num(c.min_payout, 100) : 100,
    stopaj_rate: c.stopaj_rate != null ? num(c.stopaj_rate, 1) : 1,
    fare_kdv: c.fare_kdv != null ? num(c.fare_kdv, 20) : 20,
    comm_kdv: c.comm_kdv != null ? num(c.comm_kdv, 20) : 20,
    comm_kdv_mode: c.comm_kdv_mode === 'haric' ? 'haric' : 'dahil',
    notify_mail: c.notify_mail == null ? 1 : (c.notify_mail ? 1 : 0),   // sürücüye hakediş e-postası (Natro SMTP)
    notify_sms: c.notify_sms == null ? 1 : (c.notify_sms ? 1 : 0),     // sürücüye hakediş SMS'i (Netgsm; panelde SMS açıksa)
    holidays: await holidayMap(env)
  };
}

// ts anının içinde bulunduğu dönem: { start, end } (İstanbul gece yarıları; günlükte 03:00'ler)
function periodOf(cfg, ts) {
  if (cfg.period === 'gunluk') {
    const off = IST - DAY_CUTOFF_H * 3600000; // 03:00 İstanbul = "gün başı"
    const start = Math.floor((ts + off) / DAY) * DAY - off;
    return { start, end: start + DAY };
  }
  const d = new Date(ts + IST);
  if (cfg.period === 'aylik') {
    const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - IST;
    const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - IST;
    return { start, end };
  }
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - IST;
  if (cfg.period === 'iki_haftalik') {
    const start = BIWEEK_ANCHOR + Math.floor((midnight - BIWEEK_ANCHOR) / (14 * DAY)) * 14 * DAY;
    return { start, end: start + 14 * DAY };
  }
  const dow = (d.getUTCDay() + 6) % 7; // pazartesi = 0
  const start = midnight - dow * DAY;
  return { start, end: start + 7 * DAY };
}
function prevPeriod(cfg, p) { return periodOf(cfg, p.start - 1); }
// Ödeme günü (İstanbul gece yarısı). Hafta sonuna ya da resmî tatile denk gelirse sonraki ilk iş gününe kayar.
function dueDateOf(cfg, p) {
  let due;
  if (cfg.period === 'gunluk') {
    // dilimin ertesi günü; cuma–cumartesi–pazar dilimleri böylece pazartesiye kayar
    const d = new Date(p.start + IST);
    due = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - IST + DAY;
  } else if (cfg.period === 'aylik') due = p.end + (cfg.pay_day - 1) * DAY;
  else due = p.end + cfg.pay_weekday * DAY; // dönem pazartesi biter; ödeme o haftanın seçilen gününde
  return nextBankDay(cfg, due);
}
// Ödeme resmî tatil yüzünden kaydıysa nedeni (ör. "Kurban Bayramı 2. gün")
function dueNote(cfg, p) {
  const due = dueDateOf(cfg, p), base = dueDateOf({ ...cfg, holidays: new Map(), noFixed: true }, p);
  for (let d = base; d < due; d += DAY) { const n = holidayName(cfg, d); if (n) return n; }
  return '';
}
function trDate(ms) {
  const d = new Date(ms + IST);
  return String(d.getUTCDate()).padStart(2, '0') + '.' + String(d.getUTCMonth() + 1).padStart(2, '0') + '.' + d.getUTCFullYear();
}
function trTime(ms) {
  const d = new Date(ms + IST);
  return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
}
function periodLabel(p) {
  if (p.end - p.start === DAY && trTime(p.start) !== '00:00') return trDate(p.start) + ' ' + trTime(p.start) + ' – ' + trDate(p.end) + ' ' + trTime(p.end);
  return trDate(p.start) + ' – ' + trDate(p.end - 1);
}

// Günlük 03:00 kapanışında net hakedişi sürücünün Hero Cüzdanına aktarır.
// Bankaya transfer yapılmaz; sürücü cüzdanından ayrıca para çekme talebi açar.
async function creditPayoutToWallet(env, payout, now) {
  if (!payout || payout.status !== 'taslak') return { skipped: true };
  const net = r2(payout.net);
  if (net <= 0) {
    await env.DB.prepare("UPDATE payouts SET status = 'devredildi', approved_at = ?, updated = ? WHERE id = ? AND status = 'taslak'")
      .bind(now, now, payout.id).run();
    await env.DB.prepare(
      "INSERT OR IGNORE INTO notifications (id, uid, role, sender, sender_name, reason, title, body, created) VALUES (?, ?, 'd', 'system', 'HeroTaksi', 'wallet_carry', ?, ?, ?)"
    ).bind('wallet-carry:' + payout.id, payout.driver_id, 'Dönem bakiyen sonraki döneme devretti',
      'Bu dönemin net hakedişi sıfır veya eksi olduğu için cüzdana aktarım yapılmadı; tutar sonraki döneme devredildi.', now).run();
    return { carried: true, net };
  }
  await env.DB.prepare('INSERT OR IGNORE INTO driver_wallets (driver_id, balance, updated) VALUES (?, 0, ?)')
    .bind(payout.driver_id, now).run();
  const key = 'payout:' + payout.id;
  const tx = await env.DB.prepare('SELECT id FROM driver_wallet_tx WHERE idempotency_key = ?').bind(key).first();
  if (tx) return { already: true, net };
  const wallet = await env.DB.prepare('SELECT balance FROM driver_wallets WHERE driver_id = ?').bind(payout.driver_id).first();
  const after = r2(num(wallet && wallet.balance) + net);
  await env.DB.batch([
    env.DB.prepare('UPDATE driver_wallets SET balance = balance + ?, updated = ? WHERE driver_id = ? AND NOT EXISTS (SELECT 1 FROM driver_wallet_tx WHERE idempotency_key = ?)')
      .bind(net, now, payout.driver_id, key),
    env.DB.prepare(
      "INSERT OR IGNORE INTO driver_wallet_tx (id, driver_id, kind, delta, balance_after, source_type, source_id, idempotency_key, note, created) SELECT ?, ?, 'earning_credit', ?, balance, 'payout', ?, ?, ?, ? FROM driver_wallets WHERE driver_id = ? AND NOT EXISTS (SELECT 1 FROM driver_wallet_tx WHERE idempotency_key = ?)"
    ).bind(crypto.randomUUID(), payout.driver_id, net, payout.id, key, payout.no + ' dönem net hakedişi', now, payout.driver_id, key),
    env.DB.prepare("UPDATE payouts SET status = 'odendi', approved_at = ?, paid_at = ?, pay_method = 'cuzdan', pay_ref = 'Hero Cüzdan', note = 'Net hakediş Hero Cüzdan bakiyesine aktarıldı.', updated = ? WHERE id = ? AND status = 'taslak' AND EXISTS (SELECT 1 FROM driver_wallet_tx WHERE idempotency_key = ?)")
      .bind(now, now, now, payout.id, key),
    env.DB.prepare("INSERT OR IGNORE INTO settlements (id, driver_id, dir, amount, method, note, created, payout_id) VALUES (?, ?, 'out', ?, 'cuzdan', ?, ?, ?)")
      .bind('wallet-payout:' + payout.id, payout.driver_id, net, payout.no + ' Hero Cüzdan aktarımı', now, payout.id),
    env.DB.prepare("INSERT OR IGNORE INTO notifications (id, uid, role, sender, sender_name, reason, title, body, created) VALUES (?, ?, 'd', 'system', 'HeroTaksi', 'wallet_credit', ?, ?, ?)")
      .bind('wallet-credit:' + payout.id, payout.driver_id, 'Hakedişin Hero Cüzdanına aktarıldı',
        payout.no + ' numaralı dönem için ' + tlFmt(net) + ' net kazanç Hero Cüzdan bakiyene eklendi. Bankaya aktarım yapılmadı.', now)
  ]);
  return { credited: true, amount: net, balance: after };
}
function driverWithdrawalDueAt(cfg, now) {
  const local = new Date(now + IST);
  const dayStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - IST;
  const hour = local.getUTCHours() + local.getUTCMinutes() / 60;
  if (isBankDay(cfg, dayStart) && hour >= 9 && hour < 17) return now + 3600000;
  let due = dayStart + (hour < 9 ? 9 * 3600000 : DAY + 9 * 3600000);
  for (let i = 0; i < 30 && !isBankDay(cfg, due); i++) due += DAY;
  return due;
}
// Günlük kapanış güvenli biçimde yeniden çalıştırılabilir: dönem ve payout kimliği başına tek cüzdan kaydı.
async function autoPayoutDrafts(env) {
  const cfg = await payoutCfg(env);
  const dailyCfg = Object.assign({}, cfg, { period: 'gunluk' });
  const period = prevPeriod(dailyCfg, periodOf(dailyCfg, Date.now()));
  await env.DB.prepare('INSERT OR IGNORE INTO migrations (name, at) VALUES (?, ?)')
    .bind('oto-hakedis-' + period.start, Date.now()).run();
  const drivers = (await env.DB.prepare('SELECT * FROM drivers ORDER BY name ASC').all()).results || [];
  let created = 0, credited = 0, carried = 0, skipped = 0;
  for (const d of drivers) {
    const done = await env.DB.prepare("SELECT id FROM payouts WHERE driver_id = ? AND period_start = ? AND period_end = ? AND status IN ('odendi','devredildi')")
      .bind(d.id, period.start, period.end).first();
    if (done) continue;
    let draft = await env.DB.prepare("SELECT * FROM payouts WHERE driver_id = ? AND status = 'taslak'").bind(d.id).first();
    let id = null;
    if (draft) {
      if (num(draft.period_start) !== period.start || num(draft.period_end) !== period.end) { skipped++; continue; }
      id = await buildPayout(env, d, dailyCfg, period, { id: draft.id, cutoff: period.end, adjust: num(draft.adjust), adjust_note: draft.adjust_note || '' });
    } else {
      id = await buildPayout(env, d, dailyCfg, period, { cutoff: period.end });
    }
    if (!id) continue;
    created++;
    const payout = await env.DB.prepare('SELECT * FROM payouts WHERE id = ?').bind(id).first();
    const result = await creditPayoutToWallet(env, payout, Date.now());
    if (result.credited) credited++;
    if (result.carried) carried++;
  }
  return { period: periodLabel(period), created, credited, carried, skipped };
}

const RIDE_TS = 'CASE WHEN drop_at > 0 THEN drop_at ELSE updated END';
// Hakedişe girecek yolculuklar: tamamlanmış, henüz bir hakedişe bağlanmamış, kesim anından önce bitmiş;
// kart ödemesi henüz onaylanmamış olanlar sonraki döneme kalır.
async function payoutRides(env, driverId, cutoff, payoutId) {
  const where = payoutId
    ? 'payout_id = ?'
    : `(payout_id IS NULL OR payout_id = '') AND ${RIDE_TS} < ? AND NOT (payment = 'kart' AND paid = 0)`;
  const r = await env.DB.prepare(
    `SELECT id, code, fare, tip, payment, paid, discount, charged, pickup, dest_label, COALESCE(tolls, 0) AS tolls, ${RIDE_TS} AS ts
     FROM rides WHERE status = 'done' AND driver_id = ? AND ${where} ORDER BY ts ASC`
  ).bind(driverId, payoutId || cutoff).all();
  return r.results || [];
}

// Hakedişe girecek iptal ücretleri: sürücünün kazandığı (yolcu gelmedi, tahsil edilmiş) ve
// başka sürücüler adına yolcudan nakit aldığı (HeroTaksi'ye ait, hakedişinden düşülür)
async function payoutFees(env, driverId, cutoff, payoutId) {
  const earned = payoutId
    ? await env.DB.prepare('SELECT id, ride_code, amount, driver_share, method, paid_at FROM pax_charges WHERE payout_id = ?').bind(payoutId).all()
    : await env.DB.prepare(
      "SELECT id, ride_code, amount, driver_share, method, paid_at FROM pax_charges WHERE driver_id = ? AND status = 'odendi' AND (payout_id IS NULL OR payout_id = '') AND paid_at < ?"
    ).bind(driverId, cutoff).all();
  const held = payoutId
    ? await env.DB.prepare('SELECT id, ride_code, amount, collect_ride_id, paid_at FROM pax_charges WHERE collect_payout_id = ?').bind(payoutId).all()
    : await env.DB.prepare(
      "SELECT id, ride_code, amount, collect_ride_id, paid_at FROM pax_charges WHERE collector_driver_id = ? AND status = 'odendi' AND (collect_payout_id IS NULL OR collect_payout_id = '') AND paid_at < ?"
    ).bind(driverId, cutoff).all();
  return { earned: earned.results || [], held: held.results || [] };
}
// Hakedişe girecek davet ödülleri (settlements dir = 'ref', henüz bir hakedişe bağlanmamış)
async function payoutRefs(env, driverId, cutoff) {
  return (await env.DB.prepare(
    "SELECT id, amount, note, created FROM settlements WHERE driver_id = ? AND dir = 'ref' AND (payout_id IS NULL OR payout_id = '') AND created < ? ORDER BY created ASC"
  ).bind(driverId, cutoff).all()).results || [];
}
// Hakediş tutarlarını hesaplar (veritabanına yazmaz)
async function calcPayout(env, d, cfg, rides, carryIn, adjust, fees, refs) {
  fees = fees || { earned: [], held: [] };
  refs = refs || [];
  const refAmt = r2(refs.reduce((a, x) => a + num(x.amount), 0));
  const feeAmt = r2(fees.earned.reduce((a, x) => a + num(x.driver_share), 0));
  const feeHeld = r2(fees.held.reduce((a, x) => a + num(x.amount), 0));
  // komisyonsuz hak: sürücünün tüm yolculukları içindeki sırası (driverSummary ile aynı sıralama)
  const order = await env.DB.prepare(
    "SELECT id FROM rides WHERE status = 'done' AND driver_id = ? ORDER BY updated ASC"
  ).bind(d.id).all();
  const idx = new Map((order.results || []).map((x, i) => [x.id, i]));
  const free = num(d.free_rides, FREE_RIDES);
  let fares = 0, tips = 0, card = 0, cash = 0, discount = 0, commRaw = 0, cardTrips = 0, freeTrips = 0;
  const lines = [];
  for (const r of rides) {
    const f = num(r.fare), t = num(r.tip), isCard = (r.payment === 'kart' || r.payment === 'bakiye') && r.paid;
    const isFree = (idx.has(r.id) ? idx.get(r.id) : 0) < free;
    const c = isFree ? 0 : Math.max(0, f - num(r.tolls)) * COMMISSION_RATE / 100;   // geçiş ücretinden komisyon alınmaz
    fares += f; tips += t; commRaw += c;
    if (isFree) freeTrips++;
    if (isCard) { card += f + t; cardTrips++; discount += num(r.discount); } else cash += f + t;
    lines.push({ id: r.id, code: r.code, ts: r.ts, route: [r.pickup, r.dest_label].filter(Boolean).join(' → '),
      fare: f, tip: t, payment: isCard ? (r.payment === 'bakiye' ? 'bakiye' : 'kart') : 'nakit', discount: isCard ? num(r.discount) : 0, commission: r2(c), free: isFree });
  }
  const commission = Math.round(commRaw);
  const kr = cfg.comm_kdv / 100;
  const commKdv = cfg.comm_kdv_mode === 'haric' ? r2(commission * kr) : r2(commission - commission / (1 + kr));
  const commDeduct = cfg.comm_kdv_mode === 'haric' ? commission + commKdv : commission;
  const taxType = TAX_TYPES.includes(d.tax_type) ? d.tax_type : 'basit';
  // matrah: sürücüye aracılık edilen (kartla tahsil edilen) tutarın KDV hariç kısmı; basit usul KDV'den muaf
  // iptal ücreti payı da HeroTaksi'nin sürücüye aracılık ettiği ödemedir; stopaj matrahına girer
  const viaPlatform = card + feeAmt;
  const stopajBase = taxType === 'muaf' ? 0
    : (taxType === 'gercek' || taxType === 'sirket') ? r2(viaPlatform / (1 + cfg.fare_kdv / 100)) : r2(viaPlatform);
  const stopaj = r2(stopajBase * cfg.stopaj_rate / 100);
  const net = r2(card + feeAmt - feeHeld - commDeduct - stopaj + num(carryIn) + num(adjust) + refAmt);
  return {
    trips: rides.length, card_trips: cardTrips, cash_trips: rides.length - cardTrips, free_trips: freeTrips,
    fares: r2(fares), tips: r2(tips), gross: r2(fares + tips), card: r2(card), cash: r2(cash), discount: r2(discount),
    commission, comm_rate: COMMISSION_RATE, comm_kdv: commKdv, comm_kdv_rate: cfg.comm_kdv, comm_kdv_mode: cfg.comm_kdv_mode,
    tax_type: taxType, stopaj_base: stopajBase, stopaj_rate: cfg.stopaj_rate, stopaj, fare_kdv: cfg.fare_kdv,
    carry_in: r2(carryIn), adjust: r2(adjust), fees: feeAmt, fees_n: fees.earned.length, fees_held: feeHeld, ref_bonus: refAmt, net, lines,
    refLines: refs.map(x => ({ id: x.id, amount: num(x.amount), note: x.note, ts: x.created })),
    feeLines: fees.earned.map(x => ({ id: x.id, code: x.ride_code, amount: num(x.amount), share: num(x.driver_share), method: x.method, ts: x.paid_at })),
    heldLines: fees.held.map(x => ({ id: x.id, code: x.ride_code, amount: num(x.amount), ts: x.paid_at }))
  };
}
// Hakedişin devlete / HeroTaksi'ye kesilen vergi kısmı (hesap bakiyesinden düşülür)
function payoutTaxAmount(p) { return r2(num(p.stopaj) + (p.comm_kdv_mode === 'haric' ? num(p.comm_kdv) : 0)); }

function payTo(d) {
  const m = d.payout_method || 'iban';
  return { method: m, name: d.payout_name || d.name || '', account: m === 'iban' ? (d.iban || '') : m === 'papara' ? (d.papara || '') : '' };
}

// Bir sürücü için taslak hakediş oluşturur ya da (id verilirse) taslağı yeniden hesaplar
async function buildPayout(env, d, cfg, period, opts = {}) {
  const now = Date.now();
  const cutoff = Math.min(period.end, opts.cutoff || period.end, now);
  const id = opts.id || crypto.randomUUID();
  if (opts.id) {
    // yeniden hesap: önce bağlı yolculuk, devir ve iptal ücretlerini serbest bırak
    await env.DB.prepare("UPDATE rides SET payout_id = '' WHERE payout_id = ?").bind(id).run();
    await env.DB.prepare("UPDATE payouts SET carried_to = '' WHERE carried_to = ?").bind(id).run();
    await env.DB.prepare("UPDATE pax_charges SET payout_id = '' WHERE payout_id = ?").bind(id).run();
    await env.DB.prepare("UPDATE pax_charges SET collect_payout_id = '' WHERE collect_payout_id = ?").bind(id).run();
    await env.DB.prepare("UPDATE settlements SET payout_id = '' WHERE payout_id = ? AND dir = 'ref'").bind(id).run();
  }
  const rides = await payoutRides(env, d.id, cutoff);
  const carries = (await env.DB.prepare(
    "SELECT id, net FROM payouts WHERE driver_id = ? AND status = 'devredildi' AND (carried_to IS NULL OR carried_to = '') AND id != ?"
  ).bind(d.id, id).all()).results || [];
  const fees = await payoutFees(env, d.id, cutoff);
  const refs = await payoutRefs(env, d.id, cutoff);
  if (!opts.id && !rides.length && !carries.length && !fees.earned.length && !fees.held.length && !refs.length) return null;
  const carryIn = carries.reduce((a, c) => a + num(c.net), 0);
  const c = await calcPayout(env, d, cfg, rides, carryIn, opts.adjust || 0, fees, refs);
  const to = payTo(d);
  if (opts.id) {
    await env.DB.prepare(
      `UPDATE payouts SET driver_name = ?, cutoff = ?, trips = ?, card_trips = ?, cash_trips = ?, free_trips = ?, fares = ?, tips = ?, gross = ?,
         card = ?, cash = ?, discount = ?, commission = ?, comm_rate = ?, comm_kdv = ?, comm_kdv_rate = ?, comm_kdv_mode = ?, tax_type = ?,
         tax_no = ?, tax_office = ?, tax_title = ?, stopaj_base = ?, stopaj_rate = ?, stopaj = ?, fare_kdv = ?, carry_in = ?, adjust = ?, net = ?,
         pay_to_method = ?, pay_to_name = ?, pay_to_account = ?, fees = ?, fees_n = ?, fees_held = ?, ref_bonus = ?, updated = ? WHERE id = ?`
    ).bind(d.name, cutoff, c.trips, c.card_trips, c.cash_trips, c.free_trips, c.fares, c.tips, c.gross, c.card, c.cash, c.discount,
      c.commission, c.comm_rate, c.comm_kdv, c.comm_kdv_rate, c.comm_kdv_mode, c.tax_type, d.tax_no || '', d.tax_office || '', d.tax_title || '',
      c.stopaj_base, c.stopaj_rate, c.stopaj, c.fare_kdv, c.carry_in, c.adjust, c.net, to.method, to.name, to.account, c.fees, c.fees_n, c.fees_held, c.ref_bonus, now, id).run();
  } else {
    const seqRow = await env.DB.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM payouts').first();
    const seq = num(seqRow && seqRow.n, 1);
    const no = 'HK-' + new Date(period.start + IST).getUTCFullYear() + '-' + String(seq).padStart(6, '0');
    await env.DB.prepare(
      `INSERT INTO payouts (id, seq, no, driver_id, driver_name, period, period_start, period_end, cutoff, due_date, trips, card_trips, cash_trips,
         free_trips, fares, tips, gross, card, cash, discount, commission, comm_rate, comm_kdv, comm_kdv_rate, comm_kdv_mode, tax_type, tax_no,
         tax_office, tax_title, stopaj_base, stopaj_rate, stopaj, fare_kdv, carry_in, adjust, adjust_note, net, status, pay_to_method, pay_to_name,
         pay_to_account, fees, fees_n, fees_held, ref_bonus, created, updated)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'taslak', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, seq, no, d.id, d.name, cfg.period, period.start, period.end, cutoff, dueDateOf(cfg, period), c.trips, c.card_trips, c.cash_trips,
      c.free_trips, c.fares, c.tips, c.gross, c.card, c.cash, c.discount, c.commission, c.comm_rate, c.comm_kdv, c.comm_kdv_rate, c.comm_kdv_mode,
      c.tax_type, d.tax_no || '', d.tax_office || '', d.tax_title || '', c.stopaj_base, c.stopaj_rate, c.stopaj, c.fare_kdv, c.carry_in, c.adjust,
      str(opts.adjust_note, 200), c.net, to.method, to.name, to.account, c.fees, c.fees_n, c.fees_held, c.ref_bonus, now, now).run();
  }
  for (const r of rides) await env.DB.prepare('UPDATE rides SET payout_id = ? WHERE id = ?').bind(id, r.id).run();
  for (const x of fees.earned) await env.DB.prepare('UPDATE pax_charges SET payout_id = ? WHERE id = ?').bind(id, x.id).run();
  for (const x of fees.held) await env.DB.prepare('UPDATE pax_charges SET collect_payout_id = ? WHERE id = ?').bind(id, x.id).run();
  for (const k of carries) await env.DB.prepare('UPDATE payouts SET carried_to = ? WHERE id = ?').bind(id, k.id).run();
  for (const x of refs) await env.DB.prepare("UPDATE settlements SET payout_id = ? WHERE id = ? AND dir = 'ref'").bind(id, x.id).run();
  return id;
}
// Sürücüye hakediş bildirimi: e-posta (Natro SMTP) ve SMS (Netgsm, panelde SMS açıksa).
// kind: 'onay' (tutar kesinleşti, ödeme günü) · 'odendi' (bankaya gönderildi). Aynı bildirim bir kez gider.
function tlFmt(v) { return num(v).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₺'; }
async function notifyPayout(env, cfg, p, kind) {
  const sent = { mail: false, sms: false };
  if (String(p.notified || '').split(',').includes(kind)) return sent;
  const d = await env.DB.prepare('SELECT name, email, phone FROM drivers WHERE id = ?').bind(p.driver_id).first();
  if (!d) return sent;
  const first = (d.name || '').trim().split(/\s+/)[0];
  const hi = first ? 'Merhaba ' + first + ',' : 'Merhaba,';
  const per = periodLabel({ start: p.period_start, end: p.period_end });
  const to = p.pay_to_method === 'papara' ? 'Papara hesabına' : p.pay_to_method === 'nakit' ? 'elden' : 'banka hesabına';
  let subject, lines, sms;
  if (kind === 'onay') {
    const note = dueNote(cfg, { start: p.period_start, end: p.period_end });
    subject = 'Hakedişin onaylandı · ' + tlFmt(p.net);
    lines = [per + ' dönemi hakedişin onaylandı.', 'Net tutar: ' + tlFmt(p.net) + ' (' + p.no + ')',
      'Ödeme tarihi: ' + trDate(p.due_date) + (note ? ' (' + note + ' nedeniyle ilk iş günü)' : '') + ', ' + to + ' gönderilecek.',
      'Ayrıntılar sürücü uygulamasında, Hakedişlerim bölümünde.'];
    sms = 'HeroTaksi: ' + per + ' hakedisin onaylandi. Net ' + tlFmt(p.net) + ', ' + trDate(p.due_date) + ' tarihinde ' + to + ' gonderilecek.';
  } else {
    subject = 'Hakediş ödemen gönderildi · ' + tlFmt(p.net);
    lines = [per + ' dönemi hakedişin ' + to + ' gönderildi.', 'Tutar: ' + tlFmt(p.net) + ' (' + p.no + ')',
      'Ödeme tarihi: ' + trDate(p.paid_at || Date.now()) + (p.pay_ref ? ' · Dekont no: ' + p.pay_ref : ''),
      'Banka hesabına geçmesi bankana göre birkaç saat sürebilir.'];
    sms = 'HeroTaksi: ' + tlFmt(p.net) + ' hakedisin ' + to + ' gonderildi (' + p.no + (p.pay_ref ? ', dekont ' + p.pay_ref : '') + ').';
  }
  if (cfg.notify_mail && d.email && mailReady(env)) {
    const e = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    try {
      sent.mail = !!(await sendMail(env, d.email, subject + ' · HeroTaksi', hi + '\n\n' + lines.join('\n') + '\n\nHeroTaksi',
        '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#0b0f14">' + MAIL_LOGO + '<p>' + e(hi) + '</p>' +
        lines.map((l, i) => '<p' + (i === 1 ? ' style="font-size:18px;font-weight:800"' : '') + '>' + e(l) + '</p>').join('') +
        '<p style="color:#667;font-size:13px">HeroTaksi · Şehrin kahramanı her yerde!</p></div>'));
    } catch (err) { sent.mail = false; }
  }
  if (cfg.notify_sms && d.phone && await smsEnabled(env)) {
    // SMS Türkçe karakter olmadan gönderilir (tek SMS ücreti); tutar ve tarih korunur
    const plain = sms.replace(/[–—]/g, '-').replace(/[çÇğĞıİöÖşŞüÜ₺]/g, ch => ({ 'ç': 'c', 'Ç': 'C', 'ğ': 'g', 'Ğ': 'G', 'ı': 'i', 'İ': 'I', 'ö': 'o', 'Ö': 'O', 'ş': 's', 'Ş': 'S', 'ü': 'u', 'Ü': 'U', '₺': 'TL' }[ch])).replace(/[^\x20-\x7e]/g, '');
    try { sent.sms = !!(await sendSms(env, String(d.phone).replace(/\D/g, '').replace(/^90/, '0'), plain)); } catch (err) { sent.sms = false; }
  }
  if (sent.mail || sent.sms) {
    await env.DB.prepare('UPDATE payouts SET notified = ? WHERE id = ?').bind([String(p.notified || ''), kind].filter(Boolean).join(','), p.id).run();
  }
  return sent;
}
// Hakediş iptali: yolculuklar ve devirler serbest kalır, kesilen vergi kaydı silinir
async function releasePayout(env, id) {
  await env.DB.prepare("UPDATE rides SET payout_id = '' WHERE payout_id = ?").bind(id).run();
  await env.DB.prepare("UPDATE pax_charges SET payout_id = '' WHERE payout_id = ?").bind(id).run();
  await env.DB.prepare("UPDATE pax_charges SET collect_payout_id = '' WHERE collect_payout_id = ?").bind(id).run();
  await env.DB.prepare("UPDATE payouts SET carried_to = '' WHERE carried_to = ?").bind(id).run();
  await env.DB.prepare("UPDATE settlements SET payout_id = '' WHERE payout_id = ? AND dir = 'ref'").bind(id).run();
  await env.DB.prepare("DELETE FROM settlements WHERE payout_id = ? AND dir != 'ref'").bind(id).run();
}
function csvCell(v) {
  const s = String(v == null ? '' : v);
  // Excel formül enjeksiyonuna karşı
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s) ? "'" + s : s;
  return /[;"\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}
function toCsv(rows) { return '﻿' + rows.map(r => r.map(csvCell).join(';')).join('\r\n'); }
function trNum(v) { return r2(v).toFixed(2).replace('.', ','); }
const TAX_LABEL = { basit: 'Basit usul', gercek: 'Gerçek usul (şahıs)', sirket: 'Şirket', muaf: 'Stopajdan muaf' };

function driverTokenOf(request, body) {
  return request.headers.get('x-driver-token') || (body && body.driver_token) || '';
}

// Türkiye saatiyle günün başlangıcı (UTC+3)
function istanbulDayStart() {
  const d = new Date(Date.now() + 3 * 3600 * 1000);
  d.setUTCHours(0, 0, 0, 0);
  return d.getTime() - 3 * 3600 * 1000;
}

// Pazartesi 00:00 (İstanbul) — haftalık komisyon/prim hesabının başlangıcı
function istWeekStart() {
  const d = new Date(Date.now() + 3 * 3600 * 1000);
  const dow = (d.getUTCDay() + 6) % 7; // pazartesi = 0
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return midnight - dow * 86400000 - 3 * 3600 * 1000;
}

/* İBB TUHİM · 20.07.2026 tarihinden geçerli taksi tarifesi
   (17.07.2026 tarihli 813 sayılı İBB Meclis kararı) */
const TARIFF_UPDATED = '20.07.2026';
const TARIFF_SOURCE = 'İBB TUHİM · Toplu Ulaşım Ücret Tarifeleri (A. Taksi Taşımacılığı)';
const TARIFF_URL = 'https://tuhim.ibb.gov.tr/media/27490/2027ucretler.pdf';
// Taksimetre hız 12,50 km/saatin altına düşünce zaman tarifesine geçer (dönüşüm hızı)
const TARIFF_SWITCH_KMH = 12.5;
const TARIFFS = {
  standart: { name: 'Sarı taksi', open: 71.94, km: 47.92, min: 230, perMin: 9.98 },
  konfor: { name: 'Turkuaz taksi', open: 82.73, km: 55.10, min: 265, perMin: 11.48 },
  xl: { name: '8+1 taksi', open: 93.52, km: 62.29, min: 300, perMin: 12.97 },
  luks: { name: 'Lüks (siyah) taksi', open: 122.30, km: 81.46, min: 400, perMin: 16.97 }
};

function tariffOf(vehicle) {
  return TARIFFS[String(vehicle || '').toLowerCase()] || TARIFFS.standart;
}

/* Taksimetre tahmini: açılış + mesafe + trafikte geçen süre (yolculuğun ~%20'si yavaş trafik) */
function fareEstimate(dist, dur, vehicle) {
  const t = tariffOf(vehicle);
  const km = Math.max(0, num(dist));
  const waitMin = Math.round(Math.max(0, num(dur)) * 0.2);
  const raw = t.open + km * t.km + waitMin * t.perMin;
  return { t, waitMin, raw, est: Math.max(t.min, Math.round(raw)) };
}

/* Sürücünün girebileceği tutar aralığı: minimumun ve tahminin altına düşemez, aşırı yüksek olamaz */
/* ---- Yolculuk ölçümü (sistem taksimetresi) ----
   Sürücü uygulamasının gönderdiği konumlarla biniş → iniş arası kilometre ve bekleme süresi tutulur.
   İBB taksimetresi gibi: 12,5 km/sa altında süre, üstünde mesafe ücretlenir.
   Telefon arka plandayken (navigasyon) konum gelmezse aradaki boşluk kuş uçuşu × 1,3 yol katsayısıyla tamamlanır. */
const ROAD_FACTOR = 1.3;
const ARRIVE_M = 100;
const CHAT_OPEN = ['accepted', 'arriving', 'arrived']; // mesajlaşma: sürücü yolcuyu alana kadar

// ---- uygulama içi sesli arama (WhatsApp tarzı, internet üzerinden) ----
// Arama, mesajlaşmayla aynı aralıkta açık: sürücü çağrıyı kabul ettikten yolcu araca binene kadar.
// Numara hiçbir tarafa gösterilmez. 0850 hattı gelince "telefonla ara" ayrı seçenek olarak eklenecek.
const CALL_OPEN = CHAT_OPEN;
const CALL_RING_MS = 45000;          // cevapsız kalırsa 45 sn sonra düşer
const CALL_MAX_MS = 15 * 60000;      // tek görüşme en fazla 15 dk
const CALL_SDP_MAX = 20000;
// Kayıttaki durum + zaman → şu anki durum (süresi dolan çalma "cevapsız", süresi dolan görüşme "bitti")
function callStatusNow(status, at, now) {
  const st = String(status || '');
  if (st === 'ringing' && now - num(at) > CALL_RING_MS) return 'missed';
  if (st === 'active' && now - num(at) > CALL_MAX_MS) return 'ended';
  return st;
}
function callLive(st) { return st === 'ringing' || st === 'active'; }
function cleanSdp(v) {
  const t = String(v || '');
  if (t.length < 20 || t.length > CALL_SDP_MAX || !t.startsWith('v=0')) return '';
  return t.replace(/[^\x09\x0a\x0d\x20-\x7e]/g, '');
}
// Arama sunucuları: herkese açık STUN; Cloudflare TURN anahtarı (TURN_KEY_ID + TURN_KEY_API_TOKEN) ya da
// sabit bir TURN (TURN_URL + TURN_USER + TURN_PASS) tanımlıysa o da eklenir. TURN, iki tarafın doğrudan
// bağlanamadığı mobil ağlarda sesi aktarır; tanımlı değilse arama çoğu ağda yine de çalışır.
async function callIceServers(env) {
  const list = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
  if (env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN) {
    try {
      const r = await fetch('https://rtc.live.cloudflare.com/v1/turn/keys/' + encodeURIComponent(env.TURN_KEY_ID) + '/credentials/generate-ice-servers', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + env.TURN_KEY_API_TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({ ttl: 3600 })
      });
      if (r.ok) {
        const j = await r.json();
        const got = Array.isArray(j.iceServers) ? j.iceServers : (j.iceServers ? [j.iceServers] : []);
        // 53 numaralı port bazı tarayıcılarda engellenir; o adresler atlanır
        for (const x of got) {
          const urls = (Array.isArray(x.urls) ? x.urls : [x.urls]).filter(u => u && !/:53(\?|$)/.test(u));
          if (urls.length) list.push(Object.assign({}, x, { urls }));
        }
      }
    } catch (e) { /* TURN alınamazsa yalnız STUN ile denenir */ }
  } else if (env.TURN_URL && env.TURN_USER && env.TURN_PASS) {
    list.push({ urls: String(env.TURN_URL).split(',').map(x => x.trim()).filter(Boolean), username: String(env.TURN_USER), credential: String(env.TURN_PASS) });
  }
  return list;
}
// Aranan kişiye iOS bildirimi (uygulama kapalıysa "… arıyor" düşer; açınca arama ekranı gelir)
async function notifyIncomingCall(env, ride, toSide, callId) {
  if (!ride || !env.APNS_KEY_ID || !env.APNS_TEAM_ID || !env.APNS_PRIVATE_KEY) return;
  const uid = toSide === 'p' ? ride.passenger_id : ride.driver_id;
  if (!uid) return;
  const role = toSide === 'p' ? 'passenger' : 'driver';
  const rows = await env.DB.prepare("SELECT device_token, bundle_id, lang FROM push_devices WHERE uid = ? AND role = ? AND platform = 'ios'").bind(uid, role).all();
  const copy = toSide === 'p'
    ? { tr: ['Sürücün arıyor', 'Cevaplamak için dokun.'], en: ['Your driver is calling', 'Tap to answer.'], ar: ['سائقك يتصل', 'اضغط للرد.'] }
    : { tr: ['Yolcun arıyor', 'Cevaplamak için dokun.'], en: ['Your rider is calling', 'Tap to answer.'], ar: ['راكبك يتصل', 'اضغط للرد.'] };
  await Promise.all((rows.results || []).map(device => {
    const l = String(device.lang || (toSide === 'p' ? ride.pax_lang : ride.drv_lang) || 'tr').toLowerCase();
    const lang = l.startsWith('ar') ? 'ar' : l.startsWith('en') ? 'en' : 'tr';
    return sendApns(env, device, copy[lang][0], copy[lang][1], { kind: 'ride_call', ride_id: ride.id, call_id: callId })
      .catch(() => ({ status: 0 }));
  }));
}
// ---- Mesaj denetimi: küfür / hakaret / argo ve mesajla iptal-bitirme engeli ----
// Metin sadeleştirilir (Türkçe harfler → Latin, 0→o 1→i 3→e 4→a 5→s 7→t @→a $→s, tekrar eden harf tek),
// hem kelime kelime hem de boşluk/noktalama atılmış hâliyle ("s.i.k", "a m k") taranır.
const CHAT_BAD_STEMS = ['orospu', 'orspu', 'oruspu', 'siktir', 'sikeyim', 'sikerim', 'sikim', 'sikis', 'sikik', 'yarak', 'yarrak',
  'amina', 'aminak', 'aminako', 'pezevenk', 'kahpe', 'serefsiz', 'gavat', 'kaltak', 'ibne', 'gotveren', 'gotunu', 'gerizekali',
  'salak', 'aptal', 'dangalak', 'haysiyetsiz', 'yavsak', 'pust', 'kancik', 'surtuk', 'pic kurusu', 'ananisik', 'ananizi', 'bacini'];
const CHAT_BAD_WORDS = ['amk', 'aq', 'amq', 'oc', 'pic', 'mal', 'got', 'lan', 'sik', 'am', 'it', 'oe', 'sg', 'siktirgit', 'hassiktir', 'yavsak', 'ebeni'];
const CHAT_CANCEL = ['iptal', 'vazgec', 'gelmiyorum', 'gelmeyecegim', 'gelmicem', 'gelmiycem', 'gelemiyorum', 'gelemeyecegim', 'gelemem',
  'bitir', 'beklemiyorum', 'bekleyemem', 'beklemem', 'baska taksi', 'baska arac', 'baska arabaya', 'uygulama disi', 'uygulamadan cik',
  'uygulamayi kapat', 'cagriyi kapat'];
function chatNorm(t) {
  return String(t).toLocaleLowerCase('tr')
    .replace(/[ıİ]/g, 'i').replace(/ş/g, 's').replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/[âà]/g, 'a').replace(/[îì]/g, 'i').replace(/[ûù]/g, 'u')
    .replace(/0/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't').replace(/@/g, 'a').replace(/\$/g, 's')
    .replace(/[^a-z ]+/g, ' ').replace(/([a-z])\1+/g, '$1').replace(/\s+/g, ' ').trim();
}
// İngilizce ve Arapça yazılan mesajlar için temel denetim (çeviri yokken de çalışır)
const CHAT_BAD_INTL = ['fuck', 'fucking', 'shit', 'bitch', 'asshole', 'bastard', 'dickhead', 'motherfucker', 'cunt', 'whore', 'slut', 'idiot', 'stupid', 'moron',
  'كلب', 'حمار', 'غبي', 'لعنة', 'شرموطة', 'عاهرة', 'زبالة', 'منيوك', 'كس'];
const CHAT_CANCEL_INTL = ['cancel', 'cancelling', 'canceling', 'not coming', "won't come", 'wont come', 'another taxi', 'other taxi', 'end the ride', 'finish the ride',
  'إلغاء', 'الغاء', 'ألغي', 'الغي', 'لن آتي', 'لن أحضر', 'تاكسي آخر', 'تكسي ثاني'];
function chatModerateIntl(text) {
  const n = String(text).toLowerCase().replace(/[\u064B-\u0652]/g, '');
  const words = n.split(/[^a-z\u0600-\u06FF]+/).filter(Boolean);
  if (CHAT_BAD_INTL.some(w => (w.includes(' ') ? n.includes(w) : words.includes(w)))) {
    return { kind: 'kufur', error: 'Mesajın uygunsuz bir ifade içeriyor. Lütfen saygılı bir dil kullan.' };
  }
  if (CHAT_CANCEL_INTL.some(w => n.includes(w))) {
    return { kind: 'iptal', error: 'Mesajla iptal edilemez ya da yolculuk bitirilemez. Bunun için uygulamadaki iptal düğmesini kullan.' };
  }
  return null;
}
// ---- Mesaj çevirisi (yolcu ve sürücü farklı dillerdeyse) ----
// Desteklenen diller uygulamanın dilleriyle aynı. Çeviri Cloudflare Workers AI (m2m100) ile yapılır;
// AI bağlı değilse ya da çeviri başarısızsa mesaj orijinal hâliyle gösterilir.
const CHAT_LANGS = ['tr', 'en', 'ar'];
const chatLangOf = v => (CHAT_LANGS.includes(String(v || '')) ? String(v) : '');
const TR_HINT = ['ve', 'bir', 'bu', 'ben', 'sen', 'evet', 'hayir', 'tamam', 'geliyorum', 'geldim', 'bekliyorum', 'bekle', 'nerede', 'neredesin',
  'neredesiniz', 'kapi', 'kapinin', 'onundeyim', 'dakika', 'dk', 'tesekkurler', 'tesekkur', 'merhaba', 'selam', 'lutfen', 'abi', 'abla', 'hocam',
  'trafikteyim', 'yolda', 'yoldayim', 'burada', 'buradayim', 'gorebiliyor', 'musun', 'misin', 'miyim', 'var', 'yok', 'cikiyorum', 'iniyorum', 'bina', 'sokak', 'cadde'];
const EN_HINT = ['the', 'is', 'am', 'are', 'i', 'im', 'you', 'your', 'here', 'there', 'where', 'coming', 'come', 'wait', 'waiting', 'minute', 'minutes', 'min',
  'thanks', 'thank', 'please', 'ok', 'okay', 'yes', 'no', 'outside', 'front', 'door', 'see', 'can', 'will', 'be', 'at', 'in', 'on', 'my', 'me', 'hello', 'hi',
  'traffic', 'sorry', 'street', 'building', 'car', 'taxi'];
// Mesajın dili: Arap harfi → ar; Türkçe harf ya da Türkçe sözcükler → tr; İngilizce sözcükler → en; karar verilemezse yazanın uygulama dili
function chatDetect(text, ui) {
  const t = String(text);
  if (/[\u0600-\u06FF]/.test(t)) return 'ar';
  let tr = /[çğıöşüÇĞİÖŞÜ]/.test(t) ? 2 : 0, en = 0;
  const words = chatNorm(t).split(' ');
  for (const w of words) { if (TR_HINT.includes(w)) tr++; if (EN_HINT.includes(w)) en++; }
  if (tr > en) return 'tr';
  if (en > tr) return 'en';
  return chatLangOf(ui) || 'tr';
}
async function chatTranslate(env, text, from, to) {
  if (!text || !from || !to || from === to) return '';
  try {
    if (env.TRANSLATE_HOOK) return String((await env.TRANSLATE_HOOK(text, from, to)) || '');
    if (!env.AI || typeof env.AI.run !== 'function') return '';
    const r = await Promise.race([
      env.AI.run('@cf/meta/m2m100-1.2b', { text, source_lang: from, target_lang: to }),
      new Promise(res => setTimeout(() => res(null), 6000))
    ]);
    const out = r && (r.translated_text || (r.result && r.result.translated_text));
    return out ? String(out).trim().slice(0, 600) : '';
  } catch (e) { return ''; }
}
// Kayıtlı çeviri; yoksa çevirip saklar. Çeviri olmazsa '' döner (istemci orijinali gösterir).
async function chatTrFor(env, m, to) {
  if (!to || !m.lang || m.lang === to) return '';
  const hit = await env.DB.prepare('SELECT body FROM ride_msg_tr WHERE msg_id = ? AND lang = ?').bind(m.id, to).first();
  if (hit) return hit.body;
  const out = await chatTranslate(env, m.body, m.lang, to);
  if (out && out !== m.body) {
    await env.DB.prepare('INSERT OR IGNORE INTO ride_msg_tr (msg_id, lang, body, created) VALUES (?, ?, ?, ?)').bind(m.id, to, out, Date.now()).run();
    return out;
  }
  return '';
}
// İngilizcede de anlamlı kısa sözcükler ("I am", "got it", "pic") başka dilde yazılmış mesajda küfür sayılmaz
const CHAT_BAD_WORDS_INTL_OK = ['am', 'it', 'got', 'mal', 'pic', 'oe', 'sg', 'oc'];
function chatModerate(text, foreign) {
  const n = chatNorm(text), flat = n.replace(/ /g, ''), words = n.split(' ');
  const badWords = foreign ? CHAT_BAD_WORDS.filter(w => !CHAT_BAD_WORDS_INTL_OK.includes(w)) : CHAT_BAD_WORDS;
  const has = list => list.some(w => (w.includes(' ') ? n.includes(w) : (n.includes(w) || flat.includes(w))));
  // harf harf ayrılmış yazım ("a m k", "A.M.K") tek kelime sayılır
  const spaced = words.length > 1 && words.every(w => w.length <= 2);
  if (has(CHAT_BAD_STEMS) || words.some(w => badWords.includes(w)) || (spaced && badWords.includes(flat))) {
    return { kind: 'kufur', error: 'Mesajın uygunsuz bir ifade içeriyor. Lütfen saygılı bir dil kullan.' };
  }
  if (CHAT_CANCEL.some(w => n.includes(w) || (!w.includes(' ') && flat.includes(w)))) {
    return { kind: 'iptal', error: 'Mesajla iptal edilemez ya da yolculuk bitirilemez. Bunun için uygulamadaki iptal düğmesini kullan.' };
  }
  return null;
}      // binme noktasına bu kadar yaklaşan sürücü "geldi" sayılır
// ===================== Köprü, tünel ve otoyol geçiş ücretleri =====================
// Yolculuk sırasında sürücünün konumları geçiş noktalarından geçip geçmediğine bakılır; geçilen her köprü / tünel
// ücreti kendiliğinden yolculuğa eklenir (yolcu öder, sürücüye geçer, komisyon alınmaz). Otoyol (HGS) ücretini sürücü
// bitirirken yazar. Her geçiş noktası köprünün / tünelin ortasından dik geçen kısa bir "kapı" çizgisidir:
// iki ardışık konum arasındaki yol bu çizgiyi keserse geçiş sayılır. a = Avrupa / kuzey yakası, b = Anadolu / güney yakası.
// Ücretler: 1. sınıf (otomobil/taksi), KGM ve işletmeci tarifeleri, 1 Temmuz 2026 itibarıyla (KDV dahil).
//   15 Temmuz ve FSM yalnız Avrupa → Anadolu yönünde ücretlidir. Avrasya Tüneli gece (00.00–05.00) yarı fiyat.
const TOLL_TARIFF_DATE = '2026-07-01';
const TOLLS = [
  { id: '15temmuz', name: '15 Temmuz Şehitler Köprüsü', a: [41.0478, 29.0262], b: [41.0437, 29.0425], half: 400, price: 59, oneway: true },
  { id: 'fsm', name: 'Fatih Sultan Mehmet Köprüsü', a: [41.0925, 29.0555], b: [41.0886, 29.0710], half: 400, price: 59, oneway: true },
  { id: 'yss', name: 'Yavuz Sultan Selim Köprüsü', a: [41.2032, 29.1040], b: [41.2022, 29.1190], half: 600, price: 110 },
  // tünelde GPS yoktur: geçiş, tünel boyunca süren konum boşluğuyla (en az 45 sn) birlikte aranır; araba vapuru ile karışmaz
  { id: 'avrasya', name: 'Avrasya Tüneli', a: [41.0003, 28.9850], b: [40.9963, 29.0140], half: 2000, price: 330, night: 165, tunnel: true },
  { id: 'osmangazi', name: 'Osmangazi Köprüsü', a: [40.7690, 29.5215], b: [40.7414, 29.5099], half: 1500, price: 1170 },
  { id: 'canakkale1915', name: '1915 Çanakkale Köprüsü', a: [40.3500, 26.6100], b: [40.3300, 26.6620], half: 1500, price: 1170 }
];
const TOLL_REPEAT_MS = 15 * 60000;   // aynı noktadan 15 dk içinde ikinci geçiş sayılmaz (GPS oynaması)
const HGS_MAX = 5000;                // sürücünün yazabileceği otoyol (HGS) ücreti üst sınırı
function tollPrice(t, now) {
  if (t.night && new Date(now + IST).getUTCHours() < 5) return t.night;
  return t.price;
}
// İki konum arasında geçilen ücretli noktalar
function tollsCrossed(lat1, lon1, lat2, lon2, dtSec, now) {
  const out = [];
  if ([lat1, lon1, lat2, lon2].some(v => v == null || !Number.isFinite(Number(v)))) return out;
  for (const t of TOLLS) {
    const lat0 = (t.a[0] + t.b[0]) / 2, lon0 = (t.a[1] + t.b[1]) / 2;
    const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
    const P = (la, lo) => [(lo - lon0) * kx, (la - lat0) * ky];
    const A = P(t.a[0], t.a[1]), Bp = P(t.b[0], t.b[1]);
    const L = Math.hypot(Bp[0] - A[0], Bp[1] - A[1]);
    const u = [(Bp[0] - A[0]) / L, (Bp[1] - A[1]) / L], v = [-u[1], u[0]];
    const p1 = P(lat1, lon1), p2 = P(lat2, lon2);
    if (Math.hypot(p1[0], p1[1]) > 40000 && Math.hypot(p2[0], p2[1]) > 40000) continue;   // uzak: bakma
    const s1 = p1[0] * u[0] + p1[1] * u[1], s2 = p2[0] * u[0] + p2[1] * u[1];
    if ((s1 < 0) === (s2 < 0) || s1 === s2) continue;
    const k = s1 / (s1 - s2), q = [p1[0] + k * (p2[0] - p1[0]), p1[1] + k * (p2[1] - p1[1])];
    if (Math.abs(q[0] * v[0] + q[1] * v[1]) > t.half) continue;
    const dir = s1 < 0 ? 'ab' : 'ba';
    if (t.oneway && dir !== 'ab') continue;
    if (t.tunnel && !(dtSec >= 45)) continue;
    out.push({ id: t.id, name: t.name, amount: tollPrice(t, now), dir, at: now });
  }
  return out;
}
function parseTolls(v) { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
// Testlerde konum zamanı istekle verilir (yalnız yerel test sunucusunda TRIP_TEST=1)
const clockOf = (env, body) => (env.TRIP_TEST === '1' && body && body.at ? num(body.at) : Date.now());
const GAP_SEC = 90;        // bundan uzun konum boşluğu "kesinti" sayılır
const GAP_KMH = 30;        // kesintide ortalama şehir içi hız
const JUMP_KMH = 160;      // bundan hızlı sıçrama GPS hatasıdır, yok sayılır
const JITTER_KM = 0.015;   // 15 m altı oynama yerinde durmaktır
const OVER_PCT = 0.15, OVER_TL = 30; // ölçümün üstüne izin verilen pay (GPS ve taksimetre farkı)
const GAP_PCT = 0.4;       // konum kesintisinde tahmin edilen kısmın ücretine ek pay (gerçek yol ve trafik bilinmiyor)
function tripStep(row, lat, lon, now) {
  if (row.trip_at == null || row.trip_lat == null) return { trip_lat: lat, trip_lon: lon, trip_at: now, trip_km: row.trip_km || 0, trip_wait: row.trip_wait || 0, trip_gap: row.trip_gap || 0 };
  const dt = (now - row.trip_at) / 1000;
  if (!(dt > 0)) return null;
  const d = haversineKm(row.trip_lat, row.trip_lon, lat, lon);
  let km = num(row.trip_km), wait = num(row.trip_wait), gap = num(row.trip_gap);
  if (dt > GAP_SEC) {
    const road = d * ROAD_FACTOR;
    km += road;
    gap += road;
    wait += Math.max(0, dt - (road / GAP_KMH) * 3600);
  } else if (d < JITTER_KM) {
    wait += dt;
    return { trip_lat: row.trip_lat, trip_lon: row.trip_lon, trip_at: now, trip_km: km, trip_wait: Math.round(wait), trip_gap: gap };
  } else {
    const kmh = d / (dt / 3600);
    if (kmh > JUMP_KMH) return null;
    if (kmh < TARIFF_SWITCH_KMH) wait += dt; else km += d;
  }
  return { trip_lat: lat, trip_lon: lon, trip_at: now, trip_km: Math.round(km * 1000) / 1000, trip_wait: Math.round(wait), trip_gap: Math.round(gap * 1000) / 1000 };
}
async function saveTripStep(env, row, lat, lon, now, extraGps) {
  const st = tripStep(row, lat, lon, now);
  if (!st) return row;
  // köprü / tünel geçişi: araç gerçekten yer değiştirdiyse önceki konumdan bu konuma giden yolda arar
  let list = parseTolls(row.toll_json), tolls = num(row.tolls);
  if (row.trip_lat != null && st.trip_lat === lat && st.trip_lon === lon) {
    const dt = row.trip_at ? (now - row.trip_at) / 1000 : 0;
    for (const c of tollsCrossed(row.trip_lat, row.trip_lon, lat, lon, dt, now)) {
      if (list.some(x => x.id === c.id && now - num(x.at) < TOLL_REPEAT_MS)) continue;
      list.push(c); tolls = r2(tolls + c.amount);
    }
  }
  const tj = list.length ? JSON.stringify(list) : '';
  await env.DB.prepare(
    `UPDATE rides SET trip_lat = ?, trip_lon = ?, trip_at = ?, trip_km = ?, trip_wait = ?, trip_gap = ?, trip_pts = trip_pts + 1, trip_gps = trip_gps + ?, tolls = ?, toll_json = ?, updated = ? WHERE id = ?`
  ).bind(st.trip_lat, st.trip_lon, st.trip_at, st.trip_km, st.trip_wait, st.trip_gap, extraGps ? 1 : 0, tolls, tj, now, row.id).run();
  return Object.assign({}, row, st, { tolls, toll_json: tj, trip_pts: (row.trip_pts || 0) + 1, trip_gps: (row.trip_gps || 0) + (extraGps ? 1 : 0) });
}
// Yolculuk başlarken biniş noktası: sürücünün son konumu (2 dk'dan yeni) yoksa alınış noktası
async function startTrip(env, row, now) {
  let lat = row.pickup_lat, lon = row.pickup_lon, gps = 0;
  if (row.driver_id) {
    const d = await env.DB.prepare('SELECT last_lat, last_lon, last_at FROM drivers WHERE id = ?').bind(row.driver_id).first();
    if (d && d.last_lat != null && d.last_at && now - d.last_at < 120000) { lat = d.last_lat; lon = d.last_lon; gps = 1; }
  }
  await env.DB.prepare(
    `UPDATE rides SET status = 'riding', board_lat = ?, board_lon = ?, board_at = ?, trip_lat = ?, trip_lon = ?, trip_at = ?,
       trip_km = 0, trip_wait = 0, trip_gap = 0, trip_pts = 0, trip_gps = ?, tolls = 0, toll_json = '', updated = ? WHERE id = ?`
  ).bind(lat, lon, now, lat, lon, now, gps, now, row.id).run();
}
// Ölçülen yolculuk: km, bekleme dakikası ve bunlarla İBB tarifesinden hesaplanan taksimetre tutarı
function tripMeasure(row, now) {
  if (!row.board_at || !(row.trip_pts > 0)) return null; // binişten sonra hiç konum gelmediyse ölçüm yok
  const t = tariffOf(row.vehicle);
  let km = num(row.trip_km), waitSec = num(row.trip_wait);
  // son konumdan bu yana geçen süre: araç durmuş sayılmaz, kesinti olarak tahmin edilmez; yalnız 90 sn'ye kadar bekleme eklenir
  if (row.status === 'riding' && row.trip_at && now) waitSec += Math.min(GAP_SEC, Math.max(0, (now - row.trip_at) / 1000));
  const waitMin = waitSec / 60;
  const fare = Math.max(t.min, Math.round(t.open + km * t.km + waitMin * t.perMin));
  const gapKm = Math.round(num(row.trip_gap) * 10) / 10;
  return { km: Math.round(km * 10) / 10, waitMin: Math.round(waitMin), fare, gps: (row.trip_gps || 0) > 0, gapKm,
    gapExtra: Math.round(num(row.trip_gap) * t.km * GAP_PCT) };
}

// Sürücünün girebileceği tutar aralığı.
// Yolculuk ölçüldüyse üst sınır ölçülen tutar + %15 + 30 ₺; ölçüm yoksa rota tahmini.
// Erken bitişte (yolcu yolda indi) alt sınır yalnızca tarifenin minimum tutarıdır.
function fareBounds(row, early, now) {
  const e = fareEstimate(row.dist, row.dur, row.vehicle);
  const m = tripMeasure(row, now || Date.now());
  if (m) {
    let max = Math.max(e.t.min, Math.round(m.fare * (1 + OVER_PCT)) + OVER_TL + m.gapExtra);
    // son konum 2 dakikadan eskiyse ölçüm yarım kalmış olabilir: rota tahmininin sınırı da kabul edilir
    if (row.status === 'riding' && row.trip_at && (now || Date.now()) - row.trip_at > 120000) {
      max = Math.max(max, Math.max(Math.round(e.est * 1.6), e.est + 150));
    }
    return {
      est: m.fare,
      floor: e.t.min,
      min: early ? e.t.min : Math.max(e.t.min, Math.round(m.fare * 0.6)),
      max,
      measured: m
    };
  }
  return {
    est: e.est,
    floor: e.t.min,
    min: early ? e.t.min : Math.max(e.t.min, Math.round(e.est * 0.8)),
    max: Math.max(Math.round(e.est * 1.6), e.est + 150),
    measured: null
  };
}

// Sürücünün süren yolculuğu. 3 saattir hiç ilerlemeyen yolculuk takılı sayılır ve kapatılır.
const STALE_MS = 3 * 3600000;
async function activateQueuedRide(env, ctx, driver, currentRideId, now) {
  const queued = await env.DB.prepare(
    "SELECT * FROM ride_queue WHERE current_ride_id = ? AND driver_id = ? AND status IN ('accepted','approaching') ORDER BY created ASC LIMIT 1"
  ).bind(currentRideId, driver.id).first();
  if (!queued) return false;
  const qride = await env.DB.prepare("SELECT * FROM rides WHERE id = ?").bind(queued.ride_id).first();
  if (qride && qride.status === 'accepted' && qride.driver_id === driver.id) {
    await env.DB.prepare("UPDATE ride_queue SET status='activated', updated=? WHERE id=? AND status IN ('accepted','approaching')").bind(now, queued.id).run();
    return true;
  }
  if (!qride || qride.status !== 'searching') {
    await env.DB.prepare("UPDATE ride_queue SET status='cancelled', cancel_reason='target_unavailable', updated=? WHERE id=? AND status IN ('accepted','approaching')").bind(now, queued.id).run();
    return false;
  }
  const qveh = await activeVehicle(env, driver.id);
  const qshift = await requireActiveShift(env, driver.id);
  if (!qveh || qveh.class !== qride.vehicle || !qshift.ok) {
    await env.DB.prepare("UPDATE ride_queue SET status='cancelled', cancel_reason='driver_shift_or_vehicle_unavailable', updated=? WHERE id=? AND status IN ('accepted','approaching')").bind(now, queued.id).run();
    await env.DB.prepare("UPDATE rides SET updated=? WHERE id=? AND status='searching'").bind(now, qride.id).run();
    return false;
  }
  const qverify = String(Math.floor(1000 + Math.random() * 9000));
  const qsum = await driverSummary(env, driver);
  const activated = await env.DB.prepare(
    `UPDATE rides SET status='accepted', driver_id=?, driver_name=?, driver_plate=?, driver_car=?,
      driver_rating=?, verify=?, drv_lat=?, drv_lon=?, drv_at=?, updated=?
     WHERE id=? AND status='searching' AND vehicle=?
       AND EXISTS (SELECT 1 FROM ride_queue WHERE id=? AND driver_id=? AND current_ride_id=? AND status IN ('accepted','approaching'))`
  ).bind(driver.id, driver.name, qveh.plate, vehicleLabel(qveh), qsum.rating || 5,
    qverify, driver.last_lat == null ? null : driver.last_lat, driver.last_lon == null ? null : driver.last_lon,
    driver.last_at || null, now, qride.id, qride.vehicle, queued.id, driver.id, currentRideId).run();
  if (!activated.meta || !activated.meta.changes) {
    await env.DB.prepare("UPDATE ride_queue SET status='cancelled', cancel_reason='target_unavailable', updated=? WHERE id=? AND status IN ('accepted','approaching')").bind(now, queued.id).run();
    return false;
  }
  await env.DB.prepare("UPDATE ride_queue SET status='activated', updated=? WHERE id=? AND status IN ('accepted','approaching')").bind(now, queued.id).run();
  if (driver.last_lat != null && qride.pickup_lat != null && Date.now() - num(driver.last_at) <= DRV_POS_FRESH) {
    await env.DB.prepare("UPDATE rides SET accept_lat=?, accept_lon=?, accept_dist=? WHERE id=?")
      .bind(driver.last_lat, driver.last_lon, Math.round(haversineKm(driver.last_lat, driver.last_lon, qride.pickup_lat, qride.pickup_lon) * 1000), qride.id).run();
  }
  try {
    const lv = await driverLevel(env, driver.id);
    await env.DB.prepare("UPDATE rides SET driver_level=? WHERE id=?").bind(lv.name, qride.id).run();
  } catch (e) { /* seviye isteğe bağlı */ }
  queuePassengerPush(ctx, env, qride.id, 'accepted');
  return true;
}

async function activatePaidQueuedRide(env, ctx, rideId, now) {
  const ride = await env.DB.prepare("SELECT id, driver_id, status, paid FROM rides WHERE id = ?").bind(rideId).first();
  if (!ride || ride.status !== 'done' || !ride.paid || !ride.driver_id) return false;
  const driver = await env.DB.prepare("SELECT * FROM drivers WHERE id = ? AND status = 'active'").bind(ride.driver_id).first();
  if (!driver) return false;
  return activateQueuedRide(env, ctx, driver, ride.id, now || Date.now());
}

async function driverActiveRide(env, driverId) {
  const cut = Date.now() - STALE_MS;
  const now = Date.now();
  const expiredQueues = await env.DB.prepare(
    "SELECT id, ride_id FROM ride_queue WHERE driver_id=? AND status IN ('accepted','approaching') AND created<?"
  ).bind(driverId, cut).all();
  for (const expired of (expiredQueues.results || [])) {
    await env.DB.prepare("UPDATE ride_queue SET status='expired', cancel_reason='queue_timeout', updated=? WHERE id=? AND status IN ('accepted','approaching')").bind(now, expired.id).run();
    await env.DB.prepare("UPDATE rides SET updated=? WHERE id=? AND status='searching'").bind(now, expired.ride_id).run();
  }
  const staleRows = await env.DB.prepare(
    `SELECT id FROM rides WHERE driver_id = ? AND status IN ('accepted', 'arriving', 'arrived', 'riding') AND updated < ?`
  ).bind(driverId, cut).all();
  await env.DB.prepare(
    `UPDATE rides SET status = 'cancelled', updated = ? WHERE driver_id = ? AND status IN ('accepted', 'arriving', 'arrived', 'riding') AND updated < ?`
  ).bind(now, driverId, cut).run();
  for (const stale of (staleRows.results || [])) {
    await env.DB.prepare("UPDATE ride_queue SET status='cancelled', cancel_reason='current_ride_stale', updated=? WHERE current_ride_id=? AND status IN ('accepted','approaching')").bind(now, stale.id).run();
    await env.DB.prepare("UPDATE rides SET updated=? WHERE id IN (SELECT ride_id FROM ride_queue WHERE current_ride_id=? AND status='cancelled' AND cancel_reason='current_ride_stale') AND status='searching'").bind(now, stale.id).run();
  }
  return env.DB.prepare(
    `SELECT * FROM rides WHERE driver_id = ? AND status IN ('accepted', 'arriving', 'arrived', 'riding') ORDER BY updated DESC LIMIT 1`
  ).bind(driverId).first();
}

// Ara duraklar: [{label, lat, lon}], en fazla MAX_STOPS
const MAX_STOPS = 3;
const MAX_TOTAL_STOPS = 5; // yolculuk sırasında eklenenlerle birlikte
function parseStops(v) {
  if (!v) return [];
  try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}

function publicRide(r, forDriver, windowMs) {
  if (!r) return null;
  const win = windowMs == null ? DEFAULT_ACCEPT_SEC * 1000 : windowMs;
  const fb = fareBounds(r);
  const base = {
    id: r.id,
    code: r.code,
    status: r.status,
    pickup: r.pickup,
    dest_label: r.dest_label,
    vehicle: r.vehicle,
    msg_n: r.msg_n || 0,
    msg_at: r.msg_at || 0,
    call: r.call_id ? { id: r.call_id, from: r.call_from || '', status: callStatusNow(r.call_status, r.call_at, Date.now()), at: r.call_at || 0 } : null,
    fare: r.fare,
    dist: r.dist,
    dur: r.dur,
    tip: r.tip,
    stars: r.stars,
    payment: r.payment || '',
    pay_pref: r.pay_pref || '',
    paid: r.paid || 0,
    pay_status: r.pay_status || '',
    discount: r.discount || 0,
    charged: r.charged || 0,
    tolls: r2(r.tolls || 0),
    toll_list: parseTolls(r.toll_json).map(x => ({ id: x.id, name: x.name, amount: num(x.amount), at: x.at || null, manual: !!x.manual })),
    est: fb.est,
    meterMin: fb.min,
    meterMax: fb.max,
    meterFloor: fb.floor,
    trip: fb.measured ? { km: fb.measured.km, waitMin: fb.measured.waitMin, fare: fb.measured.fare, gps: fb.measured.gps, gapKm: fb.measured.gapKm } : null,
    board: r.board_lat != null ? { lat: r.board_lat, lon: r.board_lon, at: r.board_at } : null,
    drop: r.drop_lat != null ? { lat: r.drop_lat, lon: r.drop_lon, at: r.drop_at } : null,
    end_req: r.end_req || 0,
    arrived_at: r.arrived_at || null,
    no_show: r.no_show || 0,
    cancel_by: r.cancel_by || '',
    extra_due: r.extra_due || 0,
    verify: r.verify || null,
    rounds: r.rounds || 0,
    stops: parseStops(r.stops),
    stop_idx: r.stop_idx || 0,
    pickup_lat: r.pickup_lat == null ? null : r.pickup_lat,
    pickup_lon: r.pickup_lon == null ? null : r.pickup_lon,
    dest_lat: r.dest_lat == null ? null : r.dest_lat,
    dest_lon: r.dest_lon == null ? null : r.dest_lon,
    created: r.created,
    updated: r.updated,
    sched_at: r.sched_at || null,
    res_fee: r.res_fee || 0,
    expiresIn: r.status === 'searching'
      ? Math.max(0, win - (Date.now() - r.updated))
      : null
  };
  if (forDriver) {
    base.client = r.client;
    if (r._pax) { base.pax_rating = r._pax.rating; base.pax_rated = r._pax.n; }
    if (r.status === 'done') base.pax_stars = r.pax_stars || 0;
    if (r.status !== 'searching') base.client_phone = r.client_phone || '';
  } else {
    base.driver = r.driver_name
      ? {
          name: r.driver_name,
          plate: r.driver_plate,
          car: r.driver_car,
          rating: r.driver_rating,
          level: r.driver_level || '',
          photo: r._photo_url || '',
          lat: r.drv_lat == null ? null : r.drv_lat,
          lon: r.drv_lon == null ? null : r.drv_lon,
          at: r.drv_at || null
        }
      : null;
  }
  return base;
}

async function freshCode(env) {
  for (let i = 0; i < 8; i++) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    const hit = await env.DB
      .prepare(`SELECT id FROM rides WHERE code = ? AND status IN ('scheduled','searching','accepted','arriving','arrived','riding')`)
      .bind(code)
      .first();
    if (!hit) return code;
  }
  return String(Math.floor(1000 + Math.random() * 9000));
}

// ===================== site sayacı =====================
// Tanıtım sitesine girenler ve APK indirenler. Çerez ya da cihazda kalıcı kimlik kullanılmaz: aynı kişiyi
// aynı gün içinde ayırt etmek için IP + tarayıcı bilgisinden günlük değişen, geri çözülemeyen bir iz (vh) üretilir;
// IP adresi saklanmaz. Şehir Cloudflare'in bağlantıdan çıkardığı yaklaşık konumdur. Yaş ve cinsiyet bu yolla bilinemez.
const STAT_BOT = /bot|crawl|spider|slurp|facebookexternalhit|preview|headless|lighthouse|pingdom|uptime|monitor|curl|wget|python|axios|node-fetch|go-http|java\//i;
const APK_FILES = {
  'herotaksi.apk': 'yolcu', 'hoptaksi.apk': 'yolcu',
  'herotaksi-surucu.apk': 'surucu', 'herotaksi-sofor.apk': 'surucu', 'hoptaksi-sofor.apk': 'surucu'
};
function uaInfo(ua) {
  ua = String(ua || '');
  const device = /iPad|Tablet|SM-T|Tab(?!le)/i.test(ua) ? 'tablet' : /Mobi|Android|iPhone|iPod/i.test(ua) ? 'mobil' : 'masaüstü';
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iPod/i.test(ua) ? 'iOS' : /Windows/i.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/i.test(ua) ? 'macOS' : /CrOS/i.test(ua) ? 'ChromeOS' : /Linux/i.test(ua) ? 'Linux' : 'diğer';
  const browser = /SamsungBrowser/i.test(ua) ? 'Samsung' : /Edg\//i.test(ua) ? 'Edge' : /OPR\/|Opera/i.test(ua) ? 'Opera'
    : /YaBrowser/i.test(ua) ? 'Yandex' : /Firefox|FxiOS/i.test(ua) ? 'Firefox' : /CriOS|Chrome/i.test(ua) ? 'Chrome'
    : /Safari/i.test(ua) ? 'Safari' : /DownloadManager|Dalvik/i.test(ua) ? 'Android indirici' : 'diğer';
  return { device, os, browser };
}
function refHost(r) {
  try { const h = new URL(String(r)).hostname.replace(/^www\./, ''); return /(^|\.)herotaksi\.com\.tr$/.test(h) ? '' : h.slice(0, 80); } catch (e) { return ''; }
}
async function logSiteEvent(env, request, ev) {
  const ua = request.headers.get('user-agent') || '';
  if (!ua || STAT_BOT.test(ua)) return false;
  const now = Date.now(), day = ymd(now);
  const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || '';
  const vh = (await signDrv(env, 'ziyaret|' + day + '|' + ip + '|' + ua)).slice(0, 20);
  const cf = request.cf || {};
  const u = uaInfo(ua);
  const many = await env.DB.prepare('SELECT COUNT(*) AS n FROM site_events WHERE day = ? AND vh = ?').bind(day, vh).first();
  if (many && many.n >= 300) return false;   // aynı kaynaktan aşırı istek: sayma
  if (ev.kind === 'download') {
    // indirme yöneticileri aynı dosyayı parça parça ister: aynı kişinin aynı uygulamayı 30 dk içinde tekrarı sayılmaz
    const dup = await env.DB.prepare("SELECT id FROM site_events WHERE kind = 'download' AND vh = ? AND app = ? AND ts > ? LIMIT 1")
      .bind(vh, ev.app || '', now - 30 * 60000).first();
    if (dup) return false;
  }
  await env.DB.prepare(
    `INSERT INTO site_events (ts, day, kind, app, via, page, ref, src, city, region, country, device, os, browser, lang, vh)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(now, day, ev.kind, str(ev.app, 10), str(ev.via, 20), str(ev.page, 120), refHost(ev.ref), str(ev.src, 60),
    str(cf.city, 60), str(cf.region, 60), str(cf.country, 4), u.device, u.os, u.browser,
    str(ev.lang || (request.headers.get('accept-language') || '').split(',')[0], 12), vh).run();
  return true;
}
// /herotaksi.apk vb.: indirmeyi say, dosyayı /dl/ altından ver (statik dosya doğrudan sunulursa sunucu göremez)
async function apkDownload(request, env, url, name) {
  const app = APK_FILES[name];
  const range = request.headers.get('range');
  if (request.method === 'GET' && (!range || /^bytes=0-/.test(range))) {
    try {
      await ensure(env);
      const k = (url.searchParams.get('k') || '').toLowerCase();
      const ua = request.headers.get('user-agent') || '';
      const via = /^(site|qr|surucu-ol|ucret|mail|uygulama|indir)$/.test(k) ? k
        : /HeroTaksi|DownloadManager|Dalvik/i.test(ua) ? 'uygulama' : refHost(request.headers.get('referer')) ? 'baska-site' : 'dogrudan';
      await logSiteEvent(env, request, { kind: 'download', app, via, page: '/' + name, ref: request.headers.get('referer') || '' });
    } catch (e) { /* sayım düşse de dosya verilsin */ }
  }
  const real = new URL(url); real.pathname = '/dl/' + (app === 'yolcu' ? 'herotaksi.apk' : 'herotaksi-surucu.apk'); real.search = '';
  let res = await env.ASSETS.fetch(new Request(real.toString(), request));
  if (res.status === 404) res = await env.ASSETS.fetch(request);
  const h = new Headers(res.headers);
  h.set('content-disposition', 'attachment; filename="' + (app === 'yolcu' ? 'herotaksi.apk' : 'herotaksi-surucu.apk') + '"');
  h.set('cache-control', 'no-store');
  h.set('x-content-type-options', 'nosniff');
  h.set('referrer-policy', 'no-referrer');
  h.set('x-frame-options', 'DENY');
  h.set('strict-transport-security', 'max-age=31536000');
  return new Response(res.body, { status: res.status, headers: h });
}
async function siteStats(env, days) {
  const now = Date.now(), from = ymd(now - (days - 1) * 86400000), today = ymd(now);
  const q = async (sql, ...a) => (await env.DB.prepare(sql).bind(...a).all()).results || [];
  const one = async (sql, ...a) => (await env.DB.prepare(sql).bind(...a).first()) || {};
  const V = "kind = 'view' AND day >= ?", D = "kind = 'download' AND day >= ?";
  const tot = await one(`SELECT
      SUM(CASE WHEN kind = 'view' THEN 1 ELSE 0 END) AS views,
      COUNT(DISTINCT CASE WHEN kind = 'view' THEN day || vh END) AS visitors,
      SUM(CASE WHEN kind = 'download' THEN 1 ELSE 0 END) AS downloads,
      SUM(CASE WHEN kind = 'download' AND app = 'yolcu' THEN 1 ELSE 0 END) AS dl_yolcu,
      SUM(CASE WHEN kind = 'download' AND app = 'surucu' THEN 1 ELSE 0 END) AS dl_surucu,
      COUNT(DISTINCT CASE WHEN kind = 'download' THEN day || vh END) AS downloaders
    FROM site_events WHERE day >= ?`, from);
  const todayT = await one(`SELECT SUM(CASE WHEN kind = 'view' THEN 1 ELSE 0 END) AS views,
      COUNT(DISTINCT CASE WHEN kind = 'view' THEN vh END) AS visitors,
      SUM(CASE WHEN kind = 'download' THEN 1 ELSE 0 END) AS downloads FROM site_events WHERE day = ?`, today);
  // ziyaretçilerden indirenler (aynı gün aynı iz): siteden indirmeye dönüşüm
  const conv = await one(`SELECT COUNT(*) AS n FROM (SELECT DISTINCT day, vh FROM site_events WHERE ${V}) v
      WHERE EXISTS (SELECT 1 FROM site_events d WHERE d.kind = 'download' AND d.day = v.day AND d.vh = v.vh)`, from);
  const daily = await q(`SELECT day, SUM(CASE WHEN kind = 'view' THEN 1 ELSE 0 END) AS views,
      COUNT(DISTINCT CASE WHEN kind = 'view' THEN vh END) AS visitors,
      SUM(CASE WHEN kind = 'download' AND app = 'yolcu' THEN 1 ELSE 0 END) AS dl_yolcu,
      SUM(CASE WHEN kind = 'download' AND app = 'surucu' THEN 1 ELSE 0 END) AS dl_surucu
    FROM site_events WHERE day >= ? GROUP BY day ORDER BY day`, from);
  const by = (col, where) => q(`SELECT COALESCE(NULLIF(${col}, ''), '—') AS k, COUNT(DISTINCT day || vh) AS n, COUNT(*) AS c
      FROM site_events WHERE ${where} GROUP BY k ORDER BY n DESC, c DESC LIMIT 12`, from);
  const visitors = await q(`SELECT day, vh, MIN(ts) AS first, MAX(ts) AS last,
      SUM(CASE WHEN kind = 'view' THEN 1 ELSE 0 END) AS views,
      GROUP_CONCAT(DISTINCT CASE WHEN kind = 'download' THEN app END) AS dl,
      MAX(city) AS city, MAX(region) AS region, MAX(country) AS country, MAX(device) AS device, MAX(os) AS os, MAX(browser) AS browser,
      MAX(CASE WHEN src != '' THEN src WHEN ref != '' THEN ref ELSE '' END) AS source,
      GROUP_CONCAT(DISTINCT CASE WHEN kind = 'view' THEN page END) AS pages
    FROM site_events WHERE day >= ? GROUP BY day, vh ORDER BY last DESC LIMIT 150`, ymd(now - 6 * 86400000));
  return {
    days, from, today: todayT, totals: Object.assign(tot, { converted: conv.n || 0 }), daily,
    cities: await by("city || CASE WHEN region != '' AND region != city THEN ' · ' || region ELSE '' END", V),
    dl_cities: await by("city || CASE WHEN region != '' AND region != city THEN ' · ' || region ELSE '' END", D),
    countries: await by('country', V), devices: await by('device', V), os: await by('os', V), browsers: await by('browser', V),
    sources: await by("CASE WHEN src != '' THEN src WHEN ref != '' THEN ref ELSE 'doğrudan' END", V),
    pages: await by('page', V), dl_via: await by('via', D), dl_os: await by('os', D),
    visitors: visitors.map(v => Object.assign(v, { vh: v.vh.slice(0, 6).toUpperCase() }))
  };
}

// ===================== rezervasyonlu yolculuk =====================
// Yolcu en az 30 dk, en çok 7 gün sonrası için rezervasyon yapar (status 'scheduled').
// Sürücüler bekleyen rezervasyonları listede görür ve önceden üstlenir. Saatinden RES_DISPATCH_MS önce:
//  - üstlenen sürücü varsa yolculuk ona 'accepted' olarak açılır (sürücü o an başka yolculuktaysa
//    saatine 5 dk kalana kadar beklenir, sonra havuza bırakılır);
//  - üstlenen yoksa normal çağrı gibi yakındaki sürücülere düşer ve saatinden RES_TAIL_MS sonrasına kadar
//    yolcu uygulamayı açmasa da turlar yenilenir; kimse almazsa süresi dolar.
const RES_MIN_LEAD = 30 * 60000, RES_MAX_AHEAD = 7 * 86400000;
const RES_DISPATCH_MS = 20 * 60000, RES_TAIL_MS = 15 * 60000;
const RES_MAX_OPEN = 3, RES_DRV_MAX = 6, RES_DRV_GAP = 60 * 60000;
let RES_TICK_AT = 0;
async function resNotify(env, row, title, text) {
  try {
    if (row.passenger_id) {
      await env.DB.prepare(
        `INSERT INTO notifications (id, uid, sender, sender_name, ride_id, reason, title, body, created) VALUES (?, ?, 'system', 'HeroTaksi', ?, 'rezervasyon', ?, ?, ?)`
      ).bind(crypto.randomUUID(), row.passenger_id, row.id, title, text, Date.now()).run();
    }
  } catch (e) { /* bildirim tablosu yoksa geç */ }
  try { if (row.client_phone && (await smsEnabled(env))) await sendSms(env, row.client_phone, 'HeroTaksi: ' + text); } catch (e) { /* SMS gitmezse geç */ }
}
function resTimeTr(ms) {
  return new Date(ms + 3 * 3600000).toISOString().slice(5, 16).replace(/^(\d\d)-(\d\d)T/, '$2.$1 ');
}
async function reserveTick(env, force, ctx) {
  const now = Date.now();
  if (!force && now - RES_TICK_AT < 10000) return;
  RES_TICK_AT = now;
  const cfg = await getCfg(env);
  const win = cfg.acceptSec * 1000;
  const due = (await env.DB.prepare("SELECT * FROM rides WHERE status = 'scheduled' AND sched_at <= ?").bind(now + RES_DISPATCH_MS).all()).results || [];
  for (const r of due) {
    if (r.driver_id) {
      const busy = await driverActiveRide(env, r.driver_id);
      if (!busy) {
        const verify = String(Math.floor(1000 + Math.random() * 9000));
        const res = await env.DB.prepare("UPDATE rides SET status = 'accepted', verify = ?, updated = ? WHERE id = ? AND status = 'scheduled'")
          .bind(verify, now, r.id).run();
        if (res.meta && res.meta.changes) await resNotify(env, r, 'Sürücün yola çıkıyor', 'Rezervasyonun için sürücün ' + (r.driver_plate || '') + ' plakalı araçla yola çıkıyor.');
        continue;
      }
      if (now < r.sched_at - 5 * 60000) continue;   // sürücünün yolculuğu bitsin diye bekle
      await env.DB.prepare(
        `UPDATE rides SET driver_id = NULL, driver_name = NULL, driver_plate = NULL, driver_car = NULL, driver_rating = NULL, res_claimed_at = NULL
         WHERE id = ? AND status = 'scheduled'`
      ).bind(r.id).run();
    }
    await env.DB.prepare("UPDATE rides SET status = 'searching', rounds = 0, updated = ? WHERE id = ? AND status = 'scheduled'").bind(now, r.id).run();
  }

  // Anlık çağrı dağıtımı yolcu uygulamasının açık kalmasına bağlı olmamalı.
  // Sürücü feed'i ve zamanlayıcı da bekleyen çağrıları tur süresi dolunca genişletir.
  // Aktif kuyruk rezervasyonları bu döngüden çıkar; bunlar mevcut yolculuk bitince etkinleşir.
  const pending = (await env.DB.prepare(
    `SELECT r.id, r.rounds, r.updated FROM rides r
     WHERE r.status = 'searching' AND (r.sched_at IS NULL OR r.sched_at = 0) AND r.updated <= ?
       AND NOT EXISTS (SELECT 1 FROM ride_queue q WHERE q.ride_id = r.id AND q.status IN ('accepted','approaching'))
     ORDER BY r.updated ASC LIMIT 100`
  ).bind(now - win).all()).results || [];
  for (const r of pending) {
    const nextRound = Math.max(0, num(r.rounds)) + 1;
    if (nextRound < cfg.rounds) {
      const bumped = await env.DB.prepare(
        "UPDATE rides SET updated = ?, rounds = ? WHERE id = ? AND status = 'searching' AND updated = ?"
      ).bind(now, nextRound, r.id, r.updated).run();
      // D1 koşullu güncellemesi aynı çağrının eşzamanlı isteklerde iki kez ilerlemesini önler.
      if (bumped.meta && bumped.meta.changes) {
        try { console.log('ride dispatch round advanced', { ride_id: r.id, rounds: nextRound }); } catch (e) {}
      }
    } else {
      const expired = await env.DB.prepare(
        "UPDATE rides SET status = 'expired', updated = ? WHERE id = ? AND status = 'searching' AND updated = ?"
      ).bind(now, r.id, r.updated).run();
      if (expired.meta && expired.meta.changes) queuePassengerPush(ctx, env, r.id, 'expired');
    }
  }

  // rezervasyondan çağrıya dönenler: yolcu uygulamayı açmasa da turları yenile
  const live = (await env.DB.prepare("SELECT * FROM rides WHERE status = 'searching' AND sched_at > 0").all()).results || [];
  for (const r of live) {
    if (now > r.sched_at + RES_TAIL_MS) {
      const res = await env.DB.prepare("UPDATE rides SET status = 'expired', updated = ? WHERE id = ? AND status = 'searching'").bind(now, r.id).run();
      if (res.meta && res.meta.changes) await resNotify(env, r, 'Rezervasyona sürücü bulunamadı', resTimeTr(r.sched_at) + ' rezervasyonun için sürücü bulunamadı, ücret alınmadı. Uygulamadan hemen taksi çağırabilirsin.');
    } else if (now - r.updated >= win) {
      await env.DB.prepare('UPDATE rides SET updated = ?, rounds = ? WHERE id = ? AND status = ?')
        .bind(now, Math.min((r.rounds || 0) + 1, 3), r.id, 'searching').run();
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === '/api/maps-config') {
        if (request.method !== 'GET') return json({ ok: false, error: 'method not allowed' }, 405);
        const origin = request.headers.get('Origin');
        const fetchSite = request.headers.get('Sec-Fetch-Site');
        if (origin && origin !== 'null') {
          let parsed;
          try { parsed = new URL(origin); } catch (e) { return json({ ok: false, error: 'origin denied' }, 403); }
          if (parsed.origin !== url.origin) return json({ ok: false, error: 'origin denied' }, 403);
          if (fetchSite === 'same-origin' && parsed.origin !== url.origin) return json({ ok: false, error: 'origin denied' }, 403);
        } else if (fetchSite === 'same-origin') {
          // Same-origin WebView/fetch requests may legitimately omit Origin or send Origin: null.
        }
        if (!env.GOOGLE_MAPS_API_KEY) return json({ ok: false, code: 'MAPS_NOT_CONFIGURED', error: 'Google Maps anahtarı sunucuda tanımlı değil.' }, 503);
        return json({ ok: true, key: String(env.GOOGLE_MAPS_API_KEY) });
      }
      if (path.startsWith('/api/')) {
        if (request.method === 'OPTIONS') {
          return new Response(null, { status: 204, headers: corsHeaders(request.headers.get('Origin')) });
        }
        await ensure(env, ctx);
        await mailCfg(env);   // mailReady() eşzamanlı; panelden girilen SMTP ayarı önbelleğe alınır
        if (path === '/api/pay/sipay/return') return await sipayReturn(request, env, url, ctx);
        if (path === '/api/pay/iyzico/callback') return await iyzicoCallback(request, env, url, ctx);
        return await api(request, env, url, ctx);
      }
      // davet linki: herotaksi.com.tr/d/KOD → app.herotaksi.com.tr/d/KOD → yolcu uygulaması (?davet=KOD)
      const refPath = path.match(/^\/d\/([A-Za-z0-9-]{4,20})\/?$/);
      if (refPath) return new Response(null, { status: 302, headers: { location: '/?davet=' + encodeURIComponent(refPath[1].toUpperCase()), 'cache-control': 'no-store' } });
      const apk = path.slice(1);
      if (Object.prototype.hasOwnProperty.call(APK_FILES, apk)) return await apkDownload(request, env, url, apk);
      if (env.WEB_GATE === '1' && (await webGateBlocks(request, env, path))) {
        return new Response(null, { status: 302, headers: { location: 'https://herotaksi.com.tr/', 'cache-control': 'no-store' } });
      }
      if (env.WEB_GATE === '1' && url.searchParams.get('kur') === '1' && WEB_GATE_PAGES.includes(path)) {
        const res = await env.ASSETS.fetch(request);
        const h = new Headers(res.headers);
        h.append('set-cookie', 'ht_app=1; Path=/; Max-Age=31536000; Secure; SameSite=Lax');
        h.set('x-content-type-options', 'nosniff');
        h.set('referrer-policy', 'strict-origin-when-cross-origin');
        h.set('x-frame-options', 'DENY');
        h.set('strict-transport-security', 'max-age=31536000');
        return new Response(res.body, { status: res.status, headers: h });
      }
      const assetRes = await env.ASSETS.fetch(request);
      const assetHeaders = new Headers(assetRes.headers);
      assetHeaders.set('x-content-type-options', 'nosniff');
      assetHeaders.set('referrer-policy', 'strict-origin-when-cross-origin');
      assetHeaders.set('x-frame-options', 'DENY');
      assetHeaders.set('strict-transport-security', 'max-age=31536000');
      return new Response(assetRes.body, { status: assetRes.status, headers: assetHeaders });
    } catch (err) {
      // Ayrıntılar yalnızca Worker sunucu loglarında kalır; istemciye iç hata/SQL ayrıntısı sızdırılmaz.
      console.error('HeroTaksi worker request failed', err);
      return json({ ok: false, error: 'Sunucu hatası. Lütfen daha sonra tekrar deneyin.', code: 'INTERNAL_ERROR' }, 500);
    }
  },
  // Zamanlayıcı (Cloudflare cron, Natro'da sunucu içi saat): günlük dilim 03:00'te kapanınca taslak hakedişleri keser
  async scheduled(event, env, ctx) {
    await ensure(env, ctx);
    try { await env.DB.prepare('DELETE FROM notifications WHERE created < ?').bind(Date.now() - 3 * 86400000).run(); } catch (e) { /* bildirim saklama süresi; sonraki cron turunda yinelenir */ }
    try { await reserveTick(env, true, ctx); } catch (e) { /* rezervasyon turu sonraki istekte yinelenir */ }
    // Kuyrukta üç saatten uzun bekleyen çağrıyı zamanlayıcı da serbest bırakır; uygulamaların açık olması gerekmez.
    try {
      const now = Date.now(), cutoff = now - STALE_MS;
      const expiredQueue = (await env.DB.prepare(
        "SELECT id, ride_id FROM ride_queue WHERE status IN ('accepted','approaching') AND created < ?"
      ).bind(cutoff).all()).results || [];
      for (const q of expiredQueue) {
        const released = await env.DB.prepare(
          "UPDATE ride_queue SET status='expired', cancel_reason='queue_timeout', updated=? WHERE id=? AND status IN ('accepted','approaching')"
        ).bind(now, q.id).run();
        if (released.meta && released.meta.changes) {
          await env.DB.prepare("UPDATE rides SET updated=? WHERE id=? AND status='searching'").bind(now, q.ride_id).run();
        }
      }
    } catch (e) { /* kuyruk zaman aşımı sonraki cron turunda yinelenir */ }
    // Beş dakikalık bakım: süresi dolmuş vardiyaları kapat; açık yolculuğu olan sürücüyü kesme.
    try {
      const cfg = await shiftConfig(env), now = Date.now();
      const expired = (await env.DB.prepare("SELECT id,driver_id FROM driver_shifts WHERE status='active' AND started_at <= ?")
        .bind(now - cfg.maxMinutes * 60000).all()).results || [];
      for (const sh of expired) {
        if (!(await hasActiveRide(env, sh.driver_id))) {
          await env.DB.prepare("UPDATE driver_shifts SET status='ended',ended_at=?,end_reason='auto_limit',updated=? WHERE id=? AND status='active'")
            .bind(now,now,sh.id).run();
        }
      }
    } catch (e) { /* vardiya bakımını sonraki turda yinele */ }
    try { await env.DB.prepare('DELETE FROM driver_identity_checks WHERE created < ?').bind(Date.now() - 7 * 86400000).run(); } catch (e) { /* selfie saklama süresi */ }
    if (event && event.cron !== '0 0 * * *') return;
    try { await env.DB.prepare('DELETE FROM site_events WHERE ts < ?').bind(Date.now() - 400 * 86400000).run(); } catch (e) { /* yoksay */ }
    try {   // seviyeler her gün yeniden hesaplanır (90 günlük pencere kaydıkça düşenler de güncellenir)
      const ds = (await env.DB.prepare("SELECT id FROM drivers WHERE status != 'deleted'").all()).results || [];
      for (const d of ds) await driverLevel(env, d.id);
    } catch (e) { /* yoksay */ }
    const job = autoPayoutDrafts(env);
    if (ctx && ctx.waitUntil) ctx.waitUntil(job);
    return job;
  }
};


 // ---- Apple Push Notification service (APNs) ----
 // Secrets: APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY (PEM), APNS_ENV=sandbox|production.
 // APNs credentials stay in Cloudflare Worker Secrets; never in source or GitHub.
 let apnsJwtCache = { token: '', expires: 0 };
 function b64urlBytes(bytes) {
   let s = '';
   for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
   return btoa(s).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
 }
 function b64urlText(value) { return b64urlBytes(new TextEncoder().encode(value)); }
 async function apnsProviderToken(env) {
   const keyId = str(env.APNS_KEY_ID, 32), teamId = str(env.APNS_TEAM_ID, 32);
   const pem = String(env.APNS_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
   if (!keyId || !teamId || !pem) return '';
   if (apnsJwtCache.token && apnsJwtCache.expires > Date.now() + 60000) return apnsJwtCache.token;
   const derText = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
   const der = Uint8Array.from(atob(derText), ch => ch.charCodeAt(0));
   const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
   const head = b64urlText(JSON.stringify({ alg: 'ES256', kid: keyId }));
   const claims = b64urlText(JSON.stringify({ iss: teamId, iat: Math.floor(Date.now() / 1000) }));
   const unsigned = head + '.' + claims;
   const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned)));
   apnsJwtCache = { token: unsigned + '.' + b64urlBytes(signature), expires: Date.now() + 50 * 60 * 1000 };
   return apnsJwtCache.token;
 }
 async function sendApns(env, device, title, body, data = {}) {
   const auth = await apnsProviderToken(env);
   if (!auth) return { skipped: true, reason: 'APNs secrets are not configured' };
   const host = String(env.APNS_ENV || '').toLowerCase() === 'sandbox'
     ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
   const payload = { aps: { alert: { title: str(title, 80), body: str(body, 180) }, sound: 'default' }, ...data };
   const response = await fetch(host + '/3/device/' + encodeURIComponent(device.device_token), {
     method: 'POST',
     headers: {
       authorization: 'bearer ' + auth,
       'apns-topic': device.bundle_id,
       'apns-push-type': 'alert',
       'apns-priority': '10',
       'apns-expiration': String(Math.floor(Date.now() / 1000) + 120),
       'content-type': 'application/json'
     },
     body: JSON.stringify(payload)
   });
   if (response.status === 410) {
     // APNs 410 means the token is no longer registered for this topic.
     await env.DB.prepare('DELETE FROM push_devices WHERE device_token = ? AND bundle_id = ?')
       .bind(device.device_token, device.bundle_id).run();
   }
   return { status: response.status };
 }

 async function notifyPassengerRideStatus(env, rideId, status) {
   if (!env.APNS_KEY_ID || !env.APNS_TEAM_ID || !env.APNS_PRIVATE_KEY) return;
   const ride = await env.DB.prepare('SELECT passenger_id, pax_lang FROM rides WHERE id = ?').bind(rideId).first();
   if (!ride || !ride.passenger_id) return;
   const copy = {
     accepted: { tr: ['Sürücün çağrını kabul etti', 'Sürücün yola çıkıyor.'], en: ['Your driver accepted', 'Your driver is on the way.'], ar: ['قبل السائق طلبك', 'السائق في الطريق إليك.'] },
     arrived: { tr: ['Taksin geldi', 'Sürücün alım noktasında.'], en: ['Your taxi has arrived', 'Your driver is at the pickup point.'], ar: ['وصلت سيارة الأجرة', 'السائق في نقطة الالتقاء.'] },
     riding: { tr: ['Yolculuk başladı', 'İyi yolculuklar.'], en: ['Your ride has started', 'Have a safe trip.'], ar: ['بدأت الرحلة', 'نتمنى لك رحلة آمنة.'] },
     done: { tr: ['Yolculuk tamamlandı', 'Ödeme ve puanlama için uygulamayı aç.'], en: ['Ride completed', 'Open the app to pay and rate your driver.'], ar: ['اكتملت الرحلة', 'افتح التطبيق للدفع وتقييم السائق.'] },
     cancelled: { tr: ['Yolculuk iptal edildi', 'Yeni bir taksi çağırabilirsin.'], en: ['Ride cancelled', 'You can request another taxi.'], ar: ['تم إلغاء الرحلة', 'يمكنك طلب سيارة أجرة أخرى.'] },
     expired: { tr: ['Sürücü bulunamadı', 'Tekrar taksi çağırmayı deneyebilirsin.'], en: ['No driver found', 'You can try requesting another taxi.'], ar: ['لم يتم العثور على سائق', 'يمكنك محاولة طلب سيارة أجرة أخرى.'] }
   }[status];
   if (!copy) return;
   const lang = String(ride.pax_lang || 'tr').toLowerCase().startsWith('ar') ? 'ar'
     : String(ride.pax_lang || 'tr').toLowerCase().startsWith('en') ? 'en' : 'tr';
   const devices = await env.DB.prepare(
     "SELECT device_token, bundle_id FROM push_devices WHERE uid = ? AND role = 'passenger' AND platform = 'ios' AND bundle_id = 'com.herotaksi.yolcu'"
   ).bind(ride.passenger_id).all();
   await Promise.all((devices.results || []).map(device => sendApns(env, device, copy[lang][0], copy[lang][1],
     { kind: 'ride_status', ride_id: rideId, status }).catch(error => {
       console.error('APNs passenger push failed', error && error.message ? error.message : 'unknown');
       return { status: 0 };
     })));
 }
 function queuePassengerPush(ctx, env, rideId, status) {
   if (ctx && typeof ctx.waitUntil === 'function') {
     ctx.waitUntil(notifyPassengerRideStatus(env, rideId, status).catch(error =>
       console.error('APNs passenger notification failed', error && error.message ? error.message : 'unknown')));
   }
 }
 async function notifyDriversOfNewRide(env, ride) {
   if (!ride || !ride.id || !ride.vehicle || !env.APNS_KEY_ID || !env.APNS_TEAM_ID || !env.APNS_PRIVATE_KEY) return;
   const rows = await env.DB.prepare(
     `SELECT DISTINCT p.device_token, p.bundle_id, p.lang FROM push_devices p
      JOIN drivers d ON d.id = p.uid AND d.status = 'active'
      JOIN driver_shifts s ON s.driver_id = d.id AND s.status = 'active'
      JOIN vehicles v ON v.id = s.vehicle_id AND v.active = 1 AND v.approval_status = 'approved'
      WHERE p.role = 'driver' AND p.platform = 'ios' AND v.class = ? LIMIT 100`
   ).bind(ride.vehicle).all();
   const devices = rows.results || [];
   const messages = { tr: ['Yeni taksi çağrısı', 'Uygulamayı açıp uygun çağrıları kontrol et.'], en: ['New taxi request', 'Open the app to check available requests.'], ar: ['طلب سيارة أجرة جديد', 'افتح التطبيق للتحقق من الطلبات المتاحة.'] };
   await Promise.all(devices.map(device => {
     const lang = String(device.lang || 'tr').toLowerCase().startsWith('ar') ? 'ar' : String(device.lang || 'tr').toLowerCase().startsWith('en') ? 'en' : 'tr';
     return sendApns(env, device, messages[lang][0], messages[lang][1],
       { kind: 'new_ride', ride_id: ride.id }).catch(error => {
         console.error('APNs delivery failed', error && error.message ? error.message : 'unknown');
         return { status: 0 };
       });
   }));
 }

async function api(request, env, url, ctx) {
  const method = request.method;
  const path = url.pathname;
  const body = method === 'POST' ? await request.json().catch(() => ({})) : {};
  const origin = request.headers.get('Origin');
  if (path.startsWith('/api/driver/') || path.startsWith('/api/ride') || path.startsWith('/api/p/')) {
    try { await reserveTick(env, false, ctx); } catch (e) { /* bir sonraki istekte yinelenir */ }
  }
  // --- iOS device token registration / removal ---
  if (path === '/api/device/push-token' && method === 'POST') {
    const rawToken = str(body.token, 200);
    const bundle = str(body.bundle_id, 100);
    const driver = await checkDriver(env, driverTokenOf(request, body));
    const passenger = driver ? null : await checkPassenger(env, passengerTokenOf(request, body));
    const account = driver || passenger;
    const role = driver ? 'driver' : passenger ? 'passenger' : '';
    const expectedBundle = role === 'driver' ? 'com.herotaksi.surucu' : 'com.herotaksi.yolcu';
    const lang = ['tr', 'en', 'ar'].includes(String(body.lang || '').toLowerCase()) ? String(body.lang).toLowerCase() : 'tr';
    if (!account) return jsonC({ ok: false, error: 'Geçerli oturum gerekli' }, 401, origin);
    if (bundle !== expectedBundle) return jsonC({ ok: false, error: 'Uygulama kimliği geçersiz' }, 400, origin);
    if (!rawToken) {
      await env.DB.prepare('DELETE FROM push_devices WHERE uid = ? AND role = ? AND bundle_id = ?')
        .bind(account.id, role, bundle).run();
      return jsonC({ ok: true, removed: true }, 200, origin);
    }
    if (!/^[a-f0-9]{64,200}$/i.test(rawToken)) return jsonC({ ok: false, error: 'APNs cihaz anahtarı geçersiz' }, 400, origin);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO push_devices (device_token, bundle_id, uid, role, platform, lang, created, updated)
       VALUES (?, ?, ?, ?, 'ios', ?, ?, ?)
       ON CONFLICT(device_token, bundle_id) DO UPDATE SET uid = excluded.uid, role = excluded.role,
       platform = 'ios', lang = excluded.lang, updated = excluded.updated`
    ).bind(rawToken.toLowerCase(), bundle, account.id, role, lang, now, now).run();
    // Keep at most ten recent devices per account and app bundle.
    await env.DB.prepare(
      `DELETE FROM push_devices WHERE uid = ? AND role = ? AND bundle_id = ?
       AND device_token NOT IN (SELECT device_token FROM push_devices WHERE uid = ? AND role = ? AND bundle_id = ? ORDER BY updated DESC LIMIT 10)`
    ).bind(account.id, role, bundle, account.id, role, bundle).run();
    return jsonC({ ok: true, registered: true }, 200, origin);
  }
  // --- site sayacı: tanıtım sitesi sayfa görüntülemesi (navigator.sendBeacon) ---
  if (path === '/api/stat' && method === 'POST') {
    const page = str(body.p, 120);
    if (!/^\/[\w\-\/.]*$/.test(page)) return new Response(null, { status: 204, headers: corsHeaders(origin) });
    try { await logSiteEvent(env, request, { kind: 'view', page, ref: str(body.r, 300), src: str(body.u, 60), lang: str(body.l, 12) }); } catch (e) { /* sayım isteğe bağlı */ }
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  // yalnız yerel test sunucusunda (TRIP_TEST=1): rezervasyon saatini kaydır ve turu hemen çalıştır
  // yalnız yerel test sunucusunda (TRIP_TEST=1): sürücünün saklı seviyesini ayarla (çağrı önceliği testleri)
  if (env.TRIP_TEST === '1' && path === '/api/test/driver-level' && method === 'POST') {
    await env.DB.prepare('UPDATE drivers SET level_idx = ? WHERE id = ?').bind(Math.round(num(body.idx)), str(body.id, 60)).run();
    return json({ ok: true });
  }
  if (env.TRIP_TEST === '1' && path === '/api/test/res-shift' && method === 'POST') {
    if (body.id) await env.DB.prepare('UPDATE rides SET sched_at = ? WHERE id = ?').bind(num(body.sched_at), str(body.id, 60)).run();
    if (body.updated) await env.DB.prepare('UPDATE rides SET updated = ? WHERE id = ?').bind(num(body.updated), str(body.id, 60)).run();
    await reserveTick(env, true);
    return json({ ok: true });
  }

  // --- ziyaret sayacı (yolcu/sürücü uygulaması açılışta bildirir) ---
  if (path === '/api/visit' && method === 'POST') {
    const kind = body.kind === 'd' ? 'd' : 'p';
    const did = str(body.id, 64);
    if (!did) return jsonC({ ok: false }, 400, origin);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO visits (id, kind, first_seen, last_seen) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET last_seen = excluded.last_seen`
    ).bind(did, kind, now, now).run();
    return jsonC({ ok: true }, 200, origin);
  }

  // --- yönetim paneli: giriş ---
  if (path === '/api/admin/login' && method === 'POST') {
    const fk = 'admin:' + (request.headers.get('cf-connecting-ip') || 'x');
    if (await tooManyFails(env, fk)) return jsonC({ ok: false, error: 'Çok fazla hatalı deneme. 10 dakika sonra tekrar dene.' }, 429, origin);
    const v = await adminVerify(env, body.password);
    if (!v) { await noteFail(env, fk); return jsonC({ ok: false, error: 'Şifre hatalı' }, 401, origin); }
    await clearFails(env, fk);
    if (v === 'default') {
      return jsonC({ ok: true, must_change: true, token: await makeToken(env, 'setup'),
        message: 'Fabrika şifresiyle giriş yaptın. Devam etmek için yeni bir şifre belirle.' }, 200, origin);
    }
    return jsonC({ ok: true, token: await makeToken(env, 'admin', !!body.remember) }, 200, origin);
  }
  // açık oturumu uzatır (panel her açıldığında): geçerli yönetici jetonuyla yeni jeton
  if (path === '/api/admin/refresh' && method === 'POST') {
    if (!(await checkToken(env, request.headers.get('x-admin-token')))) return jsonC({ ok: false, error: 'Oturum geçersiz' }, 401, origin);
    return jsonC({ ok: true, token: await makeToken(env, 'admin', !!body.remember) }, 200, origin);
  }

  // --- yönetim paneli: şifre değiştir ---
  if (path === '/api/admin/password' && method === 'POST') {
    if (!(await checkToken(env, request.headers.get('x-admin-token'), true))) return jsonC({ ok: false, error: 'Oturum geçersiz' }, 401, origin);
    const pw = String(body.password == null ? '' : body.password);
    if (pw.length < 10 || pw.length > 200) return jsonC({ ok: false, error: 'Şifre en az 10 karakter olmalı' }, 400, origin);
    if (/^(.)\1+$/.test(pw) || /^(0123456789|1234567890|qwertyuiop|herotaksi)/i.test(pw)) return jsonC({ ok: false, error: 'Bu şifre çok kolay tahmin edilir' }, 400, origin);
    if (sameStr(await sha256hex(ADMIN_SALT + ':' + pw), await factoryHash(env))) return jsonC({ ok: false, error: 'Fabrika şifresi kullanılamaz' }, 400, origin);
    await saveAdminPassword(env, pw);
    return jsonC({ ok: true }, 200, origin);
  }

  // --- yönetim paneli: site ziyaretçileri ve indirmeler ---
  if (path === '/api/admin/site-stats' && method === 'GET') {
    if (!(await checkToken(env, request.headers.get('x-admin-token')))) return jsonC({ ok: false, error: 'Oturum geçersiz' }, 401, origin);
    const days = [1, 7, 30, 90, 365].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 30;
    return jsonC(Object.assign({ ok: true }, await siteStats(env, days)), 200, origin);
  }

  // --- yönetim paneli: gerçek sayılar ---
  if (path === '/api/admin/stats' && method === 'GET') {
    const token = request.headers.get('x-admin-token') || '';
    if (!(await checkToken(env, token))) return jsonC({ ok: false, error: 'Oturum geçersiz' }, 401, origin);

    await purgeOldApplications(env);
    const dayStart = istanbulDayStart();
    const totals = await env.DB.prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END), 0) AS done,
              COALESCE(SUM(CASE WHEN status IN ('searching','accepted','arriving','arrived','riding') THEN 1 ELSE 0 END), 0) AS active,
              COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled,
              COALESCE(SUM(CASE WHEN status = 'done' THEN fare + tip ELSE 0 END), 0) AS revenue
       FROM rides`
    ).first();
    const today = await env.DB.prepare(
      `SELECT COUNT(*) AS rides,
              COALESCE(SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END), 0) AS done,
              COALESCE(SUM(CASE WHEN status = 'done' THEN fare + tip ELSE 0 END), 0) AS revenue
       FROM rides WHERE created >= ?`
    ).bind(dayStart).first();
    const visits = await env.DB.prepare(
      `SELECT kind, COUNT(*) AS n,
              COALESCE(SUM(CASE WHEN last_seen >= ? THEN 1 ELSE 0 END), 0) AS today
       FROM visits GROUP BY kind`
    ).bind(dayStart).all();
    const drivers = await env.DB.prepare(
      `SELECT driver_plate AS plate, driver_name AS name, driver_car AS car,
              COUNT(*) AS trips, COALESCE(SUM(fare + tip), 0) AS earnings,
              COALESCE(AVG(CASE WHEN stars > 0 THEN stars END), 0) AS rating,
              MAX(updated) AS last
       FROM rides
       WHERE status = 'done' AND driver_plate IS NOT NULL AND TRIM(driver_plate) <> ''
       GROUP BY UPPER(TRIM(driver_plate))
       ORDER BY trips DESC LIMIT 50`
    ).all();
    const recent = await env.DB.prepare(
      `SELECT id, code, status, pickup, dest_label, fare, tip, driver_plate, created, updated
       FROM rides ORDER BY created DESC LIMIT 15`
    ).all();
    const weekRows = await env.DB.prepare(
      `SELECT updated, fare, tip FROM rides WHERE status = 'done' AND updated >= ?`
    ).bind(dayStart - 6 * 86400000).all();

    const days = [];
    for (let i = 6; i >= 0; i--) {
      const t = dayStart - i * 86400000;
      const d = new Date(t + 3 * 3600 * 1000);
      days.push({ key: d.toISOString().slice(0, 10), label: ['Paz','Pzt','Sal','Çar','Per','Cum','Cmt'][d.getUTCDay()], count: 0, revenue: 0 });
    }
    const byKey = {};
    days.forEach(function (d) { byKey[d.key] = d; });
    (weekRows.results || []).forEach(function (r) {
      const d = new Date((r.updated || 0) + 3 * 3600 * 1000).toISOString().slice(0, 10);
      const bucket = byKey[d];
      if (!bucket) return;
      bucket.count += 1;
      bucket.revenue += (r.fare || 0) + (r.tip || 0);
    });

    const apps = await env.DB.prepare("SELECT COUNT(*) AS n FROM applications WHERE status IN ('yeni', 'inceleniyor')").first();
    const compl = await env.DB.prepare("SELECT COUNT(*) AS n FROM complaints WHERE status IN ('yeni', 'inceleniyor')").first();
    const pdraft = await env.DB.prepare("SELECT COUNT(*) AS n FROM payouts WHERE status = 'taslak'").first();
    const members = await env.DB.prepare(
      'SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN created >= ? THEN 1 ELSE 0 END), 0) AS today FROM passengers'
    ).bind(dayStart).first();
    const v = { p: { total: 0, today: 0 }, d: { total: 0, today: 0 } };
    (visits.results || []).forEach(function (r) {
      const k = r.kind === 'd' ? 'd' : 'p';
      v[k].total += r.n || 0;
      v[k].today += r.today || 0;
    });

    return jsonC({
      ok: true,
      passengers: v.p,
      members: { total: (members && members.n) || 0, today: (members && members.today) || 0 },
      applications: { open: (apps && apps.n) || 0 },
      complaints: { open: (compl && compl.n) || 0 },
      payouts: { drafts: (pdraft && pdraft.n) || 0 },
      drivers: v.d,
      rides: {
        total: totals.total || 0,
        done: totals.done || 0,
        active: totals.active || 0,
        cancelled: totals.cancelled || 0,
        revenue: totals.revenue || 0,
        today: today.rides || 0,
        todayDone: today.done || 0,
        todayRevenue: today.revenue || 0
      },
      week: days,
      topDrivers: drivers.results || [],
      recent: recent.results || [],
      updated: Date.now()
    }, 200, origin);
  }

  // --- sürücü girişi (e-posta + şifre) ---
  if (path === '/api/driver/login' && method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') || 'x';
    if (await tooManyFails(env, 'd:' + ip)) {
      return jsonC({ ok: false, error: 'Çok fazla hatalı deneme. 10 dakika sonra tekrar dene.' }, 429, origin);
    }
    const email = normEmail(body.email);
    const pw = String(body.password == null ? '' : body.password).slice(0, 200);
    if (!email || !pw) return jsonC({ ok: false, error: 'E-posta ve şifre gerekli' }, 400, origin);
    if (await tooManyFails(env, 'de:' + email, 20)) return jsonC({ ok: false, error: 'Bu hesap için çok fazla hatalı deneme. 10 dakika sonra tekrar dene.' }, 429, origin);
    const d = await env.DB.prepare('SELECT * FROM drivers WHERE email = ?').bind(email).first();
    if (!d || !(await verifyPassword(pw, d.pw))) {
      await noteFail(env, 'd:' + ip); await noteFail(env, 'de:' + email);
      return jsonC({ ok: false, error: 'E-posta ya da şifre hatalı' }, 401, origin);
    }
    if (d.status !== 'active') return jsonC({ ok: false, error: 'Hesabın pasif. Yöneticinle görüş.' }, 403, origin);
    await clearFails(env, 'd:' + ip); await clearFails(env, 'de:' + email);
    await upgradeHash(env, 'drivers', d.id, pw, d.pw);
    return jsonC({ ok: true, token: await makeDriverToken(env, d.id, d.tok_ver) }, 200, origin);
  }

  // ===================== yolcu üyeliği =====================
  const ipAddr = request.headers.get('cf-connecting-ip') || 'x';

  // Hangi giriş yolları açık (uygulama SMS düğmesini buna göre gösterir)
  // Hesap silme talebi (hesap-sil.html): uygulamaya giremeyen yolcu ya da sürücü için; yönetici paneline düşer
  if (path === '/api/account/delete-request' && method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') || 'x';
    if (await limited(env, 'delreq:' + ip, 5, 3600000)) return jsonC({ ok: false, error: 'Çok fazla istek. Biraz sonra tekrar dene.' }, 429, origin);
    const email = normEmail(body.email);
    const kind = body.kind === 'surucu' ? 'surucu' : 'yolcu';
    if (!validEmail(email)) return jsonC({ ok: false, error: 'Hesabına kayıtlı e-postayı yaz' }, 400, origin);
    const now = Date.now();
    const acc = kind === 'surucu'
      ? await env.DB.prepare("SELECT id FROM drivers WHERE lower(email) = ? AND status != 'deleted'").bind(email).first()
      : await env.DB.prepare("SELECT id FROM passengers WHERE lower(email) = ? AND status != 'deleted'").bind(email).first();
    await env.DB.prepare(
      `INSERT INTO deletion_requests (id, kind, email, phone, note, source, account_id, status, created, updated) VALUES (?, ?, ?, ?, ?, 'web', ?, 'yeni', ?, ?)`
    ).bind(crypto.randomUUID(), kind, email, str(body.phone, 20), str(body.note, 500), acc ? acc.id : '', now, now).run();
    // hesabın var olup olmadığı yanıtta söylenmez (e-posta ile hesap yoklanamasın)
    return jsonC({ ok: true }, 200, origin);
  }
  // yükleme kampanyaları (tanıtım sayfası ve giriş yapmamış yolcu için)
  if (path === '/api/wallet/campaigns' && method === 'GET') {
    const wc = await walletCfg(env);
    return jsonC({ ok: true, enabled: wc.enabled, min: wc.min_topup, max: wc.max_topup, presets: wc.presets,
      campaigns: wc.enabled ? (await liveCampaigns(env)).map(publicCampaign) : [] }, 200, origin);
  }
  // --- herkese açık: sürücünün paylaştığı canlı konum (yalnız link sahibi; yolcu bilgisi yok) ---
  if (path === '/api/izle' && method === 'GET') {
    const tok=str(url.searchParams.get('t'),64);
    if(!/^[a-f0-9]{36}$/.test(tok)) return json({ok:false,error:'Link geçersiz'},404);
    const sh=await env.DB.prepare('SELECT * FROM live_shares WHERE token=?').bind(tok).first();
    if(!sh) return json({ok:false,error:'Link geçersiz'},404);
    const now=Date.now();
    if(sh.stopped_at||sh.until<=now) return json({ok:true,active:false,error:'Konum paylaşımı sona erdi'});
    const d=await env.DB.prepare('SELECT name,last_lat,last_lon,last_at FROM drivers WHERE id=?').bind(sh.driver_id).first();
    const v=await activeVehicle(env,sh.driver_id);
    await env.DB.prepare('UPDATE live_shares SET views=COALESCE(views,0)+1 WHERE token=?').bind(tok).run();
    return json({ok:true,active:true,until:sh.until,name:String((d&&d.name)||'').trim().split(/\s+/)[0]||'',
      plate:v?v.plate:'',car:v?[v.brand,v.model].filter(Boolean).join(' '):'',
      lat:d&&d.last_at?d.last_lat:null,lon:d&&d.last_at?d.last_lon:null,at:d?d.last_at||0:0});
  }
  if (path === '/api/auth/options' && method === 'GET') {
    return jsonC({ ok: true, email: true, sms: await smsEnabled(env), mail: mailReady(env), card: await cardReady(env) }, 200, origin);
  }

  // Geçiş ücreti tarifesi (web sitesi ve uygulamalar gösterir)
  if (path === '/api/tolls' && method === 'GET') {
    return json({ ok: true, date: TOLL_TARIFF_DATE, hgsMax: HGS_MAX,
      tolls: TOLLS.map(t => ({ id: t.id, name: t.name, price: t.price, night: t.night || null, oneway: !!t.oneway })) });
  }
  // Davet linki açılınca: kodun sahibinin adı (yalnız ilk ad) ve türü
  if (path === '/api/ref/info' && method === 'GET') {
    if (await limited(env, 'refinfo:' + ipAddr, 60, 600000)) return json({ ok: false, error: 'Çok fazla deneme' }, 429);
    const c = await refLookup(env, url.searchParams.get('code'));
    if (!c) return json({ ok: false, error: 'Davet kodu bulunamadı' }, 404);
    const inv = await env.DB.prepare('SELECT name, status FROM ' + (c.role === 'd' ? 'drivers' : 'passengers') + ' WHERE id = ?').bind(c.uid).first();
    if (!inv || inv.status !== 'active') return json({ ok: false, error: 'Bu davet kodu artık geçerli değil' }, 404);
    return json({ ok: true, code: c.code, role: c.role, inviter: String(inv.name || '').trim().split(/\s+/)[0] || '', rules: refRules() });
  }
  if (path === '/api/p/register' && method === 'POST') {
    if (await limited(env, 'reg:' + ipAddr, Number(env.REG_IP_LIMIT) || 10, 3600000)) return json({ ok: false, error: 'Çok fazla kayıt denemesi. Biraz sonra tekrar dene.' }, 429);
    // Üyelik yalnızca e-posta + şifreyle açılır; ad ve telefon isteğe bağlıdır (Hesap ekranından eklenebilir)
    const name = str(body.name, 40), email = normEmail(body.email), phone = normPhone(body.phone);
    const pw = String(body.password == null ? '' : body.password);
    if (name.length === 1) return json({ ok: false, error: 'Adını ve soyadını yaz' }, 400);
    if (!validEmail(email)) return json({ ok: false, error: 'Geçerli bir e-posta yaz' }, 400);
    if (str(body.phone, 30) && !phone) return json({ ok: false, error: 'Geçerli bir cep telefonu yaz (05xx xxx xx xx)' }, 400);
    if (pw.length < 8 || pw.length > 200) return json({ ok: false, error: 'Şifre en az 8 karakter olmalı' }, 400);
    if (!body.kvkk || body.noticeVersion !== '2026-12-09-v1') return json({ ok: false, error: 'KVKK Aydınlatma Metni okundu bilgisi gerekli' }, 400);
    if (!body.terms) return json({ ok: false, error: 'Kullanım Koşullarını kabul etmen gerekiyor' }, 400);
    if (await env.DB.prepare('SELECT id FROM passengers WHERE email = ?').bind(email).first()) {
      return json({ ok: false, error: 'Bu e-postayla zaten üyelik var. Giriş yap ya da şifreni yenile.' }, 409);
    }
    if (phone && (await env.DB.prepare('SELECT id FROM passengers WHERE phone = ?').bind(phone).first())) {
      return json({ ok: false, error: 'Bu telefon numarasıyla zaten üyelik var' }, 409);
    }
    const refRaw = str(body.ref, 20);
    if (refRaw) {
      const chk = await refAttach(env, refRaw, { id: '', role: 'p', phone, email }, true);
      if (!chk.ok) return json({ ok: false, field: 'ref', error: chk.error }, 400);
    }
    const id = crypto.randomUUID(), now = Date.now();
    await env.DB.prepare(
      `INSERT INTO passengers (id, name, email, phone, pw, status, tok_ver, kvkk_notice_version, kvkk_notice_at, terms_accepted_at, created, updated) VALUES (?, ?, ?, ?, ?, 'active', 0, ?, ?, ?, ?, ?)`
    ).bind(id, name, email, phone, await hashPassword(pw), '2026-12-09-v1', now, now, now, now).run();
    const u = await env.DB.prepare('SELECT * FROM passengers WHERE id = ?').bind(id).first();
    let ref = null;
    if (refRaw) { try { const a = await refAttach(env, refRaw, { id, role: 'p', phone, email }); if (a.ok) ref = { inviter: a.inviter }; } catch (e) { /* üyelik açıldı */ } }
    return json({ ok: true, token: await makePassengerToken(env, id, 0), passenger: publicPassenger(u), ref });
  }

  if (path === '/api/p/login' && method === 'POST') {
    const key = 'p:' + ipAddr;
    if (await tooManyFails(env, key)) return json({ ok: false, error: 'Çok fazla hatalı deneme. 10 dakika sonra tekrar dene.' }, 429);
    const email = normEmail(body.email), pw = String(body.password == null ? '' : body.password).slice(0, 200);
    if (!email || !pw) return json({ ok: false, error: 'E-posta ve şifre gerekli' }, 400);
    if (await tooManyFails(env, 'pe:' + email, 20)) return json({ ok: false, error: 'Bu hesap için çok fazla hatalı deneme. 10 dakika sonra tekrar dene.' }, 429);
    const u = await env.DB.prepare('SELECT * FROM passengers WHERE email = ?').bind(email).first();
    if (!u || !(await verifyPassword(pw, u.pw))) { await noteFail(env, key); await noteFail(env, 'pe:' + email); return json({ ok: false, error: 'E-posta ya da şifre hatalı' }, 401); }
    if (u.status !== 'active') return json({ ok: false, blocked: true, account: u.status, error: inactiveMessage(u) }, 403);
    await clearFails(env, key); await clearFails(env, 'pe:' + email);
    await upgradeHash(env, 'passengers', u.id, pw, u.pw);
    return json({ ok: true, token: await makePassengerToken(env, u.id, u.tok_ver), passenger: publicPassenger(u) });
  }

  if (path.startsWith('/api/p/') && !['/api/p/sms/send', '/api/p/sms/verify'].includes(path)) {
    const g = await paxGate(env, request, body);
    if (g.res) return g.res;
    const u = g.u;

    if (path === '/api/p/me' && method === 'GET') {
      const first = await promoFor(env, u.id, '');
      const debt = await paxDebt(env, u.id);
      const wc = await walletCfg(env);
      return json({ ok: true, passenger: publicPassenger(u), promo: first ? { pct: PROMO_PCT, max: PROMO_MAX, card: await cardReady(env) } : null,
        // Hero Cüzdan bakiyesi her zaman görünür ve harcanabilir; "kapalı" ayarı yalnız yeni yüklemeyi durdurur
        debt: debt.total, card: savedCard(u), wallet: await walletOf(env, u.id), walletTopup: wc.enabled });
    }
    // --- bakiye: tutar, hediye bakiye, yolculuk indirimi hakları, kampanyalar, hareketler ---
    if ((path === '/api/p/ref' && method === 'GET') || (path === '/api/p/ref/apply' && method === 'POST')) {
      const rides = await env.DB.prepare("SELECT COUNT(*) AS n FROM rides WHERE passenger_id = ? AND status = 'done' AND paid = 1").bind(u.id).first();
      const hasRide = num(rides && rides.n) > 0;
      if (path === '/api/p/ref/apply') {
        if (await limited(env, 'refap:' + u.id, 10, 3600000)) return json({ ok: false, error: 'Çok fazla deneme. Biraz sonra tekrar dene.' }, 429);
        const cur = await refSummary(env, u.id, 'p', u.name, u.created, hasRide);
        if (!cur.canApply) return json({ ok: false, error: cur.mine ? 'Zaten bir davet kodu kullandın' : 'Davet kodu üyelikten sonraki ' + REF.APPLY_DAYS + ' gün içinde ve ilk yolculuktan önce girilir' }, 409);
        const a = await refAttach(env, body.code, { id: u.id, role: 'p', phone: u.phone, email: u.email });
        if (!a.ok) return json(a, 400);
      }
      return json({ ok: true, ref: await refSummary(env, u.id, 'p', u.name, u.created, hasRide) });
    }
    if (path === '/api/p/wallet' && method === 'GET') {
      const wc = await walletCfg(env);
      const pc = await payCfg(env);
      const hist = await env.DB.prepare(
        'SELECT kind, cash, bonus, ride_code, title, note, created FROM wallet_tx WHERE passenger_id = ? ORDER BY created DESC LIMIT 40'
      ).bind(u.id).all();
      return json({ ok: true, enabled: wc.enabled, cfg: { min: wc.min_topup, max: wc.max_topup, max_balance: wc.max_balance, presets: wc.presets },
        wallet: await walletOf(env, u.id), campaigns: (await liveCampaigns(env, u.id)).map(publicCampaign),
        history: hist.results || [], card: savedCard(u), cardPay: !!pc.provider, savedPay: !!(savedCard(u) && pc.iyzico.ready) });
    }
    // bakiye yükle: kayıtlı kart varsa doğrudan çekilir, yoksa ödeme sayfası açılır; kampanya yükleme anında belirlenir
    if (path === '/api/p/wallet/topup' && method === 'POST') {
      const wc = await walletCfg(env);
      if (!wc.enabled) return json({ ok: false, error: 'Hero Cüzdan şu an kapalı.' }, 503);
      const pc = await payCfg(env);
      if (!pc.provider) return json({ ok: false, error: 'Kartla ödeme şu an kapalı; bakiye yüklenemiyor.' }, 503);
      const amount = Math.round(num(body.amount));
      if (!(amount >= wc.min_topup && amount <= wc.max_topup)) {
        return json({ ok: false, error: 'Yükleme tutarı ' + trMoney(wc.min_topup) + ' ile ' + trMoney(wc.max_topup) + ' arasında olmalı.' }, 400);
      }
      if (await limited(env, 'topup:' + u.id, 12, 3600000)) return json({ ok: false, error: 'Çok fazla yükleme denemesi. Biraz sonra tekrar dene.' }, 429);
      const wl = await walletOf(env, u.id);
      const g = grantFor(await liveCampaigns(env, u.id), amount);
      if (wl.total + amount + (g ? g.bonus : 0) > wc.max_balance + 0.001) {
        return json({ ok: false, error: 'Bakiyen en fazla ' + trMoney(wc.max_balance) + ' olabilir. Şu an ' + trMoney(wl.total) + '.' }, 400);
      }
      // istemci kampanyayı gösterip onaylattıysa ve bu arada değiştiyse yeniden onay ister
      if (body.campaign_id !== undefined && String(body.campaign_id || '') !== (g ? g.campaign_id : '')) {
        return json({ ok: false, needConfirm: true, grant: g, error: 'Kampanya değişti; yeni koşulları kontrol edip yeniden onayla.' }, 409);
      }
      const now = Date.now();
      const pid = 'bakiye-' + crypto.randomUUID();
      const label = 'Bakiye yükleme ' + trMoney(amount) + ' · Hero Cüzdan';
      const ins = (provider, ref, status) => env.DB.prepare(
        `INSERT INTO pax_payments (id, passenger_id, provider, pay_ref, amount, charge_ids, status, kind, campaign_id, grant_json, created, updated)
         VALUES (?, ?, ?, ?, ?, '', ?, 'bakiye', ?, ?, ?, ?)`
      ).bind(pid, u.id, provider, ref, amount, status, g ? g.campaign_id : '', g ? JSON.stringify(g) : '', now, now).run();
      if (body.saved && savedCard(u) && pc.iyzico.ready) {
        const res = await chargeSavedCard(env, u, { id: pid, amount, title: label, item: 'bakiye' }, '', ipAddr);
        if (!res.ok) return json({ ok: false, error: 'Kayıtlı karttan çekilemedi: ' + res.error }, 402);
        await ins('iyzico', res.pay_id, 'pending');
        await finishTopup(env, { id: pid, passenger_id: u.id, amount, provider: 'iyzico', grant_json: g ? JSON.stringify(g) : '' }, true, res.pay_id);
        return json({ ok: true, paid: true, amount, grant: g, wallet: await walletOf(env, u.id) });
      }
      const st = await startCardPage(env, pc, u, ipAddr, { pid, amount, label, item: 'bakiye', prefix: 'HTW-', desc: 'Hero Cüzdan bakiyesi' });
      if (st.error) return json({ ok: false, error: st.error }, 502);
      await ins(pc.provider, st.ref, 'pending');
      return json({ ok: true, url: st.url, amount, grant: g });
    }
    // --- cari hesap: iptal ücretleri, açık borç, kayıtlı kart ---
    if (path === '/api/p/account' && method === 'GET') {
      const fc = await feeCfg(env);
      const debt = await paxDebt(env, u.id);
      const hist = await env.DB.prepare(
        `SELECT id, ride_code, title, amount, status, method, error, created, paid_at FROM pax_charges
         WHERE passenger_id = ? AND status != 'silindi' ORDER BY created DESC LIMIT 50`
      ).bind(u.id).all();
      const pc = await payCfg(env);
      return json({ ok: true, debt: debt.total, open: debt.items, history: hist.results || [], card: savedCard(u),
        cardPay: !!pc.provider, autoCharge: pc.provider === 'iyzico' || pc.iyzico.ready,
        fee: { amount: fc.cancel_fee, wait_min: fc.wait_min, enabled: fc.enabled } });
    }
    if (path === '/api/p/card/delete' && method === 'POST') {
      const removed = await deleteSavedCardAtProvider(env, u);
      if (!removed.ok) return json({ ok: false, error: removed.error }, 502);
      await env.DB.prepare("UPDATE passengers SET card_user_key = '', card_token = '', card_last4 = '', card_brand = '', card_saved_at = NULL WHERE id = ?").bind(u.id).run();
      return json({ ok: true });
    }
    // açık borcu kartla öde: kayıtlı kart varsa doğrudan çekilir, yoksa ödeme sayfası açılır
    if (path === '/api/p/debt/pay' && method === 'POST') {
      const debt = await paxDebt(env, u.id);
      if (!debt.total) return json({ ok: true, paid: true, debt: 0 });
      const pc = await payCfg(env);
      if (!pc.provider) return json({ ok: false, error: 'Kartla ödeme şu an kapalı. Borcun bir sonraki yolculuğunda nakit ödenebilir.' }, 503);
      if (pc.provider === 'iyzico' && !iyzPhone(u)) return json({ ok: false, error: 'iyzico ile kart ödemesi için hesap ayarlarından geçerli cep telefonu ekle.' }, 400);
      const ids = debt.items.map(x => x.id);
      if (body.saved && savedCard(u) && pc.iyzico.ready) {
        const pseudo = { id: 'borc-' + crypto.randomUUID().slice(0, 18), amount: debt.total, title: 'İptal ücreti' };
        const res = await chargeSavedCard(env, u, pseudo, '', ipAddr);
        if (!res.ok) return json({ ok: false, error: 'Kayıtlı karttan çekilemedi: ' + res.error }, 402);
        await settleCharges(env, ids, 'kart', { provider: 'iyzico', pay_id: res.pay_id });
        return json({ ok: true, paid: true, debt: 0 });
      }
      const pid = 'borc-' + crypto.randomUUID();
      const label = debt.items.length === 1 ? 'İptal ücreti #' + (debt.items[0].ride_code || '') : debt.items.length + ' iptal ücreti';
      let url2 = '', ref = '';
      if (pc.provider === 'iyzico') {
        const b = iyzBuyer(env, await withIdentity(env, u), ipAddr, '');
        if (b.error) return json({ ok: false, error: b.error, code: b.code }, 409);
        const reqI = { locale: 'tr', conversationId: pid, price: money2(debt.total), paidPrice: money2(debt.total), currency: 'TRY', basketId: pid,
          paymentGroup: 'PRODUCT', callbackUrl: appUrl(env) + '/api/pay/iyzico/callback', enabledInstallments: [1], buyer: b.buyer, billingAddress: b.billingAddress,
          basketItems: [{ id: 'iptal', name: label, category1: 'Ulaşım', itemType: 'VIRTUAL', price: money2(debt.total) }] };
        let ri;
        try { ri = await iyzicoCall(env, pc.iyzico, '/payment/iyzipos/checkoutform/initialize/auth/ecom', reqI); } catch (e) { ri = null; }
        if (!ri || ri.status !== 'success' || !ri.token || !ri.paymentPageUrl) return json({ ok: false, error: 'Ödeme başlatılamadı: ' + ((ri && ri.errorMessage) || 'bilinmeyen hata') }, 502);
        url2 = ri.paymentPageUrl; ref = ri.token;
      } else {
        const invoiceId = 'HTB-' + Date.now().toString(36) + randHex(3);
        const back = appUrl(env) + '/api/pay/sipay/return';
        const invoice = { invoice_id: invoiceId, invoice_description: 'HeroTaksi ' + label, total: money2(debt.total), discount: 0, coupon: null,
          return_url: back + '?r=ok', cancel_url: back + '?r=iptal', response_method: 'POST',
          items: [{ name: label, price: money2(debt.total), quantity: 1, description: 'Yolcu gelmedi iptal ücreti' }],
          bill_address1: 'İstanbul', bill_city: 'İstanbul', bill_country: 'Türkiye', bill_email: u.email, bill_phone: u.phone || '' };
        const parts = String(u.name || '').trim().split(/\s+/).filter(Boolean);
        let r;
        try {
          r = await sipay(env, '/ccpayment/purchase/link', { merchant_key: env.SIPAY_MERCHANT_KEY || '', invoice: JSON.stringify(invoice), currency_code: 'TRY',
            name: parts.slice(0, -1).join(' ') || parts[0] || 'HeroTaksi', surname: parts.length > 1 ? parts[parts.length - 1] : 'Yolcu',
            bill_address1: 'İstanbul', bill_city: 'İstanbul', bill_country: 'Türkiye', bill_email: u.email, bill_phone: u.phone || '',
            max_installment: 1, order_type: 0, app_lang: 'tr' });
        } catch (e) { r = null; }
        if (!r || !r.status || Number(r.status_code) !== 100 || !r.link) return json({ ok: false, error: 'Ödeme başlatılamadı: ' + ((r && r.success_message) || 'bilinmeyen hata') }, 502);
        url2 = r.link; ref = invoiceId;
      }
      const now = Date.now();
      await env.DB.prepare('INSERT INTO pax_payments (id, passenger_id, provider, pay_ref, amount, charge_ids, status, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(pid, u.id, pc.provider, ref, debt.total, JSON.stringify(ids), 'pending', now, now).run();
      return json({ ok: true, url: url2, amount: debt.total });
    }


    // Uygulama içi bildirimler (yönetici ve sürücüden gelenler)
    if (path === '/api/p/notifications' && method === 'GET') {
      const cutoff = Date.now() - 3 * 86400000;
      const rows = await env.DB.prepare(
        `SELECT id, sender, sender_name, ride_id, reason, title, body, read_at, created FROM notifications
         WHERE uid = ? AND role = 'p' AND read_at IS NULL AND created >= ? ORDER BY created DESC LIMIT 50`
      ).bind(u.id, cutoff).all();
      const un = await env.DB.prepare("SELECT COUNT(*) AS n FROM notifications WHERE uid = ? AND role = 'p' AND read_at IS NULL AND created >= ?").bind(u.id, cutoff).first();
      return json({ ok: true, notifications: rows.results || [], unread: (un && un.n) || 0 });
    }
    if (path === '/api/p/notifications/read' && method === 'POST') {
      const now = Date.now(), nid = str(body.id, 60);
      if (nid) await env.DB.prepare("UPDATE notifications SET read_at = ? WHERE id = ? AND uid = ? AND role = 'p' AND read_at IS NULL").bind(now, nid, u.id).run();
      else await env.DB.prepare("UPDATE notifications SET read_at = ? WHERE uid = ? AND role = 'p' AND read_at IS NULL").bind(now, u.id).run();
      return json({ ok: true });
    }

    // Uygulama kapanıp açılınca süren (ya da ödemesi bekleyen) yolculuğu geri ver
    if (path === '/api/p/ride' && method === 'GET') {
      const row = await env.DB.prepare(
        `SELECT * FROM rides WHERE passenger_id = ? AND (status IN ('searching', 'accepted', 'arriving', 'arrived', 'riding')
           OR (status = 'done' AND paid = 0 AND updated > ?)) ORDER BY created DESC LIMIT 1`
      ).bind(u.id, Date.now() - 7 * 86400000).first();   // ödenmemiş yolculuk 7 gün boyunca uygulama açılınca geri gelir
      if (!row) return json({ ok: true, ride: null });
      if (row.driver_id) {
        const ph = await env.DB.prepare("SELECT photo_at FROM drivers WHERE id = ? AND photo IS NOT NULL AND photo != ''").bind(row.driver_id).first();
        row._photo_at = ph ? (ph.photo_at || 1) : 0;
      }
      return json({ ok: true, ride: publicRide(row, false) });
    }

    // Rezervasyonlarım: bekleyenler + son 14 günün rezervasyon kayıtları
    if (path === '/api/p/reservations' && method === 'GET') {
      const rows = (await env.DB.prepare(
        `SELECT * FROM rides WHERE passenger_id = ? AND sched_at > 0 AND (status = 'scheduled' OR sched_at > ?)
         ORDER BY CASE WHEN status = 'scheduled' THEN 0 ELSE 1 END, sched_at ASC LIMIT 30`
      ).bind(u.id, Date.now() - 14 * 86400000).all()).results || [];
      const fc = await feeCfg(env);
      return json({ ok: true, reservations: rows.map(r => Object.assign(publicRide(r, false), { cancel_fee: r.status === 'scheduled' ? resCancelFee(r, fc, Date.now()) : 0 })),
        config: { enabled: fc.res_enabled, fee: fc.res_fee, cancel_fee: fc.res_cancel_fee, free_min: fc.res_free_min,
          min_lead_min: RES_MIN_LEAD / 60000, max_days: RES_MAX_AHEAD / 86400000 } });
    }

    if (path === '/api/p/profile' && method === 'POST') {
      const name = body.name != null ? str(body.name, 40) : u.name;
      const phone = body.phone != null ? normPhone(body.phone) : u.phone;
      if (name.length === 1) return json({ ok: false, error: 'Adını ve soyadını yaz' }, 400);
      if (body.phone != null && str(body.phone, 30) && !phone) return json({ ok: false, error: 'Geçerli bir cep telefonu yaz (05xx xxx xx xx)' }, 400);
      if (phone && phone !== u.phone && (await env.DB.prepare('SELECT id FROM passengers WHERE phone = ? AND id != ?').bind(phone, u.id).first())) {
        return json({ ok: false, error: 'Bu telefon numarası başka bir hesapta kayıtlı' }, 409);
      }
      const verified = phone === u.phone ? u.phone_verified : 0;
      const now = Date.now();
      if (body.identity_number != null) {
        const raw = String(body.identity_number).trim();
        if (raw === '') {
          await env.DB.prepare("UPDATE passengers SET name = ?, phone = ?, phone_verified = ?, identity_enc = '', identity_iv = '', identity_mask = '', identity_saved_at = NULL, updated = ? WHERE id = ?")
            .bind(name, phone, verified, now, u.id).run();
          return json({ ok: true, passenger: publicPassenger(Object.assign({}, u, { name, phone, phone_verified: verified, identity_mask: '', identity_saved_at: null })) });
        }
        const digits = raw.replace(/\D/g, '');
        if (digits.length !== 11 || !validTckn(digits)) return json({ ok: false, error: 'Geçerli bir T.C. kimlik numarası yaz' }, 400);
        let enc = null;
        try { enc = await encryptIdentity(env, digits); } catch (e) { enc = null; }
        if (!enc) return json({ ok: false, error: 'Kimlik numarası şu an kaydedilemiyor; sonra tekrar dene.' }, 503);
        const mask = maskTckn(digits);
        await env.DB.prepare('UPDATE passengers SET name = ?, phone = ?, phone_verified = ?, identity_enc = ?, identity_iv = ?, identity_mask = ?, identity_saved_at = ?, updated = ? WHERE id = ?')
          .bind(name, phone, verified, enc.enc, enc.iv, mask, now, now, u.id).run();
        return json({ ok: true, passenger: publicPassenger(Object.assign({}, u, { name, phone, phone_verified: verified, identity_mask: mask, identity_saved_at: now })) });
      }
      await env.DB.prepare('UPDATE passengers SET name = ?, phone = ?, phone_verified = ?, updated = ? WHERE id = ?')
        .bind(name, phone, verified, now, u.id).run();
      return json({ ok: true, passenger: publicPassenger(Object.assign({}, u, { name, phone, phone_verified: verified })) });
    }

    // Hesabımı sil (uygulama içinden): şifre doğrulanır; süren yolculuk varsa silinmez.
    // Cüzdanda yüklenmiş bakiye varsa hesap yine silinir, iade için yöneticiye talep düşer (e-posta ile ulaşılır).
    if (path === '/api/p/account/delete' && method === 'POST') {
      if (body.confirm !== true) return json({ ok: false, error: 'Silme onayı gerekli' }, 400);
      if (await limited(env, 'pdel:' + u.id, 8, 600000)) return json({ ok: false, error: 'Çok fazla deneme. 10 dakika sonra tekrar dene.' }, 429);
      if (!(await verifyPassword(String(body.password || ''), u.pw))) return json({ ok: false, error: 'Şifre yanlış' }, 403);
      const act = await env.DB.prepare(
        `SELECT code FROM rides WHERE passenger_id = ? AND status IN ('searching', 'accepted', 'arriving', 'arrived', 'riding') LIMIT 1`
      ).bind(u.id).first();
      if (act) return json({ ok: false, error: 'Süren bir yolculuğun var (#' + act.code + '). Yolculuk bitince hesabını silebilirsin.' }, 409);
      const debt = await paxDebt(env, u.id);
      const refund = r2(u.wallet_cash);
      if (refund > 0.001) {
        const now = Date.now();
        await env.DB.prepare(
          `INSERT INTO deletion_requests (id, kind, email, phone, note, source, account_id, refund, status, created, updated)
           VALUES (?, 'yolcu', ?, ?, ?, 'uygulama', ?, ?, 'iade', ?, ?)`
        ).bind(crypto.randomUUID(), u.email, u.phone || '', 'Hesap uygulamadan silindi; Hero Cüzdan iadesi bekliyor' + (debt.total ? ' (açık borç ' + debt.total + ' ₺)' : ''),
          u.id, refund, now, now).run();
      }
      await erasePassenger(env, u.id, 'Yolcu kendi sildi');
      return json({ ok: true, refund });
    }
    if (path === '/api/p/password' && method === 'POST') {
      if (!(await verifyPassword(String(body.old || ''), u.pw))) return json({ ok: false, error: 'Mevcut şifre hatalı' }, 400);
      const npw = String(body.password || '');
      if (npw.length < 8 || npw.length > 200) return json({ ok: false, error: 'Yeni şifre en az 8 karakter olmalı' }, 400);
      const ver = num(u.tok_ver) + 1;
      await env.DB.prepare('UPDATE passengers SET pw = ?, tok_ver = ?, updated = ? WHERE id = ?')
        .bind(await hashPassword(npw), ver, Date.now(), u.id).run();
      // diğer cihazlardaki oturumlar kapanır, bu cihaz yeni anahtarla devam eder
      return json({ ok: true, token: await makePassengerToken(env, u.id, ver) });
    }

    if (path === '/api/p/trips' && method === 'GET') {
      const rows = await env.DB.prepare(
        `SELECT id, code, status, pickup, dest_label, vehicle, fare, tip, stars, dist, dur, payment, driver_name, driver_plate, created, updated
         FROM rides WHERE passenger_id = ? ORDER BY created DESC LIMIT 50`
      ).bind(u.id).all();
      return json({ ok: true, trips: rows.results || [] });
    }

    return json({ ok: false, error: 'bilinmeyen uç' }, 404);
  }

  // --- SMS ile giriş / numara doğrulama (sağlayıcı tanımlanıp panelden açılana kadar kapalı) ---
  if ((path === '/api/p/sms/send' || path === '/api/p/sms/verify') && method === 'POST') {
    if (!(await smsEnabled(env))) {
      return json({ ok: false, sms: false, error: 'SMS ile giriş şu an kapalı. E-posta ve şifrenle giriş yap.' }, 503);
    }
    const phone = normPhone(body.phone);
    if (!phone) return json({ ok: false, error: 'Geçerli bir cep telefonu yaz' }, 400);
    if (path === '/api/p/sms/send') {
      if (await limited(env, 'sms:' + phone, 3, 3600000) || await limited(env, 'smsip:' + ipAddr, 10, 3600000)) {
        return json({ ok: false, error: 'Çok fazla kod istendi. Biraz sonra tekrar dene.' }, 429);
      }
      const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO sms_codes (phone, code_hash, exp, tries, created) VALUES (?, ?, ?, 0, ?)
         ON CONFLICT(phone) DO UPDATE SET code_hash = excluded.code_hash, exp = excluded.exp, tries = 0, created = excluded.created`
      ).bind(phone, await sha256hex('sms:' + phone + ':' + code), now + 5 * 60000, now).run();
      const sent = await sendSms(env, phone, 'HeroTaksi giriş kodun: ' + code + ' (5 dakika geçerli). Kodu kimseyle paylaşma.');
      return sent ? json({ ok: true }) : json({ ok: false, error: 'SMS gönderilemedi' }, 502);
    }
    const row = await env.DB.prepare('SELECT * FROM sms_codes WHERE phone = ?').bind(phone).first();
    if (!row || row.exp < Date.now() || row.tries >= 5) return json({ ok: false, error: 'Kodun süresi doldu, yeni kod iste' }, 400);
    if ((await sha256hex('sms:' + phone + ':' + String(body.code || '').trim())) !== row.code_hash) {
      await env.DB.prepare('UPDATE sms_codes SET tries = tries + 1 WHERE phone = ?').bind(phone).run();
      return json({ ok: false, error: 'Kod hatalı' }, 400);
    }
    await env.DB.prepare('DELETE FROM sms_codes WHERE phone = ?').bind(phone).run();
    const me = await checkPassenger(env, passengerTokenOf(request, body));
    if (me) { // giriş yapmış yolcunun numarasını doğrula
      if (me.phone !== phone) return json({ ok: false, error: 'Bu numara hesabındaki numara değil' }, 400);
      await env.DB.prepare('UPDATE passengers SET phone_verified = 1, updated = ? WHERE id = ?').bind(Date.now(), me.id).run();
      return json({ ok: true, verified: true });
    }
    const u = await env.DB.prepare("SELECT * FROM passengers WHERE phone = ? AND status = 'active'").bind(phone).first();
    if (!u) return json({ ok: false, error: 'Bu numarayla üyelik yok. Önce e-postanla üye ol.' }, 404);
    await env.DB.prepare('UPDATE passengers SET phone_verified = 1, updated = ? WHERE id = ?').bind(Date.now(), u.id).run();
    return json({ ok: true, token: await makePassengerToken(env, u.id, u.tok_ver), passenger: publicPassenger(Object.assign({}, u, { phone_verified: 1 })) });
  }

  // ===================== şifremi unuttum (yolcu · sürücü · yönetici) =====================
  if (path === '/api/auth/forgot' && method === 'POST') {
    const kind = ['p', 'd', 'a'].includes(body.kind) ? body.kind : '';
    const email = normEmail(body.email);
    const generic = { ok: true, message: 'Bu e-posta kayıtlıysa şifre yenileme bağlantısı gönderildi. Gelen kutunu ve gereksiz klasörünü kontrol et.' };
    if (!kind) return jsonC({ ok: false, error: 'Geçersiz istek' }, 400, origin);
    if (!validEmail(email)) return jsonC({ ok: false, error: 'Geçerli bir e-posta yaz' }, 400, origin);
    if (await limited(env, 'fip:' + ipAddr, 8, 900000)) return jsonC({ ok: false, error: 'Çok fazla istek. 15 dakika sonra tekrar dene.' }, 429, origin);
    let uid = '', name = '';
    if (kind === 'p') {
      const u = await env.DB.prepare("SELECT id, name FROM passengers WHERE email = ? AND status = 'active'").bind(email).first();
      if (u) { uid = u.id; name = u.name; }
    } else if (kind === 'd') {
      const d = await env.DB.prepare("SELECT id, name FROM drivers WHERE email = ? AND status = 'active'").bind(email).first();
      if (d) { uid = d.id; name = d.name; }
    } else {
      const a = await env.DB.prepare('SELECT email FROM admin WHERE id = 1').first();
      const rec = normEmail((a && a.email) || env.ADMIN_EMAIL || '');
      if (rec && rec === email) { uid = 'admin'; name = 'Yönetici'; }
    }
    if (!uid) return jsonC(generic, 200, origin);
    // aynı hesaba saatte en fazla 3 bağlantı
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM resets WHERE kind = ? AND uid = ? AND created > ?')
      .bind(kind, uid, Date.now() - 3600000).first();
    if (n && n.n >= 3) return jsonC(generic, 200, origin);
    const token = randHex(32), now = Date.now();
    await env.DB.prepare('INSERT INTO resets (id, kind, uid, exp, used, ip, created) VALUES (?, ?, ?, ?, 0, ?, ?)')
      .bind(await sha256hex('reset:' + token), kind, uid, now + RESET_MIN * 60000, ipAddr, now).run();
    const m = resetMail(kind, name, appUrl(env) + '/sifre-yenile?t=' + token);
    await sendMail(env, email, m.subject, m.text, m.html);
    return jsonC(generic, 200, origin);
  }

  if (path === '/api/auth/reset') {
    const token = String((method === 'GET' ? url.searchParams.get('t') : body.token) || '').trim();
    if (!/^[0-9a-f]{64}$/.test(token)) return jsonC({ ok: false, error: 'Bağlantı geçersiz' }, 400, origin);
    const r = await env.DB.prepare('SELECT * FROM resets WHERE id = ?').bind(await sha256hex('reset:' + token)).first();
    if (!r || r.used || r.exp < Date.now()) {
      return jsonC({ ok: false, error: 'Bağlantının süresi dolmuş ya da daha önce kullanılmış. Yeniden şifre yenileme iste.' }, 410, origin);
    }
    if (method === 'GET') return jsonC({ ok: true, kind: r.kind }, 200, origin);
    if (method !== 'POST') return jsonC({ ok: false, error: 'bilinmeyen uç' }, 404, origin);
    const pw = String(body.password == null ? '' : body.password);
    if (pw.length < 8 || pw.length > 200) return jsonC({ ok: false, error: 'Şifre en az 8 karakter olmalı' }, 400, origin);
    if (r.kind === 'a' && pw.length < 10) return jsonC({ ok: false, error: 'Yönetici şifresi en az 10 karakter olmalı' }, 400, origin);
    const done = await env.DB.prepare('UPDATE resets SET used = 1 WHERE id = ? AND used = 0').bind(r.id).run();
    if (!done.meta || !done.meta.changes) return jsonC({ ok: false, error: 'Bu bağlantı zaten kullanıldı' }, 410, origin);
    const now = Date.now();
    if (r.kind === 'p') {
      await env.DB.prepare('UPDATE passengers SET pw = ?, tok_ver = COALESCE(tok_ver, 0) + 1, updated = ? WHERE id = ?')
        .bind(await hashPassword(pw), now, r.uid).run();
    } else if (r.kind === 'd') {
      await env.DB.prepare('UPDATE drivers SET pw = ?, tok_ver = COALESCE(tok_ver, 0) + 1, updated = ? WHERE id = ?')
        .bind(await hashPassword(pw), now, r.uid).run();
    } else {
      // yönetici oturum anahtarı şifre özetinden türetildiği için eski oturumlar kendiliğinden düşer
      await saveAdminPassword(env, pw);
    }
    // aynı hesabın açıktaki diğer bağlantıları da geçersiz olur
    await env.DB.prepare('UPDATE resets SET used = 1 WHERE kind = ? AND uid = ?').bind(r.kind, r.uid).run();
    return jsonC({ ok: true, kind: r.kind }, 200, origin);
  }

  // --- yönetim paneli: kurtarma e-postası ve SMS anahtarı ---
  if ((path === '/api/admin/recovery' || path === '/api/admin/sms') && method === 'POST') {
    if (!(await checkToken(env, request.headers.get('x-admin-token') || ''))) {
      return jsonC({ ok: false, error: 'Oturum geçersiz' }, 401, origin);
    }
    if (path === '/api/admin/recovery') {
      const email = normEmail(body.email);
      if (email && !validEmail(email)) return jsonC({ ok: false, error: 'Geçerli bir e-posta yaz' }, 400, origin);
      await env.DB.prepare(
        `INSERT INTO admin (id, hash, email, updated) VALUES (1, NULL, ?, ?)
         ON CONFLICT(id) DO UPDATE SET email = excluded.email, updated = excluded.updated`
      ).bind(email, Date.now()).run();
      return jsonC({ ok: true, email }, 200, origin);
    }
    const on = body.enabled ? 1 : 0;
    if (on && !smsConfigured(env)) {
      return jsonC({ ok: false, error: 'SMS sağlayıcısı (Netgsm) tanımlı değil. Önce hesap bilgileri gizli değişken olarak eklenmeli.' }, 400, origin);
    }
    await env.DB.prepare(
      `INSERT INTO settings (id, sms_enabled, updated) VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET sms_enabled = excluded.sms_enabled, updated = excluded.updated`
    ).bind(on, Date.now()).run();
    return jsonC({ ok: true, enabled: !!on }, 200, origin);
  }


  // --- HERO TRUST: yalnızca sunucudan challenge üretimi; medya aktarımı henüz kapalı ---
  if (path === '/api/driver/identity/hero-trust/challenge' && method === 'POST') {
    const d = await checkDriver(env, driverTokenOf(request, body));
    if (!d) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    if (!d.photo) return jsonC({ ok: false, error: 'Önce profil fotoğrafını tamamla.' }, 409, origin);
    if (await limited(env, 'hero-trust-challenge:' + d.id, 5, 60000)) {
      return jsonC({ ok: false, error: 'Çok fazla kimlik doğrulama isteği. Biraz sonra tekrar dene.' }, 429, origin);
    }
    try {
      const challenge = await requestHeroTrustDriverChallenge(env, d.id);
      return jsonC({ ok: true, identity_provider: 'hero_trust', challenge }, 201, origin);
    } catch (error) {
      const code = error && error.code === 'disabled' ? 'disabled' : 'unavailable';
      return jsonC({
        ok: false,
        identity_provider: 'hero_trust',
        error: code === 'disabled'
          ? 'HERO TRUST henüz etkinleştirilmedi; mevcut yönetici incelemesi kullanılabilir.'
          : 'HERO TRUST şu anda yanıt vermiyor; mevcut yönetici incelemesi kullanılabilir.'
      }, 503, origin);
    }
  }

  // --- sürücü kimlik doğrulama: canlı selfie gönder, yönetici incelemesi bekle ---
  if (path === '/api/driver/identity/selfie' && method === 'POST') {
    const d = await checkDriver(env, driverTokenOf(request, body));
    if (!d) return jsonC({ok:false,error:'Sürücü girişi gerekli'},401,origin);
    if (!d.photo) return json({ok:false,error:'Önce profil fotoğrafını tamamla.'},409);
    const data = cleanB64(body.data);
    if (!data || data.length > 300000 || !B64_RE.test(data)) return json({ok:false,error:'Selfie fotoğrafı geçersiz veya çok büyük.'},400);
    if (body.mime && body.mime !== 'image/jpeg') return json({ok:false,error:'Selfie yalnızca JPEG olmalı.'},400);
    const selfieBytes=b64Bytes(data);
    if(selfieBytes.length<4||selfieBytes[0]!==0xff||selfieBytes[1]!==0xd8||selfieBytes[selfieBytes.length-2]!==0xff||selfieBytes[selfieBytes.length-1]!==0xd9)
      return json({ok:false,error:'Selfie dosyası geçerli bir JPEG değil.'},400);
    // Selfie yalnızca araç dururken çekilebilir (elle ya da otomatik onay fark etmez)
    const motion=parseMotion(body.motion);
    if(!motion) return json({ok:false,code:'location_required',error:'Kimlik kontrolü için konum gerekli. Konum iznini açıp tekrar dene.'},409);
    if(motion.moving) return json({ok:false,code:'vehicle_moving',error:'Araç hareket halinde. Güvenli bir yerde durduktan sonra selfie çekebilirsin.'},409);
    if(motion.weak) return json({ok:false,code:'location_weak',error:'Konum henüz netleşmedi. Birkaç saniye bekleyip tekrar dene.'},409);
    let encrypted;
    try { encrypted = await encryptSelfie(env,data); }
    catch (e) { return json({ok:false,error:'Kimlik doğrulama güvenli biçimde yapılandırılmamış. Yöneticiyle görüş.'},503); }
    const now=Date.now(), id=crypto.randomUUID();
    await env.DB.prepare('DELETE FROM driver_identity_checks WHERE created < ?').bind(now-7*86400000).run();
    // Cihazda çıkarılan yüz vektörü (isteğe bağlı). Rıza yoksa ya da vektör geçersizse selfie yönetici incelemesine gider.
    let face=null;
    if(body.face&&typeof body.face==='object'){
      const desc=parseFaceDesc(body.face.descriptor);
      if(desc) face={desc,live:body.face.live===true,consent:body.face.consent===true,session:false};
      // Oturum yalnızca geçerli bir vektörle birlikte harcanır
      if(face) face.session=await claimFaceSession(env,d.id,body.face.session,now);
    }
    if(face&&face.consent&&!d.face_consent_at) await env.DB.prepare('UPDATE drivers SET face_consent_at=? WHERE id=?').bind(now,d.id).run();
    const dec=await faceDecision(env,d,face,await faceConfig(env));
    await env.DB.prepare("UPDATE driver_identity_checks SET status='superseded' WHERE driver_id=? AND status='pending'").bind(d.id).run();
    await env.DB.prepare(`INSERT INTO driver_identity_checks
      (id,driver_id,status,image_enc,image_iv,created,reviewed_at,reviewed_by,review_note,face_dist,face_live,face_desc,face_flag,auto,motion_speed,motion_m,face_session)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(id,d.id,dec.status,encrypted.enc,encrypted.iv,now,dec.auto?now:null,dec.auto?'auto':'',dec.auto?'Otomatik yüz eşleşmesi':'',
        dec.dist,face&&face.live?1:0,face&&face.consent?JSON.stringify(face.desc):null,dec.flag,dec.auto,motion.speed,motion.moved,
        face&&face.session?str(body.face.session,60):'').run();
    if(dec.auto) return json({ok:true,check_id:id,status:'approved',auto:true,message:'Kimliğin doğrulandı. Vardiyan başlatılıyor.'});
    return json({ok:true,check_id:id,status:'pending',auto:false,flag:dec.flag,
      message:dec.flag==='eslesmedi'?'Yüzün profil fotoğrafınla eşleşmedi. Selfie yönetici incelemesine gönderildi.'
        :dec.flag==='referans_yok'?'Profil fotoğrafından yüz referansı henüz hazırlanmadı. Selfie yönetici incelemesine gönderildi.'
        :'Selfie alındı. Yönetici kimliğini doğruladıktan sonra vardiya başlatabilirsin.'});
  }
  // Selfie oturumu: canlılık testi başlamadan önce sunucudan tek kullanımlık anahtar alınır
  if (path === '/api/driver/identity/session' && method === 'POST') {
    const d=await checkDriver(env,driverTokenOf(request,body));
    if(!d) return jsonC({ok:false,error:'Sürücü girişi gerekli'},401,origin);
    const now=Date.now(), sid=crypto.randomUUID();
    await env.DB.prepare('DELETE FROM driver_face_sessions WHERE created < ?').bind(now-86400000).run();
    // Aynı sürücü için en çok 20 açık oturum (kötüye kullanıma karşı)
    const open=await env.DB.prepare('SELECT COUNT(*) AS n FROM driver_face_sessions WHERE driver_id=? AND used_at IS NULL AND created>=?').bind(d.id,now-FACE_SESSION_TTL_MS).first();
    if(num(open&&open.n)>=20) return json({ok:false,error:'Çok fazla deneme. Birkaç dakika sonra tekrar dene.'},429);
    await env.DB.prepare('INSERT INTO driver_face_sessions(id,driver_id,created) VALUES(?,?,?)').bind(sid,d.id,now).run();
    return json({ok:true,session:sid,expires_in:FACE_SESSION_TTL_MS,min_ms:FACE_SESSION_MIN_MS});
  }
  if (path === '/api/driver/identity/status' && method === 'GET') {
    // Eski kayıt temizliği her durum sorgusunda değil, selfie gönderiminde yapılır (her açılışta veritabanına yazma yapılmasın)
    const d=await checkDriver(env,driverTokenOf(request,{}));
    if(!d) return jsonC({ok:false,error:'Sürücü girişi gerekli'},401,origin);
    const now=Date.now();
    const validCheck=await validIdentity(env,d,now);
    const latestCheck=await env.DB.prepare("SELECT id,status,created,reviewed_at,review_note,auto FROM driver_identity_checks WHERE driver_id=? ORDER BY created DESC LIMIT 1").bind(d.id).first();
    const check=validCheck ? Object.assign({},validCheck,{status:'approved',reused:true}) : latestCheck;
    const fcfg=await faceConfig(env);
    const shift=await activeShift(env,d.id), cfg=await shiftConfig(env), used=await driverShiftUsage(env,d.id,now);
    const continuous=shift?Math.max(0,now-num(shift.started_at)):0, maxMs=cfg.maxMinutes*60000;
    const remaining=Math.max(0,Math.min(maxMs-used,maxMs-continuous));
    // Son vardiya kapanışından beri geçen süreyi çevrimiçi düğmesine basılmadan bildir.
    // Böylece sürücü, selfie onayı verilmiş olsa bile dinlenme kilidinin nedenini ve kalan süreyi görür.
    const prior=shift?null:await env.DB.prepare("SELECT ended_at FROM driver_shifts WHERE driver_id=? AND status='ended' ORDER BY ended_at DESC LIMIT 1").bind(d.id).first();
    const restRemaining=prior&&cfg.restMinutes>0?Math.max(0,cfg.restMinutes*60000-(now-num(prior.ended_at))):0;
    // Yerel E2E testlerinde kamera/manuel admin adımı taklit edilir; yalnız TRIP_TEST=1 ortamında.
    const testShift=!shift && env.TRIP_TEST==='1' ? {id:'test-shift',started_at:now,plate:''} : null;
    const testIdentity=!check && env.TRIP_TEST==='1' ? {id:'test-identity',status:'approved',reviewed_at:now,created:now} : null;
    return json({ok:true,identity:check||testIdentity,shift:shift?{id:shift.id,started_at:shift.started_at,plate:shift.plate}:testShift,
      used_ms:used,continuous_ms:continuous,max_minutes:cfg.maxMinutes,warn_minutes:cfg.warnMinutes,remaining_ms:remaining,
      rest_minutes:cfg.restMinutes,rest_remaining_ms:restRemaining,test_bypass:env.TRIP_TEST==='1',
      face:{auto:fcfg.auto&&!!d.face_ref,consent:!!d.face_consent_at,
        ref:d.face_ref?'ok':(d.face_ref===''?'yuz_yok':(d.photo?'hazirlaniyor':'foto_yok'))}});
  }
  if (path === '/api/driver/shift/start' && method === 'POST') {
    const d=await checkDriver(env,driverTokenOf(request,body));
    if(!d) return jsonC({ok:false,error:'Sürücü girişi gerekli'},401,origin);
    const existing=await activeShift(env,d.id);
    if(existing) return json({ok:true,shift_id:existing.id,already:true});
    const now=Date.now();
    const ident=await validIdentity(env,d,now);
    if(!ident || !ident.reviewed_at)
      return json({ok:false,error:'7 günlük kimlik doğrulama süresi doldu. Yeni canlı selfie doğrulaması gerekli.',code:'identity_required'},409);
    const veh=await activeVehicle(env,d.id);
    if(!veh) return json({ok:false,error:'Hesabına kayıtlı aktif araç yok.'},409);
    const plate=plateKey(veh.plate), cfg=await shiftConfig(env);
    const busy=await env.DB.prepare("SELECT id,driver_id FROM driver_shifts WHERE status='active' AND replace(replace(upper(plate),' ',''),'-','')=? LIMIT 1").bind(plate).first();
    if(busy && busy.driver_id!==d.id) return json({ok:false,error:'Bu plakada başka sürücünün vardiyası açık. Önce vardiya devri tamamlanmalı.'},409);
    const used=await driverShiftUsage(env,d.id,now);
    if(used>=cfg.maxMinutes*60000) return json({ok:false,error:'Günlük vardiya süren doldu.'},409);
    const prior=await env.DB.prepare("SELECT ended_at FROM driver_shifts WHERE driver_id=? AND status='ended' ORDER BY ended_at DESC LIMIT 1").bind(d.id).first();
    if(prior && cfg.restMinutes>0 && now-num(prior.ended_at)<cfg.restMinutes*60000)
      return json({ok:false,error:'Zorunlu dinlenme süresi henüz tamamlanmadı.',rest_remaining_ms:cfg.restMinutes*60000-(now-num(prior.ended_at))},409);
    const id=crypto.randomUUID();
    // Onay tek kullanımlık değildir: aynı 7 günlük doğrulama, mola ve çevrimiçi/çevrimdışı geçişlerinde yeniden kullanılır.
    try {
      await env.DB.prepare(`INSERT INTO driver_shifts(id,driver_id,vehicle_id,plate,started_at,status,identity_check_id,created,updated)
        VALUES(?,?,?,?,?,'active',?,?,?)`).bind(id,d.id,veh.id,veh.plate,now,ident.id,now,now).run();
    } catch(e) {
      return json({ok:false,error:'Bu araçta başka bir vardiya başladı. Plaka devrini kontrol et.',code:'vehicle_shift_busy'},409);
    }
    return json({ok:true,shift_id:id,started_at:now,max_minutes:cfg.maxMinutes,warn_minutes:cfg.warnMinutes,
      identity:{valid_until:ident.valid_until,auto:!!ident.auto}});
  }
  if (path === '/api/driver/shift/end' && method === 'POST') {
    const d=await checkDriver(env,driverTokenOf(request,body));
    if(!d) return jsonC({ok:false,error:'Sürücü girişi gerekli'},401,origin);
    if(await hasActiveRide(env,d.id)) return json({ok:false,error:'Devam eden yolculuk bitmeden vardiya kapatılamaz.'},409);
    const sh=await activeShift(env,d.id);
    if(!sh) return json({ok:true,already:true});
    const now=Date.now();
    await env.DB.prepare("UPDATE driver_shifts SET status='ended',ended_at=?,end_reason=?,updated=? WHERE id=? AND status='active'")
      .bind(now,str(body.reason||'driver',40),now,sh.id).run();
    await env.DB.prepare('UPDATE live_shares SET stopped_at=? WHERE driver_id=? AND stopped_at IS NULL').bind(now,d.id).run();
    return json({ok:true,ended_at:now});
  }

  // --- sürücü güvenliği: acil durum kişisi ---
  if (path === '/api/driver/sos-contact' && (method === 'GET' || method === 'POST')) {
    const d=await checkDriver(env,driverTokenOf(request,body));
    if(!d) return jsonC({ok:false,error:'Sürücü girişi gerekli'},401,origin);
    if(method==='POST'){
      const name=str(body.name,40).trim(), phone=String(body.phone||'').replace(/[^0-9+]/g,'').slice(0,16);
      if(body.clear===true){ await env.DB.prepare("UPDATE drivers SET sos_name='',sos_phone='' WHERE id=?").bind(d.id).run(); return json({ok:true,contact:null}); }
      if(name.length<2||phone.replace(/\D/g,'').length<10) return json({ok:false,error:'Ad ve geçerli bir telefon numarası gir'},400);
      await env.DB.prepare('UPDATE drivers SET sos_name=?,sos_phone=? WHERE id=?').bind(name,phone,d.id).run();
      return json({ok:true,contact:{name,phone}});
    }
    return json({ok:true,contact:d.sos_phone?{name:d.sos_name||'',phone:d.sos_phone}:null});
  }
  // --- sürücü güvenliği: HeroTaksi'ye acil durum bildirimi (yönetim paneline düşer) ---
  if (path === '/api/driver/sos' && method === 'POST') {
    const d=await checkDriver(env,driverTokenOf(request,body));
    if(!d) return jsonC({ok:false,error:'Sürücü girişi gerekli'},401,origin);
    const now=Date.now();
    const recent=await env.DB.prepare("SELECT id FROM sos_alerts WHERE driver_id=? AND created>? AND status='open' LIMIT 1").bind(d.id,now-60000).first();
    const lat=num(body.lat,NaN), lon=num(body.lon,NaN), okPos=Math.abs(lat)<=90&&Math.abs(lon)<=180;
    const ride=await env.DB.prepare("SELECT id FROM rides WHERE driver_id=? AND status IN ('accepted','arriving','arrived','riding') LIMIT 1").bind(d.id).first();
    if(recent){
      if(okPos) await env.DB.prepare('UPDATE sos_alerts SET lat=?,lon=? WHERE id=?').bind(lat,lon,recent.id).run();
      return json({ok:true,id:recent.id,already:true});
    }
    const id=crypto.randomUUID();
    await env.DB.prepare('INSERT INTO sos_alerts(id,driver_id,ride_id,lat,lon,created) VALUES(?,?,?,?,?,?)')
      .bind(id,d.id,ride?ride.id:'',okPos?lat:(d.last_lat??null),okPos?lon:(d.last_lon??null),now).run();
    return json({ok:true,id});
  }
  // --- sürücü güvenliği: canlı konum paylaşımı (aile/yakın için link) ---
  if (path === '/api/driver/share' && method === 'GET') {
    const d=await checkDriver(env,driverTokenOf(request,body));
    if(!d) return jsonC({ok:false,error:'Sürücü girişi gerekli'},401,origin);
    const sh=await env.DB.prepare('SELECT token,until,created FROM live_shares WHERE driver_id=? AND stopped_at IS NULL AND until>? ORDER BY created DESC LIMIT 1').bind(d.id,Date.now()).first();
    return json({ok:true,share:sh?{token:sh.token,until:sh.until,url:appUrl(env)+'/izle?t='+sh.token}:null});
  }
  if (path === '/api/driver/share/start' && method === 'POST') {
    const d=await checkDriver(env,driverTokenOf(request,body));
    if(!d) return jsonC({ok:false,error:'Sürücü girişi gerekli'},401,origin);
    const hours=[1,4,8].includes(Number(body.hours))?Number(body.hours):8, now=Date.now();
    await env.DB.prepare('UPDATE live_shares SET stopped_at=? WHERE driver_id=? AND stopped_at IS NULL').bind(now,d.id).run();
    const tok=Array.from(crypto.getRandomValues(new Uint8Array(18)),b=>b.toString(16).padStart(2,'0')).join('');
    const until=now+hours*3600000;
    await env.DB.prepare('INSERT INTO live_shares(token,driver_id,created,until) VALUES(?,?,?,?)').bind(tok,d.id,now,until).run();
    return json({ok:true,share:{token:tok,until,url:appUrl(env)+'/izle?t='+tok}});
  }
  if (path === '/api/driver/share/stop' && method === 'POST') {
    const d=await checkDriver(env,driverTokenOf(request,body));
    if(!d) return jsonC({ok:false,error:'Sürücü girişi gerekli'},401,origin);
    await env.DB.prepare('UPDATE live_shares SET stopped_at=? WHERE driver_id=? AND stopped_at IS NULL').bind(Date.now(),d.id).run();
    return json({ok:true});
  }

  // --- sürücü: profil ---
  // --- davet kampanyası: sürücünün kodu, davet ettikleri, kod girme ---
  if ((path === '/api/driver/ref' && method === 'GET') || (path === '/api/driver/ref/apply' && method === 'POST')) {
    const d = await checkDriver(env, driverTokenOf(request, body));
    if (!d) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const rides = await env.DB.prepare("SELECT COUNT(*) AS n FROM rides WHERE driver_id = ? AND status = 'done'").bind(d.id).first();
    const hasRide = num(rides && rides.n) > 0;
    if (path === '/api/driver/ref/apply') {
      if (await limited(env, 'refap:' + d.id, 10, 3600000)) return json({ ok: false, error: 'Çok fazla deneme. Biraz sonra tekrar dene.' }, 429);
      const cur = await refSummary(env, d.id, 'd', d.name, d.created, hasRide);
      if (!cur.canApply) return json({ ok: false, error: cur.mine ? 'Zaten bir davet kodu kullandın' : 'Davet kodu üyelikten sonraki ' + REF.APPLY_DAYS + ' gün içinde ve ilk yolculuktan önce girilir' }, 409);
      const a = await refAttach(env, body.code, { id: d.id, role: 'd', phone: d.phone, email: d.email });
      if (!a.ok) return json(a, 400);
    }
    return json({ ok: true, ref: await refSummary(env, d.id, 'd', d.name, d.created, hasRide) });
  }
  if (path === '/api/driver/notifications' && method === 'GET') {
    const d = await checkDriver(env, driverTokenOf(request, {}));
    if (!d) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const cutoff = Date.now() - 3 * 86400000;
    const rows = await env.DB.prepare(
      "SELECT id, sender, sender_name, reason, title, body, created FROM notifications WHERE uid = ? AND role = 'd' AND read_at IS NULL AND created >= ? ORDER BY created DESC LIMIT 50"
    ).bind(d.id, cutoff).all();
    const un = await env.DB.prepare("SELECT COUNT(*) AS n FROM notifications WHERE uid = ? AND role = 'd' AND read_at IS NULL AND created >= ?").bind(d.id, cutoff).first();
    return json({ ok: true, notifications: rows.results || [], unread: (un && un.n) || 0 });
  }
  if (path === '/api/driver/notifications/read' && method === 'POST') {
    const d = await checkDriver(env, driverTokenOf(request, body));
    if (!d) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const now = Date.now(), nid = str(body.id, 60);
    if (nid) await env.DB.prepare("UPDATE notifications SET read_at = ? WHERE id = ? AND uid = ? AND role = 'd' AND read_at IS NULL").bind(now, nid, d.id).run();
    else await env.DB.prepare("UPDATE notifications SET read_at = ? WHERE uid = ? AND role = 'd' AND read_at IS NULL").bind(now, d.id).run();
    return json({ ok: true });
  }
  if (path === '/api/driver/vehicles' && method === 'GET') {
    const d = await checkDriver(env, driverTokenOf(request, {}));
    if (!d) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const vehicles = await env.DB.prepare('SELECT id, plate, brand, model, color, year, class, active, approval_status, review_note, reviewed_at, created, updated FROM vehicles WHERE driver_id = ? ORDER BY created DESC').bind(d.id).all();
    const docs = await env.DB.prepare('SELECT id, vehicle_id, kind, name, mime, size, expires, created FROM documents WHERE driver_id = ? AND vehicle_id != ? ORDER BY created DESC').bind(d.id, '').all();
    return json({ ok: true, vehicles: vehicles.results || [], documents: docs.results || [], max_vehicles: 3 });
  }
  if (path === '/api/driver/vehicles' && method === 'POST') {
    const d = await checkDriver(env, driverTokenOf(request, body));
    if (!d) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const plate = str(body.plate, 16).toUpperCase().replace(/\s+/g, ' ').trim();
    if (!/^\d{2} ?[A-Z]{1,3} ?\d{2,4}$/.test(plate)) return jsonC({ ok: false, error: 'Plaka 34 ABC 123 biçiminde olmalı' }, 400, origin);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM vehicles WHERE driver_id = ? AND approval_status IN ('pending','approved')").bind(d.id).first();
    if (num(count && count.n) >= 3) return jsonC({ ok: false, error: 'En fazla 3 onaylı veya incelemedeki araç kaydedebilirsin.' }, 409, origin);
    const shared = await env.DB.prepare("SELECT COUNT(DISTINCT driver_id) AS n FROM vehicles WHERE REPLACE(upper(plate),' ','')=? AND driver_id != ? AND approval_status IN ('pending','approved')")
      .bind(plateKey(plate), d.id).first();
    if (num(shared && shared.n) >= 2) return jsonC({ ok: false, error: 'Bu plakada zaten iki sürücü kaydı var.' }, 409, origin);
    const docs = Array.isArray(body.documents) ? body.documents.slice(0, 6) : [];
    if (!docs.some(x => x && x.kind === 'ruhsat')) return jsonC({ ok: false, error: 'Araç ruhsatını yüklemeden başvuru gönderemezsin.' }, 400, origin);
    for (const x of docs) {
      const mime = str(x && x.mime, 60), data = cleanB64(x && x.data);
      if (!DOC_KINDS.includes(x && x.kind)) return jsonC({ ok: false, error: 'Belge türü geçersiz.' }, 400, origin);
      if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(mime)) return jsonC({ ok: false, error: 'Belgeler JPG, PNG, WEBP veya PDF olmalı.' }, 400, origin);
      if (!data || data.length > DOC_MAX || !B64_RE.test(data)) return jsonC({ ok: false, error: 'Her belge en fazla 1 MB olabilir.' }, 400, origin);
    }
    const now = Date.now(), id = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO vehicles (id, driver_id, plate, brand, model, color, year, class, active, approval_status, review_note, reviewed_at, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'pending', '', NULL, ?, ?)"
    ).bind(id, d.id, plate, str(body.brand, 30), str(body.model, 30), str(body.color, 20), clampInt(body.year, 0, 2100, 0),
      VEHICLE_CLASSES.includes(body.class) ? body.class : 'standart', now, now).run();
    for (const x of docs) {
      const data = cleanB64(x.data), mime = str(x.mime, 60);
      await env.DB.prepare(
        "INSERT INTO documents (id, driver_id, vehicle_id, kind, name, mime, size, expires, data, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(crypto.randomUUID(), d.id, id, x.kind, str(x.name, 120), mime, Math.round(data.length * 3 / 4), str(x.expires, 10), data, now).run();
    }
    await env.DB.prepare(
      "INSERT INTO notifications (id, uid, role, sender, sender_name, reason, title, body, created) VALUES (?, ?, 'd', 'admin', 'HeroTaksi', 'vehicle', ?, ?, ?)"
    ).bind(crypto.randomUUID(), d.id, 'Araç başvurun alındı', plate + ' plakalı aracın belge incelemesine gönderildi. Onaylanana kadar bu araçla yolculuk başlatılamaz.', now).run();
    return json({ ok: true, id, approval_status: 'pending' });
  }
  if (path === '/api/driver/vehicles/activate' && method === 'POST') {
    const d = await checkDriver(env, driverTokenOf(request, body));
    if (!d) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    if (await hasActiveRide(env, d.id)) return jsonC({ ok: false, error: 'Devam eden yolculuk varken araç değiştirilemez.' }, 409, origin);
    const id = str(body.id, 60);
    const v = await env.DB.prepare("SELECT id FROM vehicles WHERE id = ? AND driver_id = ? AND approval_status = 'approved'").bind(id, d.id).first();
    if (!v) return jsonC({ ok: false, error: 'Yalnızca yönetici tarafından onaylanmış araç seçilebilir.' }, 409, origin);
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('UPDATE vehicles SET active = 0, updated = ? WHERE driver_id = ?').bind(now, d.id),
      env.DB.prepare('UPDATE vehicles SET active = 1, updated = ? WHERE id = ? AND driver_id = ? AND approval_status = \'approved\'').bind(now, id, d.id)
    ]);
    return json({ ok: true, active_vehicle_id: id });
  }
  if (path === '/api/driver/me' && method === 'GET') {
    const d = await checkDriver(env, driverTokenOf(request, {}));
    if (!d) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const v = await activeVehicle(env, d.id);
    const sum = await driverSummary(env, d);
    return json({
      ok: true,
      driver: { id: d.id, name: d.name, email: d.email, phone: d.phone, nav: d.nav, payout_method: d.payout_method,
        iban: d.iban || '', photo: d.photo ? 'data:image/jpeg;base64,' + d.photo : '' },
      vehicle: v ? { plate: v.plate, car: vehicleLabel(v), class: v.class } : null,
      summary: sum
    });
  }

  // --- sürücü: e-posta, telefon ve plaka güncelle ---
  // E-posta giriş bilgisi olduğu için değiştirilirken mevcut şifre istenir.
  // Plaka değişikliği aktif aracı günceller ve yöneticinin görmesi için sürücü notuna yazılır.
  if (path === '/api/driver/profile' && method === 'POST') {
    const d = await checkDriver(env, driverTokenOf(request, body));
    if (!d) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const email = body.email != null ? normEmail(body.email) : d.email;
    const phone = body.phone != null ? normPhone(body.phone) : d.phone;
    const iban = body.iban != null ? String(body.iban).toUpperCase().replace(/[^A-Z0-9]/g, '') : String(d.iban || '');
    if (!validEmail(email)) return json({ ok: false, error: 'Geçerli bir e-posta yaz' }, 400);
    if (body.iban != null && iban) {
      if (!/^TR\d{24}$/.test(iban)) return json({ ok: false, error: 'IBAN TR ile başlamalı ve 26 karakter olmalı.' }, 400);
      const rearranged = iban.slice(4) + iban.slice(0, 4);
      let remainder = 0;
      for (const ch of rearranged) {
        const digits = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
        for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
      }
      if (remainder !== 1) return json({ ok: false, error: 'IBAN kontrolü başarısız. Lütfen IBAN numaranı kontrol et.' }, 400);
    }
    if (body.phone != null && !phone) return json({ ok: false, error: 'Geçerli bir cep telefonu yaz (05xx xxx xx xx)' }, 400);
    if (email !== d.email) {
      if (!(await verifyPassword(String(body.password || ''), d.pw))) return json({ ok: false, error: 'E-postayı değiştirmek için mevcut şifreni yaz' }, 400);
      if (await env.DB.prepare('SELECT id FROM drivers WHERE email = ? AND id != ?').bind(email, d.id).first()) {
        return json({ ok: false, error: 'Bu e-posta başka bir sürücüde kayıtlı' }, 409);
      }
    }
    const veh = await activeVehicle(env, d.id);
    const notes = [];
    let plate = veh ? veh.plate : '';
    if (body.plate != null && String(body.plate).replace(/\s+/g, '').toUpperCase() !== String(plate).replace(/\s+/g, '').toUpperCase()) {
      const requestedPlate = str(body.plate, 16).toUpperCase().replace(/\s+/g, ' ').trim();
      if (!/^\d{2} ?[A-Z]{1,3} ?\d{2,4}$/.test(requestedPlate)) return json({ ok: false, error: 'Plaka biçimi geçersiz.' }, 400);
      return json({ ok: false, error: 'Plaka değişikliği Araçlarım bölümünden ruhsat belgesiyle yeni araç başvurusu olarak yapılmalı.' }, 409);
    }
    if (body.plate != null) {
      const np = str(body.plate, 16).toUpperCase().replace(/\s+/g, ' ').trim();
      if (!/^\d{2} ?[A-Z]{1,3} ?\d{2,4}$/.test(np)) return json({ ok: false, error: 'Plaka 34 T 1234 biçiminde olmalı' }, 400);
      const norm = x => String(x || '').replace(/\s+/g, '');
      if (norm(np) !== norm(plate)) {
        const busy = await env.DB.prepare(
          `SELECT id FROM rides WHERE driver_id = ? AND status IN ('accepted', 'arriving', 'arrived', 'riding') LIMIT 1`
        ).bind(d.id).first();
        if (busy) return json({ ok: false, error: 'Devam eden yolculuk varken plaka değiştirilemez' }, 409);
        const shared = await env.DB.prepare(
          "SELECT COUNT(DISTINCT driver_id) AS n FROM vehicles WHERE REPLACE(upper(plate), ' ', '') = ? AND driver_id != ? AND active = 1"
        ).bind(norm(np).toUpperCase(), d.id).first();
        if (num(shared && shared.n) >= 2) return json({ ok:false,error:'Bu plakada zaten iki sürücü kayıtlı. Üçüncü sürücü eklenemez.' },409);
        const now = Date.now();
        if (veh) {
          await env.DB.prepare('UPDATE vehicles SET plate = ?, updated = ? WHERE id = ?').bind(np, now, veh.id).run();
        } else {
          await env.DB.prepare(
            `INSERT INTO vehicles (id, driver_id, plate, brand, model, color, year, class, active, created, updated)
             VALUES (?, ?, ?, '', '', '', 0, 'standart', 1, ?, ?)`
          ).bind(crypto.randomUUID(), d.id, np, now, now).run();
        }
        notes.push('plaka ' + (plate || '(yok)') + ' → ' + np);
        plate = np;
      }
    }
    if (email !== d.email) notes.push('e-posta ' + d.email + ' → ' + email);
    if (phone !== d.phone) notes.push('telefon ' + (d.phone || '(yok)') + ' → ' + phone);
    if (iban !== String(d.iban || '')) notes.push('IBAN güncellendi');
    if (notes.length) {
      const stamp = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
      const note = (String(d.note || '') + '\n' + stamp + ' sürücü değiştirdi: ' + notes.join(', ')).trim().slice(-1000);
      await env.DB.prepare('UPDATE drivers SET email = ?, phone = ?, iban = ?, note = ?, updated = ? WHERE id = ?')
        .bind(email, phone, iban, note, Date.now(), d.id).run();
    } else if (body.iban != null && iban !== String(d.iban || '')) {
      await env.DB.prepare('UPDATE drivers SET iban = ?, updated = ? WHERE id = ?').bind(iban, Date.now(), d.id).run();
    }
    return json({ ok: true, email, phone, iban, plate, changed: notes.length });
  }

  // --- sürücü: şifre değiştir ---
  // Sürücü "Hesabımı sil": hakediş ve vergi kayıtları nedeniyle yöneticiye talep düşer (Yolcular › Silme talepleri)
  if (path === '/api/driver/delete-request' && method === 'POST') {
    const drv = await checkDriver(env, driverTokenOf(request, body));
    if (!drv) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const open = await env.DB.prepare("SELECT id FROM deletion_requests WHERE kind = 'surucu' AND account_id = ? AND status = 'yeni'").bind(drv.id).first();
    if (!open) {
      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO deletion_requests (id, kind, email, phone, note, source, account_id, status, created, updated) VALUES (?, 'surucu', ?, ?, '', 'uygulama', ?, 'yeni', ?, ?)`
      ).bind(crypto.randomUUID(), drv.email || '', drv.phone || '', drv.id, now, now).run();
    }
    return jsonC({ ok: true }, 200, origin);
  }
  if (path === '/api/driver/password' && method === 'POST') {
    const d = await checkDriver(env, driverTokenOf(request, body));
    if (!d) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    if (!(await verifyPassword(String(body.old || ''), d.pw))) return json({ ok: false, error: 'Mevcut şifre hatalı' }, 400);
    const npw = String(body.password || '');
    if (npw.length < 8) return json({ ok: false, error: 'Yeni şifre en az 8 karakter olmalı' }, 400);
    // Şifre değişince tok_ver artar: eski cihazlardaki oturumlar geçersizleşir, sürücü yeni şifresiyle giriş yapar.
    await env.DB.prepare('UPDATE drivers SET pw = ?, tok_ver = COALESCE(tok_ver, 0) + 1, updated = ? WHERE id = ?').bind(await hashPassword(npw), Date.now(), d.id).run();
    return json({ ok: true, relogin: true });
  }

  // --- sürücü: konum (canlı harita) ---
  if (path === '/api/driver/location' && method === 'POST') {
    const d = await checkDriver(env, driverTokenOf(request, body));
    if (!d) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const lat = num(body.lat, NaN), lon = num(body.lon, NaN);
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return json({ ok: false, error: 'konum geçersiz' }, 400);
    const hasRideForLocation = await hasActiveRide(env,d.id);
    if (!hasRideForLocation) { const sg = await requireActiveShift(env,d.id); if(!sg.ok) return json({ok:false,error:sg.error,code:sg.code},409); }
    const acc = num(body.acc, 0);
    if (!Number.isFinite(acc) || acc < 0) return json({ ok: false, error: 'konum doğruluğu geçersiz' }, 400);
    // Çok düşük doğruluklu GPS ölçümleri sürücü veya yolculuk konumunu güncellemez.
    if (acc > 80) return json({ ok: true, ignored: true, reason: 'accuracy' });
    const now = Date.now();
    await env.DB.prepare('UPDATE drivers SET last_lat = ?, last_lon = ?, last_at = ? WHERE id = ?').bind(lat, lon, now, d.id).run();
    await env.DB.prepare(
      `UPDATE rides SET drv_lat = ?, drv_lon = ?, drv_at = ?
       WHERE driver_id = ? AND status IN ('accepted', 'arriving', 'arrived', 'riding')`
    ).bind(lat, lon, now, d.id).run();
    // Sürücü binme noktasına ARRIVE_M metre yaklaşınca yolculuk kendiliğinden "geldi" olur (sürücü uygulamasında ayrı adım yok);
    // yolcu "Kahramanın geldi" görür, "yolcu gelmedi" iptali ve yolcu iptal ücreti bu andan sayılır.
    const near = await env.DB.prepare("SELECT id, status, pickup_lat, pickup_lon FROM rides WHERE driver_id = ? AND status IN ('accepted', 'arriving') LIMIT 1").bind(d.id).first();
    // Diagnostik yalnız izole CI test sunucusunda döner; gerçek sürücü/yolcu koordinatları
    // veya yolculuk kimliği yanıta/loga eklenmez.
    let arrivalDebug = { matched: !!near, status: near ? String(near.status || '') : null,
      pickupPresent: !!near && near.pickup_lat != null && near.pickup_lon != null,
      distanceM: null, withinThreshold: false, updateChanges: 0 };
    if (near && near.pickup_lat != null && near.pickup_lon != null) {
      const distanceM = Math.round(haversineKm(lat, lon, Number(near.pickup_lat), Number(near.pickup_lon)) * 1000);
      arrivalDebug.distanceM = Number.isFinite(distanceM) ? distanceM : null;
      arrivalDebug.withinThreshold = Number.isFinite(distanceM) && distanceM <= ARRIVE_M;
      if (arrivalDebug.withinThreshold) {
        const arrived = await env.DB.prepare("UPDATE rides SET status = 'arrived', arrived_at = ?, updated = ? WHERE id = ? AND status IN ('accepted', 'arriving')")
          .bind(now, now, near.id).run();
        arrivalDebug.updateChanges = Number(arrived.meta && arrived.meta.changes || 0);
        if (arrivalDebug.updateChanges) queuePassengerPush(ctx, env, near.id, 'arrived');
      }
    }
    // kabulde konum yoksa ilk konum başlangıç sayılır (yolcu iptal ücreti yüzdesi için)
    const ar = await env.DB.prepare("SELECT id, pickup_lat, pickup_lon FROM rides WHERE driver_id = ? AND status IN ('accepted', 'arriving') AND accept_dist IS NULL LIMIT 1").bind(d.id).first();
    if (ar && ar.pickup_lat != null) {
      await env.DB.prepare('UPDATE rides SET accept_lat = ?, accept_lon = ?, accept_dist = ? WHERE id = ? AND accept_dist IS NULL')
        .bind(lat, lon, Math.round(haversineKm(lat, lon, ar.pickup_lat, ar.pickup_lon) * 1000), ar.id).run();
    }
    let tripDebug = { matched: false, boardPresent: false, pointsBefore: 0, pointsAfter: 0, dtSec: null, distanceM: null, speedKmh: null, stepAccepted: false };
    if (!(acc > 80)) { // 80 m'den kötü doğruluktaki konum ölçüme katılmaz
      const tr = await env.DB.prepare(`SELECT * FROM rides WHERE driver_id = ? AND status = 'riding' LIMIT 1`).bind(d.id).first();
      if (tr) {
        const tripNow = clockOf(env, body);
        const dtSec = tr.trip_at == null ? null : (tripNow - tr.trip_at) / 1000;
        const distanceM = tr.trip_lat == null || tr.trip_lon == null ? null : Math.round(haversineKm(tr.trip_lat, tr.trip_lon, lat, lon) * 1000);
        const speedKmh = dtSec > 0 && distanceM != null ? distanceM / 1000 / (dtSec / 3600) : null;
        const step = tr.board_at ? tripStep(tr, lat, lon, tripNow) : null;
        tripDebug = { matched: true, boardPresent: !!tr.board_at, pointsBefore: Number(tr.trip_pts || 0),
          pointsAfter: Number(tr.trip_pts || 0), dtSec: Number.isFinite(dtSec) ? Math.round(dtSec * 100) / 100 : null,
          distanceM, speedKmh: Number.isFinite(speedKmh) ? Math.round(speedKmh * 100) / 100 : null, stepAccepted: !!step };
        if (step) {
          await saveTripStep(env, tr, lat, lon, tripNow, true);
          const after = await env.DB.prepare('SELECT trip_pts FROM rides WHERE id = ?').bind(tr.id).first();
          tripDebug.pointsAfter = Number(after && after.trip_pts || 0);
        }
      }
    }
    if (env.TRIP_TEST === '1') console.info('[TRIP_TEST] trip_debug', JSON.stringify(tripDebug));
    return json(env.TRIP_TEST === '1' ? { ok: true, arrival_debug: arrivalDebug, trip_debug: tripDebug } : { ok: true });
  }

  // --- yolcu ↔ sürücü mesajları ---
  // Yazmak yalnız kabul ile biniş arası açık: yolculuk başlayınca (riding) kapanır.
  // Yalnız o yolculuğun yolcusu (üyelik anahtarı) ve sürücüsü (sürücü anahtarı) okur/yazar.
  // Yazmak yolculuk kabul edildikten bitene kadar açık; okumak bittikten sonra da (geçmiş için) mümkün.
  if ((path === '/api/ride/msgs' && method === 'GET') || (path === '/api/ride/msg' && method === 'POST')) {
    const rid = str(method === 'GET' ? url.searchParams.get('id') : body.id, 60);
    const row = await env.DB.prepare('SELECT id, status, driver_id, passenger_id, msg_n, pax_lang, drv_lang FROM rides WHERE id = ?').bind(rid).first();
    if (!row) return json({ ok: false, error: 'Yolculuk bulunamadı' }, 404);
    // Uygulama hangi rolle konuştuğunu söyler (as=p | d): aynı telefonda iki uygulamaya da girilmişse karışmasın
    const as = String((method === 'GET' ? url.searchParams.get('as') : body.as) || '');
    let side = '';
    const dtok = request.headers.get('x-driver-token') || '';
    if (as !== 'p' && dtok && row.driver_id) { const dd = await checkDriver(env, dtok); if (dd && dd.id === row.driver_id) side = 'd'; }
    if (!side && as !== 'd') { const pu = await passengerOfToken(env, passengerTokenOf(request, body)); if (pu && pu.id === row.passenger_id) side = 'p'; }
    if (!side) return json({ ok: false, error: 'Bu yolculuğun mesajlarını göremezsin' }, 403);
    // Uygulama dilini bildirir (lang=tr|en|ar): karşı tarafın mesajları bu dile çevrilir
    const myLang = chatLangOf(method === 'GET' ? url.searchParams.get('lang') : body.lang);
    const langCol = side === 'p' ? 'pax_lang' : 'drv_lang';
    if (myLang && row[langCol] !== myLang) {
      await env.DB.prepare('UPDATE rides SET ' + langCol + ' = ?, updated = updated WHERE id = ?').bind(myLang, rid).run();
      row[langCol] = myLang;
    }
    if (method === 'GET') {
      const rows = (await env.DB.prepare('SELECT id, sender, body, lang, created FROM ride_msgs WHERE ride_id = ? ORDER BY created ASC LIMIT 300').bind(rid).all()).results || [];
      let budget = 12; // bir istekte en fazla bu kadar yeni çeviri yapılır, kalanı sonraki yoklamada
      for (const m of rows) {
        if (m.sender === side || !myLang || !m.lang || m.lang === myLang) continue;
        const cached = await env.DB.prepare('SELECT body FROM ride_msg_tr WHERE msg_id = ? AND lang = ?').bind(m.id, myLang).first();
        if (cached) { m.tr = cached.body; m.tr_lang = myLang; continue; }
        if (budget-- <= 0) { m.tr_wait = true; continue; }
        const t = await chatTrFor(env, m, myLang);
        if (t) { m.tr = t; m.tr_lang = myLang; }
      }
      return json({ ok: true, me: side, lang: myLang || '', open: CHAT_OPEN.includes(row.status), msgs: rows });
    }
    if (!CHAT_OPEN.includes(row.status)) {
      return json({ ok: false, error: row.status === 'riding' ? 'Yolculuk başladı, mesajlaşma kapandı' : 'Mesajlaşma sürücü yolcuyu alana kadar açık' }, 409);
    }
    const text = String(body.text || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, 300);
    if (!text) return json({ ok: false, error: 'Mesaj boş' }, 400);
    const src = chatDetect(text, myLang);
    // Denetim Türkçe metin üzerinde: başka dilde yazılmışsa önce Türkçeye çevrilip denetlenir
    let trText = src === 'tr' ? text : await chatTranslate(env, text, src, 'tr');
    const mod = chatModerate(text, src !== 'tr') || (trText && src !== 'tr' ? chatModerate(trText) : null) || chatModerateIntl(text);
    if (mod) return json({ ok: false, blocked: mod.kind, error: mod.error }, 422);
    if (num(row.msg_n) >= 200) return json({ ok: false, error: 'Bu yolculukta mesaj sınırına ulaşıldı' }, 429);
    if (await limited(env, 'msg:' + rid + ':' + side, 20, 60000)) return json({ ok: false, error: 'Çok hızlı yazıyorsun, biraz bekle' }, 429);
    const now = Date.now(), mid = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO ride_msgs (id, ride_id, sender, body, lang, created) VALUES (?, ?, ?, ?, ?, ?)').bind(mid, rid, side, text, src, now).run();
    // Karşı tarafın dili biliniyorsa mesaj hemen çevrilip saklanır: alıcı açtığında çeviri hazırdır
    const other = chatLangOf(side === 'p' ? row.drv_lang : row.pax_lang);
    if (other && other !== src) {
      if (other === 'tr' && trText) await env.DB.prepare('INSERT OR IGNORE INTO ride_msg_tr (msg_id, lang, body, created) VALUES (?, ?, ?, ?)').bind(mid, 'tr', trText, now).run();
      else await chatTrFor(env, { id: mid, body: text, lang: src }, other);
    }
    await env.DB.prepare('UPDATE rides SET msg_n = COALESCE(msg_n, 0) + 1, msg_at = ?, updated = updated WHERE id = ?').bind(now, rid).run();
    return json({ ok: true, msg: { id: mid, sender: side, body: text, lang: src, created: now } });
  }

  // --- yolcu ↔ sürücü uygulama içi sesli arama ---
  // /api/call/ice     (GET)  : arama sunucuları (STUN/TURN)
  // /api/call/start   (POST) : arayan teklifini (SDP) bırakır, karşı tarafta telefon çalar
  // /api/call         (GET)  : aramanın durumu; arayan cevabı, aranan teklifi buradan alır
  // /api/call/answer  (POST) : aranan cevabını bırakır, görüşme başlar
  // /api/call/end     (POST) : kapat / reddet / vazgeç
  // Yalnız o yolculuğun yolcusu ve sürücüsü kullanabilir; numaralar hiçbir yerde görünmez.
  if (path === '/api/call' || path.startsWith('/api/call/')) {
    const q = k => (method === 'GET' ? url.searchParams.get(k) : body[k]);
    const rid = str(q('id'), 60);
    const row = rid ? await env.DB.prepare('SELECT id, status, driver_id, passenger_id, pax_lang, drv_lang, call_id, call_from, call_status, call_at FROM rides WHERE id = ?').bind(rid).first() : null;
    if (!row) return json({ ok: false, error: 'Yolculuk bulunamadı' }, 404);
    const as = String(q('as') || '');
    let side = '';
    const dtok = request.headers.get('x-driver-token') || '';
    if (as !== 'p' && dtok && row.driver_id) { const dd = await checkDriver(env, dtok); if (dd && dd.id === row.driver_id) side = 'd'; }
    if (!side && as !== 'd') { const pu = await passengerOfToken(env, passengerTokenOf(request, body)); if (pu && pu.id === row.passenger_id) side = 'p'; }
    if (!side) return json({ ok: false, error: 'Bu yolculukta arama yapamazsın' }, 403);
    const now = Date.now();
    const other = side === 'p' ? 'd' : 'p';
    // aramanın durumunu güncel tutar: süresi dolmuşsa kayda da yazılır
    const settle = async c => {
      if (!c) return null;
      const at = c.status === 'active' ? num(c.answered) : num(c.created);
      let st = callStatusNow(c.status, at, now);
      // yolcu araca bindiyse ya da yolculuk kapandıysa çalan arama düşer
      if (st === 'ringing' && !CALL_OPEN.includes(row.status)) st = 'missed';
      if (st !== c.status) {
        await env.DB.prepare('UPDATE ride_calls SET status = ?, ended = ? WHERE id = ? AND status = ?').bind(st, now, c.id, c.status).run();
        if (row.call_id === c.id) await env.DB.prepare('UPDATE rides SET call_status = ?, updated = updated WHERE id = ? AND call_id = ?').bind(st, row.id, c.id).run();
        c.status = st; c.ended = now;
      }
      return c;
    };
    const view = c => c && {
      id: c.id, from: c.caller, status: c.status, reason: c.reason || '',
      created: c.created, answered: c.answered || 0, ended: c.ended || 0,
      offer: c.caller !== side && c.status === 'ringing' ? c.offer : undefined,
      answer: c.caller === side && c.status === 'active' ? c.answer : undefined
    };
    const setRide = (c, st, at) => env.DB.prepare('UPDATE rides SET call_id = ?, call_from = ?, call_status = ?, call_at = ?, updated = updated WHERE id = ?')
      .bind(c, side, st, at, row.id).run();

    if (path === '/api/call/ice' && method === 'GET') {
      return json({ ok: true, iceServers: await callIceServers(env) });
    }
    if (path === '/api/call' && method === 'GET') {
      const cid = str(q('call'), 60);
      const c = cid
        ? await env.DB.prepare('SELECT * FROM ride_calls WHERE id = ? AND ride_id = ?').bind(cid, rid).first()
        : await env.DB.prepare('SELECT * FROM ride_calls WHERE ride_id = ? ORDER BY created DESC LIMIT 1').bind(rid).first();
      return json({ ok: true, me: side, open: CALL_OPEN.includes(row.status), call: view(await settle(c)) });
    }
    if (path === '/api/call/start' && method === 'POST') {
      if (!CALL_OPEN.includes(row.status)) {
        return json({ ok: false, error: row.status === 'riding' ? 'Yolculuk başladı, arama kapandı' : 'Arama sürücü yolcuyu alana kadar açık' }, 409);
      }
      const sdp = cleanSdp(body.sdp);
      if (!sdp) return json({ ok: false, error: 'Arama başlatılamadı' }, 400);
      const last = await settle(await env.DB.prepare('SELECT * FROM ride_calls WHERE ride_id = ? ORDER BY created DESC LIMIT 1').bind(rid).first());
      if (last && callLive(last.status)) {
        return json({ ok: false, busy: true, error: last.caller === side ? 'Zaten arıyorsun' : 'Seni arıyorlar, ekrandan cevaplayabilirsin', call: view(last) }, 409);
      }
      if (await limited(env, 'call:' + rid + ':' + side, 8, 10 * 60000)) return json({ ok: false, error: 'Çok sık arama yapıldı, biraz bekle' }, 429);
      const cid = crypto.randomUUID();
      await env.DB.prepare("INSERT INTO ride_calls (id, ride_id, caller, status, offer, created) VALUES (?, ?, ?, 'ringing', ?, ?)").bind(cid, rid, side, sdp, now).run();
      await setRide(cid, 'ringing', now);
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(notifyIncomingCall(env, row, other, cid).catch(() => {}));
      return json({ ok: true, call: { id: cid, from: side, status: 'ringing', created: now } });
    }
    const cid = str(body.call, 60);
    const c = cid ? await settle(await env.DB.prepare('SELECT * FROM ride_calls WHERE id = ? AND ride_id = ?').bind(cid, rid).first()) : null;
    if ((path === '/api/call/answer' || path === '/api/call/end') && method === 'POST' && !c) return json({ ok: false, error: 'Arama bulunamadı' }, 404);
    if (path === '/api/call/answer' && method === 'POST') {
      if (c.caller === side) return json({ ok: false, error: 'Kendi aramanı cevaplayamazsın' }, 400);
      if (c.status !== 'ringing') return json({ ok: false, error: c.status === 'missed' ? 'Arama düştü' : 'Arama sona erdi', call: view(c) }, 409);
      const sdp = cleanSdp(body.sdp);
      if (!sdp) return json({ ok: false, error: 'Arama bağlanamadı' }, 400);
      const up = await env.DB.prepare("UPDATE ride_calls SET status = 'active', answer = ?, answered = ? WHERE id = ? AND status = 'ringing'").bind(sdp, now, c.id).run();
      if (!(up.meta && up.meta.changes)) return json({ ok: false, error: 'Arama sona erdi' }, 409);
      await env.DB.prepare("UPDATE rides SET call_status = 'active', call_at = ?, updated = updated WHERE id = ? AND call_id = ?").bind(now, row.id, c.id).run();
      return json({ ok: true, call: { id: c.id, from: c.caller, status: 'active', answered: now } });
    }
    if (path === '/api/call/end' && method === 'POST') {
      if (!callLive(c.status)) return json({ ok: true, call: view(c) });
      const why = ['hangup', 'decline', 'fail', 'busy'].includes(body.reason) ? body.reason : 'hangup';
      // çalarken: aranan reddederse "reddedildi", arayan vazgeçerse karşı tarafa "cevapsız arama"
      const st = c.status === 'ringing' ? (c.caller === side ? 'missed' : 'declined') : (why === 'fail' ? 'failed' : 'ended');
      await env.DB.prepare('UPDATE ride_calls SET status = ?, reason = ?, ended = ? WHERE id = ? AND status = ?').bind(st, side + ':' + why, now, c.id, c.status).run();
      await env.DB.prepare('UPDATE rides SET call_status = ?, updated = updated WHERE id = ? AND call_id = ?').bind(st, row.id, c.id).run();
      return json({ ok: true, call: { id: c.id, from: c.caller, status: st } });
    }
    return json({ ok: false, error: 'Bulunamadı' }, 404);
  }

  // --- Hero Destek: yolcu ve sürücü destek talepleri ---
  // /api/support/info     (GET)  : destek hattı (telefon, saatler, e-posta) + konular — giriş gerekmez
  // /api/support/tickets  (GET)  : taleplerim
  // /api/support/ticket   (GET)  : bir talep ve yazışması · (POST) yeni talep
  // /api/support/msg      (POST) : talebe yeni mesaj (kapalı talep yeniden açılır)
  // Pasif / engelli yolcu da yazabilir (itiraz için); silinmiş hesap yazamaz.
  if (path === '/api/support/info' && method === 'GET') {
    const role = url.searchParams.get('as') === 'd' ? 'd' : 'p';
    return json({ ok: true, line: await supportConfig(env), topics: SUPPORT_TOPICS[role].map(t => ({ key: t[0], icon: t[1], label: t[2], hint: t[3] })) });
  }
  if (path === '/api/support/tickets' || path === '/api/support/ticket' || path === '/api/support/msg') {
    const as = String((method === 'GET' ? url.searchParams.get('as') : body.as) || '');
    let who = null;
    const dtok = request.headers.get('x-driver-token') || '';
    if (as !== 'p' && dtok) { const dd = await checkDriver(env, dtok); if (dd) who = { role: 'd', uid: dd.id, name: dd.name || '', contact: [dd.phone, dd.email].filter(Boolean).join(' · ') }; }
    if (!who && as !== 'd') { const pu = await passengerOfToken(env, passengerTokenOf(request, body)); if (pu) who = { role: 'p', uid: pu.id, name: pu.name || '', contact: [pu.phone, pu.email].filter(Boolean).join(' · ') }; }
    if (!who) return json({ ok: false, login: true, error: 'Destek talebi için giriş yapman gerekiyor' }, 401);
    const view = t => ({ id: t.id, code: t.code, topic: t.topic, topic_label: supportTopic(t.role, t.topic), ride_id: t.ride_id || '', status: t.status,
      urgent: !!t.urgent, unread: num(t.user_unread), last_body: t.last_body || '', last_at: t.last_at, created: t.created });
    const mine = async id => {
      const t = await env.DB.prepare('SELECT * FROM support_tickets WHERE id = ?').bind(str(id, 60)).first();
      return t && t.uid === who.uid && t.role === who.role ? t : null;
    };
    if (path === '/api/support/tickets' && method === 'GET') {
      const rows = (await env.DB.prepare('SELECT * FROM support_tickets WHERE uid = ? AND role = ? ORDER BY last_at DESC LIMIT 50').bind(who.uid, who.role).all()).results || [];
      return json({ ok: true, tickets: rows.map(view), unread: rows.reduce((a, t) => a + num(t.user_unread), 0) });
    }
    if (path === '/api/support/ticket' && method === 'GET') {
      const t = await mine(url.searchParams.get('id'));
      if (!t) return json({ ok: false, error: 'Talep bulunamadı' }, 404);
      const msgs = (await env.DB.prepare('SELECT id, sender, body, created FROM support_msgs WHERE ticket_id = ? ORDER BY created ASC LIMIT 300').bind(t.id).all()).results || [];
      if (num(t.user_unread)) await env.DB.prepare('UPDATE support_tickets SET user_unread = 0 WHERE id = ?').bind(t.id).run();
      return json({ ok: true, ticket: Object.assign(view(t), { unread: 0 }), msgs });
    }
    const text = supportBody(body.body);
    if (path === '/api/support/ticket' && method === 'POST') {
      const topic = String(body.topic || '');
      if (!supportTopic(who.role, topic)) return json({ ok: false, error: 'Konu seç' }, 400);
      if (text.length < 5) return json({ ok: false, error: 'Sorununu birkaç kelimeyle yaz' }, 400);
      if (await limited(env, 'support:' + who.role + ':' + who.uid, 6, 3600000)) return json({ ok: false, error: 'Çok fazla talep açıldı, biraz sonra yeniden dene' }, 429);
      // yolculuk ancak bu kullanıcıya aitse bağlanır
      let rideId = str(body.ride_id, 60);
      if (rideId) {
        const r = await env.DB.prepare('SELECT passenger_id, driver_id FROM rides WHERE id = ?').bind(rideId).first();
        if (!r || (who.role === 'p' ? r.passenger_id : r.driver_id) !== who.uid) rideId = '';
      }
      const now = Date.now(), id = crypto.randomUUID();
      const code = 'D' + String(now).slice(-6) + Math.floor(Math.random() * 90 + 10);
      const urgent = topic === 'guvenlik' ? 1 : 0;
      await env.DB.prepare(
        `INSERT INTO support_tickets (id, code, role, uid, name, contact, topic, ride_id, status, urgent, user_unread, admin_unread, last_body, last_at, created, updated)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'acik', ?, 0, 1, ?, ?, ?, ?)`
      ).bind(id, code, who.role, who.uid, str(who.name, 80), str(who.contact, 160), topic, rideId, urgent, text.slice(0, 160), now, now, now).run();
      await env.DB.prepare("INSERT INTO support_msgs (id, ticket_id, sender, body, created) VALUES (?, ?, 'u', ?, ?)").bind(crypto.randomUUID(), id, text, now).run();
      const t = await env.DB.prepare('SELECT * FROM support_tickets WHERE id = ?').bind(id).first();
      return json({ ok: true, ticket: view(t) });
    }
    if (path === '/api/support/msg' && method === 'POST') {
      const t = await mine(body.id);
      if (!t) return json({ ok: false, error: 'Talep bulunamadı' }, 404);
      if (!text) return json({ ok: false, error: 'Mesaj boş' }, 400);
      if (await limited(env, 'supmsg:' + t.id, 20, 600000)) return json({ ok: false, error: 'Çok hızlı yazıyorsun, biraz bekle' }, 429);
      const now = Date.now(), mid = crypto.randomUUID();
      await env.DB.prepare("INSERT INTO support_msgs (id, ticket_id, sender, body, created) VALUES (?, ?, 'u', ?, ?)").bind(mid, t.id, text, now).run();
      await env.DB.prepare("UPDATE support_tickets SET status = 'acik', admin_unread = admin_unread + 1, last_body = ?, last_at = ?, updated = ? WHERE id = ?")
        .bind(text.slice(0, 160), now, now, t.id).run();
      return json({ ok: true, msg: { id: mid, sender: 'u', body: text, created: now }, status: 'acik' });
    }
    return json({ ok: false, error: 'Bulunamadı' }, 404);
  }

  // --- yolcu: kayıp eşya bildirimi ---
  if (path === '/api/lost' && method === 'POST') {
    const rideId = str(body.ride_id, 60);
    const desc = str(body.description, 1000);
    const contact = str(body.contact, 120);
    if (!rideId || desc.length < 3) return json({ ok: false, error: 'Eşyayı kısaca tarif et' }, 400);
    if (!contact) return json({ ok: false, error: 'Sana ulaşabileceğimiz telefon ya da e-posta gerekli' }, 400);
    const ride = await env.DB.prepare('SELECT id, driver_id FROM rides WHERE id = ?').bind(rideId).first();
    if (!ride) return json({ ok: false, error: 'Yolculuk bulunamadı' }, 404);
    const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM lost_items WHERE ride_id = ?').bind(rideId).first();
    if ((recent && recent.n) >= 3) return json({ ok: false, error: 'Bu yolculuk için zaten bildirim var' }, 429);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO lost_items (id, ride_id, driver_id, contact, description, status, created, updated)
       VALUES (?, ?, ?, ?, ?, 'yeni', ?, ?)`
    ).bind(crypto.randomUUID(), rideId, ride.driver_id || '', contact, desc, now, now).run();
    return json({ ok: true });
  }

  // ===================== sürücü başvurusu (tanıtım sitesindeki "Sürücü ol" formu) =====================
  // 1) /api/apply bilgileri kaydeder ve tek kullanımlık yükleme anahtarı verir
  // 2) /api/apply/doc her belgeyi ayrı yükler (istek boyutu küçük kalsın diye)
  // 3) /api/apply/submit zorunlu belgeleri kontrol edip başvuruyu yöneticiye düşürür
  if (path === '/api/apply' && method === 'POST') {
    if (await limited(env, 'apply:' + ipAddr, Number(env.APPLY_IP_LIMIT) || 8, 3600000)) {
      return jsonC({ ok: false, error: 'Çok fazla başvuru denemesi. Biraz sonra tekrar dene.' }, 429, origin);
    }
    const nowYear = new Date().getUTCFullYear();
    const a = {
      name: str(body.name, 60), email: normEmail(body.email), phone: normPhone(body.phone),
      birth_year: clampInt(body.birth_year, 0, 2100, 0), city: str(body.city, 40),
      license_year: clampInt(body.license_year, 0, 2100, 0),
      driver_card: body.driver_card ? 1 : 0, driver_card_number: str(body.driver_card_number, 40).replace(/[^A-Za-z0-9/-]/g, ''), src: body.src ? 1 : 0, psycho: body.psycho ? 1 : 0,
      vehicle_status: APP_VEHICLE.includes(body.vehicle_status) ? body.vehicle_status : '',
      plate: str(body.plate, 16).toUpperCase().replace(/\s+/g, ' '),
      class: VEHICLE_CLASSES.includes(body.class) ? body.class : 'standart',
      brand: str(body.brand, 30), model: str(body.model, 30), year: clampInt(body.year, 0, 2100, 0),
      experience: str(body.experience, 200), message: str(body.message, 1000)
    };
    if (a.name.length < 3 || a.name.indexOf(' ') < 0) return jsonC({ ok: false, error: 'Adını ve soyadını yaz' }, 400, origin);
    if (!a.phone) return jsonC({ ok: false, error: 'Geçerli bir cep telefonu yaz (05xx xxx xx xx)' }, 400, origin);
    if (!validEmail(a.email)) return jsonC({ ok: false, error: 'Geçerli bir e-posta yaz' }, 400, origin);
    const age = nowYear - a.birth_year;
    if (!a.birth_year || age < 18 || age > 90) return jsonC({ ok: false, error: 'Doğum yılını yaz' }, 400, origin);
    if (age < 22 || age > 66) return jsonC({ ok: false, error: 'Taksi şoför kartı için 22–66 yaş arasında olmak gerekiyor' }, 400, origin);
    if (!a.city) return jsonC({ ok: false, error: 'Çalışacağın şehri seç' }, 400, origin);
    if (!a.license_year || a.license_year > nowYear || a.license_year < a.birth_year + 17) return jsonC({ ok: false, error: 'Ehliyet alış yılını yaz' }, 400, origin);
    if (a.driver_card_number && a.driver_card_number.length < 3) return jsonC({ ok: false, error: 'Şoför kartı numarası en az 3 karakter olmalı' }, 400, origin);
    if (nowYear - a.license_year < 2) return jsonC({ ok: false, error: 'En az 2 yıllık ehliyet gerekiyor' }, 400, origin);
    if (!a.vehicle_status) return jsonC({ ok: false, error: 'Araç durumunu seç' }, 400, origin);
    if (a.vehicle_status !== 'yok' && !/^\d{2} ?[A-Z]{1,3} ?\d{2,4}$/.test(a.plate)) return jsonC({ ok: false, error: 'Plaka 34 T 1234 biçiminde olmalı' }, 400, origin);
    if (a.vehicle_status !== 'yok') {
      const assigned = await env.DB.prepare("SELECT COUNT(DISTINCT driver_id) AS n FROM vehicles WHERE REPLACE(upper(plate),' ','')=? AND approval_status IN ('pending','approved')")
        .bind(plateKey(a.plate)).first();
      if (num(assigned && assigned.n) >= 2) return jsonC({ok:false,error:'Bu plakada zaten iki sürücü kayıtlı. Farklı bir plaka veya araç sahibiyle görüş.'},409,origin);
    }
    if (!body.kvkk) return jsonC({ ok: false, error: 'Aydınlatma metnini onaylaman gerekiyor' }, 400, origin);
    if (!body.truth) return jsonC({ ok: false, error: 'Bilgilerin doğru olduğunu onaylaman gerekiyor' }, 400, origin);
    const open = await env.DB.prepare(
      "SELECT id FROM applications WHERE (email = ? OR phone = ?) AND status IN ('yeni', 'inceleniyor')"
    ).bind(a.email, a.phone).first();
    if (open) return jsonC({ ok: false, error: 'Bu e-posta ya da telefonla incelenen bir başvurun var. Sonucu e-postayla bildireceğiz.' }, 409, origin);
    if (await env.DB.prepare('SELECT id FROM drivers WHERE email = ?').bind(a.email).first()) {
      return jsonC({ ok: false, error: 'Bu e-postayla zaten sürücü hesabı var. Sürücü uygulamasından giriş yap.' }, 409, origin);
    }
    // Sürücü davet kodu (isteğe bağlı): başvuruda doğrulanır, başvuru onaylanınca davet kaydı yazılır
    const refRaw = str(body.ref, 20);
    let refCode = '';
    if (refRaw) {
      const chk = await refAttach(env, refRaw, { id: '', role: 'd', phone: a.phone, email: a.email }, true);
      if (!chk.ok) return jsonC({ ok: false, field: 'ref', error: chk.error }, 400, origin);
      refCode = chk.code;
    }
    const id = crypto.randomUUID(), akey = randHex(24), now = Date.now();
    await env.DB.prepare(
      `INSERT INTO applications (id, akey, status, name, email, phone, birth_year, city, license_year, driver_card, driver_card_number, src, psycho,
         vehicle_status, plate, class, brand, model, year, experience, message, ip, created, updated)
       VALUES (?, ?, 'taslak', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, akey, a.name, a.email, a.phone, a.birth_year, a.city, a.license_year, a.driver_card, a.driver_card_number, a.src, a.psycho,
      a.vehicle_status, a.vehicle_status === 'yok' ? '' : a.plate, a.class, a.brand, a.model, a.year, a.experience, a.message,
      ipAddr, now, now).run();
    if (refCode) await env.DB.prepare('UPDATE applications SET ref_code = ? WHERE id = ?').bind(refCode, id).run();
    return jsonC({ ok: true, id, key: akey, required: APP_REQUIRED.concat(a.vehicle_status === 'yok' ? [] : ['ruhsat', 'ibb_taksi_ruhsati']), driver_card_alternative: true }, 200, origin);
  }

  if ((path === '/api/apply/doc' || path === '/api/apply/submit') && method === 'POST') {
    const app = await env.DB.prepare('SELECT * FROM applications WHERE id = ?').bind(str(body.id, 60)).first();
    if (!app || app.akey !== String(body.key || '') || app.status !== 'taslak' || Date.now() - app.created > 6 * 3600000) {
      return jsonC({ ok: false, error: 'Başvuru oturumu geçersiz. Formu yeniden gönder.' }, 403, origin);
    }
    if (path === '/api/apply/doc') {
      const kind = APP_DOC_KINDS.includes(body.kind) ? body.kind : '';
      const mime = str(body.mime, 60), data = cleanB64(body.data);
      if (!kind) return jsonC({ ok: false, error: 'Belge türü geçersiz' }, 400, origin);
      const okMime = kind === 'fotograf' ? /^image\/jpeg$/.test(mime) : /^(image\/(jpeg|png|webp)|application\/pdf)$/.test(mime);
      if (!okMime) return jsonC({ ok: false, error: kind === 'fotograf' ? 'Fotoğraf JPG olmalı' : 'Yalnızca JPG, PNG, WEBP ya da PDF' }, 400, origin);
      if (!data || data.length > (kind === 'fotograf' ? PHOTO_MAX : DOC_MAX) || !B64_RE.test(data)) {
        return jsonC({ ok: false, error: 'Dosya en fazla 1 MB olabilir' }, 400, origin);
      }
      const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM app_docs WHERE app_id = ?').bind(app.id).first();
      if (n && n.n >= 16) return jsonC({ ok: false, error: 'Çok fazla dosya' }, 400, origin);
      await env.DB.prepare('DELETE FROM app_docs WHERE app_id = ? AND kind = ?').bind(app.id, kind).run();
      await env.DB.prepare(
        'INSERT INTO app_docs (id, app_id, kind, name, mime, size, data, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(crypto.randomUUID(), app.id, kind, str(body.name, 120), mime, Math.round(data.length * 3 / 4), data, Date.now()).run();
      return jsonC({ ok: true }, 200, origin);
    }
    const have = await env.DB.prepare('SELECT kind FROM app_docs WHERE app_id = ?').bind(app.id).all();
    const kinds = (have.results || []).map(r => r.kind);
    const need = APP_REQUIRED.concat(app.vehicle_status === 'yok' ? [] : ['ruhsat', 'ibb_taksi_ruhsati']).filter(k => !kinds.includes(k));
    if (!kinds.includes('sofor_karti') && !str(app.driver_card_number, 40)) need.push('sofor_karti');
    if (need.length) return jsonC({ ok: false, error: 'Eksik zorunlu bilgi veya belge', missing: need }, 400, origin);
    await env.DB.prepare("UPDATE applications SET status = 'yeni', driver_card = ?, akey = ?, updated = ? WHERE id = ?").bind(kinds.includes('sofor_karti') || !!str(app.driver_card_number, 40) ? 1 : 0, randHex(24), Date.now(), app.id).run();
    const first = app.name.split(' ')[0];
    try {
      await sendMail(env, app.email, 'Sürücü başvurun alındı · HeroTaksi',
        'Merhaba ' + first + ',\n\nHeroTaksi sürücü başvurunu aldık. Belgelerini inceleyip en kısa sürede sana e-postayla ya da telefonla dönüş yapacağız.\n\nHeroTaksi',
        '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#0b0f14">' + MAIL_LOGO + '' +
        '<p>Merhaba ' + first.replace(/[&<>"]/g, '') + ',</p><p>HeroTaksi sürücü başvurunu aldık. Belgelerini inceleyip en kısa sürede sana e-postayla ya da telefonla dönüş yapacağız.</p></div>');
    } catch (e) { /* e-posta gitmese de başvuru alınmış sayılır */ }
    return jsonC({ ok: true }, 200, origin);
  }

  // ===================== yönetim paneli: sürücüler =====================
  if (path.startsWith('/api/admin/')) {
    const atoken = request.headers.get('x-admin-token') || '';
    // Varsayılan: buraya ulaşan her yönetim ucu tam yetkili oturum ister (giriş/şifre uçları yukarıda ayrıca ele alınır)
    if (!['/api/admin/login', '/api/admin/password'].includes(path) && !(await checkToken(env, atoken))) {
      return jsonC({ ok: false, error: 'Oturum geçersiz' }, 401, origin);
    }

    // ---- Hero Destek: talepler ve destek hattı ayarları ----
    if (path === '/api/admin/support' && method === 'GET') {
      const st = SUPPORT_STATUS.includes(url.searchParams.get('status')) ? url.searchParams.get('status') : '';
      const rows = (await env.DB.prepare(
        `SELECT t.*, r.code AS ride_code FROM support_tickets t LEFT JOIN rides r ON r.id = t.ride_id
         ${st ? 'WHERE t.status = ?' : ''} ORDER BY CASE WHEN t.status = 'kapandi' THEN 1 ELSE 0 END, t.urgent DESC, t.last_at DESC LIMIT 300`
      ).bind(...(st ? [st] : [])).all()).results || [];
      const cnt = (await env.DB.prepare("SELECT status, COUNT(*) AS n, SUM(admin_unread > 0) AS u FROM support_tickets GROUP BY status").all()).results || [];
      return jsonC({ ok: true, tickets: rows.map(t => Object.assign(t, { topic_label: supportTopic(t.role, t.topic) })), counts: cnt,
        topics: { p: SUPPORT_TOPICS.p.map(x => [x[0], x[2]]), d: SUPPORT_TOPICS.d.map(x => [x[0], x[2]]) }, line: await supportConfig(env) }, 200, origin);
    }
    if (path === '/api/admin/support/ticket' && method === 'GET') {
      const t = await env.DB.prepare('SELECT * FROM support_tickets WHERE id = ?').bind(str(url.searchParams.get('id'), 60)).first();
      if (!t) return jsonC({ ok: false, error: 'Talep bulunamadı' }, 404, origin);
      const msgs = (await env.DB.prepare('SELECT id, sender, body, created FROM support_msgs WHERE ticket_id = ? ORDER BY created ASC LIMIT 500').bind(t.id).all()).results || [];
      const ride = t.ride_id ? await env.DB.prepare('SELECT id, code, status, pickup, dest_label, fare, created FROM rides WHERE id = ?').bind(t.ride_id).first() : null;
      if (num(t.admin_unread)) await env.DB.prepare('UPDATE support_tickets SET admin_unread = 0 WHERE id = ?').bind(t.id).run();
      return jsonC({ ok: true, ticket: Object.assign(t, { topic_label: supportTopic(t.role, t.topic), admin_unread: 0 }), msgs, ride }, 200, origin);
    }
    if (path === '/api/admin/support/reply' && method === 'POST') {
      const t = await env.DB.prepare('SELECT * FROM support_tickets WHERE id = ?').bind(str(body.id, 60)).first();
      if (!t) return jsonC({ ok: false, error: 'Talep bulunamadı' }, 404, origin);
      const text = supportBody(body.body);
      if (text.length < 2) return jsonC({ ok: false, error: 'Yanıtı yaz' }, 400, origin);
      const now = Date.now(), st = body.close ? 'kapandi' : 'yanitlandi';
      await env.DB.prepare("INSERT INTO support_msgs (id, ticket_id, sender, body, created) VALUES (?, ?, 'a', ?, ?)").bind(crypto.randomUUID(), t.id, text, now).run();
      await env.DB.prepare('UPDATE support_tickets SET status = ?, user_unread = user_unread + 1, admin_unread = 0, last_body = ?, last_at = ?, updated = ? WHERE id = ?')
        .bind(st, text.slice(0, 160), now, now, t.id).run();
      // yolcuya uygulama içi bildirim (zil); sürücü uygulaması destek rozetinden görür
      if (t.role === 'p') {
        await env.DB.prepare(
          `INSERT INTO notifications (id, uid, sender, sender_id, sender_name, ride_id, reason, title, body, created)
           VALUES (?, ?, 'admin', '', 'Hero Destek', ?, 'destek', ?, ?, ?)`
        ).bind(crypto.randomUUID(), t.uid, t.ride_id || '', 'Hero Destek yanıtladı · ' + (t.code || ''), text.slice(0, 600), now).run();
      }
      return jsonC({ ok: true, status: st }, 200, origin);
    }
    if (path === '/api/admin/support/status' && method === 'POST') {
      const st = SUPPORT_STATUS.includes(body.status) ? body.status : null;
      if (!st) return jsonC({ ok: false, error: 'Durum geçersiz' }, 400, origin);
      const r = await env.DB.prepare('UPDATE support_tickets SET status = ?, updated = ? WHERE id = ?').bind(st, Date.now(), str(body.id, 60)).run();
      if (!r.meta || !r.meta.changes) return jsonC({ ok: false, error: 'Talep bulunamadı' }, 404, origin);
      return jsonC({ ok: true }, 200, origin);
    }
    if (path === '/api/admin/support/config' && method === 'POST') {
      const phone = String(body.phone || '').replace(/[^\d+ ]/g, '').trim().slice(0, 20);
      const wa = String(body.whatsapp || '').replace(/[^\d+]/g, '').slice(0, 16);
      const email = str(body.email, 120).trim();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonC({ ok: false, error: 'E-posta geçersiz' }, 400, origin);
      await env.DB.prepare(`INSERT INTO support_config (id, phone, hours, email, whatsapp, updated) VALUES (1, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET phone = excluded.phone, hours = excluded.hours, email = excluded.email, whatsapp = excluded.whatsapp, updated = excluded.updated`)
        .bind(phone, str(body.hours, 80), email, wa, Date.now()).run();
      return jsonC({ ok: true, line: await supportConfig(env) }, 200, origin);
    }



    if (path === '/api/admin/driver-shift-config' && method === 'GET') {
      return jsonC({ok:true,config:await shiftConfig(env)},200,origin);
    }
    if (path === '/api/admin/driver-shift-config' && method === 'POST') {
      const max=clampInt(body.max_minutes,60,720,600), warn=clampInt(body.warn_minutes,30,max,480), rest=clampInt(body.rest_minutes,0,1440,480), now=Date.now();
      await env.DB.prepare(`INSERT INTO settings(id,shift_max_minutes,shift_warn_minutes,shift_rest_minutes,updated)
        VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET shift_max_minutes=excluded.shift_max_minutes,
        shift_warn_minutes=excluded.shift_warn_minutes,shift_rest_minutes=excluded.shift_rest_minutes,updated=excluded.updated`)
        .bind(max,warn,rest,now).run();
      return jsonC({ok:true,config:{maxMinutes:max,warnMinutes:warn,restMinutes:rest}},200,origin);
    }
    if (path === '/api/admin/driver/identity-checks' && method === 'GET') {
      await env.DB.prepare('DELETE FROM driver_identity_checks WHERE created < ?').bind(Date.now()-7*86400000).run();
      const rows=await env.DB.prepare(`SELECT c.id,c.driver_id,c.status,c.created,c.face_dist,c.face_flag,c.auto,d.name,d.email,
        (SELECT plate FROM vehicles v WHERE v.driver_id=d.id AND v.active=1 AND v.approval_status='approved' ORDER BY v.updated DESC LIMIT 1) AS plate
        FROM driver_identity_checks c JOIN drivers d ON d.id=c.driver_id
        WHERE c.status='pending' ORDER BY c.created ASC LIMIT 100`).all();
      // Son 7 günün otomatik onayları: sürücüyü bekletmeden sonradan denetim için
      const autos=await env.DB.prepare(`SELECT c.id,c.driver_id,c.status,c.created,c.face_dist,d.name,d.email
        FROM driver_identity_checks c JOIN drivers d ON d.id=c.driver_id
        WHERE c.auto=1 ORDER BY c.created DESC LIMIT 100`).all();
      const flagText=r=>Object.assign(r,{face_flag_text:FACE_FLAG_TEXT[r.face_flag]||''});
      return jsonC({ok:true,checks:(rows.results||[]).map(flagText),auto_checks:autos.results||[],face:await faceConfig(env)},200,origin);
    }
    if (path === '/api/admin/face-config' && method === 'GET') {
      const missing=await env.DB.prepare("SELECT COUNT(*) AS n FROM drivers WHERE status!='deleted' AND photo IS NOT NULL AND photo!='' AND face_ref IS NULL").first();
      return jsonC({ok:true,config:await faceConfig(env),missing_refs:num(missing&&missing.n)},200,origin);
    }
    // --- sürücü acil durum bildirimleri ---
    if (path === '/api/admin/sos' && method === 'GET') {
      const rows=(await env.DB.prepare(`SELECT a.*, d.name AS driver_name, d.phone AS driver_phone, d.sos_name, d.sos_phone, d.last_lat, d.last_lon, d.last_at
        FROM sos_alerts a LEFT JOIN drivers d ON d.id=a.driver_id ORDER BY CASE WHEN a.status='open' THEN 0 ELSE 1 END, a.created DESC LIMIT 50`).all()).results||[];
      const out=[];
      for(const r of rows){ const v=await activeVehicle(env,r.driver_id); out.push(Object.assign({},r,{plate:v?v.plate:''})); }
      return jsonC({ok:true,open:out.filter(x=>x.status==='open').length,alerts:out},200,origin);
    }
    if (path === '/api/admin/sos/ack' && method === 'POST') {
      const r=await env.DB.prepare("UPDATE sos_alerts SET status='handled',handled_at=?,note=? WHERE id=? AND status='open'").bind(Date.now(),str(body.note,300),str(body.id,60)).run();
      return jsonC({ok:!!(r.meta&&r.meta.changes)},200,origin);
    }
    if (path === '/api/admin/face-config' && method === 'POST') {
      const thr=Number(body.threshold), rej=Number(body.reject);
      if(!(thr>=0.3&&thr<=0.6)) return jsonC({ok:false,error:'Onay eşiği 0,30 ile 0,60 arasında olmalı'},400,origin);
      if(!(rej>=thr&&rej<=0.9)) return jsonC({ok:false,error:'Eşleşmedi eşiği onay eşiğinden küçük olamaz (en çok 0,90)'},400,origin);
      await env.DB.prepare(`INSERT INTO settings(id,face_auto,face_threshold,face_reject,updated) VALUES(1,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET face_auto=excluded.face_auto,face_threshold=excluded.face_threshold,face_reject=excluded.face_reject,updated=excluded.updated`)
        .bind(body.auto===false?0:1,thr,rej,Date.now()).run();
      return jsonC({ok:true,config:await faceConfig(env)},200,origin);
    }
    // Yüz referansı yalnızca yönetim panelinde, sürücünün kayıtlı profil fotoğrafından üretilir
    if (path === '/api/admin/driver/face-missing' && method === 'GET') {
      const rows=await env.DB.prepare(`SELECT id,name,photo,photo_at FROM drivers
        WHERE status!='deleted' AND photo IS NOT NULL AND photo!='' AND face_ref IS NULL ORDER BY created DESC LIMIT 10`).all();
      return jsonC({ok:true,drivers:(rows.results||[]).map(r=>({id:r.id,name:r.name,photo_at:r.photo_at,photo:'data:image/jpeg;base64,'+r.photo}))},200,origin);
    }
    if (path === '/api/admin/driver/face-ref' && method === 'POST') {
      const id=str(body.id,60), now=Date.now();
      if(body.none===true){
        // Fotoğrafta yüz bulunamadı: referans boş kalır, sürücü elle onaya devam eder
        await env.DB.prepare("UPDATE drivers SET face_ref='', face_ref_at=? WHERE id=? AND photo_at IS ?").bind(now,id,body.photo_at==null?null:num(body.photo_at)).run();
        return jsonC({ok:true,none:true},200,origin);
      }
      const desc=parseFaceDesc(body.descriptor);
      if(!desc) return jsonC({ok:false,error:'Yüz referansı geçersiz'},400,origin);
      // Referans hangi fotoğraftan üretildiyse ona bağlanır; bu arada fotoğraf değiştiyse kaydedilmez
      const r=await env.DB.prepare('UPDATE drivers SET face_ref=?, face_ref_at=? WHERE id=? AND photo IS NOT NULL AND photo_at IS ?')
        .bind(JSON.stringify(desc),now,id,body.photo_at==null?null:num(body.photo_at)).run();
      if(!r.meta||!r.meta.changes) return jsonC({ok:false,error:'Sürücü bulunamadı ya da fotoğrafı değişti; yeniden dene'},409,origin);
      return jsonC({ok:true},200,origin);
    }
    // Otomatik onayı sonradan geri al: kontrol iptal edilir, bu onayla açılmış vardiya kapanır
    if (path === '/api/admin/driver/identity-revoke' && method === 'POST') {
      const id=str(body.id,60), now=Date.now();
      const c=await env.DB.prepare('SELECT id,driver_id,auto FROM driver_identity_checks WHERE id=?').bind(id).first();
      if(!c||!c.auto) return jsonC({ok:false,error:'Otomatik onaylı kontrol bulunamadı'},404,origin);
      await env.DB.prepare("UPDATE driver_identity_checks SET status='revoked',reviewed_at=?,reviewed_by='admin',review_note=? WHERE id=?")
        .bind(now,str(body.note,500)||'Otomatik onay yönetici tarafından geri alındı',id).run();
      const sh=await env.DB.prepare("UPDATE driver_shifts SET status='ended',ended_at=?,end_reason='identity_revoked',updated=? WHERE identity_check_id=? AND status='active'")
        .bind(now,now,id).run();
      return jsonC({ok:true,shift_ended:!!(sh.meta&&sh.meta.changes)},200,origin);
    }
    if (path === '/api/admin/driver/identity-check' && method === 'GET') {
      const id=str(url.searchParams.get('id'),60);
      const c=await env.DB.prepare('SELECT * FROM driver_identity_checks WHERE id=?').bind(id).first();
      if(!c) return jsonC({ok:false,error:'Kimlik kontrolü bulunamadı'},404,origin);
      const d=await env.DB.prepare('SELECT id,name,email,photo FROM drivers WHERE id=?').bind(c.driver_id).first();
      try {
        const selfie=await decryptSelfie(env,c.image_enc,c.image_iv);
        return jsonC({ok:true,check:{id:c.id,status:c.status,created:c.created,reviewed_at:c.reviewed_at,review_note:c.review_note,
            auto:!!c.auto,reviewed_by:c.reviewed_by||'',motion_speed:c.motion_speed,motion_m:c.motion_m,face_dist:c.face_dist,face_live:!!c.face_live,face_flag:c.face_flag||'',face_flag_text:FACE_FLAG_TEXT[c.face_flag]||''},
          driver:d?{id:d.id,name:d.name,email:d.email,photo:d.photo?'data:image/jpeg;base64,'+d.photo:''}:null,
          selfie:'data:image/jpeg;base64,'+selfie},200,origin);
      } catch(e) { return jsonC({ok:false,error:'Selfie şifreli kaydı açılamadı; anahtar kontrol edilmeli.'},503,origin); }
    }
    if (path === '/api/admin/driver/identity-review' && method === 'POST') {
      const id=str(body.id,60), status=body.status==='approved'?'approved':(body.status==='rejected'?'rejected':'');
      if(!id||!status) return jsonC({ok:false,error:'Onay veya ret durumu gerekli'},400,origin);
      const now=Date.now();
      const res=await env.DB.prepare("UPDATE driver_identity_checks SET status=?,reviewed_at=?,reviewed_by='admin',review_note=? WHERE id=? AND status='pending'")
        .bind(status,now,str(body.note,500),id).run();
      if(!res.meta||!res.meta.changes) return jsonC({ok:false,error:'Bekleyen kimlik kontrolü bulunamadı'},409,origin);
      return jsonC({ok:true,status},200,origin);
    }
    if (path === '/api/admin/driver-shifts' && method === 'GET') {
      const rows=await env.DB.prepare(`SELECT s.*,d.name,d.email FROM driver_shifts s JOIN drivers d ON d.id=s.driver_id
        WHERE s.started_at>=? ORDER BY s.started_at DESC LIMIT 300`).bind(Date.now()-14*86400000).all();
      return jsonC({ok:true,shifts:rows.results||[],config:await shiftConfig(env)},200,origin);
    }

    if (path === '/api/admin/drivers' && method === 'GET') {
      const rows = await env.DB.prepare(
        `SELECT d.id, d.name, d.email, d.phone, d.status, d.created, d.last_at,
           (SELECT plate FROM vehicles v WHERE v.driver_id = d.id AND v.active = 1 AND v.approval_status = 'approved' ORDER BY v.updated DESC LIMIT 1) AS plate,
           (SELECT COUNT(*) FROM rides r WHERE r.driver_id = d.id AND r.status = 'done') AS trips,
           (SELECT COALESCE(SUM(fare + tip), 0) FROM rides r WHERE r.driver_id = d.id AND r.status = 'done') AS earnings,
           (SELECT COALESCE(AVG(CASE WHEN stars > 0 THEN stars END), 0) FROM rides r WHERE r.driver_id = d.id AND r.status = 'done') AS rating,
           (SELECT COUNT(*) FROM lost_items l WHERE l.driver_id = d.id AND l.status IN ('yeni', 'iletildi')) AS lost_open,
           (SELECT COUNT(*) FROM documents x WHERE x.driver_id = d.id) AS docs,
           (SELECT COUNT(*) FROM rides r WHERE r.driver_id = d.id AND r.status = 'done' AND r.updated >= ?) AS lv_trips,
           (SELECT COALESCE(AVG(CASE WHEN stars > 0 THEN stars END), 0) FROM rides r WHERE r.driver_id = d.id AND r.status = 'done' AND r.updated >= ?) AS lv_rating,
           (SELECT COUNT(*) FROM rides r WHERE r.driver_id = d.id AND r.status = 'done' AND r.stars > 0 AND r.updated >= ?) AS lv_rated
         FROM drivers d WHERE d.status != 'deleted' ORDER BY d.created DESC`
      ).bind(Date.now() - LEVEL_DAYS * 86400000, Date.now() - LEVEL_DAYS * 86400000, Date.now() - LEVEL_DAYS * 86400000).all();
      const drivers = (rows.results || []).map(d => {
        const lv = levelOf(num(d.lv_trips), num(d.lv_rating), num(d.lv_rated));
        const { lv_trips, lv_rating, lv_rated, ...rest } = d;
        return Object.assign(rest, { level: lv.name, level_icon: lv.icon, level_key: lv.key });
      });
      return jsonC({ ok: true, drivers, levels: LEVELS }, 200, origin);
    }

    if (path === '/api/admin/drivers' && method === 'POST') {
      const name = str(body.name, 60), email = normEmail(body.email), phone = str(body.phone, 20);
      const pw = String(body.password || '');
      if (name.length < 2) return jsonC({ ok: false, error: 'Ad soyad gerekli' }, 400, origin);
      if (!validEmail(email)) return jsonC({ ok: false, error: 'Geçerli bir e-posta yaz' }, 400, origin);
      if (pw.length < 8) return jsonC({ ok: false, error: 'Şifre en az 8 karakter olmalı' }, 400, origin);
      const exists = await env.DB.prepare('SELECT id FROM drivers WHERE email = ?').bind(email).first();
      if (exists) return jsonC({ ok: false, error: 'Bu e-postayla kayıtlı bir sürücü var' }, 409, origin);
      const id = crypto.randomUUID(), now = Date.now();
      await env.DB.prepare(
        `INSERT INTO drivers (id, name, email, phone, pw, status, free_rides, created, updated) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`
      ).bind(id, name, email, phone, await hashPassword(pw), FREE_RIDES, now, now).run();
      return jsonC({ ok: true, id }, 200, origin);
    }

    if (path === '/api/admin/driver' && method === 'GET') {
      const id = str(url.searchParams.get('id'), 60);
      const d = await env.DB.prepare('SELECT * FROM drivers WHERE id = ?').bind(id).first();
      if (!d) return jsonC({ ok: false, error: 'Sürücü bulunamadı' }, 404, origin);
      const vehicles = await env.DB.prepare('SELECT * FROM vehicles WHERE driver_id = ? ORDER BY created ASC').bind(id).all();
      const docs = await env.DB.prepare(
        'SELECT id, vehicle_id, kind, name, mime, size, expires, created FROM documents WHERE driver_id = ? ORDER BY created DESC'
      ).bind(id).all();
      const trips = await env.DB.prepare(
        `SELECT id, code, status, pickup, dest_label, vehicle, fare, tip, stars, dist, dur, payment, paid,
                driver_plate, client, created, updated, trip_km, trip_wait, trip_gps, trip_gap, meter_max, early,
                board_lat, board_lon, board_at, drop_lat, drop_lon, drop_at, discount, charged, pay_status, pay_id, pay_ref, pay_provider
         FROM rides WHERE driver_id = ? ORDER BY created DESC LIMIT 200`
      ).bind(id).all();
      const lost = await env.DB.prepare(
        `SELECT l.*, r.code AS ride_code, r.dest_label, r.created AS ride_created
         FROM lost_items l LEFT JOIN rides r ON r.id = l.ride_id WHERE l.driver_id = ? ORDER BY l.created DESC`
      ).bind(id).all();
      const settle = await env.DB.prepare('SELECT * FROM settlements WHERE driver_id = ? ORDER BY created DESC LIMIT 100').bind(id).all();
      const pays = await env.DB.prepare(
        "SELECT id, no, period_start, period_end, due_date, trips, card, commission, stopaj, net, status, paid_at FROM payouts WHERE driver_id = ? AND status != 'iptal' ORDER BY period_start DESC, seq DESC LIMIT 50"
      ).bind(id).all();
      return jsonC({
        ok: true, driver: publicDriver(d), vehicles: vehicles.results || [], documents: docs.results || [],
        settlements: settle.results || [], payouts: pays.results || [],
        trips: trips.results || [], lost: lost.results || [], summary: await driverSummary(env, d)
      }, 200, origin);
    }

    // --- e-posta gönderimi (SMTP · örn. Natro Kurumsal E-posta); şifre panele asla geri gönderilmez ---
    if (path === '/api/admin/mail' && method === 'GET') {
      const row = await env.DB.prepare('SELECT host, port, user, from_name, from_addr, updated FROM mail_config WHERE id = 1').first();
      const c = await mailCfg(env);
      return jsonC({ ok: true, smtp: row ? { host: row.host, port: row.port, user: row.user, from_name: row.from_name, from_addr: row.from_addr, updated: row.updated } : null,
        ready: !!c, resend: !!env.RESEND_API_KEY, mailReady: mailReady(env) }, 200, origin);
    }
    if (path === '/api/admin/mail' && method === 'POST') {
      if (body.clear) {
        await env.DB.prepare('DELETE FROM mail_config WHERE id = 1').run();
        mailCache = { v: null, at: 0 };
        return jsonC({ ok: true }, 200, origin);
      }
      const cur = await env.DB.prepare('SELECT * FROM mail_config WHERE id = 1').first() || {};
      const host = str(body.host, 120).toLowerCase(), port = clampInt(body.port, 1, 65535, 465), user = str(body.user, 120).toLowerCase();
      const pass = body.pass ? String(body.pass).slice(0, 200) : (cur.user === user && cur.host === host ? cur.pass : '');
      const fromAddr = normEmail(body.from_addr || user), fromName = str(body.from_name, 60) || 'HeroTaksi';
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return jsonC({ ok: false, error: 'Geçerli bir SMTP sunucu adresi yaz (örn. mail.kurumsaleposta.com)' }, 400, origin);
      if (port === 25) return jsonC({ ok: false, error: '25 numaralı port kullanılamaz; 465 (SSL) ya da 587 (STARTTLS) seç' }, 400, origin);
      if (!validEmail(user)) return jsonC({ ok: false, error: 'Kullanıcı adı posta kutusunun tam adresi olmalı (örn. noreply@herotaksi.com.tr)' }, 400, origin);
      if (!pass) return jsonC({ ok: false, error: 'Posta kutusunun şifresini yaz' }, 400, origin);
      if (!validEmail(fromAddr)) return jsonC({ ok: false, error: 'Gönderen adresi geçersiz' }, 400, origin);
      const adm = await env.DB.prepare('SELECT email FROM admin WHERE id = 1').first().catch(() => null);
      const to = normEmail(body.test_to) || (adm && adm.email) || normEmail(env.ADMIN_EMAIL);
      if (!validEmail(to)) return jsonC({ ok: false, error: 'Deneme e-postasının gideceği adresi yaz' }, 400, origin);
      const c = { host, port, user, pass, from: fromAddr, from_name: fromName };
      try {
        await smtpSend(env, c, { to, subject: 'HeroTaksi · e-posta gönderimi deneme',
          text: 'Bu e-posta HeroTaksi yönetim panelinden SMTP ayarlarını denemek için gönderildi. Ulaştıysa şifre yenileme ve bildirim e-postaları bu posta kutusundan gidecek.',
          html: '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#0b0f14">' + MAIL_LOGO + '<p>Bu e-posta HeroTaksi yönetim panelinden <b>SMTP ayarlarını denemek</b> için gönderildi.</p><p>Ulaştıysa şifre yenileme ve bildirim e-postaları <b>' + fromAddr + '</b> adresinden gidecek.</p></div>' });
      } catch (e) {
        return jsonC({ ok: false, error: 'Deneme e-postası gönderilemedi: ' + String((e && e.message) || e).slice(0, 200) + '. Ayarlar kaydedilmedi.' }, 400, origin);
      }
      await env.DB.prepare(
        `INSERT INTO mail_config (id, host, port, user, pass, from_name, from_addr, updated) VALUES (1, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET host = excluded.host, port = excluded.port, user = excluded.user, pass = excluded.pass,
           from_name = excluded.from_name, from_addr = excluded.from_addr, updated = excluded.updated`
      ).bind(host, port, user, pass, fromName, fromAddr, Date.now()).run();
      mailCache = { v: null, at: 0 };
      return jsonC({ ok: true, sentTo: to }, 200, origin);
    }

    // --- ödeme sağlayıcısı ayarları (iyzico anahtarları panelden; gizli anahtar asla geri gönderilmez) ---
    if (path === '/api/admin/payment' && method === 'GET') {
      const c = await payCfg(env);
      const k = c.iyzico.key;
      return jsonC({ ok: true, provider: c.provider, want: c.want || '',
        iyzico: { ready: c.iyzico.ready, live: c.iyzico.live, fromDb: c.iyzico.fromDb, fromEnv: c.iyzico.fromEnv,
          keyHint: k ? k.slice(0, 8) + '…' + k.slice(-4) : '' },
        sipay: c.sipay, callbackUrl: appUrl(env) + '/api/pay/iyzico/callback' }, 200, origin);
    }
    if (path === '/api/admin/payment' && method === 'POST') {
      const prov = ['iyzico', 'sipay', 'kapali', ''].includes(body.provider) ? body.provider : null;
      if (prov === null) return jsonC({ ok: false, error: 'Geçersiz sağlayıcı' }, 400, origin);
      const cur = await env.DB.prepare('SELECT * FROM pay_config WHERE id = 1').first() || {};
      let key = cur.iyzico_key || '', secret = cur.iyzico_secret || '';
      const nk = str(body.iyzico_key, 200).trim(), ns = str(body.iyzico_secret, 200).trim();
      if (body.clear_iyzico) { key = ''; secret = ''; }
      if (nk || ns) {
        if (!nk || !ns) return jsonC({ ok: false, error: 'API anahtarı ile gizli anahtarı birlikte gir' }, 400, origin);
        if (!/^[\x21-\x7e]{10,200}$/.test(nk) || !/^[\x21-\x7e]{10,200}$/.test(ns)) return jsonC({ ok: false, error: 'Anahtarlar boşluk içermemeli ve en az 10 karakter olmalı' }, 400, origin);
        key = nk; secret = ns;
      }
      const live = body.iyzico_live == null ? (cur.iyzico_live ? 1 : 0) : (body.iyzico_live ? 1 : 0);
      // yeni anahtar girildiyse kaydetmeden önce iyzico'da denenir
      if (nk && ns) {
        const t = await iyzicoTest(env, { key, secret, base: live ? IYZICO_LIVE : IYZICO_SANDBOX });
        if (!t.ok) return jsonC({ ok: false, error: 'iyzico anahtarları doğrulanamadı: ' + t.error + ' (test/canlı seçimini kontrol et)' }, 400, origin);
      }
      await env.DB.prepare(
        `INSERT INTO pay_config (id, provider, iyzico_key, iyzico_secret, iyzico_live, updated) VALUES (1, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, iyzico_key = excluded.iyzico_key,
           iyzico_secret = excluded.iyzico_secret, iyzico_live = excluded.iyzico_live, updated = excluded.updated`
      ).bind(prov, key, secret, live, Date.now()).run();
      payCache = { v: null, at: 0 };
      const c = await payCfg(env);
      if (prov && prov !== 'kapali' && c.provider !== prov) {
        return jsonC({ ok: true, provider: c.provider, warning: (prov === 'iyzico' ? 'iyzico' : 'Sipay') + ' anahtarları eksik; kart ödemesi ' + (c.provider ? c.provider + ' ile' : 'kapalı') + ' sürüyor.' }, 200, origin);
      }
      return jsonC({ ok: true, provider: c.provider }, 200, origin);
    }
    if (path === '/api/admin/payment/test' && method === 'POST') {
      const c = await payCfg(env);
      if (!c.iyzico.ready) return jsonC({ ok: false, error: 'Kayıtlı iyzico anahtarı yok' }, 400, origin);
      const t = await iyzicoTest(env, c.iyzico);
      return jsonC(t.ok ? { ok: true, live: c.iyzico.live } : { ok: false, error: t.error }, t.ok ? 200 : 502, origin);
    }

    // --- hesaplaşma: sürücüye yapılan ödeme (out) ya da sürücüden alınan komisyon (in) ---
    if (path === '/api/admin/settlement' && method === 'POST') {
      const d = await env.DB.prepare('SELECT id FROM drivers WHERE id = ?').bind(str(body.driver_id, 60)).first();
      if (!d) return jsonC({ ok: false, error: 'Sürücü bulunamadı' }, 404, origin);
      const dir = body.dir === 'in' ? 'in' : body.dir === 'out' ? 'out' : '';
      const amount = Math.round(Number(body.amount) * 100) / 100;
      if (!dir) return jsonC({ ok: false, error: 'Yön seç: sürücüye ödendi ya da sürücüden alındı' }, 400, origin);
      if (!(amount > 0 && amount <= 1000000)) return jsonC({ ok: false, error: 'Geçerli bir tutar yaz' }, 400, origin);
      const id = crypto.randomUUID();
      await env.DB.prepare('INSERT INTO settlements (id, driver_id, dir, amount, method, note, created) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(id, d.id, dir, amount, str(body.method, 20), str(body.note, 200), Date.now()).run();
      return jsonC({ ok: true, id }, 200, origin);
    }
    if (path === '/api/admin/settlement/delete' && method === 'POST') {
      const row = await env.DB.prepare('SELECT payout_id FROM settlements WHERE id = ?').bind(str(body.id, 60)).first();
      if (row && row.payout_id) return jsonC({ ok: false, error: 'Bu kayıt bir hakedişe bağlı; Sürücü ödemeleri bölümünden hakedişi iptal et' }, 409, origin);
      await env.DB.prepare('DELETE FROM settlements WHERE id = ?').bind(str(body.id, 60)).run();
      return jsonC({ ok: true }, 200, origin);
    }
    // ===================== iptal ücreti ayarı ve yolcu cari hesabı =====================
    if (path === '/api/admin/fees' && method === 'GET') {
      const sum = await env.DB.prepare(
        `SELECT COALESCE(SUM(CASE WHEN status = 'acik' THEN amount END), 0) AS open, COUNT(CASE WHEN status = 'acik' THEN 1 END) AS openN,
                COALESCE(SUM(CASE WHEN status = 'odendi' THEN amount END), 0) AS paid
         FROM pax_charges`
      ).first();
      return jsonC({ ok: true, config: await feeCfg(env), summary: sum }, 200, origin);
    }
    if (path === '/api/admin/fees' && method === 'POST') {
      const c = await feeCfg(env);
      const n = (v, lo, hi, def) => { const x = Number(v); return v == null || v === '' || !Number.isFinite(x) ? def : Math.min(hi, Math.max(lo, x)); };
      const next = {
        cancel_fee: n(body.cancel_fee, 0, 5000, c.cancel_fee), wait_min: Math.round(n(body.wait_min, 0, 60, c.wait_min)),
        max_dist: Math.round(n(body.max_dist, 50, 5000, c.max_dist)), driver_share: n(body.driver_share, 0, 100, c.driver_share),
        enabled: body.enabled == null ? c.enabled : !!body.enabled,
        pax_enabled: body.pax_enabled == null ? c.pax_enabled : !!body.pax_enabled,
        pax_progress: Math.round(n(body.pax_progress, 10, 100, c.pax_progress)),
        res_enabled: body.res_enabled == null ? c.res_enabled : !!body.res_enabled,
        res_fee: n(body.res_fee, 0, 2000, c.res_fee), res_cancel_fee: n(body.res_cancel_fee, 0, 5000, c.res_cancel_fee),
        res_free_min: Math.round(n(body.res_free_min, 0, 1440, c.res_free_min))
      };
      await env.DB.prepare(
        `INSERT INTO fee_config (id, cancel_fee, wait_min, max_dist, driver_share, enabled, pax_enabled, pax_progress, updated) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET cancel_fee = excluded.cancel_fee, wait_min = excluded.wait_min, max_dist = excluded.max_dist,
           driver_share = excluded.driver_share, enabled = excluded.enabled, pax_enabled = excluded.pax_enabled,
           pax_progress = excluded.pax_progress, updated = excluded.updated`
      ).bind(next.cancel_fee, next.wait_min, next.max_dist, next.driver_share, next.enabled ? 1 : 0, next.pax_enabled ? 1 : 0, next.pax_progress, Date.now()).run();
      await env.DB.prepare('UPDATE fee_config SET res_enabled = ?, res_fee = ?, res_cancel_fee = ?, res_free_min = ? WHERE id = 1')
        .bind(next.res_enabled ? 1 : 0, next.res_fee, next.res_cancel_fee, next.res_free_min).run();
      return jsonC({ ok: true, config: next }, 200, origin);
    }
    // borç kalemi: sil (vazgeç) · elden tahsil edildi · kayıtlı karttan tekrar dene
    if (path === '/api/admin/charge' && method === 'POST') {
      const ch = await env.DB.prepare('SELECT * FROM pax_charges WHERE id = ?').bind(str(body.id, 60)).first();
      if (!ch) return jsonC({ ok: false, error: 'Kayıt bulunamadı' }, 404, origin);
      if (ch.status !== 'acik') return jsonC({ ok: false, error: 'Yalnız açık borç değiştirilebilir' }, 409, origin);
      const note = str(body.note, 200);
      if (body.action === 'sil') {
        if (note.length < 3) return jsonC({ ok: false, error: 'Gerekçe yaz' }, 400, origin);
        await env.DB.prepare("UPDATE pax_charges SET status = 'silindi', note = ?, updated = ? WHERE id = ?").bind(note, Date.now(), ch.id).run();
        return jsonC({ ok: true }, 200, origin);
      }
      if (body.action === 'nakit') {
        await settleCharges(env, [ch.id], 'yonetici_nakit', { note: note || 'Yönetici elden tahsil etti' });
        return jsonC({ ok: true }, 200, origin);
      }
      if (body.action === 'kart') {
        const pax = await env.DB.prepare('SELECT * FROM passengers WHERE id = ?').bind(ch.passenger_id).first();
        if (!savedCard(pax)) return jsonC({ ok: false, error: 'Yolcunun kayıtlı kartı yok' }, 409, origin);
        const c = await chargeSavedCard(env, pax, ch, '', '');
        if (!c.ok) {
          await env.DB.prepare('UPDATE pax_charges SET error = ?, updated = ? WHERE id = ?').bind(c.error, Date.now(), ch.id).run();
          return jsonC({ ok: false, error: 'Karttan çekilemedi: ' + c.error }, 402, origin);
        }
        await settleCharges(env, [ch.id], 'kart_oto', { provider: 'iyzico', pay_id: c.pay_id });
        return jsonC({ ok: true }, 200, origin);
      }
      return jsonC({ ok: false, error: 'Geçersiz işlem' }, 400, origin);
    }

    // ===================== sürücü hakedişleri =====================
    if (path === '/api/admin/payouts/config' && method === 'GET') {
      const { holidays, ...cfgOut } = await payoutCfg(env);
      return jsonC({ ok: true, config: cfgOut }, 200, origin);
    }
    // resmî tatiller: sabit millî bayramlar + dinî bayramlar + elle eklenenler
    if (path === '/api/admin/payouts/holidays' && method === 'GET') {
      const y0 = new Date(Date.now() + IST).getUTCFullYear();
      const years = [y0, y0 + 1];
      const map = await holidayMap(env);
      const list = [];
      for (const y of years) for (const [md, name] of FIXED_HOLIDAYS) list.push({ day: y + '-' + md, name, kind: 'sabit' });
      for (const h of map.values()) if (years.includes(Number(h.day.slice(0, 4))) || h.day >= y0 + '-01-01') list.push(h);
      list.sort((a, b) => a.day < b.day ? -1 : 1);
      const missing = years.filter(y => ![...map.values()].some(h => h.kind === 'dini' && h.day.startsWith(y + '-')));
      return jsonC({ ok: true, holidays: list, missing_religious: missing }, 200, origin);
    }
    if ((path === '/api/admin/payouts/holidays/add' || path === '/api/admin/payouts/holidays/delete') && method === 'POST') {
      const day = String(body.day || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(Date.parse(day + 'T00:00:00Z')) || new Date(day + 'T00:00:00Z').toISOString().slice(0, 10) !== day) {
        return jsonC({ ok: false, error: 'Tarih YYYY-AA-GG biçiminde olmalı' }, 400, origin);
      }
      if (FIXED_HOLIDAYS.some(x => x[0] === day.slice(5))) return jsonC({ ok: false, error: 'Millî bayramlar sabittir, değiştirilemez' }, 400, origin);
      if (path.endsWith('/add')) {
        const name = str(body.name, 80);
        if (!name) return jsonC({ ok: false, error: 'Tatilin adını yaz' }, 400, origin);
        const kind = body.kind === 'dini' ? 'dini' : 'elle';
        await env.DB.prepare('INSERT INTO payout_holidays (day, name, kind, created) VALUES (?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET name = excluded.name, kind = excluded.kind')
          .bind(day, name, kind, Date.now()).run();
      } else {
        await env.DB.prepare('DELETE FROM payout_holidays WHERE day = ?').bind(day).run();
      }
      // henüz ödenmemiş hakedişlerin ödeme günü yeni takvime göre yeniden hesaplanır
      const cfgH = await payoutCfg(env);
      const open = (await env.DB.prepare("SELECT id, period, period_start, period_end, due_date FROM payouts WHERE status IN ('taslak', 'onaylandi')").all()).results || [];
      let moved = 0;
      for (const o of open) {
        const due = dueDateOf({ ...cfgH, period: o.period || cfgH.period }, { start: o.period_start, end: o.period_end });
        if (due !== o.due_date) { await env.DB.prepare('UPDATE payouts SET due_date = ? WHERE id = ?').bind(due, o.id).run(); moved++; }
      }
      return jsonC({ ok: true, moved }, 200, origin);
    }
    if (path === '/api/admin/payouts/config' && method === 'POST') {
      const cur = await payoutCfg(env);
      const n = (v, lo, hi, def) => { const x = Number(v); return v == null || v === '' || !Number.isFinite(x) ? def : Math.min(hi, Math.max(lo, x)); };
      const c = {
        period: PAYOUT_PERIODS.includes(body.period) ? body.period : cur.period,
        pay_weekday: body.pay_weekday != null ? clampInt(body.pay_weekday, 0, 6, cur.pay_weekday) : cur.pay_weekday,
        pay_day: body.pay_day != null ? clampInt(body.pay_day, 1, 28, cur.pay_day) : cur.pay_day,
        min_payout: n(body.min_payout, 0, 100000, cur.min_payout),
        stopaj_rate: n(body.stopaj_rate, 0, 50, cur.stopaj_rate),
        fare_kdv: n(body.fare_kdv, 0, 50, cur.fare_kdv),
        comm_kdv: n(body.comm_kdv, 0, 50, cur.comm_kdv),
        comm_kdv_mode: body.comm_kdv_mode === 'haric' ? 'haric' : body.comm_kdv_mode === 'dahil' ? 'dahil' : cur.comm_kdv_mode,
        notify_mail: body.notify_mail != null ? (body.notify_mail ? 1 : 0) : cur.notify_mail,
        notify_sms: body.notify_sms != null ? (body.notify_sms ? 1 : 0) : cur.notify_sms
      };
      await env.DB.prepare(
        `INSERT INTO payout_config (id, period, pay_weekday, pay_day, min_payout, stopaj_rate, fare_kdv, comm_kdv, comm_kdv_mode, notify_mail, notify_sms, updated)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET period = excluded.period, pay_weekday = excluded.pay_weekday, pay_day = excluded.pay_day,
           min_payout = excluded.min_payout, stopaj_rate = excluded.stopaj_rate, fare_kdv = excluded.fare_kdv, comm_kdv = excluded.comm_kdv,
           comm_kdv_mode = excluded.comm_kdv_mode, notify_mail = excluded.notify_mail, notify_sms = excluded.notify_sms, updated = excluded.updated`
      ).bind(c.period, c.pay_weekday, c.pay_day, c.min_payout, c.stopaj_rate, c.fare_kdv, c.comm_kdv, c.comm_kdv_mode, c.notify_mail, c.notify_sms, Date.now()).run();
      return jsonC({ ok: true, config: c }, 200, origin);
    }
    // liste + özet + seçilebilir dönemler
    if (path === '/api/admin/payouts' && method === 'GET') {
      const cfg = await payoutCfg(env);
      const st = url.searchParams.get('status') || '';
      const drv = str(url.searchParams.get('driver'), 60);
      const ps = num(url.searchParams.get('period_start'), 0);
      let sql = 'SELECT * FROM payouts WHERE 1 = 1', args = [];
      if (PAYOUT_STATUS.includes(st)) { sql += ' AND status = ?'; args.push(st); }
      else if (st !== 'hepsi') sql += " AND status != 'iptal'";
      if (drv) { sql += ' AND driver_id = ?'; args.push(drv); }
      if (ps) { sql += ' AND period_start = ?'; args.push(ps); }
      const rows = await env.DB.prepare(sql + ' ORDER BY period_start DESC, seq DESC LIMIT 500').bind(...args).all();
      const now = Date.now(), cur = periodOf(cfg, now);
      const periods = [];
      for (let p = cur, i = 0; i < (cfg.period === 'gunluk' ? 15 : 12); i++, p = prevPeriod(cfg, p)) {
        periods.push({ start: p.start, end: p.end, label: periodLabel(p), due: dueDateOf(cfg, p), due_note: dueNote(cfg, p), open: p.end > now });
      }
      const monthStart = Date.UTC(new Date(now + IST).getUTCFullYear(), new Date(now + IST).getUTCMonth(), 1) - IST;
      const k = await env.DB.prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'onaylandi' THEN net END), 0) AS toPay,
           COUNT(CASE WHEN status = 'onaylandi' THEN 1 END) AS toPayN,
           COUNT(CASE WHEN status = 'taslak' THEN 1 END) AS drafts,
           COUNT(CASE WHEN status = 'onaylandi' AND due_date < ? THEN 1 END) AS overdue,
           COALESCE(SUM(CASE WHEN status = 'odendi' AND pay_method = 'cuzdan' AND paid_at >= ? THEN net END), 0) AS paidMonth,
           COALESCE(SUM(CASE WHEN status IN ('onaylandi','odendi','devredildi','tahsil_edildi') AND COALESCE(paid_at, approved_at) >= ? THEN stopaj END), 0) AS stopajMonth
         FROM payouts`
      ).bind(now - DAY, monthStart, monthStart).first();
      const { holidays: _h, ...cfgOut } = cfg;
      return jsonC({ ok: true, config: cfgOut, periods, current: { start: cur.start, end: cur.end, label: periodLabel(cur), due: dueDateOf(cfg, cur) },
        payouts: rows.results || [], kpi: k }, 200, origin);
    }
    if (path === '/api/admin/payout' && method === 'GET') {
      const p = await env.DB.prepare('SELECT * FROM payouts WHERE id = ?').bind(str(url.searchParams.get('id'), 60)).first();
      if (!p) return jsonC({ ok: false, error: 'Hakediş bulunamadı' }, 404, origin);
      const d = await env.DB.prepare('SELECT * FROM drivers WHERE id = ?').bind(p.driver_id).first() || { id: p.driver_id, free_rides: FREE_RIDES };
      const rides = await payoutRides(env, p.driver_id, 0, p.id);
      const c = await calcPayout(env, d, await payoutCfg(env), rides, 0, 0, await payoutFees(env, p.driver_id, 0, p.id));
      const carried = await env.DB.prepare('SELECT id, no, net, period_start, period_end FROM payouts WHERE carried_to = ?').bind(p.id).all();
      const to = p.carried_to ? await env.DB.prepare('SELECT id, no FROM payouts WHERE id = ?').bind(p.carried_to).first() : null;
      const refLines = (await env.DB.prepare("SELECT id, amount, note, created AS ts FROM settlements WHERE payout_id = ? AND dir = 'ref' ORDER BY created").bind(p.id).all()).results || [];
      return jsonC({ ok: true, payout: p, lines: c.lines, feeLines: c.feeLines, heldLines: c.heldLines, refLines, carried: carried.results || [], carriedTo: to,
        driver: { id: d.id, name: d.name, email: d.email || '', phone: d.phone || '' } }, 200, origin);
    }
    // dönem için taslak hakedişler (tüm sürücüler ya da tek sürücü)
    if (path === '/api/admin/payouts/generate' && method === 'POST') {
      const cfg = await payoutCfg(env), now = Date.now();
      const period = body.period_start ? periodOf(cfg, num(body.period_start)) : prevPeriod(cfg, periodOf(cfg, now));
      const early = !!body.early;
      if (period.end > now && !early) {
        return jsonC({ ok: false, error: 'Bu dönem henüz bitmedi (' + periodLabel(period) + '). Bitmeden kesmek için "dönem bitmeden kes" seçeneğini işaretle.' }, 400, origin);
      }
      let drivers;
      if (body.driver_id) {
        const d = await env.DB.prepare('SELECT * FROM drivers WHERE id = ?').bind(str(body.driver_id, 60)).first();
        if (!d) return jsonC({ ok: false, error: 'Sürücü bulunamadı' }, 404, origin);
        drivers = [d];
      } else {
        drivers = (await env.DB.prepare('SELECT * FROM drivers ORDER BY name ASC').all()).results || [];
      }
      const created = [], skipped = [];
      for (const d of drivers) {
        const draft = await env.DB.prepare("SELECT no FROM payouts WHERE driver_id = ? AND status = 'taslak'").bind(d.id).first();
        if (draft) { skipped.push({ driver: d.name, reason: 'Onaylanmamış taslak var (' + draft.no + ')' }); continue; }
        const id = await buildPayout(env, d, cfg, period, { cutoff: early ? now : period.end });
        if (id) created.push(id);
      }
      return jsonC({ ok: true, period: { start: period.start, end: period.end, label: periodLabel(period) }, created: created.length, ids: created, skipped }, 200, origin);
    }
    const payoutById = async id => env.DB.prepare('SELECT * FROM payouts WHERE id = ?').bind(str(id, 60)).first();
    // taslağı yeniden hesapla (sürücü bilgisi, vergi ayarı ya da yeni ödenen kart yolculuğu sonrası) · düzeltme tutarı
    if ((path === '/api/admin/payout/recalc' || path === '/api/admin/payout/adjust') && method === 'POST') {
      const p = await payoutById(body.id);
      if (!p) return jsonC({ ok: false, error: 'Hakediş bulunamadı' }, 404, origin);
      if (p.status !== 'taslak') return jsonC({ ok: false, error: 'Yalnız taslak hakediş değiştirilebilir. Önce iptal edip yeniden oluştur.' }, 409, origin);
      const d = await env.DB.prepare('SELECT * FROM drivers WHERE id = ?').bind(p.driver_id).first();
      if (!d) return jsonC({ ok: false, error: 'Sürücü bulunamadı' }, 404, origin);
      let adjust = num(p.adjust), note = p.adjust_note || '';
      if (path === '/api/admin/payout/adjust') {
        adjust = Math.round(Number(body.amount) * 100) / 100;
        if (!Number.isFinite(adjust) || Math.abs(adjust) > 1000000) return jsonC({ ok: false, error: 'Geçerli bir düzeltme tutarı yaz (eksi olabilir)' }, 400, origin);
        note = str(body.note, 200);
        if (adjust && note.length < 3) return jsonC({ ok: false, error: 'Düzeltmenin gerekçesini yaz' }, 400, origin);
      }
      const cfg = await payoutCfg(env);
      await buildPayout(env, d, cfg, { start: p.period_start, end: p.period_end }, { id: p.id, cutoff: p.cutoff, adjust });
      await env.DB.prepare('UPDATE payouts SET adjust_note = ?, note = ? WHERE id = ?').bind(note, body.memo != null ? str(body.memo, 300) : (p.note || ''), p.id).run();
      return jsonC({ ok: true, payout: await payoutById(p.id) }, 200, origin);
    }
    // onay: tutar kesinleşir, vergi kesintisi hesaba işlenir; en düşük tutarın altı ya da eksi ise devreder
    if (path === '/api/admin/payout/approve' && method === 'POST') {
      const ids = (Array.isArray(body.ids) ? body.ids : [body.id]).map(x => str(x, 60)).filter(Boolean).slice(0, 500);
      const cfg = await payoutCfg(env), now = Date.now(), out = [];
      for (const id of ids) {
        const p = await payoutById(id);
        if (!p || p.status !== 'taslak') continue;
        const status = num(p.net) > 0 && num(p.net) >= cfg.min_payout ? 'onaylandi' : 'devredildi';
        const d = await env.DB.prepare('SELECT * FROM drivers WHERE id = ?').bind(p.driver_id).first();
        const to = d ? payTo(d) : { method: p.pay_to_method, name: p.pay_to_name, account: p.pay_to_account };
        await env.DB.prepare('UPDATE payouts SET status = ?, approved_at = ?, pay_to_method = ?, pay_to_name = ?, pay_to_account = ?, updated = ? WHERE id = ?')
          .bind(status, now, to.method, to.name, to.account, now, id).run();
        const tax = payoutTaxAmount(p);
        if (tax > 0) {
          await env.DB.prepare("INSERT INTO settlements (id, driver_id, dir, amount, method, note, created, payout_id) VALUES (?, ?, 'tax', ?, 'kesinti', ?, ?, ?)")
            .bind(crypto.randomUUID(), p.driver_id, tax, p.no + ' vergi kesintisi (stopaj' + (p.comm_kdv_mode === 'haric' ? ' + komisyon KDV' : '') + ')', now, id).run();
        }
        if (num(p.adjust)) {
          await env.DB.prepare("INSERT INTO settlements (id, driver_id, dir, amount, method, note, created, payout_id) VALUES (?, ?, 'adj', ?, 'duzeltme', ?, ?, ?)")
            .bind(crypto.randomUUID(), p.driver_id, r2(p.adjust), p.no + ' düzeltme · ' + (p.adjust_note || ''), now, id).run();
        }
        const n = status === 'onaylandi' ? await notifyPayout(env, cfg, await payoutById(id), 'onay') : { mail: false, sms: false };
        out.push({ id, no: p.no, status, mailed: n.mail, sms: n.sms });
      }
      if (!out.length) return jsonC({ ok: false, error: 'Onaylanacak taslak hakediş yok' }, 400, origin);
      return jsonC({ ok: true, approved: out }, 200, origin);
    }
    // ödendi (onaylanmış hakediş) · tahsil edildi (sürücünün borçlu kaldığı, devretmiş hakediş)
    if ((path === '/api/admin/payout/paid' || path === '/api/admin/payout/collected') && method === 'POST') {
      const paid = path === '/api/admin/payout/paid';
      const p = await payoutById(body.id);
      if (!p) return jsonC({ ok: false, error: 'Hakediş bulunamadı' }, 404, origin);
      if (paid && p.status !== 'onaylandi') return jsonC({ ok: false, error: 'Yalnız onaylanmış hakediş ödendi olarak işaretlenir' }, 409, origin);
      if (!paid && !(p.status === 'devredildi' && num(p.net) < 0 && !p.carried_to)) {
        return jsonC({ ok: false, error: 'Yalnız sürücünün borçlu kaldığı ve henüz devretmemiş hakediş tahsil edilebilir' }, 409, origin);
      }
      const at = body.paid_at ? num(body.paid_at) : Date.now();
      if (!(at > 1.6e12 && at < Date.now() + 2 * DAY)) return jsonC({ ok: false, error: 'Geçerli bir ödeme tarihi seç' }, 400, origin);
      const m = ['iban', 'papara', 'nakit', 'mahsup'].includes(body.method) ? body.method : (p.pay_to_method || 'iban');
      const ref = str(body.ref, 80);
      await env.DB.prepare('UPDATE payouts SET status = ?, paid_at = ?, pay_method = ?, pay_ref = ?, updated = ? WHERE id = ?')
        .bind(paid ? 'odendi' : 'tahsil_edildi', at, m, ref, Date.now(), p.id).run();
      await env.DB.prepare('INSERT INTO settlements (id, driver_id, dir, amount, method, note, created, payout_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(crypto.randomUUID(), p.driver_id, paid ? 'out' : 'in', Math.abs(num(p.net)), m, p.no + (paid ? ' hakediş ödemesi' : ' sürücüden tahsilat') + (ref ? ' · ' + ref : ''), at, p.id).run();
      const n = paid ? await notifyPayout(env, await payoutCfg(env), await payoutById(p.id), 'odendi') : { mail: false, sms: false };
      return jsonC({ ok: true, mailed: n.mail, sms: n.sms }, 200, origin);
    }
    if (path === '/api/admin/payout/cancel' && method === 'POST') {
      const p = await payoutById(body.id);
      if (!p) return jsonC({ ok: false, error: 'Hakediş bulunamadı' }, 404, origin);
      if (['odendi', 'tahsil_edildi', 'iptal'].includes(p.status)) return jsonC({ ok: false, error: 'Ödenmiş / tahsil edilmiş hakediş iptal edilemez' }, 409, origin);
      if (p.carried_to) {
        const t = await payoutById(p.carried_to);
        if (t && t.status !== 'iptal') return jsonC({ ok: false, error: 'Bu hakediş ' + t.no + ' içine devretti; önce onu iptal et' }, 409, origin);
      }
      await releasePayout(env, p.id);
      await env.DB.prepare("UPDATE payouts SET status = 'iptal', note = ?, updated = ? WHERE id = ?")
        .bind(str(body.reason, 300) || p.note || '', Date.now(), p.id).run();
      return jsonC({ ok: true }, 200, origin);
    }
    // banka toplu ödeme listesi: onaylanmış, ödenmemiş hakedişler
    if (path === '/api/admin/payouts/bank.csv' && method === 'GET') {
      const rows = (await env.DB.prepare("SELECT * FROM payouts WHERE status = 'onaylandi' ORDER BY due_date ASC, driver_name ASC").all()).results || [];
      const csv = toCsv([['Hakediş no', 'Sürücü', 'Alıcı adı', 'Yöntem', 'IBAN / Papara', 'Tutar (TL)', 'Açıklama', 'Ödeme tarihi'],
        ...rows.map(p => [p.no, p.driver_name, p.pay_to_name, p.pay_to_method, p.pay_to_method === 'iban' ? String(p.pay_to_account).replace(/(.{4})/g, '$1 ').trim() : p.pay_to_account,
          trNum(p.net), 'HeroTaksi hakedis ' + p.no + ' ' + trDate(p.period_start) + '-' + trDate(p.period_end - 1), trDate(p.due_date)])]);
      const missing = rows.filter(p => p.pay_to_method !== 'nakit' && !p.pay_to_account).map(p => p.driver_name);
      return jsonC({ ok: true, csv, count: rows.length, total: r2(rows.reduce((a, p) => a + num(p.net), 0)), missing,
        filename: 'herotaksi-odeme-listesi-' + trDate(Date.now()).split('.').reverse().join('-') + '.csv' }, 200, origin);
    }
    // aylık stopaj (muhtasar) ve komisyon faturası dökümü
    if (path === '/api/admin/payouts/tax.csv' && method === 'GET') {
      const m = String(url.searchParams.get('month') || '').match(/^(\d{4})-(\d{2})$/);
      if (!m) return jsonC({ ok: false, error: 'Ay seç (YYYY-AA)' }, 400, origin);
      const from = Date.UTC(+m[1], +m[2] - 1, 1) - IST, to = Date.UTC(+m[1], +m[2], 1) - IST;
      const rows = (await env.DB.prepare(
        `SELECT * FROM payouts WHERE status IN ('onaylandi','odendi','devredildi','tahsil_edildi')
           AND COALESCE(paid_at, approved_at) >= ? AND COALESCE(paid_at, approved_at) < ? ORDER BY driver_name ASC, seq ASC`
      ).bind(from, to).all()).results || [];
      const sum = k => r2(rows.reduce((a, p) => a + num(p[k]), 0));
      const csv = toCsv([['Hakediş no', 'Dönem', 'Sürücü', 'Unvan', 'VKN / TCKN', 'Vergi dairesi', 'Vergi durumu', 'Kartla tahsil (TL)',
        'Stopaj matrahı (TL)', 'Stopaj oranı (%)', 'Stopaj (TL)', 'Komisyon (TL)', 'Komisyon KDV (TL)', 'KDV', 'Net hakediş (TL)', 'Durum', 'Ödeme tarihi'],
        ...rows.map(p => [p.no, trDate(p.period_start) + '-' + trDate(p.period_end - 1), p.driver_name, p.tax_title, p.tax_no, p.tax_office,
          TAX_LABEL[p.tax_type] || p.tax_type, trNum(p.card), trNum(p.stopaj_base), trNum(p.stopaj_rate), trNum(p.stopaj), trNum(p.commission),
          trNum(p.comm_kdv), p.comm_kdv_mode === 'haric' ? 'hariç' : 'dahil', trNum(p.net), p.status, p.paid_at ? trDate(p.paid_at) : '']),
        ['TOPLAM', '', '', '', '', '', '', trNum(sum('card')), trNum(sum('stopaj_base')), '', trNum(sum('stopaj')), trNum(sum('commission')), trNum(sum('comm_kdv')), '', trNum(sum('net')), '', '']]);
      const noTaxNo = [...new Set(rows.filter(p => p.stopaj > 0 && !p.tax_no).map(p => p.driver_name))];
      return jsonC({ ok: true, csv, count: rows.length, stopaj: sum('stopaj'), commKdv: sum('comm_kdv'), noTaxNo,
        filename: 'herotaksi-stopaj-' + m[1] + '-' + m[2] + '.csv' }, 200, origin);
    }

    if (path === '/api/admin/driver-withdrawals' && method === 'GET') {
      const status = str(url.searchParams.get('status'), 20);
      let sql = "SELECT w.*, d.name AS driver_name, d.phone AS driver_phone FROM driver_withdrawals w JOIN drivers d ON d.id = w.driver_id";
      const args = [];
      if (['pending','processing','paid','failed'].includes(status)) { sql += ' WHERE w.status = ?'; args.push(status); }
      sql += ' ORDER BY CASE WHEN w.status IN (\'pending\',\'processing\') THEN 0 ELSE 1 END, w.due_at ASC, w.created DESC LIMIT 200';
      const rows = await env.DB.prepare(sql).bind(...args).all();
      return jsonC({ ok: true, withdrawals: rows.results || [] }, 200, origin);
    }
    if (path === '/api/admin/driver-withdrawal/processing' && method === 'POST') {
      const id = str(body.id, 60), now = Date.now();
      const r = await env.DB.prepare("UPDATE driver_withdrawals SET status = 'processing', updated = ? WHERE id = ? AND status = 'pending'").bind(now, id).run();
      if (!r.meta || !r.meta.changes) return jsonC({ ok: false, error: 'Talep bulunamadı veya artık beklemede değil.' }, 409, origin);
      return jsonC({ ok: true, status: 'processing' }, 200, origin);
    }
    if (path === '/api/admin/driver-withdrawal/paid' && method === 'POST') {
      const id = str(body.id, 60), ref = str(body.bank_ref, 100);
      const w = await env.DB.prepare('SELECT * FROM driver_withdrawals WHERE id = ?').bind(id).first();
      if (!w) return jsonC({ ok: false, error: 'Para çekme talebi bulunamadı.' }, 404, origin);
      if (!['pending','processing'].includes(w.status)) return jsonC({ ok: false, error: 'Bu talep artık ödenebilir durumda değil.' }, 409, origin);
      if (ref.length < 2) return jsonC({ ok: false, error: 'Banka işlem referansını gir.' }, 400, origin);
      const now = Date.now();
      const r = await env.DB.prepare("UPDATE driver_withdrawals SET status = 'paid', bank_ref = ?, updated = ?, processed_at = ? WHERE id = ? AND status IN ('pending','processing')")
        .bind(ref, now, now, id).run();
      if (!r.meta || !r.meta.changes) return jsonC({ ok: false, error: 'Talep başka bir işlem tarafından güncellendi.' }, 409, origin);
      await env.DB.prepare(
        "INSERT OR IGNORE INTO notifications (id, uid, role, sender, sender_name, reason, title, body, created) VALUES (?, ?, 'd', 'admin', 'HeroTaksi', 'withdrawal', ?, ?, ?)"
      ).bind('withdrawal-paid:' + id, w.driver_id, 'Para çekme talebin tamamlandı',
        tlFmt(w.transfer_amount) + ' banka hesabına gönderildi. Banka referansı: ' + ref + '.', now).run();
      return jsonC({ ok: true, status: 'paid' }, 200, origin);
    }
    if (path === '/api/admin/driver-withdrawal/failed' && method === 'POST') {
      const id = str(body.id, 60), reason = str(body.reason, 500);
      if (reason.length < 3) return jsonC({ ok: false, error: 'Başarısız işlem nedenini yaz.' }, 400, origin);
      const w = await env.DB.prepare('SELECT * FROM driver_withdrawals WHERE id = ?').bind(id).first();
      if (!w) return jsonC({ ok: false, error: 'Para çekme talebi bulunamadı.' }, 404, origin);
      if (!['pending','processing'].includes(w.status)) return jsonC({ ok: false, error: 'Bu talep artık başarısız olarak işaretlenemez.' }, 409, origin);
      const now = Date.now(), key = 'withdrawal-refund:' + id;
      await env.DB.prepare('INSERT OR IGNORE INTO driver_wallets (driver_id, balance, updated) VALUES (?, 0, ?)').bind(w.driver_id, now).run();
      const refundBatch = await env.DB.batch([
        env.DB.prepare("UPDATE driver_withdrawals SET status = 'failed', failure_reason = ?, updated = ?, processed_at = ? WHERE id = ? AND status IN ('pending','processing')")
          .bind(reason, now, now, id),
        env.DB.prepare('UPDATE driver_wallets SET balance = balance + ?, updated = ? WHERE driver_id = ? AND changes() > 0 AND NOT EXISTS (SELECT 1 FROM driver_wallet_tx WHERE idempotency_key = ?)')
          .bind(w.request_amount, now, w.driver_id, key),
        env.DB.prepare("INSERT OR IGNORE INTO driver_wallet_tx (id, driver_id, kind, delta, balance_after, source_type, source_id, idempotency_key, note, created) SELECT ?, ?, 'withdrawal_refund', ?, balance, 'withdrawal', ?, ?, ?, ? FROM driver_wallets WHERE driver_id = ? AND changes() > 0 AND EXISTS (SELECT 1 FROM driver_withdrawals WHERE id = ? AND status = 'failed') AND NOT EXISTS (SELECT 1 FROM driver_wallet_tx WHERE idempotency_key = ?)")
          .bind(crypto.randomUUID(), w.driver_id, w.request_amount, id, key, 'Başarısız para çekme talebi iadesi', now, w.driver_id, id, key),
        env.DB.prepare("INSERT OR IGNORE INTO notifications (id, uid, role, sender, sender_name, reason, title, body, created) SELECT ?, ?, 'd', 'admin', 'HeroTaksi', 'withdrawal', ?, ?, ? WHERE EXISTS (SELECT 1 FROM driver_wallet_tx WHERE idempotency_key = ?)")
          .bind('withdrawal-failed:' + id, w.driver_id, 'Para çekme işlemi tamamlanamadı',
            tlFmt(w.request_amount) + ' tutarındaki talep cüzdanına iade edildi. Neden: ' + reason, now, key)
      ]);
      if (!refundBatch[0].meta || !refundBatch[0].meta.changes) return jsonC({ ok: false, error: 'Talep başka bir işlem tarafından güncellendi.' }, 409, origin);
      if (!refundBatch[1].meta || !refundBatch[1].meta.changes) return jsonC({ ok: false, error: 'İade bakiyesi güncellenemedi.' }, 409, origin);
      return jsonC({ ok: true, status: 'failed', refunded: w.request_amount }, 200, origin);
    }
    if (path === '/api/admin/driver-wallet/adjust' && method === 'POST') {
      const driverId = str(body.driver_id, 60), amount = Math.round(Number(body.amount) * 100) / 100, note = str(body.note, 300);
      if (!Number.isFinite(amount) || !amount || Math.abs(amount) > 1000000 || note.length < 3) return jsonC({ ok: false, error: 'Geçerli tutar ve gerekçe gerekli.' }, 400, origin);
      const d = await env.DB.prepare('SELECT id FROM drivers WHERE id = ?').bind(driverId).first();
      if (!d) return jsonC({ ok: false, error: 'Sürücü bulunamadı.' }, 404, origin);
      const now = Date.now(), key = 'admin-wallet-adjust:' + crypto.randomUUID();
      await env.DB.prepare('INSERT OR IGNORE INTO driver_wallets (driver_id, balance, updated) VALUES (?, 0, ?)').bind(driverId, now).run();
      const wallet = await env.DB.prepare('SELECT balance FROM driver_wallets WHERE driver_id = ?').bind(driverId).first();
      if (num(wallet && wallet.balance) + amount < 0) return jsonC({ ok: false, error: 'Düzeltme cüzdan bakiyesini eksiye düşüremez.' }, 409, origin);
      await env.DB.batch([
        env.DB.prepare('UPDATE driver_wallets SET balance = balance + ?, updated = ? WHERE driver_id = ?').bind(amount, now, driverId),
        env.DB.prepare("INSERT INTO driver_wallet_tx (id, driver_id, kind, delta, balance_after, source_type, source_id, idempotency_key, note, created) SELECT ?, ?, 'adjustment', ?, balance, 'admin', ?, ?, ?, ? FROM driver_wallets WHERE driver_id = ?")
          .bind(crypto.randomUUID(), driverId, amount, driverId, key, note, now, driverId)
      ]);
      return jsonC({ ok: true, balance: r2(num(wallet && wallet.balance) + amount) }, 200, origin);
    }

    // --- tüm sürücülerin hesap bakiyesi ---
    if (path === '/api/admin/balances' && method === 'GET') {
      const rows = await env.DB.prepare('SELECT * FROM drivers ORDER BY name ASC').all();
      const out = [];
      for (const d of rows.results || []) {
        const sm = await driverSummary(env, d);
        out.push({ id: d.id, name: d.name, payout_method: d.payout_method || '', card: sm.card, commission: sm.commission,
          paidOut: sm.paidOut, paidIn: sm.paidIn, balance: sm.balance });
      }
      return jsonC({ ok: true, drivers: out }, 200, origin);
    }

    if (path === '/api/admin/driver/update' && method === 'POST') {
      const id = str(body.id, 60);
      const d = await env.DB.prepare('SELECT * FROM drivers WHERE id = ?').bind(id).first();
      if (!d) return jsonC({ ok: false, error: 'Sürücü bulunamadı' }, 404, origin);
      const f = body.fields || {};
      const next = {
        name: f.name != null ? str(f.name, 60) : d.name,
        email: f.email != null ? normEmail(f.email) : d.email,
        phone: f.phone != null ? str(f.phone, 20) : d.phone,
        status: f.status != null ? (f.status === 'passive' ? 'passive' : 'active') : d.status,
        nav: f.nav != null ? (NAV_APPS.includes(f.nav) ? f.nav : 'google') : d.nav,
        payout_method: f.payout_method != null ? (PAYOUT_METHODS.includes(f.payout_method) ? f.payout_method : 'iban') : d.payout_method,
        payout_name: f.payout_name != null ? str(f.payout_name, 80) : d.payout_name,
        iban: f.iban != null ? String(f.iban).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 34) : d.iban,
        papara: f.papara != null ? str(f.papara, 40) : d.papara,
        payout_note: f.payout_note != null ? str(f.payout_note, 200) : d.payout_note,
        note: f.note != null ? str(f.note, 1000) : d.note,
        free_rides: f.free_rides != null ? clampInt(f.free_rides, 0, 10000, FREE_RIDES) : d.free_rides,
        tax_type: f.tax_type != null ? (TAX_TYPES.includes(f.tax_type) ? f.tax_type : 'basit') : (d.tax_type || 'basit'),
        tax_no: f.tax_no != null ? String(f.tax_no).replace(/\D/g, '').slice(0, 11) : (d.tax_no || ''),
        tax_office: f.tax_office != null ? str(f.tax_office, 60) : (d.tax_office || ''),
        tax_title: f.tax_title != null ? str(f.tax_title, 120) : (d.tax_title || '')
      };
      if (next.tax_no && !/^(\d{10}|\d{11})$/.test(next.tax_no)) return jsonC({ ok: false, error: 'Vergi no 10 haneli (VKN) ya da 11 haneli (TCKN) olmalı' }, 400, origin);
      if (next.name.length < 2) return jsonC({ ok: false, error: 'Ad soyad gerekli' }, 400, origin);
      if (!validEmail(next.email)) return jsonC({ ok: false, error: 'Geçerli bir e-posta yaz' }, 400, origin);
      if (next.iban && !/^TR\d{24}$/.test(next.iban)) return jsonC({ ok: false, error: 'IBAN TR ile başlayan 26 karakter olmalı' }, 400, origin);
      if (next.email !== d.email) {
        const ex = await env.DB.prepare('SELECT id FROM drivers WHERE email = ? AND id != ?').bind(next.email, id).first();
        if (ex) return jsonC({ ok: false, error: 'Bu e-posta başka bir sürücüde kayıtlı' }, 409, origin);
      }
      let pwSql = '', pwArgs = [];
      if (f.password) {
        if (String(f.password).length < 8) return jsonC({ ok: false, error: 'Şifre en az 8 karakter olmalı' }, 400, origin);
        pwSql = ', pw = ?, tok_ver = COALESCE(tok_ver, 0) + 1'; pwArgs = [await hashPassword(String(f.password))];
      }
      await env.DB.prepare(
        `UPDATE drivers SET name = ?, email = ?, phone = ?, status = ?, nav = ?, payout_method = ?, payout_name = ?,
           iban = ?, papara = ?, payout_note = ?, note = ?, free_rides = ?, tax_type = ?, tax_no = ?, tax_office = ?, tax_title = ?,
           updated = ?${pwSql} WHERE id = ?`
      ).bind(next.name, next.email, next.phone, next.status, next.nav, next.payout_method, next.payout_name,
        next.iban, next.papara, next.payout_note, next.note, next.free_rides, next.tax_type, next.tax_no, next.tax_office, next.tax_title,
        Date.now(), ...pwArgs, id).run();
      return jsonC({ ok: true }, 200, origin);
    }

    if (path === '/api/admin/vehicle' && method === 'POST') {
      const driverId = str(body.driver_id, 60);
      const d = await env.DB.prepare('SELECT id FROM drivers WHERE id = ?').bind(driverId).first();
      if (!d) return jsonC({ ok: false, error: 'Sürücü bulunamadı' }, 404, origin);
      const plate = str(body.plate, 16).toUpperCase().replace(/\s+/g, ' ');
      if (!/^\d{2} ?[A-Z]{1,3} ?\d{2,4}$/.test(plate)) return jsonC({ ok: false, error: 'Plaka 34 ABC 123 biçiminde olmalı' }, 400, origin);
      const cls = VEHICLE_CLASSES.includes(body.class) ? body.class : 'standart';
      const year = clampInt(body.year, 0, 2100, 0);
      const now = Date.now();
      const active = body.active === false ? 0 : 1;
      let id = str(body.id, 60);
      if (active) {
        const shared = await env.DB.prepare("SELECT COUNT(DISTINCT driver_id) AS n FROM vehicles WHERE REPLACE(upper(plate),' ','')=? AND driver_id != ? AND approval_status IN ('pending','approved')")
          .bind(plateKey(plate),driverId).first();
        if (num(shared && shared.n) >= 2) return jsonC({ok:false,error:'Bu plakada zaten iki sürücü kayıtlı. Üçüncü sürücü eklenemez.'},409,origin);
        const current = await activeVehicle(env,driverId);
        if (current && current.plate && plateKey(current.plate)!==plateKey(plate) && await hasActiveRide(env,driverId))
          return jsonC({ok:false,error:'Devam eden yolculuk varken araç değiştirilemez.'},409,origin);
        await env.DB.prepare('UPDATE vehicles SET active = 0 WHERE driver_id = ?').bind(driverId).run();
      }
      if (id) {
        await env.DB.prepare(
          `UPDATE vehicles SET plate = ?, brand = ?, model = ?, color = ?, year = ?, class = ?, active = ?, approval_status = 'approved', review_note = '', reviewed_at = ?, updated = ?
           WHERE id = ? AND driver_id = ?`
        ).bind(plate, str(body.brand, 30), str(body.model, 30), str(body.color, 20), year, cls, active, now, now, id, driverId).run();
      } else {
        id = crypto.randomUUID();
        await env.DB.prepare(
          `INSERT INTO vehicles (id, driver_id, plate, brand, model, color, year, class, active, approval_status, review_note, reviewed_at, created, updated)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', '', ?, ?, ?)`
        ).bind(id, driverId, plate, str(body.brand, 30), str(body.model, 30), str(body.color, 20), year, cls, active, now, now, now).run();
      }
      return jsonC({ ok: true, id }, 200, origin);
    }

    if (path === '/api/admin/vehicle/review' && method === 'POST') {
      const id = str(body.vehicle_id, 60), status = str(body.status, 20);
      if (!['approved', 'rejected'].includes(status)) return jsonC({ ok: false, error: 'Onay durumu geçersiz.' }, 400, origin);
      const v = await env.DB.prepare('SELECT * FROM vehicles WHERE id = ?').bind(id).first();
      if (!v) return jsonC({ ok: false, error: 'Araç bulunamadı.' }, 404, origin);
      if (status === 'rejected' && v.active && await hasActiveRide(env, v.driver_id)) {
        return jsonC({ ok: false, error: 'Sürücünün devam eden yolculuğu varken aktif araç reddedilemez.' }, 409, origin);
      }
      const note = str(body.note, 500), now = Date.now();
      const current = await activeVehicle(env, v.driver_id);
      const makeActive = status === 'approved' && !current ? 1 : (status === 'rejected' ? 0 : Number(v.active || 0));
      await env.DB.prepare('UPDATE vehicles SET approval_status = ?, review_note = ?, reviewed_at = ?, active = ?, updated = ? WHERE id = ?')
        .bind(status, note, now, makeActive, now, id).run();
      await env.DB.prepare(
        "INSERT INTO notifications (id, uid, role, sender, sender_name, reason, title, body, created) VALUES (?, ?, 'd', 'admin', 'HeroTaksi', 'vehicle', ?, ?, ?)"
      ).bind(crypto.randomUUID(), v.driver_id, status === 'approved' ? 'Araç başvurun onaylandı' : 'Araç başvurunda eksik var',
        status === 'approved' ? v.plate + ' plakalı aracın onaylandı.' : v.plate + ' plakalı aracın onaylanmadı. ' + (note || 'Lütfen yönetimle iletişime geç.'), now).run();
      return jsonC({ ok: true, approval_status: status, active: makeActive }, 200, origin);
    }

    if (path === '/api/admin/vehicle/delete' && method === 'POST') {
      const id = str(body.id, 60);
      await env.DB.prepare('DELETE FROM documents WHERE vehicle_id = ?').bind(id).run();
      await env.DB.prepare('DELETE FROM vehicles WHERE id = ?').bind(id).run();
      return jsonC({ ok: true }, 200, origin);
    }

    if (path === '/api/admin/document' && method === 'POST') {
      const driverId = str(body.driver_id, 60);
      const d = await env.DB.prepare('SELECT id FROM drivers WHERE id = ?').bind(driverId).first();
      if (!d) return jsonC({ ok: false, error: 'Sürücü bulunamadı' }, 404, origin);
      const data = String(body.data || '');
      const mime = str(body.mime, 60);
      if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(mime)) return jsonC({ ok: false, error: 'Yalnızca JPG, PNG, WEBP ya da PDF' }, 400, origin);
      if (!data || data.length > DOC_MAX || !/^[A-Za-z0-9+/=]+$/.test(data)) {
        return jsonC({ ok: false, error: 'Dosya en fazla 1 MB olabilir' }, 400, origin);
      }
      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO documents (id, driver_id, vehicle_id, kind, name, mime, size, expires, data, created)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(id, driverId, str(body.vehicle_id, 60), DOC_KINDS.includes(body.kind) ? body.kind : 'diger',
        str(body.name, 120), mime, Math.round(data.length * 3 / 4), str(body.expires, 10), data, Date.now()).run();
      return jsonC({ ok: true, id }, 200, origin);
    }

    if (path === '/api/admin/document' && method === 'GET') {
      const doc = await env.DB.prepare('SELECT * FROM documents WHERE id = ?').bind(str(url.searchParams.get('id'), 60)).first();
      if (!doc) return jsonC({ ok: false, error: 'Belge bulunamadı' }, 404, origin);
      return jsonC({ ok: true, document: doc }, 200, origin);
    }

    if (path === '/api/admin/document/delete' && method === 'POST') {
      await env.DB.prepare('DELETE FROM documents WHERE id = ?').bind(str(body.id, 60)).run();
      return jsonC({ ok: true }, 200, origin);
    }

    if (path === '/api/admin/driver/photo' && method === 'POST') {
      const id = str(body.id, 60);
      const d = await env.DB.prepare('SELECT id FROM drivers WHERE id = ?').bind(id).first();
      if (!d) return jsonC({ ok: false, error: 'Sürücü bulunamadı' }, 404, origin);
      const data = cleanB64(body.data);
      if (data && (data.length > PHOTO_MAX || !B64_RE.test(data))) return jsonC({ ok: false, error: 'Fotoğraf çok büyük' }, 400, origin);
      const photoAt = Date.now();
      // Yeni fotoğrafın yüz referansı panelde hemen yeniden üretilir (photo_at ile eşleşir)
      await env.DB.prepare('UPDATE drivers SET photo = ?, photo_at = ?, face_ref = NULL, face_ref_at = NULL, updated = ? WHERE id = ?')
        .bind(data || null, photoAt, photoAt, id).run();
      return jsonC({ ok: true, photo_at: photoAt }, 200, origin);
    }

    if (path === '/api/admin/applications' && method === 'GET') {
      const rows = await env.DB.prepare(
        `SELECT a.id, a.status, a.name, a.email, a.phone, a.city, a.plate, a.vehicle_status, a.class, a.created, a.updated, a.driver_id,
           (SELECT COUNT(*) FROM app_docs x WHERE x.app_id = a.id) AS docs
         FROM applications a WHERE a.status != 'taslak' ORDER BY a.created DESC LIMIT 300`
      ).all();
      return jsonC({ ok: true, applications: rows.results || [] }, 200, origin);
    }

    if (path === '/api/admin/application' && method === 'GET') {
      const a = await env.DB.prepare('SELECT * FROM applications WHERE id = ?').bind(str(url.searchParams.get('id'), 60)).first();
      if (!a) return jsonC({ ok: false, error: 'Başvuru bulunamadı' }, 404, origin);
      const docs = await env.DB.prepare('SELECT id, kind, name, mime, size, created FROM app_docs WHERE app_id = ? ORDER BY created ASC').bind(a.id).all();
      const ph = await env.DB.prepare("SELECT data FROM app_docs WHERE app_id = ? AND kind = 'fotograf'").bind(a.id).first();
      return jsonC({ ok: true, application: publicApplication(a), documents: docs.results || [],
        photo: ph ? 'data:image/jpeg;base64,' + ph.data : '' }, 200, origin);
    }

    if (path === '/api/admin/application/doc' && method === 'GET') {
      const doc = await env.DB.prepare('SELECT * FROM app_docs WHERE id = ?').bind(str(url.searchParams.get('id'), 60)).first();
      if (!doc) return jsonC({ ok: false, error: 'Belge bulunamadı' }, 404, origin);
      return jsonC({ ok: true, document: doc }, 200, origin);
    }

    if (path === '/api/admin/application/update' && method === 'POST') {
      const a = await env.DB.prepare('SELECT id, status FROM applications WHERE id = ?').bind(str(body.id, 60)).first();
      if (!a || a.status === 'taslak') return jsonC({ ok: false, error: 'Başvuru bulunamadı' }, 404, origin);
      if (a.status === 'onaylandi') return jsonC({ ok: false, error: 'Onaylanan başvuru değiştirilemez' }, 409, origin);
      const st = ['yeni', 'inceleniyor', 'reddedildi'].includes(body.status) ? body.status : a.status;
      await env.DB.prepare('UPDATE applications SET status = ?, admin_note = ?, updated = ? WHERE id = ?')
        .bind(st, str(body.note, 1000), Date.now(), a.id).run();
      return jsonC({ ok: true }, 200, origin);
    }

    if (path === '/api/admin/application/approve' && method === 'POST') {
      const a = await env.DB.prepare('SELECT * FROM applications WHERE id = ?').bind(str(body.id, 60)).first();
      if (!a || a.status === 'taslak') return jsonC({ ok: false, error: 'Başvuru bulunamadı' }, 404, origin);
      if (a.status === 'onaylandi') return jsonC({ ok: false, error: 'Bu başvuru zaten onaylandı' }, 409, origin);
      const pw = String(body.password || '');
      if (pw && pw.length < 8) return jsonC({ ok: false, error: 'Şifre en az 8 karakter olmalı' }, 400, origin);
      if (await env.DB.prepare('SELECT id FROM drivers WHERE email = ?').bind(a.email).first()) {
        return jsonC({ ok: false, error: 'Bu e-postayla kayıtlı bir sürücü var' }, 409, origin);
      }
      if (a.vehicle_status !== 'yok' && a.plate) {
        const occupied = await env.DB.prepare("SELECT COUNT(DISTINCT driver_id) AS n FROM vehicles WHERE REPLACE(upper(plate),' ','')=? AND approval_status IN ('pending','approved')")
          .bind(plateKey(a.plate)).first();
        if (num(occupied && occupied.n) >= 2) return jsonC({ok:false,error:'Bu plakada zaten iki sürücü kayıtlı. Başvuruyu onaylamadan önce araç kaydını kontrol et.'},409,origin);
      }
      const docs = (await env.DB.prepare('SELECT * FROM app_docs WHERE app_id = ?').bind(a.id).all()).results || [];
      const photo = docs.filter(x => x.kind === 'fotograf')[0];
      const did = crypto.randomUUID(), now = Date.now();
      const vid = a.vehicle_status !== 'yok' && a.plate ? crypto.randomUUID() : '';
      // Hesap, araç, belgeler ve başvuru durumu tek D1 transaction'ında yazılır.
      // Başka bir yönetici aynı başvuruyu eşzamanlı onaylarsa koşullu ilk UPDATE yalnızca bir isteğin ilerlemesine izin verir.
      const approval = [
        env.DB.prepare("UPDATE applications SET status = 'onaylandi', driver_id = ?, updated = ? WHERE id = ? AND status = ? AND status NOT IN ('taslak', 'onaylandi')")
          .bind(did, now, a.id, a.status),
        env.DB.prepare(
          `INSERT INTO drivers (id, name, email, phone, pw, status, free_rides, photo, photo_at, note, created, updated)
           SELECT ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?
           WHERE EXISTS (SELECT 1 FROM applications WHERE id = ? AND status = 'onaylandi' AND driver_id = ?)`
        ).bind(did, a.name, a.email, a.phone, await hashPassword(pw || randHex(16)), FREE_RIDES, photo ? photo.data : null, photo ? now : null,
          'Başvurudan eklendi (' + new Date(a.created).toISOString().slice(0, 10) + ')', now, now, a.id, did)
      ];
      if (vid) {
        approval.push(env.DB.prepare(
          `INSERT INTO vehicles (id, driver_id, plate, brand, model, color, year, class, active, created, updated)
           SELECT ?, ?, ?, ?, ?, '', ?, ?, 1, ?, ?
           WHERE EXISTS (SELECT 1 FROM drivers WHERE id = ?)`
        ).bind(vid, did, a.plate, a.brand, a.model, a.year, a.class, now, now, did));
      }
      for (const x of docs) {
        const onVehicle = (x.kind === 'ruhsat' || x.kind === 'ibb_taksi_ruhsati' || x.kind === 'sigorta') ? vid : '';
        approval.push(env.DB.prepare(
          `INSERT INTO documents (id, driver_id, vehicle_id, kind, name, mime, size, expires, data, created)
           SELECT ?, ?, ?, ?, ?, ?, ?, '', ?, ?
           WHERE EXISTS (SELECT 1 FROM drivers WHERE id = ?)`
        ).bind(crypto.randomUUID(), did, onVehicle, x.kind, x.name, x.mime, x.size, x.data, now, did));
      }
      const committed = await env.DB.batch(approval);
      if (!committed[0]?.meta?.changes || !committed[1]?.meta?.changes) {
        return jsonC({ ok: false, error: 'Başvuru başka bir işlemde değişti. Listeyi yenileyip tekrar kontrol et.' }, 409, origin);
      }
      if (a.ref_code) {
        try { await refAttach(env, a.ref_code, { id: did, role: 'd', phone: a.phone, email: a.email }); } catch (e) { /* onay tamamlandı */ }
      }
      const first = a.name.split(' ')[0];
      const how = pw ? 'Yöneticinin sana ilettiği şifreyle' : 'Şifreni sürücü uygulamasındaki "Şifremi unuttum" ile belirleyip';
      try {
        await sendMail(env, a.email, 'Sürücü başvurun onaylandı · HeroTaksi',
          'Merhaba ' + first + ',\n\nHeroTaksi sürücü başvurun onaylandı. ' + how + ' ' + a.email + ' adresinle sürücü uygulamasına giriş yapabilirsin.\n\nSürücü uygulaması: ' + appUrl(env) + '/herotaksi-surucu.apk\n\nHeroTaksi',
          '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#0b0f14">' + MAIL_LOGO + '' +
          '<p>Merhaba ' + first.replace(/[&<>"]/g, '') + ',</p><p>HeroTaksi sürücü başvurun onaylandı. ' + how + ' <b>' + a.email.replace(/[&<>"]/g, '') + '</b> adresinle sürücü uygulamasına giriş yapabilirsin.</p>' +
          '<p style="margin:24px 0"><a href="' + appUrl(env) + '/herotaksi-surucu.apk?k=mail" style="background:#FFD21F;color:#0b0f14;padding:13px 22px;border-radius:12px;text-decoration:none;font-weight:800">Sürücü uygulamasını indir</a></p></div>');
      } catch (e) { /* yoksay */ }
      return jsonC({ ok: true, driver_id: did }, 200, origin);
    }

    // ===================== yönetim paneli: üye / sürücü silme =====================
    // Silme geri alınamaz. Kişisel bilgiler (ad, e-posta, telefon, şifre, kayıtlı kart, fotoğraf, belgeler) silinir,
    // oturumlar düşer, aynı e-postayla yeniden kayıt olunabilir. Yolculuk, ödeme, hakediş ve borç kayıtları muhasebe ve
    // yasal saklama için kalır (kişi adı yerine "Silinmiş üye"; sürücüde hakediş ödemesi için ad ve ödeme bilgisi korunur).
    // Süren yolculuğu olan silinemez; bekleyen rezervasyonlar iptal edilir / bırakılır.
    if (path === '/api/admin/passenger/delete' && method === 'POST') {
      if (body.confirm !== true) return jsonC({ ok: false, error: 'Silme onayı gerekli' }, 400, origin);
      const id = str(body.id, 60);
      const p = await env.DB.prepare('SELECT * FROM passengers WHERE id = ?').bind(id).first();
      if (!p || p.status === 'deleted') return jsonC({ ok: false, error: 'Üye bulunamadı' }, 404, origin);
      const act = await env.DB.prepare(
        `SELECT code FROM rides WHERE passenger_id = ? AND status IN ('searching', 'accepted', 'arriving', 'arrived', 'riding') LIMIT 1`
      ).bind(id).first();
      if (act) return jsonC({ ok: false, error: 'Üyenin süren bir yolculuğu var (#' + act.code + '). Yolculuk bitince ya da iptal edilince silebilirsin.' }, 409, origin);
      if (num(p.wallet_cash) > 0.001) return jsonC({ ok: false, error: 'Üyenin ' + trMoney(p.wallet_cash) + ' yüklenmiş bakiyesi var. Önce iade edip Hero Cüzdan sekmesinden "İade edildi" olarak düş.' }, 409, origin);
      const cancelled = await erasePassenger(env, id, 'Yönetici sildi');
      return jsonC({ ok: true, cancelled }, 200, origin);
    }
    if (path === '/api/admin/driver/delete' && method === 'POST') {
      if (body.confirm !== true) return jsonC({ ok: false, error: 'Silme onayı gerekli' }, 400, origin);
      const id = str(body.id, 60);
      const d = await env.DB.prepare('SELECT * FROM drivers WHERE id = ?').bind(id).first();
      if (!d || d.status === 'deleted') return jsonC({ ok: false, error: 'Sürücü bulunamadı' }, 404, origin);
      const act = await driverActiveRide(env, id);
      if (act) return jsonC({ ok: false, error: 'Sürücünün süren bir yolculuğu var (#' + act.code + '). Yolculuk bitince silebilirsin.' }, 409, origin);
      const now = Date.now();
      const rel = await env.DB.prepare(
        `UPDATE rides SET driver_id = NULL, driver_name = NULL, driver_plate = NULL, driver_car = NULL, driver_rating = NULL, res_claimed_at = NULL, updated = ?
         WHERE status = 'scheduled' AND driver_id = ?`
      ).bind(now, id).run();
      const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM payouts WHERE driver_id = ? AND status IN ('taslak', 'onaylandi')").bind(id).first();
      await env.DB.prepare(
        `UPDATE drivers SET status = 'deleted', email = ?, phone = '', pw = '', tok_ver = COALESCE(tok_ver, 0) + 1, photo = NULL, photo_at = NULL,
           face_ref = NULL, face_ref_at = NULL, face_consent_at = NULL, note = '', last_lat = NULL, last_lon = NULL, last_at = NULL, updated = ? WHERE id = ?`
      ).bind('silindi-' + id + '@silindi.invalid', now, id).run();
      // Kimlik selfie'leri ve yüz vektörleri (biyometrik) hemen silinir; 7 günlük saklama beklenmez.
      await env.DB.prepare('DELETE FROM driver_identity_checks WHERE driver_id = ?').bind(id).run();
      // Sürücüye ait yolculuk mesajları ve çevirileri silinir; yolculuk/hakediş kayıtları korunur.
      await env.DB.prepare("DELETE FROM ride_msg_tr WHERE msg_id IN (SELECT id FROM ride_msgs WHERE ride_id IN (SELECT id FROM rides WHERE driver_id = ?))").bind(id).run();
      await env.DB.prepare("DELETE FROM ride_msgs WHERE ride_id IN (SELECT id FROM rides WHERE driver_id = ?)").bind(id).run();
      await env.DB.prepare("DELETE FROM notifications WHERE uid = ? AND role = 'd'").bind(id).run();
      await env.DB.prepare("DELETE FROM resets WHERE uid = ? AND kind = 'd'").bind(id).run();
      await env.DB.prepare('DELETE FROM documents WHERE driver_id = ?').bind(id).run();
      await env.DB.prepare('UPDATE vehicles SET active = 0 WHERE driver_id = ?').bind(id).run();
      return jsonC({ ok: true, released: (rel.meta && rel.meta.changes) || 0, open_payouts: (open && open.n) || 0 }, 200, origin);
    }

    // ===================== yönetim paneli: yolcular (üyeler) =====================
    // ===================== yönetim: hesap silme talepleri =====================
    if (path === '/api/admin/deletion-requests' && method === 'GET') {
      const rows = await env.DB.prepare(
        `SELECT r.*, p.name AS pax_name, p.status AS pax_status, d.name AS drv_name, d.status AS drv_status FROM deletion_requests r
         LEFT JOIN passengers p ON r.kind = 'yolcu' AND p.id = r.account_id LEFT JOIN drivers d ON r.kind = 'surucu' AND d.id = r.account_id
         ORDER BY CASE WHEN r.status IN ('yeni', 'iade') THEN 0 ELSE 1 END, r.created DESC LIMIT 200`
      ).all();
      return jsonC({ ok: true, requests: rows.results || [] }, 200, origin);
    }
    if (path === '/api/admin/deletion-request' && method === 'POST') {
      const st = ['yeni', 'iade', 'tamam', 'reddedildi'].includes(body.status) ? body.status : '';
      if (!st) return jsonC({ ok: false, error: 'Geçersiz durum' }, 400, origin);
      const r = await env.DB.prepare('UPDATE deletion_requests SET status = ?, admin_note = ?, updated = ? WHERE id = ?')
        .bind(st, str(body.note, 500), Date.now(), str(body.id, 60)).run();
      if (!r.meta || !r.meta.changes) return jsonC({ ok: false, error: 'Talep bulunamadı' }, 404, origin);
      return jsonC({ ok: true }, 200, origin);
    }

    // ===================== yönetim: davet kampanyası =====================
    if (path === '/api/admin/referrals' && method === 'GET') {
      const now = Date.now();
      const list = (await env.DB.prepare(
        `SELECT r.*, COALESCE(di.name, pi.name, '') AS inviter_name, COALESCE(de.name, pe.name, '') AS invitee_name,
           (SELECT COALESCE(SUM(amount), 0) FROM ref_rewards w WHERE w.referral_id = r.id) AS paid
         FROM referrals r
         LEFT JOIN drivers di ON r.inviter_role = 'd' AND di.id = r.inviter_id LEFT JOIN passengers pi ON r.inviter_role = 'p' AND pi.id = r.inviter_id
         LEFT JOIN drivers de ON r.invitee_role = 'd' AND de.id = r.invitee_id LEFT JOIN passengers pe ON r.invitee_role = 'p' AND pe.id = r.invitee_id
         ORDER BY r.created DESC LIMIT 500`
      ).all()).results || [];
      const tot = (await env.DB.prepare(
        "SELECT COALESCE(SUM(CASE WHEN role = 'd' THEN amount ELSE 0 END), 0) AS drivers, COALESCE(SUM(CASE WHEN role = 'p' THEN amount ELSE 0 END), 0) AS passengers, COALESCE(SUM(CASE WHEN created >= ? THEN amount ELSE 0 END), 0) AS month FROM ref_rewards"
      ).bind(istMonthStart(now)).first()) || {};
      const codes = await env.DB.prepare('SELECT COUNT(*) AS n FROM ref_codes').first();
      return jsonC({ ok: true, rules: refRules(), codes: num(codes && codes.n),
        totals: { drivers: r2(tot.drivers), passengers: r2(tot.passengers), month: r2(tot.month) },
        list: list.map(x => ({ id: x.id, code: x.code, kind: x.kind, status: x.status, progress: num(x.progress), goal: x.kind === 'surucu' ? REF.D_RIDES : REF.P_RIDES,
          inviter: x.inviter_name, inviter_role: x.inviter_role, invitee: x.invitee_name, paid: r2(x.paid), created: x.created, done_at: x.done_at })) }, 200, origin);
    }
    if (path === '/api/admin/referral/cancel' && method === 'POST') {
      const r = await env.DB.prepare("UPDATE referrals SET status = 'iptal', note = ? WHERE id = ? AND status = 'bekliyor'").bind(str(body.note, 200) || 'Yönetici iptal etti', str(body.id, 60)).run();
      if (!r.meta || !r.meta.changes) return jsonC({ ok: false, error: 'Yalnız bekleyen davet iptal edilebilir' }, 409, origin);
      return jsonC({ ok: true }, 200, origin);
    }

    // ===================== yönetim: bakiye ve yükleme kampanyaları =====================
    if (path === '/api/admin/wallet' && method === 'GET') {
      const cfg = await walletCfg(env);
      const camps = (await env.DB.prepare('SELECT * FROM wallet_campaigns WHERE deleted = 0 ORDER BY min_amount ASC').all()).results || [];
      const use = (await env.DB.prepare(
        `SELECT p.campaign_id AS id, COUNT(*) AS n, COALESCE(SUM(p.amount), 0) AS amount FROM pax_payments p
         WHERE p.kind = 'bakiye' AND p.status = 'success' AND p.campaign_id != '' GROUP BY p.campaign_id`
      ).all()).results || [];
      const bon = (await env.DB.prepare("SELECT campaign_id AS id, COALESCE(SUM(bonus), 0) AS bonus FROM wallet_tx WHERE kind = 'hediye' GROUP BY campaign_id").all()).results || [];
      const um = new Map(use.map(x => [x.id, x])), bm = new Map(bon.map(x => [x.id, x.bonus]));
      const now = Date.now();
      const tot = await env.DB.prepare(
        `SELECT COALESCE(SUM(wallet_cash), 0) AS cash, COALESCE(SUM(wallet_bonus), 0) AS bonus,
                COALESCE(SUM(CASE WHEN COALESCE(wallet_cash, 0) + COALESCE(wallet_bonus, 0) > 0 THEN 1 ELSE 0 END), 0) AS holders
         FROM passengers WHERE status != 'deleted'`
      ).first();
      const t30 = await env.DB.prepare(
        "SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount FROM pax_payments WHERE kind = 'bakiye' AND status = 'success' AND updated >= ?"
      ).bind(now - 30 * 86400000).first();
      const spent = await env.DB.prepare(
        "SELECT COUNT(*) AS n, COALESCE(SUM(wallet_cash + wallet_bonus), 0) AS amount, COALESCE(SUM(perk_disc), 0) AS perk FROM rides WHERE payment = 'bakiye' AND paid = 1 AND updated >= ?"
      ).bind(now - 30 * 86400000).first();
      const g30 = await env.DB.prepare("SELECT COALESCE(SUM(bonus), 0) AS b FROM wallet_tx WHERE kind = 'hediye' AND created >= ?").bind(now - 30 * 86400000).first();
      const perks = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(rides_left), 0) AS rides FROM pax_perks WHERE rides_left > 0 AND (expires_at IS NULL OR expires_at > ?)').bind(now).first();
      const recent = (await env.DB.prepare(
        `SELECT p.id, p.passenger_id, p.provider, p.pay_ref, p.amount, p.status, p.error, p.grant_json, p.created, p.updated, x.name, x.email
         FROM pax_payments p LEFT JOIN passengers x ON x.id = p.passenger_id WHERE p.kind = 'bakiye' ORDER BY p.created DESC LIMIT 60`
      ).all()).results || [];
      return jsonC({ ok: true, cfg, campaigns: camps.map(c => ({ ...publicCampaign(c), active: !!c.active, starts_at: c.starts_at || null,
          uses: um.has(c.id) ? um.get(c.id).n : 0, topped: um.has(c.id) ? um.get(c.id).amount : 0, given: r2(bm.get(c.id) || 0),
          live: !!c.active && (!c.starts_at || c.starts_at <= now) && (!c.ends_at || c.ends_at > now) })),
        totals: { cash: r2(tot && tot.cash), bonus: r2(tot && tot.bonus), holders: (tot && tot.holders) || 0,
          topups30: { n: t30.n || 0, amount: r2(t30.amount) }, spent30: { n: spent.n || 0, amount: r2(spent.amount), perk: r2(spent.perk) },
          bonus30: r2(g30 && g30.b), perks: { n: perks.n || 0, rides: perks.rides || 0 } },
        recent: recent.map(r => { let g = null; try { g = r.grant_json ? JSON.parse(r.grant_json) : null; } catch (e) { g = null; } const { grant_json, ...o } = r; return { ...o, grant: g }; }),
        card: await cardStatus(env) }, 200, origin);
    }
    if (path === '/api/admin/wallet/config' && method === 'POST') {
      const cur = await walletCfg(env);
      const min = body.min_topup != null ? Math.round(num(body.min_topup)) : cur.min_topup;
      const max = body.max_topup != null ? Math.round(num(body.max_topup)) : cur.max_topup;
      const maxBal = body.max_balance != null ? Math.round(num(body.max_balance)) : cur.max_balance;
      if (!(min >= 10 && min <= 100000)) return jsonC({ ok: false, error: 'En az yükleme 10 ₺ ile 100.000 ₺ arasında olmalı' }, 400, origin);
      if (!(max >= min && max <= 100000)) return jsonC({ ok: false, error: 'En fazla yükleme en az yüklemeden küçük olamaz (en çok 100.000 ₺)' }, 400, origin);
      if (!(maxBal >= max && maxBal <= 200000)) return jsonC({ ok: false, error: 'En yüksek bakiye, en fazla yüklemeden küçük olamaz (en çok 200.000 ₺)' }, 400, origin);
      let presets = Array.isArray(body.presets) ? body.presets : cur.presets;
      presets = [...new Set(presets.map(x => Math.round(num(x))).filter(x => x >= min && x <= max))].sort((a, b) => a - b).slice(0, 6);
      if (!presets.length) return jsonC({ ok: false, error: 'Hazır tutarlardan en az biri en az / en fazla yükleme arasında olmalı' }, 400, origin);
      const enabled = body.enabled == null ? cur.enabled : !!body.enabled;
      await env.DB.prepare(
        `INSERT INTO wallet_config (id, enabled, min_topup, max_topup, max_balance, presets, updated) VALUES (1, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, min_topup = excluded.min_topup, max_topup = excluded.max_topup,
           max_balance = excluded.max_balance, presets = excluded.presets, updated = excluded.updated`
      ).bind(enabled ? 1 : 0, min, max, maxBal, JSON.stringify(presets), Date.now()).run();
      return jsonC({ ok: true, cfg: await walletCfg(env) }, 200, origin);
    }
    if (path === '/api/admin/wallet/campaign' && method === 'POST') {
      const id = str(body.id, 60);
      const old = id ? await env.DB.prepare('SELECT * FROM wallet_campaigns WHERE id = ? AND deleted = 0').bind(id).first() : null;
      if (id && !old) return jsonC({ ok: false, error: 'Kampanya bulunamadı' }, 404, origin);
      const v = (k, d) => body[k] !== undefined ? body[k] : (old ? old[k] : d);
      const c = {
        title: str(v('title', ''), 80), note: str(v('note', ''), 300), min_amount: Math.round(num(v('min_amount', 0))),
        bonus: r2(num(v('bonus', 0))), bonus_pct: r2(num(v('bonus_pct', 0))), bonus_max: r2(num(v('bonus_max', 0))),
        disc_pct: r2(num(v('disc_pct', 0))), disc_rides: Math.round(num(v('disc_rides', 0))), disc_max: r2(num(v('disc_max', 0))),
        disc_days: Math.round(num(v('disc_days', 30))), once: v('once', 0) ? 1 : 0, active: v('active', 1) ? 1 : 0,
        starts_at: v('starts_at', null) ? num(v('starts_at', null)) : null, ends_at: v('ends_at', null) ? num(v('ends_at', null)) : null
      };
      const bad = c.title.length < 3 ? 'Kampanya adını yaz (en az 3 harf)'
        : !(c.min_amount >= 1 && c.min_amount <= 100000) ? 'Yükleme eşiği 1 ₺ ile 100.000 ₺ arasında olmalı'
        : !(c.bonus >= 0 && c.bonus <= 50000) ? 'Hediye bakiye 0–50.000 ₺ olmalı'
        : !(c.bonus_pct >= 0 && c.bonus_pct <= 100) ? 'Hediye yüzdesi 0–100 olmalı'
        : !(c.bonus_max >= 0) ? 'Hediye üst sınırı geçersiz'
        : !(c.disc_pct >= 0 && c.disc_pct <= 100) ? 'İndirim yüzdesi 0–100 olmalı'
        : !(c.disc_rides >= 0 && c.disc_rides <= 100) ? 'İndirimli yolculuk sayısı 0–100 olmalı'
        : !(c.disc_max >= 0) ? 'Yolculuk başı indirim üst sınırı geçersiz'
        : (c.disc_pct > 0 && c.disc_rides > 0 && !(c.disc_days >= 1 && c.disc_days <= 365)) ? 'İndirim geçerlilik süresi 1–365 gün olmalı'
        : (c.disc_pct > 0) !== (c.disc_rides > 0) ? 'Yolculuk indirimi için hem yüzde hem yolculuk sayısı gir'
        : !(c.bonus > 0 || c.bonus_pct > 0 || (c.disc_pct > 0 && c.disc_rides > 0)) ? 'Kampanya bir şey kazandırmalı: hediye bakiye ya da yolculuk indirimi'
        : (c.starts_at && c.ends_at && c.ends_at <= c.starts_at) ? 'Bitiş tarihi başlangıçtan sonra olmalı' : '';
      if (bad) return jsonC({ ok: false, error: bad }, 400, origin);
      if (!c.disc_days) c.disc_days = 30;
      const now = Date.now(), cid = old ? old.id : crypto.randomUUID();
      if (old) {
        await env.DB.prepare(
          `UPDATE wallet_campaigns SET title = ?, note = ?, min_amount = ?, bonus = ?, bonus_pct = ?, bonus_max = ?, disc_pct = ?, disc_rides = ?, disc_max = ?,
             disc_days = ?, once = ?, active = ?, starts_at = ?, ends_at = ?, updated = ? WHERE id = ?`
        ).bind(c.title, c.note, c.min_amount, c.bonus, c.bonus_pct, c.bonus_max, c.disc_pct, c.disc_rides, c.disc_max, c.disc_days, c.once, c.active,
          c.starts_at, c.ends_at, now, cid).run();
      } else {
        await env.DB.prepare(
          `INSERT INTO wallet_campaigns (id, title, note, min_amount, bonus, bonus_pct, bonus_max, disc_pct, disc_rides, disc_max, disc_days, once, active,
             starts_at, ends_at, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(cid, c.title, c.note, c.min_amount, c.bonus, c.bonus_pct, c.bonus_max, c.disc_pct, c.disc_rides, c.disc_max, c.disc_days, c.once, c.active,
          c.starts_at, c.ends_at, now, now).run();
      }
      const row = await env.DB.prepare('SELECT * FROM wallet_campaigns WHERE id = ?').bind(cid).first();
      return jsonC({ ok: true, campaign: { ...publicCampaign(row), active: !!row.active } }, 200, origin);
    }
    if (path === '/api/admin/wallet/campaign/delete' && method === 'POST') {
      // kayıt silinmez (geçmiş yüklemeler kampanyaya bağlı), yalnız listeden kalkar; verilmiş haklar geçerli kalır
      const r = await env.DB.prepare('UPDATE wallet_campaigns SET deleted = 1, active = 0, updated = ? WHERE id = ? AND deleted = 0').bind(Date.now(), str(body.id, 60)).run();
      if (!r.meta || !r.meta.changes) return jsonC({ ok: false, error: 'Kampanya bulunamadı' }, 404, origin);
      return jsonC({ ok: true }, 200, origin);
    }
    // yolcu bakiyesi düzeltme / iade: + ekler, − düşer; gerekçe zorunlu, bakiye eksiye düşemez
    if (path === '/api/admin/passenger/wallet' && method === 'POST') {
      const id = str(body.id, 60);
      const p = await env.DB.prepare('SELECT id, status, COALESCE(wallet_cash, 0) AS cash, COALESCE(wallet_bonus, 0) AS bonus FROM passengers WHERE id = ?').bind(id).first();
      if (!p || p.status === 'deleted') return jsonC({ ok: false, error: 'Yolcu bulunamadı' }, 404, origin);
      const cash = r2(body.cash), bonus = r2(body.bonus), note = str(body.note, 300);
      const kind = body.kind === 'iade' ? 'iade' : 'duzeltme';
      if (!cash && !bonus) return jsonC({ ok: false, error: 'Tutar gir' }, 400, origin);
      if (Math.abs(cash) > 100000 || Math.abs(bonus) > 100000) return jsonC({ ok: false, error: 'Tutar çok büyük' }, 400, origin);
      if (note.length < 3) return jsonC({ ok: false, error: 'Gerekçeyi yaz' }, 400, origin);
      if (kind === 'iade' && !(cash < 0 && !bonus)) return jsonC({ ok: false, error: 'İade yalnız yüklenen bakiyeden düşülür (hediye bakiye iade edilmez)' }, 400, origin);
      const r = await env.DB.prepare(
        `UPDATE passengers SET wallet_cash = ROUND(COALESCE(wallet_cash, 0) + ?, 2), wallet_bonus = ROUND(COALESCE(wallet_bonus, 0) + ?, 2)
         WHERE id = ? AND COALESCE(wallet_cash, 0) + ? >= -0.001 AND COALESCE(wallet_bonus, 0) + ? >= -0.001`
      ).bind(cash, bonus, id, cash, bonus).run();
      if (!r.meta || !r.meta.changes) return jsonC({ ok: false, error: 'Bakiye eksiye düşemez (yüklenen ' + trMoney(p.cash) + ', hediye ' + trMoney(p.bonus) + ')' }, 400, origin);
      await walletTx(env, { pax: id, kind, cash, bonus, title: kind === 'iade' ? 'Bakiye iadesi' : 'Yönetici düzeltmesi', note, by: 'yonetici' });
      return jsonC({ ok: true, wallet: await walletOf(env, id) }, 200, origin);
    }

    if (path === '/api/admin/passengers' && method === 'GET') {
      const rows = await env.DB.prepare(
        `SELECT p.id, p.name, p.email, p.phone, p.status, p.status_reason, p.created, p.updated,
           (SELECT COUNT(*) FROM rides r WHERE r.passenger_id = p.id) AS rides,
           (SELECT COUNT(*) FROM rides r WHERE r.passenger_id = p.id AND r.status = 'done') AS done,
           (SELECT COALESCE(SUM(fare + tip), 0) FROM rides r WHERE r.passenger_id = p.id AND r.status = 'done') AS spent,
           (SELECT MAX(created) FROM rides r WHERE r.passenger_id = p.id) AS last_ride,
           (SELECT COUNT(*) FROM complaints c WHERE c.passenger_id = p.id) AS complaints,
           (SELECT COUNT(*) FROM complaints c WHERE c.passenger_id = p.id AND c.status IN ('yeni', 'inceleniyor')) AS complaints_open,
           (SELECT COALESCE(AVG(pax_stars), 0) FROM rides r WHERE r.passenger_id = p.id AND r.pax_stars > 0) AS pax_rating,
           (SELECT COUNT(*) FROM rides r WHERE r.passenger_id = p.id AND r.pax_stars > 0) AS pax_rated
         FROM passengers p WHERE p.status != 'deleted' ORDER BY p.created DESC LIMIT 2000`
      ).all();
      return jsonC({ ok: true, passengers: rows.results || [] }, 200, origin);
    }

    if (path === '/api/admin/passenger' && method === 'GET') {
      const id = str(url.searchParams.get('id'), 60);
      const p = await env.DB.prepare('SELECT * FROM passengers WHERE id = ?').bind(id).first();
      if (!p) return jsonC({ ok: false, error: 'Yolcu bulunamadı' }, 404, origin);
      const { pw, tok_ver, card_user_key, card_token, identity_enc, identity_iv, ...pub } = p;
      pub.card = savedCard(p);
      const charges = await env.DB.prepare(
        `SELECT c.*, d.name AS driver_name, cd.name AS collector_name FROM pax_charges c LEFT JOIN drivers d ON d.id = c.driver_id
         LEFT JOIN drivers cd ON cd.id = c.collector_driver_id WHERE c.passenger_id = ? ORDER BY c.created DESC LIMIT 100`
      ).bind(id).all();
      const rides = await env.DB.prepare(
        `SELECT id, code, status, pickup, dest_label, vehicle, fare, tip, stars, dist, dur, payment, paid,
                driver_id, driver_name, driver_plate, early, created, updated
         FROM rides WHERE passenger_id = ? ORDER BY created DESC LIMIT 200`
      ).bind(id).all();
      const complaints = await env.DB.prepare(
        `SELECT c.*, d.name AS driver_name, r.code AS ride_code, r.pickup, r.dest_label, r.created AS ride_created
         FROM complaints c LEFT JOIN drivers d ON d.id = c.driver_id LEFT JOIN rides r ON r.id = c.ride_id
         WHERE c.passenger_id = ? ORDER BY c.created DESC`
      ).bind(id).all();
      const notes = await env.DB.prepare(
        "SELECT id, sender, sender_name, ride_id, reason, title, body, read_at, created FROM notifications WHERE uid = ? AND role = 'p' ORDER BY created DESC LIMIT 100"
      ).bind(id).all();
      const sum = await env.DB.prepare(
        `SELECT COUNT(*) AS rides, COALESCE(SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END), 0) AS done,
                COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled,
                COALESCE(SUM(CASE WHEN status = 'done' THEN fare + tip ELSE 0 END), 0) AS spent
         FROM rides WHERE passenger_id = ?`
      ).bind(id).first();
      const wtx = await env.DB.prepare(
        'SELECT kind, cash, bonus, ride_code, title, note, by, created FROM wallet_tx WHERE passenger_id = ? ORDER BY created DESC LIMIT 100'
      ).bind(id).all();
      const wperks = await env.DB.prepare('SELECT title, pct, max_per_ride, rides_total, rides_left, expires_at, created FROM pax_perks WHERE passenger_id = ? ORDER BY created DESC LIMIT 30').bind(id).all();
      const wtop = await env.DB.prepare(
        "SELECT provider, amount, status, error, grant_json, created FROM pax_payments WHERE passenger_id = ? AND kind = 'bakiye' ORDER BY created DESC LIMIT 30"
      ).bind(id).all();
      return jsonC({ ok: true, passenger: pub, rides: rides.results || [], complaints: complaints.results || [], charges: charges.results || [],
        wallet: { ...(await walletOf(env, id)), tx: wtx.results || [], perks: wperks.results || [], topups: wtop.results || [] },
        notifications: notes.results || [], summary: sum, mailReady: mailReady(env),
        complaintReasons: COMPLAINT_REASONS, notifyReasons: NOTIFY_REASONS }, 200, origin);
    }

    if (path === '/api/admin/passenger/update' && method === 'POST') {
      const id = str(body.id, 60);
      const p = await env.DB.prepare('SELECT * FROM passengers WHERE id = ?').bind(id).first();
      if (!p) return jsonC({ ok: false, error: 'Yolcu bulunamadı' }, 404, origin);
      const f = body.fields || {};
      const next = {
        name: f.name != null ? str(f.name, 40) : p.name,
        email: f.email != null ? normEmail(f.email) : p.email,
        phone: f.phone != null ? normPhone(f.phone) : p.phone,
        note: f.note != null ? str(f.note, 1000) : (p.note || ''),
        status: f.status != null ? (PAX_STATUS.includes(f.status) ? f.status : null) : p.status,
        reason: f.reason != null ? str(f.reason, 300) : (p.status_reason || '')
      };
      if (!next.status) return jsonC({ ok: false, error: 'Durum geçersiz' }, 400, origin);
      if (next.name.length === 1) return jsonC({ ok: false, error: 'Ad soyad en az 2 karakter olmalı' }, 400, origin);
      if (!validEmail(next.email)) return jsonC({ ok: false, error: 'Geçerli bir e-posta yaz' }, 400, origin);
      if (f.phone != null && str(f.phone, 30) && !next.phone) return jsonC({ ok: false, error: 'Geçerli bir cep telefonu yaz (05xx xxx xx xx)' }, 400, origin);
      if (next.email !== p.email && (await env.DB.prepare('SELECT id FROM passengers WHERE email = ? AND id != ?').bind(next.email, id).first())) {
        return jsonC({ ok: false, error: 'Bu e-posta başka bir üyede kayıtlı' }, 409, origin);
      }
      if (next.phone && next.phone !== p.phone && (await env.DB.prepare('SELECT id FROM passengers WHERE phone = ? AND id != ?').bind(next.phone, id).first())) {
        return jsonC({ ok: false, error: 'Bu telefon başka bir üyede kayıtlı' }, 409, origin);
      }
      if (next.status !== 'active' && next.status !== p.status && next.reason.length < 3) {
        return jsonC({ ok: false, error: next.status === 'blocked' ? 'Engelleme gerekçesini yaz' : 'Pasife alma gerekçesini yaz' }, 400, origin);
      }
      if (next.status === 'active') next.reason = '';
      let pwSql = '', pwArgs = [];
      if (f.password) {
        if (String(f.password).length < 8 || String(f.password).length > 200) return jsonC({ ok: false, error: 'Şifre en az 8 karakter olmalı' }, 400, origin);
        pwSql = ', pw = ?, tok_ver = COALESCE(tok_ver, 0) + 1'; pwArgs = [await hashPassword(String(f.password))];
      }
      const now = Date.now();
      const statusAt = next.status !== p.status ? now : (p.status_at || null);
      const verified = next.phone === p.phone ? p.phone_verified : 0;
      await env.DB.prepare(
        `UPDATE passengers SET name = ?, email = ?, phone = ?, phone_verified = ?, note = ?, status = ?, status_reason = ?, status_at = ?, updated = ?${pwSql} WHERE id = ?`
      ).bind(next.name, next.email, next.phone, verified, next.note, next.status, next.reason, statusAt, now, ...pwArgs, id).run();
      let cancelled = 0;
      if (next.status !== 'active' && p.status === 'active') {
        // pasif / engelli yolcunun henüz sürücü bulmamış çağrısı kapatılır
        const c = await env.DB.prepare("UPDATE rides SET status = 'cancelled', updated = ? WHERE passenger_id = ? AND status = 'searching'").bind(now, id).run();
        cancelled = (c.meta && c.meta.changes) || 0;
      }
      return jsonC({ ok: true, status: next.status, cancelled }, 200, origin);
    }

    if (path === '/api/admin/passenger/notify' && method === 'POST') {
      const title = str(body.title, 80), text = str(body.body, 1000);
      if (title.length < 2) return jsonC({ ok: false, error: 'Başlık yaz' }, 400, origin);
      if (text.length < 3) return jsonC({ ok: false, error: 'Mesajı yaz' }, 400, origin);
      const now = Date.now();
      if (body.all) {
        // tüm aktif üyelere uygulama içi bildirim (e-posta toplu gönderilmez)
        const r = await env.DB.prepare(
          `INSERT INTO notifications (id, uid, sender, sender_id, sender_name, ride_id, reason, title, body, created)
           SELECT lower(hex(randomblob(16))), id, 'admin', '', 'HeroTaksi', '', 'toplu', ?, ?, ? FROM passengers WHERE status = 'active'`
        ).bind(title, text, now).run();
        return jsonC({ ok: true, sent: (r.meta && r.meta.changes) || 0 }, 200, origin);
      }
      const p = await env.DB.prepare('SELECT id, name, email FROM passengers WHERE id = ?').bind(str(body.id, 60)).first();
      if (!p) return jsonC({ ok: false, error: 'Yolcu bulunamadı' }, 404, origin);
      await env.DB.prepare(
        `INSERT INTO notifications (id, uid, sender, sender_id, sender_name, ride_id, reason, title, body, created)
         VALUES (?, ?, 'admin', '', 'HeroTaksi', '', '', ?, ?, ?)`
      ).bind(crypto.randomUUID(), p.id, title, text, now).run();
      let mailed = false;
      if (body.email && mailReady(env)) {
        const e = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        const hi = p.name ? 'Merhaba ' + p.name.split(' ')[0] + ',' : 'Merhaba,';
        try {
          mailed = await sendMail(env, p.email, title + ' · HeroTaksi', hi + '\n\n' + text + '\n\nHeroTaksi',
            '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#0b0f14">' + MAIL_LOGO +
            '<p>' + e(hi) + '</p><p><b>' + e(title) + '</b></p><p style="white-space:pre-line">' + e(text) + '</p></div>');
        } catch (err) { mailed = false; }
      }
      return jsonC({ ok: true, sent: 1, mailed }, 200, origin);
    }

    if (path === '/api/admin/driver/notify' && method === 'POST') {
      const title = str(body.title, 80), text = str(body.body, 1000);
      if (title.length < 2) return jsonC({ ok: false, error: 'Başlık yaz' }, 400, origin);
      if (text.length < 3) return jsonC({ ok: false, error: 'Mesajı yaz' }, 400, origin);
      const now = Date.now();
      if (body.all) {
        const r = await env.DB.prepare(
          "INSERT INTO notifications (id, uid, role, sender, sender_name, reason, title, body, created) SELECT lower(hex(randomblob(16))), id, 'd', 'admin', 'HeroTaksi', 'duyuru', ?, ?, ? FROM drivers WHERE status = 'active'"
        ).bind(title, text, now).run();
        return jsonC({ ok: true, sent: (r.meta && r.meta.changes) || 0 }, 200, origin);
      }
      const d = await env.DB.prepare("SELECT id FROM drivers WHERE id = ? AND status != 'deleted'").bind(str(body.id, 60)).first();
      if (!d) return jsonC({ ok: false, error: 'Sürücü bulunamadı' }, 404, origin);
      await env.DB.prepare(
        "INSERT INTO notifications (id, uid, role, sender, sender_name, reason, title, body, created) VALUES (?, ?, 'd', 'admin', 'HeroTaksi', 'duyuru', ?, ?, ?)"
      ).bind(crypto.randomUUID(), d.id, title, text, now).run();
      return jsonC({ ok: true, sent: 1 }, 200, origin);
    }

    if (path === '/api/admin/complaints' && method === 'GET') {
      const rows = await env.DB.prepare(
        `SELECT c.*, d.name AS driver_name, p.name AS passenger_name, p.email AS passenger_email, p.status AS passenger_status,
                r.code AS ride_code, r.pickup, r.dest_label, r.created AS ride_created
         FROM complaints c LEFT JOIN drivers d ON d.id = c.driver_id LEFT JOIN passengers p ON p.id = c.passenger_id
         LEFT JOIN rides r ON r.id = c.ride_id ORDER BY c.created DESC LIMIT 500`
      ).all();
      return jsonC({ ok: true, complaints: rows.results || [], reasons: COMPLAINT_REASONS }, 200, origin);
    }

    if (path === '/api/admin/complaint/update' && method === 'POST') {
      const st = COMPLAINT_STATUS.includes(body.status) ? body.status : null;
      if (!st) return jsonC({ ok: false, error: 'Durum geçersiz' }, 400, origin);
      const r = await env.DB.prepare('UPDATE complaints SET status = ?, admin_note = ?, updated = ? WHERE id = ?')
        .bind(st, str(body.note, 1000), Date.now(), str(body.id, 60)).run();
      if (!r.meta || !r.meta.changes) return jsonC({ ok: false, error: 'Şikâyet bulunamadı' }, 404, origin);
      return jsonC({ ok: true }, 200, origin);
    }

    if (path === '/api/admin/lost/update' && method === 'POST') {
      const status = ['yeni', 'iletildi', 'bulundu', 'kapandi'].includes(body.status) ? body.status : 'yeni';
      await env.DB.prepare('UPDATE lost_items SET status = ?, admin_note = ?, updated = ? WHERE id = ?')
        .bind(status, str(body.note, 500), Date.now(), str(body.id, 60)).run();
      return jsonC({ ok: true }, 200, origin);
    }
  }

  // --- yönetim paneli: çağrı ayarları ---
  if (path === '/api/admin/settings' && method === 'GET') {
    const token = request.headers.get('x-admin-token') || '';
    if (!(await checkToken(env, token))) return jsonC({ ok: false, error: 'Oturum geçersiz' }, 401, origin);
    const cfg = await getCfg(env);
    let driverCodeDefault = true;
    try {
      const row = await env.DB.prepare('SELECT driver_hash FROM settings WHERE id = 1').first();
      driverCodeDefault = !(row && row.driver_hash);
    } catch (e) { /* yoksay */ }
    const arow = await env.DB.prepare('SELECT email FROM admin WHERE id = 1').first();
    return jsonC({ ok: true, acceptSec: cfg.acceptSec, rounds: cfg.rounds,
      minSec: MIN_ACCEPT_SEC, maxSec: MAX_ACCEPT_SEC, minRounds: MIN_ROUNDS, maxRounds: MAX_ROUNDS_LIMIT,
      driverCodeDefault, recoveryEmail: (arow && arow.email) || '', recoveryFromEnv: !(arow && arow.email) && !!env.ADMIN_EMAIL,
      mailReady: mailReady(env), smsConfigured: smsConfigured(env), smsEnabled: await smsEnabled(env),
      card: await cardStatus(env) }, 200, origin);
  }
  if (path === '/api/admin/settings' && method === 'POST') {
    const token = request.headers.get('x-admin-token') || '';
    if (!(await checkToken(env, token))) return jsonC({ ok: false, error: 'Oturum geçersiz' }, 401, origin);
    const saved = await saveCfg(env, body.acceptSec, body.rounds);
    return jsonC({ ok: true, acceptSec: saved.acceptSec, rounds: saved.rounds }, 200, origin);
  }

  // --- yönetim paneli: sürücü giriş kodu ---


  // --- çağrı ayarları (herkese açık okuma, değiştirme yalnız yönetici) ---
  if (path === '/api/settings' && method === 'GET') {
    const cfg = await getCfg(env);
    return json({ ok: true, acceptSec: cfg.acceptSec, rounds: cfg.rounds,
      minSec: MIN_ACCEPT_SEC, maxSec: MAX_ACCEPT_SEC, minRounds: MIN_ROUNDS, maxRounds: MAX_ROUNDS_LIMIT });
  }
  if (path === '/api/settings' && method === 'POST') {
    const token = request.headers.get('x-admin-token') || '';
    if (!(await checkToken(env, token))) return jsonC({ ok: false, error: 'Bu ayarı yalnızca yönetici değiştirebilir' }, 401, origin);
    const saved = await saveCfg(env, body.acceptSec, body.rounds);
    return jsonC({ ok: true, acceptSec: saved.acceptSec, rounds: saved.rounds }, 200, origin);
  }

  const cfg = await getCfg(env);
  const windowMs = cfg.acceptSec * 1000;
  const maxRounds = cfg.rounds;

  // --- çağrı oluştur (yolcu) ---
  if (path === '/api/ride' && method === 'POST') {
    const pg = await paxGate(env, request, body, 'Taksi çağırmak için üye girişi yap');
    if (pg.res) return pg.res;
    const pax = pg.u;
    const pla = coord(body.pickup_lat, 90), plo = coord(body.pickup_lon, 180);
    const dla = coord(body.dest_lat, 90), dlo = coord(body.dest_lon, 180);
    // ad ve telefon üyelikten gelir; yolcunun gönderdiği değerler kullanılmaz
    const client = str(pax.name, 40) || 'Yolcu', phone = String(pax.phone || '').replace(/[^0-9+]/g, '').slice(0, 16);
    if (pla == null || plo == null || dla == null || dlo == null) return json({ ok: false, error: 'Alınış ve varış noktası gerekli' }, 400);
    if (str(body.pickup, 120).length < 2 || str(body.dest_label, 120).length < 2) return json({ ok: false, error: 'Adres eksik' }, 400);
    if (!TARIFFS[body.vehicle]) return json({ ok: false, error: 'Taksi türü geçersiz' }, 400);
    const rawStops = Array.isArray(body.stops) ? body.stops : [];
    if (rawStops.length > MAX_STOPS) return json({ ok: false, error: 'En fazla ' + MAX_STOPS + ' ara durak eklenebilir' }, 400);
    const stops = [];
    for (const st of rawStops) {
      const la = coord(st && st.lat, 90), lo = coord(st && st.lon, 180), label = str(st && st.label, 120);
      if (la == null || lo == null || label.length < 2) return json({ ok: false, error: 'Ara durak adresi eksik' }, 400);
      stops.push({ label, lat: la, lon: lo });
    }
    // kuş uçuşu mesafe: alınış → duraklar → varış
    const legs = [[pla, plo]].concat(stops.map(x => [x.lat, x.lon]), [[dla, dlo]]);
    let crow = 0;
    for (let i = 1; i < legs.length; i++) crow += haversineKm(legs[i - 1][0], legs[i - 1][1], legs[i][0], legs[i][1]);
    // Türkiye içinde her yere gidilebilir (ör. İstanbul → Hatay); Türkiye'nin en uzak iki ucu arası ~1.700 km
    if (crow > 2000) return json({ ok: false, error: 'Yolculuk mesafesi çok uzun' }, 400);
    const dist = Math.min(Math.max(num(body.dist), crow), crow * 3 + 2);
    const dur = Math.min(Math.max(num(body.dur), 1), 3000); // şehirlerarası yolculuk 30+ saat sürebilir
    // sahte çağrı koruması: aynı numaradan aynı anda tek açık çağrı, 10 dakikada en fazla 3; aynı IP'den 10 dakikada en fazla 30
    const ip = request.headers.get('cf-connecting-ip') || '';
    const since = Date.now() - 10 * 60000;
    // rezervasyon (ileri tarihli yolculuk): en az 30 dk, en çok 7 gün sonrası
    let schedAt = 0, resFee = 0;
    if (body.sched_at != null && body.sched_at !== '' && body.sched_at !== 0) {
      const fc = await feeCfg(env);
      if (!fc.res_enabled) return json({ ok: false, error: 'Rezervasyon şu an kapalı' }, 400);
      schedAt = Math.round(num(body.sched_at));
      const lead = schedAt - Date.now();
      if (!(lead >= RES_MIN_LEAD - 60000)) return json({ ok: false, error: 'Rezervasyon en az 30 dakika sonrası için yapılabilir' }, 400);
      if (lead > RES_MAX_AHEAD) return json({ ok: false, error: 'Rezervasyon en çok 7 gün sonrası için yapılabilir' }, 400);
      const ro = await env.DB.prepare("SELECT COUNT(*) AS n FROM rides WHERE passenger_id = ? AND status = 'scheduled'").bind(pax.id).first();
      if (ro && ro.n >= RES_MAX_OPEN) return json({ ok: false, error: 'En fazla ' + RES_MAX_OPEN + ' bekleyen rezervasyonun olabilir' }, 429);
      resFee = r2(fc.res_fee);
    }
    // sınırlar üyelik başına sayılır (telefon artık isteğe bağlı)
    const open = schedAt ? null : await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM rides WHERE passenger_id = ? AND status IN ('searching', 'accepted', 'arriving', 'arrived', 'riding')`
    ).bind(pax.id).first();
    if (open && open.n > 0) return json({ ok: false, error: 'Zaten açık bir çağrın var' }, 429);
    const recent = await env.DB.prepare(
      `SELECT SUM(CASE WHEN passenger_id = ? AND (sched_at IS NULL OR sched_at = 0) THEN 1 ELSE 0 END) AS byPhone,
              SUM(CASE WHEN client_ip = ? AND client_ip != '' THEN 1 ELSE 0 END) AS byIp
       FROM rides WHERE created > ?`
    ).bind(pax.id, ip, since).first();
    const ipLimit = Number(env.RIDE_IP_LIMIT) || 30; // mobil operatörler çok kullanıcıyı aynı IP arkasında toplar
    // rezervasyonların kendi sınırı var (en fazla RES_MAX_OPEN bekleyen); kişi başı 10 dk sınırı hemen çağrılar için
    const byPhone = schedAt ? 0 : num(recent && recent.byPhone);
    if (recent && (byPhone >= 3 || recent.byIp >= ipLimit)) {
      return json({ ok: false, error: 'Çok fazla çağrı açtın. Birkaç dakika sonra tekrar dene.' }, 429);
    }
    const id = crypto.randomUUID();
    const code = await freshCode(env);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO rides (id, code, status, pickup, dest_label, vehicle, fare, dist, dur, client, client_phone,
         pickup_lat, pickup_lon, dest_lat, dest_lon, client_ip, passenger_id, stops, stop_idx, created, updated, sched_at, res_fee, pay_pref)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
    ).bind(
      id,
      code,
      schedAt ? 'scheduled' : 'searching',
      str(body.pickup, 120),
      str(body.dest_label, 120),
      body.vehicle,
      fareEstimate(dist, dur, body.vehicle).est,
      Math.round(dist * 10) / 10,
      Math.round(dur),
      client,
      phone,
      pla, plo, dla, dlo,
      ip,
      pax.id,
      stops.length ? JSON.stringify(stops) : '',
      now,
      now,
      schedAt || null,
      resFee,
      PAYMENTS.includes(body.pay) ? body.pay : ''
    ).run();
    if (!schedAt && ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(notifyDriversOfNewRide(env, { id, vehicle: body.vehicle }).catch(error => console.error('APNs call push failed', error && error.message ? error.message : 'unknown')));
    }
    return json({ ok: true, id, code, scheduled: !!schedAt, sched_at: schedAt || null, res_fee: resFee });
  }

  // --- yolcu: eşleşen sürücünün fotoğrafı (yalnızca çağrı numarasını bilen görür) ---
  if (path === '/api/ride/photo' && method === 'GET') {
    const id = str(url.searchParams.get('id'), 60);
    const exp = Number(url.searchParams.get('exp'));
    const sig = str(url.searchParams.get('sig'), 100);
    const row = await env.DB.prepare('SELECT driver_id, passenger_id, status FROM rides WHERE id = ?').bind(id).first();
    // Fotoğraf bağlantısı yalnızca yetkili yolculuk sorgusundan üretilen, iki dakikalık imzalı URL ile açılır.
    // Yolculuk ID'sini bilmek tek başına sürücü fotoğrafına erişim sağlamaz.
    if (!row || !row.driver_id || !row.passenger_id ||
        !['accepted', 'arriving', 'arrived', 'riding', 'done'].includes(row.status) ||
        !Number.isSafeInteger(exp) || exp <= Date.now() || exp > Date.now() + 2 * 60 * 1000 + 5000) {
      return new Response('', { status: 404, headers: { 'cache-control': 'no-store' } });
    }
    const expected = await signDrv(env, 'ride-photo|' + id + '|' + row.passenger_id + '|' + exp);
    if (!sig || sig !== expected) return new Response('', { status: 404, headers: { 'cache-control': 'no-store' } });
    const d = await env.DB.prepare('SELECT photo FROM drivers WHERE id = ?').bind(row.driver_id).first();
    if (!d || !d.photo) return new Response('', { status: 404, headers: { 'cache-control': 'no-store' } });
    const bin = atob(d.photo), arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Response(arr, { headers: {
    'content-type': 'image/jpeg', 'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY', 'strict-transport-security': 'max-age=31536000'
  } });
  }

  // --- çağrı durumu (yolcu yoklar) ---
  if (path === '/api/ride' && method === 'GET') {
    const id = str(url.searchParams.get('id'), 60);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);

    // Yolculuk ayrıntıları yalnızca çağrının sahibi olan yolcuya veya atanmış sürücüye verilir.
    // ID tek başına yetki değildir; eski/üyeliksiz kayıtlar da oturumsuz okunamaz.
    const pax = await checkPassenger(env, passengerTokenOf(request, {}));
    const drv = await checkDriver(env, driverTokenOf(request, {}));
    const isPassengerOwner = !!(pax && row.passenger_id && pax.id === row.passenger_id);
    const isDriverOwner = !!(drv && row.driver_id && drv.id === row.driver_id);
    if (!isPassengerOwner && !isDriverOwner) {
      const authenticated = !!(pax || drv);
      try { console.warn('yetkisiz yolculuk görüntüleme'); } catch (e) {}
      return json({ ok: false, error: authenticated ? 'Bu yolculuğu görüntüleme yetkin yok' : 'Yolculuk bilgisi için giriş yapmalısın', login: !authenticated }, authenticated ? 403 : 401);
    }

    let queueState = await env.DB.prepare(
      "SELECT id, status, created FROM ride_queue WHERE ride_id = ? AND status IN ('accepted','approaching') ORDER BY created DESC LIMIT 1"
    ).bind(row.id).first();
    if (queueState && Date.now() - num(queueState.created) >= STALE_MS) {
      const expiredAt = Date.now();
      await env.DB.prepare("UPDATE ride_queue SET status='expired', cancel_reason='queue_timeout', updated=? WHERE id=? AND status IN ('accepted','approaching')").bind(expiredAt, queueState.id).run();
      await env.DB.prepare("UPDATE rides SET updated=? WHERE id=? AND status='searching'").bind(expiredAt, row.id).run();
      queueState = null;
      row.updated = expiredAt;
    }
    let rebroadcast = false;
    if (row.status === 'searching' && !row.sched_at && !queueState) {
      const now = Date.now();
      if (now - row.updated >= windowMs) {
        const rounds = (row.rounds || 0) + 1;
        if (rounds < maxRounds) {
          // süre doldu: çağrıyı yeni bir tura taşı (başka sürücülere yeniden düşer)
          await env.DB.prepare('UPDATE rides SET updated = ?, rounds = ? WHERE id = ?')
            .bind(now, rounds, row.id).run();
          row.updated = now;
          row.rounds = rounds;
          rebroadcast = true;
        } else {
          // turlar bitti: sürücü bulunamadı
          await env.DB.prepare(`UPDATE rides SET status = 'expired', updated = ? WHERE id = ?`)
            .bind(now, row.id).run();
          row.status = 'expired';
          queuePassengerPush(ctx, env, row.id, 'expired');
        }
      }
    }

    if (row.driver_id) {
      const ph = await env.DB.prepare("SELECT photo_at FROM drivers WHERE id = ? AND photo IS NOT NULL AND photo != ''").bind(row.driver_id).first();
      row._photo_at = ph ? (ph.photo_at || 1) : 0;
      if (row._photo_at && row.passenger_id) {
        const exp = Date.now() + 2 * 60 * 1000;
        const sig = await signDrv(env, 'ride-photo|' + row.id + '|' + row.passenger_id + '|' + exp);
        row._photo_url = '/api/ride/photo?id=' + encodeURIComponent(row.id) + '&exp=' + exp + '&sig=' + encodeURIComponent(sig) + '&v=' + row._photo_at;
      }
    }
    const out = publicRide(row, false, windowMs);
    if (isPassengerOwner && queueState && row.status === 'searching') {
      out.status = 'queued';
      out.queue_status = 'driver_finishing_current_trip';
      out.driver = null;
    }
    out.rebroadcast = rebroadcast;
    if (row.no_show || row.cancel_reason === 'yolcu_iptal_ucretli') {
      const fch = await env.DB.prepare('SELECT amount, status, method FROM pax_charges WHERE ride_id = ? ORDER BY created DESC LIMIT 1').bind(row.id).first();
      if (fch) out.fee = { amount: fch.amount, paid: fch.status === 'odendi', method: fch.method };
    }
    if (['accepted', 'arriving', 'arrived'].includes(row.status)) {
      const fc = await feeCfg(env);
      if (row.status === 'arrived') out.noshow = { fee: fc.enabled ? fc.cancel_fee : 0, wait_min: fc.wait_min };
      out.cancel = paxCancelFee(row, fc, Date.now());
    }
    return json({ ok: true, ride: out });
  }

  // --- sürücü: açık çağrılar ---
  if (path === '/api/driver/feed' && method === 'GET') {
    const fdrv = await checkDriver(env, driverTokenOf(request, {}));
    if (!fdrv) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    // Sürücünün süren bir yolculuğu varsa (uygulama kapanıp açıldıysa) onu geri ver; yeni çağrı gösterme.
    const act = await driverActiveRide(env, fdrv.id);
    if (!act) { const sg = await requireActiveShift(env, fdrv.id); if (!sg.ok) return json({ ok:true, rides:[], note:sg.code==='shift_required'?'vardiya-yok':sg.code }); }
    if (act) {
      let queuedOffer = null;
      const queueVehicle = await activeVehicle(env, fdrv.id);
      if (act.status === 'riding' && num(act.dist) > 0 && num(act.trip_pts) > 0 && num(act.trip_km) / num(act.dist) >= 0.80
          && queueVehicle && queueVehicle.class === act.vehicle && (await requireActiveShift(env, fdrv.id)).ok) {
        const queueRows = await env.DB.prepare(
          `SELECT r.* FROM rides r
           WHERE r.status = 'searching' AND r.updated > ? AND r.vehicle = ?
             AND NOT EXISTS (SELECT 1 FROM ride_queue q WHERE q.ride_id = r.id AND q.status IN ('accepted','approaching'))
             AND NOT EXISTS (SELECT 1 FROM ride_queue q2 WHERE q2.ride_id = r.id AND q2.driver_id = ? AND q2.current_ride_id = ?
               AND q2.cancel_reason IN ('driver_cancelled','queue_timeout'))
           ORDER BY r.created ASC LIMIT 60`
        ).bind(Date.now() - windowMs, act.vehicle, fdrv.id, act.id).all();
        const queueRadius = [3, 6, 10, 20];
        const queueKnown = fdrv.last_lat != null && fdrv.last_at && Date.now() - fdrv.last_at < 10 * 60000;
        let queueList = (queueRows.results || []).map(r => ({
          r,
          km: queueKnown && r.pickup_lat != null ? haversineKm(fdrv.last_lat, fdrv.last_lon, r.pickup_lat, r.pickup_lon) : null
        }));
        if (queueKnown) {
          queueList = queueList.filter(x => x.km == null || x.km <= queueRadius[Math.min(x.r.rounds || 0, queueRadius.length - 1)]);
          queueList.sort((a, b) => (a.km == null ? 99 : a.km) - (b.km == null ? 99 : b.km));
        }
        const queuePriority = priorityNow();
        if (num(fdrv.level_idx) < queuePriority.minLevel && queueList.length) {
          const priorityAt = Date.now(), priorityKeep = [];
          for (const x of queueList) {
            const fresh = !(x.r.rounds > 0) && !x.r.sched_at && priorityAt - x.r.updated < queuePriority.sec * 1000;
            if (fresh && (await priorityDriverNear(env, x.r, queuePriority.minLevel, queueRadius[0]))) continue;
            priorityKeep.push(x);
          }
          queueList = priorityKeep;
        }
        const queued = queueList[0];
        if (queued) queuedOffer = Object.assign(publicRide(queued.r, true, windowMs), {
          pickupKm: queued.km == null ? null : Math.round(queued.km * 10) / 10
        });
      }
      const reserved = await env.DB.prepare(
        "SELECT r.* FROM ride_queue q JOIN rides r ON r.id = q.ride_id WHERE q.current_ride_id = ? AND q.driver_id = ? AND q.status IN ('accepted','approaching') LIMIT 1"
      ).bind(act.id, fdrv.id).first();
      if (reserved) queuedOffer = null;
      return json({
        ok: true, located: true, rides: [], active: publicRide(act, true, windowMs),
        queued_offer: queuedOffer,
        queued_job: reserved ? { id: reserved.id, pickup: reserved.pickup, dest_label: reserved.dest_label, status: 'queued' } : null
      });
    }
    const veh = await activeVehicle(env, fdrv.id);
    if (!veh) return json({ ok: true, rides: [], note: 'arac-yok' });
    const rows = await env.DB.prepare(
      `SELECT * FROM rides r WHERE r.status = 'searching' AND r.updated > ? AND r.vehicle = ? AND NOT EXISTS (SELECT 1 FROM ride_queue q WHERE q.ride_id = r.id AND q.status IN ('accepted','approaching')) ORDER BY r.created DESC LIMIT 60`
    ).bind(Date.now() - windowMs, veh.class).all();
    // Yakındaki sürücüye öncelik: çağrı her turda daha geniş bir alana açılır (3 → 6 → 10 → 20 km)
    const RADIUS = [3, 6, 10, 20];
    const known = fdrv.last_lat != null && fdrv.last_at && Date.now() - fdrv.last_at < 10 * 60000;
    let list = (rows.results || []).map(r => {
      const km = known && r.pickup_lat != null ? haversineKm(fdrv.last_lat, fdrv.last_lon, r.pickup_lat, r.pickup_lon) : null;
      return { r, km };
    });
    if (known) {
      list = list.filter(x => x.km == null || x.km <= RADIUS[Math.min(x.r.rounds || 0, RADIUS.length - 1)]);
      list.sort((a, b) => (a.km == null ? 99 : a.km) - (b.km == null ? 99 : b.km));
    }
    // seviye önceliği: yeni çağrının ilk saniyeleri yüksek seviyeli yakın sürücülere
    const pr0 = priorityNow();
    if (num(fdrv.level_idx) < pr0.minLevel && list.length) {
      const now0 = Date.now(), keep = [];
      for (const x of list) {
        const fresh = !(x.r.rounds > 0) && !x.r.sched_at && now0 - x.r.updated < pr0.sec * 1000;
        if (fresh && (await priorityDriverNear(env, x.r, pr0.minLevel, RADIUS[0]))) continue;
        keep.push(x);
      }
      list = keep;
    }
    const top = list.slice(0, 10);
    const pr = await paxRatings(env, top.map(x => x.r.passenger_id));
    for (const x of top) if (pr[x.r.passenger_id]) x.r._pax = pr[x.r.passenger_id];
    return json({
      ok: true,
      located: !!known,
      rides: top.map(x => Object.assign(publicRide(x.r, true, windowMs), { pickupKm: x.km == null ? null : Math.round(x.km * 10) / 10 }))
    });
  }

  // --- sürücü: rezervasyonlar (bekleyen havuz + üstlendiklerim) ---
  if (path === '/api/driver/reservations' && method === 'GET') {
    const rdrv = await checkDriver(env, driverTokenOf(request, {}));
    if (!rdrv) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const veh = await activeVehicle(env, rdrv.id);
    const now = Date.now();
    const known = rdrv.last_lat != null && rdrv.last_at && now - rdrv.last_at < 6 * 3600000;
    const shape = r => {
      const o = publicRide(r, true, windowMs);
      delete o.client_phone;
      o.earn = r2(num(r.fare) + num(r.res_fee));
      o.pickupKm = known && r.pickup_lat != null ? Math.round(haversineKm(rdrv.last_lat, rdrv.last_lon, r.pickup_lat, r.pickup_lon) * 10) / 10 : null;
      return o;
    };
    const mine = ((await env.DB.prepare("SELECT * FROM rides WHERE status = 'scheduled' AND driver_id = ? ORDER BY sched_at ASC").bind(rdrv.id).all()).results || []).map(shape);
    let open = [];
    if (veh) {
      open = ((await env.DB.prepare(
        `SELECT * FROM rides WHERE status = 'scheduled' AND (driver_id IS NULL OR driver_id = '') AND vehicle = ? AND sched_at > ? ORDER BY sched_at ASC LIMIT 80`
      ).bind(veh.class, now + RES_DISPATCH_MS).all()).results || []).map(shape);
      // konumu biliniyorsa 50 km içindekiler, yakından uzağa değil saat sırasıyla
      if (known) open = open.filter(o => o.pickupKm == null || o.pickupKm <= 50);
    }
    return json({ ok: true, open: open.slice(0, 30), mine, note: veh ? '' : 'arac-yok', max: RES_DRV_MAX });
  }
  if ((path === '/api/driver/reservation/claim' || path === '/api/driver/reservation/release') && method === 'POST') {
    const rdrv = await checkDriver(env, driverTokenOf(request, body));
    if (!rdrv) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    if (path === '/api/driver/reservation/claim') { const sg = await requireActiveShift(env,rdrv.id); if(!sg.ok) return json({ok:false,error:sg.error,code:sg.code},409); }
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(str(body.id, 60)).first();
    if (!row || !row.sched_at) return json({ ok: false, error: 'Rezervasyon bulunamadı' }, 404);
    const now = Date.now();
    if (path === '/api/driver/reservation/release') {
      if (row.status !== 'scheduled' || row.driver_id !== rdrv.id) return json({ ok: false, error: 'Bu rezervasyon sende değil' }, 409);
      await env.DB.prepare(
        `UPDATE rides SET driver_id = NULL, driver_name = NULL, driver_plate = NULL, driver_car = NULL, driver_rating = NULL, res_claimed_at = NULL, updated = ?
         WHERE id = ? AND status = 'scheduled' AND driver_id = ?`
      ).bind(now, row.id, rdrv.id).run();
      await resNotify(env, row, 'Rezervasyonunda sürücü değişiyor', resTimeTr(row.sched_at) + ' rezervasyonunun sürücüsü bıraktı; yeni sürücü aranıyor.');
      return json({ ok: true });
    }
    const veh = await activeVehicle(env, rdrv.id);
    if (!veh) return json({ ok: false, error: 'Hesabına tanımlı araç yok. Yöneticinden aracını eklemesini iste.' }, 409);
    if (row.driver_id === rdrv.id && row.status === 'scheduled') return json({ ok: true });
    if (row.status !== 'scheduled' || row.driver_id) return json({ ok: false, error: 'Bu rezervasyonu başka sürücü üstlendi' }, 409);
    if (row.vehicle !== veh.class) return json({ ok: false, error: 'Bu rezervasyon başka taksi türü için' }, 409);
    if (row.sched_at - now < RES_DISPATCH_MS) return json({ ok: false, error: 'Bu rezervasyonun saati yaklaştı, çağrı olarak düşecek' }, 409);
    const mine = (await env.DB.prepare("SELECT sched_at FROM rides WHERE status = 'scheduled' AND driver_id = ?").bind(rdrv.id).all()).results || [];
    if (mine.length >= RES_DRV_MAX) return json({ ok: false, error: 'En fazla ' + RES_DRV_MAX + ' rezervasyon üstlenebilirsin' }, 409);
    if (mine.some(m => Math.abs(m.sched_at - row.sched_at) < RES_DRV_GAP)) return json({ ok: false, error: 'Bu saate yakın (1 saat içinde) başka rezervasyonun var' }, 409);
    const sum = await driverSummary(env, rdrv);
    const res = await env.DB.prepare(
      `UPDATE rides SET driver_id = ?, driver_name = ?, driver_plate = ?, driver_car = ?, driver_rating = ?, res_claimed_at = ?, updated = ?
       WHERE id = ? AND status = 'scheduled' AND (driver_id IS NULL OR driver_id = '')`
    ).bind(rdrv.id, rdrv.name, veh.plate, vehicleLabel(veh), sum.rating || 5, now, now, row.id).run();
    if (!res.meta || !res.meta.changes) return json({ ok: false, error: 'Bu rezervasyonu başka sürücü üstlendi' }, 409);
    try { const lv = await driverLevel(env, rdrv.id); await env.DB.prepare('UPDATE rides SET driver_level = ? WHERE id = ?').bind(lv.name, row.id).run(); } catch (e) { /* seviye isteğe bağlı */ }
    await resNotify(env, row, 'Rezervasyonuna sürücü atandı', resTimeTr(row.sched_at) + ' rezervasyonunu ' + veh.plate + ' plakalı araçla ' + (rdrv.name || 'sürücün') + ' üstlendi.');
    return json({ ok: true });
  }

  // --- sürücü: kabul edilmiş kuyruk çağrısını serbest bırak ---
  if (path === '/api/ride/queue/cancel' && method === 'POST') {
    const qdrv = await checkDriver(env, driverTokenOf(request, body));
    if (!qdrv) return jsonC({ ok:false, error:'Sürücü girişi gerekli' }, 401, origin);
    const targetId = str(body.id, 60);
    const queued = await env.DB.prepare(
      "SELECT * FROM ride_queue WHERE ride_id=? AND driver_id=? AND status IN ('accepted','approaching') LIMIT 1"
    ).bind(targetId, qdrv.id).first();
    if (!queued) return json({ ok:false, error:'Aktif kuyruk çağrısı bulunamadı' }, 409);
    const current = await driverActiveRide(env, qdrv.id);
    if (!current || current.id !== queued.current_ride_id || current.status !== 'riding') {
      return json({ ok:false, error:'Kuyruk çağrısı artık bu yolculuğa bağlı değil' }, 409);
    }
    const now = Date.now();
    const released = await env.DB.prepare(
      "UPDATE ride_queue SET status='cancelled', cancel_reason='driver_cancelled', updated=? WHERE id=? AND status IN ('accepted','approaching')"
    ).bind(now, queued.id).run();
    if (!released.meta || !released.meta.changes) return json({ ok:false, error:'Kuyruk çağrısı zaten değişti' }, 409);
    await env.DB.prepare("UPDATE rides SET updated=? WHERE id=? AND status='searching'").bind(now, targetId).run();
    return json({ ok:true, released:true });
  }

  // --- sürücü: devam eden yolculuk için tek kuyruk çağrısı ---
  if (path === '/api/ride/queue/accept' && method === 'POST') {
    const qdrv = await checkDriver(env, driverTokenOf(request, body));
    if (!qdrv) return jsonC({ ok:false, error:'Sürücü girişi gerekli' }, 401, origin);
    const shift = await requireActiveShift(env, qdrv.id);
    if (!shift.ok) return json({ ok:false, error:shift.error, code:shift.code }, 409);
    const current = await driverActiveRide(env, qdrv.id);
    if (!current || current.status !== 'riding' || !(num(current.dist) > 0) || !(num(current.trip_pts) > 0) || num(current.trip_km) / num(current.dist) < 0.80) {
      return json({ ok:false, error:'Kuyruk çağrısı için mevcut yolculuğun en az %80 ilerlemiş olmalı' }, 409);
    }
    const veh = await activeVehicle(env, qdrv.id);
    if (!veh || veh.class !== current.vehicle) return json({ ok:false, error:'Araç sınıfı mevcut yolculukla eşleşmiyor' }, 409);
    const targetId = str(body.id, 60);
    if (!targetId || targetId === current.id) return json({ ok:false, error:'Kuyruk çağrısı geçersiz' }, 400);
    const target = await env.DB.prepare("SELECT id, status, vehicle, passenger_id FROM rides WHERE id = ?").bind(targetId).first();
    if (!target || target.status !== 'searching' || target.vehicle !== veh.class) {
      return json({ ok:false, error:'Bu çağrı artık kuyruk için uygun değil' }, 409);
    }
    const now = Date.now();
    const queueId = crypto.randomUUID();
    const ins = await env.DB.prepare(
      `INSERT OR IGNORE INTO ride_queue (id, driver_id, ride_id, current_ride_id, status, created, updated)
       SELECT ?, ?, ?, ?, 'accepted', ?, ?
       WHERE EXISTS (SELECT 1 FROM rides WHERE id = ? AND status = 'riding' AND driver_id = ? AND dist > 0 AND trip_pts > 0 AND trip_km >= dist * 0.80)
         AND EXISTS (SELECT 1 FROM rides WHERE id = ? AND status = 'searching' AND vehicle = ? AND updated > ?)
         AND NOT EXISTS (SELECT 1 FROM ride_queue WHERE driver_id = ? AND status IN ('accepted','approaching'))
         AND NOT EXISTS (SELECT 1 FROM ride_queue WHERE ride_id = ? AND status IN ('accepted','approaching'))
         AND NOT EXISTS (SELECT 1 FROM ride_queue WHERE current_ride_id = ? AND status IN ('accepted','approaching'))`
    ).bind(queueId, qdrv.id, targetId, current.id, now, now, current.id, qdrv.id, targetId, veh.class, Date.now() - windowMs, qdrv.id, targetId, current.id).run();
    if (!ins.meta || !ins.meta.changes) {
      const prior = await env.DB.prepare("SELECT ride_id FROM ride_queue WHERE driver_id = ? AND ride_id = ? AND current_ride_id = ? AND status IN ('accepted','approaching')").bind(qdrv.id, targetId, current.id).first();
      if (prior) return json({ ok:true, already:true, queued:true });
      return json({ ok:false, error:'Çağrı başka bir sürücüye verildi veya kuyruk hakkı artık uygun değil' }, 409);
    }
    return json({ ok:true, queued:true, status:'queued' });
  }

  // --- sürücü: kabul et ---
  if (path === '/api/ride/accept' && method === 'POST') {
    const drv = await checkDriver(env, driverTokenOf(request, body));
    if (!drv) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const shiftGate = await requireActiveShift(env, drv.id);
    if (!shiftGate.ok) return json({ ok:false,error:shiftGate.error,code:shiftGate.code },409);
    const veh = await activeVehicle(env, drv.id);
    if (!veh) return json({ ok: false, error: 'Hesabına tanımlı araç yok. Yöneticinden aracını eklemesini iste.' }, 409);
    const id = str(body.id, 60);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);
    // Aynı sürücü kabulü tekrar gönderdiyse (cevap telefona ulaşmadıysa) başarı say.
    if (row.driver_id === drv.id && ['accepted', 'arriving', 'arrived', 'riding'].includes(row.status)) {
      return json({ ok: true, verify: row.verify, nav: drv.nav, ride: publicRide(row, true, windowMs) });
    }
    if (row.status !== 'searching') return json({ ok: false, error: 'Bu çağrı artık müsait değil' }, 409);
    const queuedReservation = await env.DB.prepare("SELECT id FROM ride_queue WHERE ride_id = ? AND status IN ('accepted','approaching') LIMIT 1").bind(id).first();
    if (queuedReservation) return json({ ok:false, error:'Bu çağrı başka bir sürücünün kuyruk listesinde' }, 409);
    if (Date.now() - row.updated > windowMs) {
      return json({ ok: false, error: 'Çağrının süresi doldu, başka sürücüye yönlendirildi' }, 409);
    }
    const cur = await driverActiveRide(env, drv.id);
    if (cur) return json({ ok: false, error: 'Devam eden bir yolculuğun var', active: publicRide(cur, true, windowMs) }, 409);
    const sum = await driverSummary(env, drv);
    const verify = String(Math.floor(1000 + Math.random() * 9000));
    const res = await env.DB.prepare(
      `UPDATE rides SET status = 'accepted', driver_id = ?, driver_name = ?, driver_plate = ?, driver_car = ?,
        driver_rating = ?, verify = ?, drv_lat = ?, drv_lon = ?, drv_at = ?, updated = ? WHERE id = ? AND status = 'searching' AND NOT EXISTS (SELECT 1 FROM ride_queue q WHERE q.ride_id = rides.id AND q.status IN ('accepted','approaching'))`
    ).bind(
      drv.id, drv.name, veh.plate, vehicleLabel(veh), sum.rating || 5, verify,
      drv.last_lat == null ? null : drv.last_lat, drv.last_lon == null ? null : drv.last_lon, drv.last_at || null,
      Date.now(), id
    ).run();
    if (!res.meta || !res.meta.changes) return json({ ok: false, error: 'Bu çağrı artık müsait değil' }, 409);
    queuePassengerPush(ctx, env, id, 'accepted');
    try { const lv = await driverLevel(env, drv.id); await env.DB.prepare('UPDATE rides SET driver_level = ? WHERE id = ?').bind(lv.name, id).run(); } catch (e) { /* seviye isteğe bağlı */ }
    // yolcu iptal ücreti için: kabul anında sürücünün binme noktasına uzaklığı (konum tazeyse)
    if (drv.last_lat != null && row.pickup_lat != null && Date.now() - num(drv.last_at) <= DRV_POS_FRESH) {
      await env.DB.prepare('UPDATE rides SET accept_lat = ?, accept_lon = ?, accept_dist = ? WHERE id = ?')
        .bind(drv.last_lat, drv.last_lon, Math.round(haversineKm(drv.last_lat, drv.last_lon, row.pickup_lat, row.pickup_lon) * 1000), id).run();
    }
    return json({ ok: true, verify, nav: drv.nav });
  }

  // --- yolcu: yolculuk sırasında durak ekle (önce buraya / varıştan önce) ---
  if (path === '/api/ride/stop/add' && method === 'POST') {
    const pax = await checkPassenger(env, passengerTokenOf(request, body));
    if (!pax) return json({ ok: false, error: 'Üye girişi gerekli', login: true }, 401);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(str(body.id, 60)).first();
    if (!row || row.passenger_id !== pax.id) return json({ ok: false, error: 'bulunamadı' }, 404);
    if (!['accepted', 'arriving', 'arrived', 'riding'].includes(row.status)) return json({ ok: false, error: 'Bu yolculuğa durak eklenemez' }, 409);
    const la = coord(body.lat, 90), lo = coord(body.lon, 180), label = str(body.label, 120);
    if (la == null || lo == null || label.length < 2) return json({ ok: false, error: 'Durak adresi eksik' }, 400);
    const stops = parseStops(row.stops), idx = row.stop_idx || 0;
    if (stops.length >= MAX_TOTAL_STOPS) return json({ ok: false, error: 'En fazla ' + MAX_TOTAL_STOPS + ' durak olabilir' }, 409);
    // eski ve yeni güzergâhın kuş uçuşu farkı kadar mesafe ekle (yol katsayısı 1,3)
    const legKm = list => { let k = 0; for (let i = 1; i < list.length; i++) k += haversineKm(list[i - 1][0], list[i - 1][1], list[i][0], list[i][1]); return k; };
    const path0 = [[row.pickup_lat, row.pickup_lon]].concat(stops.map(x => [x.lat, x.lon]), [[row.dest_lat, row.dest_lon]]);
    const at = body.first ? idx : stops.length; // önce buraya: sıradaki duraktan önce; değilse varıştan önce
    stops.splice(at, 0, { label, lat: la, lon: lo, added: 1 });
    const path1 = [[row.pickup_lat, row.pickup_lon]].concat(stops.map(x => [x.lat, x.lon]), [[row.dest_lat, row.dest_lon]]);
    const extra = Math.max(0, legKm(path1) - legKm(path0)) * 1.3;
    const dist = Math.round((num(row.dist) + extra) * 10) / 10;
    const dur = Math.round(num(row.dur) + extra / 0.42 + 2);
    await env.DB.prepare('UPDATE rides SET stops = ?, dist = ?, dur = ?, fare = ?, end_req = 0, updated = ? WHERE id = ?')
      .bind(JSON.stringify(stops), dist, dur, fareEstimate(dist, dur, row.vehicle).est, Date.now(), row.id).run();
    return json({ ok: true, stops, position: at + 1, dist, dur });
  }

  // --- yolcu: "burada ineceğim" — sürücü yolculuğu erken bitirebilir ---
  if (path === '/api/ride/end-request' && method === 'POST') {
    const pax = await checkPassenger(env, passengerTokenOf(request, body));
    if (!pax) return json({ ok: false, error: 'Üye girişi gerekli', login: true }, 401);
    const res = await env.DB.prepare(
      `UPDATE rides SET end_req = 1, updated = ? WHERE id = ? AND passenger_id = ? AND status = 'riding'`
    ).bind(Date.now(), str(body.id, 60), pax.id).run();
    if (!res.meta || !res.meta.changes) return json({ ok: false, error: 'Yolculuk başlamadan bu istek gönderilemez' }, 409);
    return json({ ok: true });
  }

  // --- sürücü: ara durak tamamlandı, sıradakine geç ---
  if (path === '/api/driver/ride/stop' && method === 'POST') {
    const sd = await checkDriver(env, driverTokenOf(request, body));
    if (!sd) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(str(body.id, 60)).first();
    if (!row || row.driver_id !== sd.id) return json({ ok: false, error: 'Bu yolculuk sana ait değil' }, 403);
    if (row.status !== 'riding') return json({ ok: false, error: 'Duraklar yolculuk başlayınca işaretlenir' }, 409);
    const n = parseStops(row.stops).length, idx = row.stop_idx || 0;
    if (idx >= n) return json({ ok: false, error: 'Bekleyen ara durak yok' }, 409);
    const res = await env.DB.prepare('UPDATE rides SET stop_idx = ?, updated = ? WHERE id = ? AND stop_idx = ?')
      .bind(idx + 1, Date.now(), row.id, idx).run();
    if (!res.meta || !res.meta.changes) return json({ ok: false, error: 'Durak zaten işaretlendi' }, 409);
    return json({ ok: true, stop_idx: idx + 1 });
  }

  // --- sürücü: yolcu binmeden yolculuğu bırak (takılı ya da gelmeyen yolcu) ---
  if (path === '/api/driver/ride/cancel' && method === 'POST') {
    const cdrv = await checkDriver(env, driverTokenOf(request, body));
    if (!cdrv) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const res = await env.DB.prepare(
      `UPDATE rides SET status = 'cancelled', updated = ? WHERE id = ? AND driver_id = ? AND status IN ('accepted', 'arriving', 'arrived')`
    ).bind(Date.now(), str(body.id, 60), cdrv.id).run();
    if (!res.meta || !res.meta.changes) return json({ ok: false, error: 'Bu yolculuk iptal edilemez' }, 409);
    queuePassengerPush(ctx, env, str(body.id, 60), 'cancelled');
    return json({ ok: true });
  }

  // --- sürücü: iptal ücreti kuralları (yolcu gelmedi düğmesi için) ---
  if (path === '/api/driver/config' && method === 'GET') {
    const fc = await feeCfg(env);
    return json({ ok: true, noshow: { fee: fc.enabled ? fc.cancel_fee : 0, wait_min: fc.wait_min, max_dist: fc.max_dist,
      driver_share: r2(fc.cancel_fee * Math.min(100, Math.max(0, fc.driver_share)) / 100) } });
  }
  // --- sürücü: yolcu gelmedi → iptal ücretiyle iptal ---
  // Şartlar: sürücü "geldim" demiş, en az wait_min dakika beklemiş ve binme noktasına max_dist metreden yakın.
  if (path === '/api/driver/ride/noshow' && method === 'POST') {
    const ndrv = await checkDriver(env, driverTokenOf(request, body));
    if (!ndrv) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(str(body.id, 60)).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);
    if (row.driver_id !== ndrv.id) return json({ ok: false, error: 'Bu yolculuk sana ait değil' }, 403);
    if (row.status !== 'arrived' || !row.arrived_at) return json({ ok: false, error: 'Önce binme noktasına geldiğini ("Yolcuya geldim") bildir' }, 409);
    const fc = await feeCfg(env), now = clockOf(env, body);
    const waited = now - num(row.arrived_at);
    if (waited < fc.wait_min * 60000) {
      const left = Math.ceil((fc.wait_min * 60000 - waited) / 60000);
      return json({ ok: false, error: 'Yolcuyu en az ' + fc.wait_min + ' dakika beklemelisin (' + left + ' dk kaldı)', wait_left: left }, 409);
    }
    const lat = num(body.lat, NaN), lon = num(body.lon, NaN);
    const dlat = Math.abs(lat) <= 90 ? lat : ndrv.last_lat, dlon = Math.abs(lon) <= 180 ? lon : ndrv.last_lon;
    if (row.pickup_lat != null && row.pickup_lon != null) {
      if (dlat == null || dlon == null) return json({ ok: false, error: 'Konumun alınamadı; konum iznini açıp tekrar dene' }, 400);
      const m = Math.round(haversineKm(dlat, dlon, row.pickup_lat, row.pickup_lon) * 1000);
      if (m > fc.max_dist) return json({ ok: false, error: 'Binme noktasına ' + m + ' m uzaktasın. Yolcu gelmedi iptali için en fazla ' + fc.max_dist + ' m yakında olmalısın.' }, 409);
    }
    const res = await env.DB.prepare(
      "UPDATE rides SET status = 'cancelled', cancel_by = 'driver', cancel_reason = 'yolcu_gelmedi', no_show = 1, updated = ? WHERE id = ? AND status = 'arrived'"
    ).bind(Date.now(), row.id).run();
    if (!res.meta || !res.meta.changes) return json({ ok: false, error: 'Bu yolculuk iptal edilemez' }, 409);
    queuePassengerPush(ctx, env, row.id, 'cancelled');
    const pax = row.passenger_id ? await env.DB.prepare('SELECT * FROM passengers WHERE id = ?').bind(row.passenger_id).first() : null;
    if (!fc.enabled || !(fc.cancel_fee > 0) || !pax) return json({ ok: true, fee: 0 });
    const ch = { id: crypto.randomUUID(), amount: r2(fc.cancel_fee), title: 'İptal ücreti · yolcu gelmedi #' + row.code };
    const share = r2(fc.cancel_fee * Math.min(100, Math.max(0, fc.driver_share)) / 100);
    await env.DB.prepare(
      `INSERT INTO pax_charges (id, passenger_id, ride_id, ride_code, driver_id, kind, title, amount, driver_share, status, created, updated)
       VALUES (?, ?, ?, ?, ?, 'iptal', ?, ?, ?, 'acik', ?, ?)`
    ).bind(ch.id, pax.id, row.id, row.code, ndrv.id, ch.title, ch.amount, share, Date.now(), Date.now()).run();
    let charged = 'cari', err = '';
    if (savedCard(pax)) {
      const c = await chargeSavedCard(env, pax, ch, row.pickup, '');
      if (c.ok) { await settleCharges(env, [ch.id], 'kart_oto', { provider: 'iyzico', pay_id: c.pay_id }); charged = 'kart'; }
      else { err = c.error; await env.DB.prepare('UPDATE pax_charges SET error = ? WHERE id = ?').bind(err, ch.id).run(); }
    }
    // yolcuya bildirim
    try {
      await env.DB.prepare(
        `INSERT INTO notifications (id, uid, sender, sender_name, ride_id, reason, title, body, created) VALUES (?, ?, 'system', 'HeroTaksi', ?, 'iptal', ?, ?, ?)`
      ).bind(crypto.randomUUID(), pax.id, row.id, 'Yolculuğun iptal edildi · iptal ücreti ' + ch.amount + ' ₺',
        'Sürücün binme noktasında ' + Math.floor(waited / 60000) + ' dakika bekledi, gelmediğin için çağrı iptal edildi. ' +
        (charged === 'kart' ? ch.amount + ' ₺ iptal ücreti kayıtlı kartından çekildi.' : ch.amount + ' ₺ iptal ücreti cari hesabına yazıldı; Ödeme ekranından ya da bir sonraki yolculuğunda ödeyebilirsin.'),
        Date.now()).run();
    } catch (e) { /* bildirim tablosu yoksa da iptal geçerli */ }
    return json({ ok: true, fee: ch.amount, charged, driver_share: share, error: err || undefined });
  }

  // --- sürücü: yolculuk bitince ya da iptal edilince yolcuyu şikâyet et / yolcuya bildirim gönder ---
  if ((path === '/api/driver/complaint' || path === '/api/driver/notify' || path === '/api/driver/ride/report') &&
      (method === 'POST' || path === '/api/driver/ride/report')) {
    const rd = await checkDriver(env, driverTokenOf(request, body));
    if (!rd) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const rideId = str(method === 'GET' ? url.searchParams.get('id') : body.ride_id, 60);
    const row = await env.DB.prepare('SELECT id, code, status, driver_id, passenger_id, client, updated FROM rides WHERE id = ?').bind(rideId).first();
    if (!row || row.driver_id !== rd.id) return json({ ok: false, error: 'Bu yolculuk sana ait değil' }, 403);
    if (!['done', 'cancelled'].includes(row.status)) return json({ ok: false, error: 'Yolculuk bittikten ya da iptal edildikten sonra kullanılabilir' }, 409);
    if (!row.passenger_id) return json({ ok: false, error: 'Bu yolculukta üye yolcu yok' }, 409);
    const age = Date.now() - num(row.updated);
    const complaint = await env.DB.prepare('SELECT id, reason, text, status, created FROM complaints WHERE ride_id = ? AND driver_id = ?').bind(row.id, rd.id).first();
    const sent = await env.DB.prepare("SELECT COUNT(*) AS n FROM notifications WHERE ride_id = ? AND sender = 'driver' AND sender_id = ?").bind(row.id, rd.id).first();
    const sentN = (sent && sent.n) || 0;
    if (path === '/api/driver/ride/report') {
      return json({ ok: true, ride: { id: row.id, code: row.code, status: row.status, client: row.client },
        complaint: complaint || null, notified: sentN,
        canComplain: !complaint && age < COMPLAINT_WINDOW, canNotify: sentN < NOTIFY_PER_RIDE && age < NOTIFY_WINDOW,
        complaintReasons: COMPLAINT_REASONS, notifyReasons: NOTIFY_REASONS });
    }
    const reason = str(body.reason, 20), text = str(body.text, 1000);
    if (path === '/api/driver/complaint') {
      if (!COMPLAINT_REASONS[reason]) return json({ ok: false, error: 'Şikâyet sebebini seç' }, 400);
      if (text.length < 10) return json({ ok: false, error: 'Ne olduğunu en az birkaç kelimeyle açıkla' }, 400);
      if (complaint) return json({ ok: false, error: 'Bu yolculuk için şikâyetin zaten alındı' }, 409);
      if (age > COMPLAINT_WINDOW) return json({ ok: false, error: 'Şikâyet yolculuktan sonraki 7 gün içinde yapılabilir' }, 409);
      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO complaints (id, ride_id, driver_id, passenger_id, reason, text, status, admin_note, created, updated)
         VALUES (?, ?, ?, ?, ?, ?, 'yeni', '', ?, ?)`
      ).bind(crypto.randomUUID(), row.id, rd.id, row.passenger_id, reason, str(body.text, 1000), now, now).run();
      return json({ ok: true });
    }
    // bildirim
    if (!NOTIFY_REASONS[reason]) return json({ ok: false, error: 'Bildirim konusunu seç' }, 400);
    const msg = str(body.text, 500);
    if (msg.length < 3) return json({ ok: false, error: 'Yolcuya iletilecek mesajı yaz' }, 400);
    if (age > NOTIFY_WINDOW) return json({ ok: false, error: 'Yolcuya bildirim yolculuktan sonraki 24 saat içinde gönderilebilir' }, 409);
    if (sentN >= NOTIFY_PER_RIDE) return json({ ok: false, error: 'Bu yolculuk için en fazla ' + NOTIFY_PER_RIDE + ' bildirim gönderilebilir' }, 429);
    if (await limited(env, 'dnotify:' + rd.id, 20, 3600000)) return json({ ok: false, error: 'Çok fazla bildirim gönderdin. Biraz sonra tekrar dene.' }, 429);
    const first = String(rd.name || 'Sürücün').split(' ')[0];
    await env.DB.prepare(
      `INSERT INTO notifications (id, uid, sender, sender_id, sender_name, ride_id, reason, title, body, created)
       VALUES (?, ?, 'driver', ?, ?, ?, ?, ?, ?, ?)`
    ).bind(crypto.randomUUID(), row.passenger_id, rd.id, first, row.id, reason,
      NOTIFY_REASONS[reason], msg, Date.now()).run();
    return json({ ok: true, left: NOTIFY_PER_RIDE - sentN - 1 });
  }

  // --- tarife (İBB) ---
  if (path === '/api/tariff' && method === 'GET') {
    return jsonC({ ok: true, updated: TARIFF_UPDATED, source: TARIFF_SOURCE, url: TARIFF_URL, switchKmh: TARIFF_SWITCH_KMH, classes: TARIFFS }, 200, origin);
  }

  // --- sürücü: durum ilerlet ---
  if (path === '/api/ride/status' && method === 'POST') {
    const sdrv = await checkDriver(env, driverTokenOf(request, body));
    if (!sdrv) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const id = str(body.id, 60);
    const next = str(body.status, 20);
    const allowed = ['arriving', 'arrived', 'riding', 'done'];
    if (!allowed.includes(next)) return json({ ok: false, error: 'geçersiz durum' }, 400);

    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);
    if (row.driver_id !== sdrv.id) return json({ ok: false, error: 'Bu yolculuk sana ait değil' }, 403);
    const ORDER = ['accepted', 'arriving', 'arrived', 'riding', 'done'];
    if (row.status === 'done' && next === 'done') {
      return json({ ok:true, status:'done', already:true, fare:row.fare, tolls:row.tolls || 0, paid:!!row.paid });
    }
    if (ORDER.indexOf(row.status) < 0 || ORDER.indexOf(next) <= ORDER.indexOf(row.status)) {
      return json({ ok: false, error: 'Yolculuk bu duruma geçemez' }, 409);
    }

    // Sürücü gerçek taksimetre tutarını göndermeden yolculuk tamamlanamaz.
    // GPS/tarife ölçümü, girilen tutarın makul aralıkta olduğunu doğrulamaya devam eder.
    if (next === 'done') {
      const suppliedMeter = body.fare == null || body.fare === '' ? null : Math.round(num(body.fare));
      if (row.status !== 'riding') {
        return json({ ok: false, error: 'Yolculuk başlamadan bitirilemez' }, 409);
      }
      if (suppliedMeter === null || !(suppliedMeter > 0) || suppliedMeter > 100000) {
        return json({ ok: false, error: 'Yolculuğu bitirmek için taksimetredeki gerçek tutarı gir.' }, 400);
      }
      const now = clockOf(env, body);
      let cur = row;
      // bitirirken gönderilen son konum iniş noktasıdır ve ölçüme eklenir
      const flat = num(body.lat, NaN), flon = num(body.lon, NaN);
      const hasFinal = Math.abs(flat) <= 90 && Math.abs(flon) <= 180;
      if (hasFinal && row.board_at) cur = await saveTripStep(env, row, flat, flon, now, true);
      const early = !!(body.early || row.end_req);
      const fb = fareBounds(cur, early, now);
      const meter = suppliedMeter;
      if (!(meter > 0) || meter > 100000) return json({ ok:false, error:'Yolculuk tutarı hesaplanamadı; konum ve tarife bilgisini kontrol et.' }, 400);
      if (meter < fb.min || meter > fb.max) {
        const m = fb.measured;
        const why = meter > fb.max
          ? (m ? `Sistem yolculuğu ${m.km.toLocaleString('tr-TR')} km ve ${m.waitMin} dk bekleme olarak ölçtü (taksimetre ~${m.fare} ₺). En fazla ${fb.max} ₺ yazabilirsin.`
               : `Tutar en fazla ${fb.max} ₺ olabilir (tahmini ${fb.est} ₺).`)
          : `Tutar en az ${fb.min} ₺ olmalı.`;
        return json({ ok: false, error: why, est: fb.est, min: fb.min, max: fb.max, trip: m }, 400);
      }
      const dropLat = hasFinal ? flat : (cur.trip_lat != null ? cur.trip_lat : null);
      const dropLon = hasFinal ? flon : (cur.trip_lon != null ? cur.trip_lon : null);
      // geçiş ücretleri: sistemin kendiliğinden eklediği köprü / tünel geçişleri + sürücünün yazdığı otoyol (HGS) ücreti
      const hgs = Math.round(num(body.hgs));
      if (!(hgs >= 0 && hgs <= HGS_MAX)) return json({ ok: false, error: 'Otoyol (HGS) ücreti 0–' + HGS_MAX + ' ₺ arasında olmalı' }, 400);
      const tollList = parseTolls(cur.toll_json);
      if (hgs > 0) tollList.push({ id: 'hgs', name: 'Otoyol (HGS)', amount: hgs, at: now, manual: true });
      const tolls = r2(tollList.reduce((a, x) => a + num(x.amount), 0));
      const total = r2(meter + r2(row.res_fee) + tolls);
      const completed = await env.DB.prepare(
        `UPDATE rides SET status = 'done', fare = ?, tip = 0, paid = 0, payment = '', early = ?, meter_max = ?,
           drop_lat = ?, drop_lon = ?, drop_at = ?, tolls = ?, toll_json = ?, updated = ? WHERE id = ? AND driver_id = ? AND status = 'riding'`
      ).bind(total, early ? 1 : 0, fb.max, dropLat, dropLon, now, tolls, tollList.length ? JSON.stringify(tollList) : '', now, id, sdrv.id).run();
      if (!completed.meta || !completed.meta.changes) {
        const latest = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
        if (latest && latest.driver_id === sdrv.id && latest.status === 'done') {
          return json({ ok:true, status:'done', already:true, fare:latest.fare, tolls:latest.tolls || 0, paid:!!latest.paid });
        }
        return json({ ok:false, error:'Yolculuk durumu değişti; işlem tamamlanamadı' }, 409);
      }
      queuePassengerPush(ctx, env, id, 'done');
      // Kuyruk, yolcunun ödeme adımı da başarıyla tamamlandıktan sonra devralınır.
      // rezervasyon ücreti ve geçiş ücretleri taksimetreye eklenir; komisyon yalnız taksimetre + rezervasyon kısmından alınır
      return json({ ok: true, status: 'done', fare: total, meter, res_fee: r2(row.res_fee), tolls, toll_list: tollList });
    }

    if (next === 'riding') {
      await startTrip(env, row, Date.now());
      queuePassengerPush(ctx, env, id, 'riding');
      return json({ ok: true, status: next });
    }
    const tNow = clockOf(env, body);
    await env.DB.prepare('UPDATE rides SET status = ?, arrived_at = CASE WHEN ? = \'arrived\' THEN ? ELSE arrived_at END, updated = ? WHERE id = ? AND driver_id = ?')
      .bind(next, next, tNow, Date.now(), id, sdrv.id).run();
    if (next === 'arrived') queuePassengerPush(ctx, env, id, 'arrived');
    return json({ ok: true, status: next });
  }

  // --- Eski yolcu başlatma uç noktası: yolculuğu yalnızca sürücü başlatabilir ---
  // Eski uygulama sürümleri bu adrese istek gönderse bile yolculuk durumunu değiştirmeyiz.
  if (path === '/api/ride/start' && method === 'POST') {
    return json({ ok: false, error: 'Yolculuğu yalnızca sürücü başlatabilir' }, 403);
  }

  // --- yolcu: ödeme + puan ---
  // Nakit: yolcu onaylar, ödeme sürücüye elden yapılır.
  // Kart: Sipay ödeme sayfası açılır; yolculuk ancak Sipay ödemeyi doğrulayınca ödendi sayılır.
  // --- yolcu: ödeme yöntemini değiştir (yalnız sürücü kabul etmeden önce) ---
  if (path === '/api/ride/pay-pref' && method === 'POST') {
    const id = str(body.id, 60), payment = str(body.payment, 10);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    const gatePref = await rideOwnerGate(env, request, body, row, 'pay');
    if (gatePref) return gatePref;
    if (!PAYMENTS.includes(payment)) return json({ ok: false, error: 'Ödeme yöntemi geçersiz' }, 400);
    if (payLocked(row)) return json({ ok: false, code: 'pay_locked', pay_pref: row.pay_pref || '', error: 'Sürücü çağrını kabul etti; ödeme yöntemi artık değiştirilemez. Yolculuk ' + (PAY_NAMES[row.pay_pref] || 'seçtiğin yöntem') + ' ile tamamlanır.' }, 409);
    const up = PAY_LOCK
      ? await env.DB.prepare("UPDATE rides SET pay_pref = ?, updated = ? WHERE id = ? AND (status = 'searching' OR (status = 'scheduled' AND (driver_id IS NULL OR driver_id = '')))")
        .bind(payment, Date.now(), id).run()
      : await env.DB.prepare("UPDATE rides SET pay_pref = ?, updated = ? WHERE id = ? AND paid = 0 AND status NOT IN ('cancelled')").bind(payment, Date.now(), id).run();
    if (!up.meta || !up.meta.changes) return json({ ok: false, code: 'pay_locked', error: PAY_LOCK ? 'Sürücü çağrını az önce kabul etti; ödeme yöntemi değiştirilemez.' : 'Bu yolculuğun ödemesi tamamlandı; yöntem değiştirilemez.' }, 409);
    return json({ ok: true, pay_pref: payment });
  }
  if (path === '/api/ride/pay' && method === 'POST') {
    const id = str(body.id, 60);
    const payment = str(body.payment, 10);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);
    const gatePay = await rideOwnerGate(env, request, body, row, 'pay');
    if (gatePay) return gatePay;
    if (!PAYMENTS.includes(payment)) return json({ ok: false, error: 'Ödeme yöntemi seçilmedi (nakit, kredi kartı ya da bakiye)' }, 400);
    if (row.status !== 'done') return json({ ok: false, error: 'Tutar henüz girilmedi' }, 409);
    if (row.paid) {
      await activatePaidQueuedRide(env, ctx, row.id, Date.now());
      return json({ ok: true, already: true, payment: row.payment });
    }
    // Sürücü kabul ettikten sonra yöntem değiştirilemez (HeroTaksi'nin gelir kaybını önler)
    if (!payAllowed(row, payment)) {
      return json({ ok: false, code: 'pay_locked', pay_pref: row.pay_pref,
        error: 'Bu yolculuk ' + PAY_NAMES[row.pay_pref] + ' ile ödenmeli. Ödeme yöntemi sürücü çağrıyı kabul ettikten sonra değiştirilemez.' }, 409);
    }
    const tip = Math.round(num(body.tip));
    const stars = Math.round(num(body.stars));
    if (!(tip >= 0 && tip <= 1000)) return json({ ok: false, error: 'Bahşiş 0–1000 ₺ arasında olmalı' }, 400);
    if (!(stars >= 1 && stars <= 5)) return json({ ok: false, error: 'Puan 1–5 arasında olmalı' }, 400);
    // yolcunun cari hesabında açık borç (iptal ücreti) varsa bu yolculuğun ödemesine eklenir
    const debt = row.passenger_id ? await paxDebt(env, row.passenger_id) : { total: 0, items: [] };
    const debtIds = JSON.stringify(debt.items.map(x => x.id));
    if (payment === 'nakit') {
      // bekleyen bir kart ödemesi varsa bağlantısı kesilir (sonradan gelen kart sonucu bu yolculuğu ödenmiş saymaz)
      const up = await env.DB.prepare(
        `UPDATE rides SET tip = ?, stars = ?, payment = 'nakit', paid = 1, discount = 0, perk_id = '', perk_disc = 0, charged = ?, extra_due = ?, debt_ids = ?, pay_ref = NULL, pay_provider = '', pay_status = '', updated = ? WHERE id = ? AND paid = 0`
      ).bind(tip, stars, num(row.fare) + tip + debt.total, debt.total, debt.total ? debtIds : '', Date.now(), id).run();
      if (!up.meta || !up.meta.changes) {
        const latest = await env.DB.prepare('SELECT paid FROM rides WHERE id = ?').bind(id).first();
        if (latest && latest.paid) { await activatePaidQueuedRide(env, ctx, id, Date.now()); return json({ ok:true, already:true, payment:'nakit' }); }
        return json({ ok:false, error:'Nakit ödeme kaydı tamamlanamadı; yeniden dene' }, 409);
      }
      // nakit: önceki iptal ücretini bu yolculuğun sürücüsü elden alır (HeroTaksi adına; hakedişinden düşülür)
      if (debt.total && up.meta && up.meta.changes) {
        await settleCharges(env, debt.items.map(x => x.id), 'sonraki_nakit', { collector: row.driver_id || '', ride: row.id });
      }
      await activatePaidQueuedRide(env, ctx, id, Date.now());
      return json({ ok: true, payment, extra_due: debt.total });
    }
    // ---- bakiye: yolcunun uygulama bakiyesinden anında düşülür ----
    if (payment === 'bakiye') {
      const pgW = await paxGate(env, request, body, 'Hero Cüzdan ile ödemek için üye girişi yap');
      if (pgW.res) return pgW.res;
      const paxW = pgW.u;
      if (row.passenger_id !== paxW.id) return json({ ok: false, error: 'Bu yolculuk sana ait değil' }, 403);
      // Cüzdandaki bakiye (yöneticinin yüklediği telafi dahil) her zaman harcanabilir; cüzdan ayarı yalnız yüklemeyi kapatır.
      const rd = await rideDiscount(env, paxW.id, row.id, num(row.fare) - num(row.tolls));
      const fareW = num(row.fare);
      const ride = r2(Math.max(1, fareW - rd.discount));
      const totalW = r2(ride + tip + debt.total);
      // Bakiye düşümü ve yolculuğun ödendi işaretlenmesi tek transaction'da yapılır.
      // İkinci eşzamanlı istek aynı yolculuğu ödenmiş görür ve cüzdandan tekrar çekemez.
      const pW = await env.DB.prepare('SELECT COALESCE(wallet_cash, 0) AS cash, COALESCE(wallet_bonus, 0) AS bonus FROM passengers WHERE id = ?').bind(paxW.id).first();
      const originalBalance = r2(num(pW && pW.cash) + num(pW && pW.bonus));
      if (originalBalance < totalW - 0.001) {
        return json({ ok: false, wallet: true, error: 'Hero Cüzdan bakiyen yetmiyor: ' + trMoney(totalW) + ' gerekli, bakiyen ' + trMoney(originalBalance) + '. Bakiye yükleyebilir ya da başka yöntem seçebilirsin.',
          need: totalW, balance: originalBalance, short: r2(totalW - originalBalance) }, 402);
      }
      const bonusW = r2(Math.min(num(pW.bonus), totalW));
      const cashW = r2(totalW - bonusW);
      const nowW = Date.now();
      const debtItems = Array.isArray(debt.items) ? debt.items : [];
      const debtMarks = debtItems.map(() => '?').join(',');
      const debtGuard = `
        AND (SELECT COUNT(*) FROM pax_charges WHERE passenger_id = ? AND status = 'acik') = ?
        AND ROUND((SELECT COALESCE(SUM(amount), 0) FROM pax_charges WHERE passenger_id = ? AND status = 'acik'), 2) = ?
        ${debtItems.length ? `AND (SELECT COUNT(*) FROM pax_charges WHERE passenger_id = ? AND status = 'acik' AND id IN (${debtMarks})) = ?` : ''}
      `;
      const perkGuard = rd.perk_id
        ? "AND EXISTS (SELECT 1 FROM pax_perks WHERE id = ? AND passenger_id = ? AND rides_left > 0 AND (expires_at IS NULL OR expires_at > ?))"
        : '';
      const promoGuard = rd.kind === 'ilk'
        ? "AND NOT EXISTS (SELECT 1 FROM rides WHERE passenger_id = ? AND paid = 1 AND id != ?)"
        : '';
      const debitArgs = [bonusW, cashW, paxW.id, bonusW, cashW, num(pW.bonus), num(pW.cash), id, paxW.id,
        paxW.id, debtItems.length, paxW.id, debt.total];
      if (debtItems.length) debitArgs.push(paxW.id, ...debtItems.map(x => x.id), debtItems.length);
      if (rd.perk_id) debitArgs.push(rd.perk_id, paxW.id, nowW);
      if (rd.kind === 'ilk') debitArgs.push(paxW.id, id);
      const txId = crypto.randomUUID();
      const txTitle = 'Yolculuk #' + row.code + (debt.total ? ' + önceki iptal ücreti' : '');
      const txNote = rd.discount
        ? (rd.kind === 'perk' ? 'Kampanya indirimi ' : 'İlk yolculuk indirimi ') + rd.discount + ' ₺'
        : '';
      const statements = [
        env.DB.prepare(`UPDATE passengers SET wallet_bonus = ROUND(COALESCE(wallet_bonus, 0) - ?, 2), wallet_cash = ROUND(COALESCE(wallet_cash, 0) - ?, 2)
          WHERE id = ? AND status = 'active' AND COALESCE(wallet_bonus, 0) >= ? - 0.001 AND COALESCE(wallet_cash, 0) >= ? - 0.001
            AND ROUND(COALESCE(wallet_bonus, 0), 2) = ? AND ROUND(COALESCE(wallet_cash, 0), 2) = ?
            AND EXISTS (SELECT 1 FROM rides WHERE id = ? AND passenger_id = ? AND status = 'done' AND paid = 0)
            ${debtGuard} ${perkGuard} ${promoGuard}`).bind(...debitArgs),
        env.DB.prepare(`UPDATE rides SET tip = ?, stars = ?, payment = 'bakiye', paid = 1, pay_provider = '', pay_ref = NULL, pay_id = '', pay_status = 'success', pay_error = '', pay_at = ?,
          discount = ?, perk_id = ?, perk_disc = ?, charged = ?, extra_due = ?, debt_ids = ?, wallet_cash = ?, wallet_bonus = ?, updated = ?
          WHERE id = ? AND passenger_id = ? AND status = 'done' AND paid = 0 AND changes() > 0`)
          .bind(tip, stars, nowW, rd.discount, rd.perk_id, rd.kind === 'perk' ? rd.discount : 0, totalW, debt.total, debtIds,
            cashW, bonusW, nowW, id, paxW.id),
        env.DB.prepare(`INSERT INTO wallet_tx (id, passenger_id, kind, cash, bonus, ride_id, ride_code, ref, campaign_id, title, note, by, created)
          SELECT ?, ?, 'yolculuk', ?, ?, ?, ?, '', '', ?, ?, '', ? WHERE changes() > 0`)
          .bind(txId, paxW.id, -cashW, -bonusW, row.id, row.code, txTitle, txNote, nowW)
      ];
      // Borç kalemleri, cüzdan hareketi ve kampanya hakkı aynı transaction içinde kapanır.
      for (const item of debtItems) {
        statements.push(env.DB.prepare(`UPDATE pax_charges SET status = 'odendi', method = 'sonraki_bakiye', provider = '', pay_id = '',
          collector_driver_id = '', collect_ride_id = ?, error = '', paid_at = ?, updated = ?
          WHERE id = ? AND passenger_id = ? AND status = 'acik' AND EXISTS (SELECT 1 FROM wallet_tx WHERE id = ?)`)
          .bind(row.id, nowW, nowW, item.id, paxW.id, txId));
      }
      if (rd.perk_id) {
        statements.push(env.DB.prepare(`UPDATE pax_perks SET rides_left = rides_left - 1, updated = ?
          WHERE id = ? AND passenger_id = ? AND rides_left > 0 AND (expires_at IS NULL OR expires_at > ?)
            AND EXISTS (SELECT 1 FROM wallet_tx WHERE id = ?)`)
          .bind(nowW, rd.perk_id, paxW.id, nowW, txId));
      }
      const batchRes = await env.DB.batch(statements);
      const debitRes = batchRes[0] || {}, upW = batchRes[1] || {}, ledgerRes = batchRes[2] || {};
      if (!debitRes.meta || !debitRes.meta.changes) {
        const latest = await env.DB.prepare('SELECT paid FROM rides WHERE id = ?').bind(id).first();
        if (latest && latest.paid) return json({ ok: true, already: true });
        const latestWallet = await walletOf(env, paxW.id);
        if (latestWallet.total >= totalW - 0.001) {
          return json({ ok: false, wallet: true, error: 'Borç veya kampanya durumu değişti. Lütfen ödemeyi yeniden dene.',
            need: totalW, balance: latestWallet.total, short: 0 }, 409);
        }
        return json({ ok: false, wallet: true, error: 'Hero Cüzdan bakiyen yetmiyor: ' + trMoney(totalW) + ' gerekli, bakiyen ' + trMoney(latestWallet.total) + '. Bakiye yükleyebilir ya da başka yöntem seçebilirsin.',
          need: totalW, balance: latestWallet.total, short: r2(totalW - latestWallet.total) }, 402);
      }
      if (!upW.meta || !upW.meta.changes || !ledgerRes.meta || !ledgerRes.meta.changes) {
        return json({ ok: false, error: 'Ödeme işlemi doğrulanamadı; destek kaydı oluşturuldu.' }, 500);
      }
      await activatePaidQueuedRide(env, ctx, id, nowW);
      const wl = await walletOf(env, paxW.id);
      return json({ ok: true, payment: 'bakiye', paid: true, discount: rd.discount, discount_kind: rd.kind, charged: totalW, extra_due: debt.total,
        used: { cash: cashW, bonus: bonusW }, wallet: wl });
    }
    // ---- kart ----
    const pg = await paxGate(env, request, body, 'Kartla ödemek için üye girişi yap');
    if (pg.res) return pg.res;
    const pax = pg.u;
    if (row.passenger_id !== pax.id) return json({ ok: false, error: 'Bu yolculuk sana ait değil' }, 403);
    const pcfg = await payCfg(env);
    if (!pcfg.provider) {
      await env.DB.prepare("UPDATE rides SET pay_status = 'failed', pay_error = 'kart kapalı', updated = ? WHERE id = ? AND paid = 0").bind(Date.now(), row.id).run();
      return json({ ok: false, card: false, error: 'Kartla ödeme şu an kapalı. Nakit seçebilirsin.' }, 503);
    }
    // Sipay fatura adı/soyadı alanları için yolcu adını ayır.
    const nameParts = String(pax.name || '').trim().split(/\s+/).filter(Boolean);
    const first = nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : (nameParts[0] || 'HeroTaksi');
    const last = nameParts.length > 1 ? nameParts[nameParts.length - 1] : 'Yolcu';
    const rdK = await rideDiscount(env, pax.id, row.id, num(row.fare) - num(row.tolls));
    const discount = rdK.discount;
    const fare = num(row.fare);
    if (pcfg.provider === 'iyzico') {
      if (!iyzPhone(pax)) return json({ ok: false, error: 'iyzico ile kart ödemesi için hesap ayarlarından geçerli cep telefonu ekle.' }, 400);
      const addr = str(row.pickup, 100) || 'İstanbul';
      const b = iyzBuyer(env, await withIdentity(env, pax), ipAddr, addr);
      if (b.error) return json({ ok: false, error: b.error, code: b.code }, 409);
      // sepet: taksimetre (indirim düşülmüş) + bahşiş; iyzico sepet toplamının price'a eşit olmasını ister
      const bItems = [{ id: 'taksi', name: 'Taksi yolculuğu #' + row.code, category1: 'Ulaşım', itemType: 'VIRTUAL', price: money2(Math.max(1, fare - discount)) }];
      if (tip > 0) bItems.push({ id: 'bahsis', name: 'Sürücü bahşişi', category1: 'Ulaşım', itemType: 'VIRTUAL', price: money2(tip) });
      if (debt.total > 0) bItems.push({ id: 'iptal', name: 'Önceki iptal ücreti', category1: 'Ulaşım', itemType: 'VIRTUAL', price: money2(debt.total) });
      const iTotal = r2(bItems.reduce((a, x) => a + Number(x.price), 0));
      const reqI = {
        locale: 'tr', conversationId: row.id, price: money2(iTotal), paidPrice: money2(iTotal), currency: 'TRY',
        basketId: row.id, paymentGroup: 'PRODUCT', callbackUrl: appUrl(env) + '/api/pay/iyzico/callback', enabledInstallments: [1],
        buyer: b.buyer,
        billingAddress: b.billingAddress,
        basketItems: bItems
      };
      let ri;
      try { ri = await iyzicoCall(env, pcfg.iyzico, '/payment/iyzipos/checkoutform/initialize/auth/ecom', reqI); }
      catch (e) { ri = { status: 'failure', errorMessage: 'Ödeme sağlayıcısına ulaşılamadı' }; }
      if (!ri || ri.status !== 'success' || !ri.token || !ri.paymentPageUrl) {
        return json({ ok: false, error: 'Kart ödemesi başlatılamadı: ' + ((ri && ri.errorMessage) || 'bilinmeyen hata') + '. Nakit seçebilirsin.' }, 502);
      }
      await env.DB.prepare(
        `UPDATE rides SET tip = ?, stars = ?, payment = 'kart', pay_provider = 'iyzico', discount = ?, perk_id = ?, perk_disc = ?, charged = ?, extra_due = ?, debt_ids = ?, pay_ref = ?, pay_id = '', pay_status = 'pending', pay_error = '', updated = ? WHERE id = ? AND paid = 0`
      ).bind(tip, stars, discount, rdK.perk_id, rdK.kind === 'perk' ? discount : 0, iTotal, debt.total, debt.total ? debtIds : '', ri.token, Date.now(), id).run();
      return json({ ok: true, payment: 'kart', provider: 'iyzico', url: ri.paymentPageUrl, discount, discount_kind: rdK.kind, charged: iTotal, extra_due: debt.total });
    }
    // kalemler: taksimetre (indirim düşülmüş) + bahşiş; toplam kalemlerin toplamıdır
    const items = [{ name: 'Taksi yolculuğu #' + row.code, price: money2(Math.max(1, fare - discount)), quantity: 1, description: str(row.pickup, 60) + ' → ' + str(row.dest_label, 60) }];
    if (tip > 0) items.push({ name: 'Sürücü bahşişi', price: money2(tip), quantity: 1, description: 'Bahşiş' });
    if (debt.total > 0) items.push({ name: 'Önceki iptal ücreti', price: money2(debt.total), quantity: 1, description: 'Yolcu gelmedi iptal ücreti' });
    const total = r2(items.reduce((a, x) => a + Number(x.price), 0));
    // her deneme yeni fatura numarası alır (Sipay invoice_id tekil olmalı)
    const invoiceId = 'HT' + row.code + '-' + Date.now().toString(36) + randHex(2);
    const back = appUrl(env) + '/api/pay/sipay/return';
    const invoice = {
      invoice_id: invoiceId, invoice_description: 'HeroTaksi yolculuk #' + row.code, total: money2(total), discount: 0, coupon: null,
      return_url: back + '?r=ok', cancel_url: back + '?r=iptal', items, response_method: 'POST',
      bill_address1: str(row.pickup, 100) || 'İstanbul', bill_city: 'İstanbul', bill_country: 'Türkiye',
      bill_email: pax.email, bill_phone: pax.phone || ''
    };
    const reqBody = {
      merchant_key: env.SIPAY_MERCHANT_KEY || '', invoice: JSON.stringify(invoice), currency_code: 'TRY',
      name: first, surname: last, bill_address1: invoice.bill_address1, bill_city: 'İstanbul', bill_country: 'Türkiye',
      bill_email: pax.email, bill_phone: pax.phone || '', max_installment: 1, order_type: 0, app_lang: 'tr'
    };
    let r;
    try { r = await sipay(env, '/ccpayment/purchase/link', reqBody); }
    catch (e) { r = { status: false, success_message: 'Ödeme sağlayıcısına ulaşılamadı' }; }
    if (!r || !r.status || Number(r.status_code) !== 100 || !r.link) {
      return json({ ok: false, error: 'Kart ödemesi başlatılamadı: ' + ((r && r.success_message) || 'bilinmeyen hata') + '. Nakit seçebilirsin.' }, 502);
    }
    await env.DB.prepare(
      `UPDATE rides SET tip = ?, stars = ?, payment = 'kart', pay_provider = 'sipay', discount = ?, perk_id = ?, perk_disc = ?, charged = ?, extra_due = ?, debt_ids = ?, pay_ref = ?, pay_id = ?, pay_status = 'pending', pay_error = '', updated = ? WHERE id = ? AND paid = 0`
    ).bind(tip, stars, discount, rdK.perk_id, rdK.kind === 'perk' ? discount : 0, total, debt.total, debt.total ? debtIds : '', invoiceId, String(r.order_id || ''), Date.now(), id).run();
    return json({ ok: true, payment: 'kart', provider: 'sipay', url: r.link, discount, discount_kind: rdK.kind, charged: total, extra_due: debt.total });
  }

  // --- iptal ---
  if (path === '/api/ride/cancel' && method === 'POST') {
    const id = str(body.id, 60);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row || !['scheduled', 'searching', 'accepted', 'arriving', 'arrived'].includes(row.status)) return json({ ok: false, error: 'Bu yolculuk artık iptal edilemez' }, 409);
    const gateCancel = await rideOwnerGate(env, request, body, row, 'cancel');
    if (gateCancel) return gateCancel;
    const fc = await feeCfg(env);
    let cf = paxCancelFee(row, fc, Date.now());
    const rf = resCancelFee(row, fc, Date.now());
    if (rf > cf.fee) cf = { fee: rf, reason: 'reservation', progress: null };
    let pax = null;
    if (row.status === 'scheduled' && !cf.fee) {
      pax = await checkPassenger(env, passengerTokenOf(request, body));
      if (!pax || pax.id !== row.passenger_id) return json({ ok: false, error: 'İptal için üye girişi gerekli', login: true }, 401);
    }
    if (cf.fee) {
      // ücretli iptali yalnız yolculuğun sahibi yapabilir; gördüğü tutarı onaylamış olmalı
      pax = await checkPassenger(env, passengerTokenOf(request, body));
      if (!pax || pax.id !== row.passenger_id) return json({ ok: false, error: 'İptal için üye girişi gerekli', login: true }, 401);
      if (!(num(body.accept_fee) >= cf.fee)) {
        return json({ ok: false, needConfirm: true, fee: cf.fee, reason: cf.reason, progress: cf.progress,
          error: cf.reason === 'reservation'
            ? 'Rezervasyon saatine ' + fc.res_free_min + ' dakikadan az kaldı ve sürücün atandı; iptal edersen ' + cf.fee + ' ₺ iptal ücreti yansır.'
            : 'Sürücün ' + (cf.reason === 'arrived' ? 'binme noktana geldi' : 'yolun %' + cf.progress + "'ini gitti") + '; iptal edersen ' + cf.fee + ' ₺ iptal ücreti yansır.' }, 409);
      }
    }
    const res = await env.DB.prepare(
      `UPDATE rides SET status = 'cancelled', cancel_by = 'passenger', cancel_reason = ?, updated = ? WHERE id = ? AND status = ?`
    ).bind(cf.fee ? 'yolcu_iptal_ucretli' : 'yolcu_iptal', Date.now(), id, row.status).run();
    if (!res.meta || !res.meta.changes) return json({ ok: false, error: 'Bu yolculuk artık iptal edilemez' }, 409);
    await env.DB.prepare("UPDATE ride_queue SET status='cancelled', cancel_reason='passenger_cancelled', updated=? WHERE ride_id=? AND status IN ('accepted','approaching')").bind(Date.now(), id).run();
    queuePassengerPush(ctx, env, id, 'cancelled');
    if (!cf.fee) return json({ ok: true, fee: 0 });
    const r = await createFeeCharge(env, row, pax, Object.assign({}, fc, { cancel_fee: cf.fee }),
      (cf.reason === 'reservation' ? 'Rezervasyon iptal ücreti #' : 'İptal ücreti · yolcu iptal etti #') + row.code, ipAddr);
    return json({ ok: true, fee: r.fee, charged: r.charged, error: r.error || undefined });
  }

  // --- sürücü kazanç özeti ---
  if (path === '/api/driver/stats' && method === 'GET') {
    const drv = await checkDriver(env, driverTokenOf(request, {}));
    if (!drv) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const sum = await driverSummary(env, drv);
    const dayStart = istanbulDayStart();
    const today = await env.DB.prepare(
      `SELECT COUNT(*) AS trips, COALESCE(SUM(fare + tip), 0) AS earnings
       FROM rides WHERE status = 'done' AND driver_id = ? AND updated >= ?`
    ).bind(drv.id, dayStart).first();
    const weekStart = istWeekStart();
    const before = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM rides WHERE status = 'done' AND driver_id = ? AND updated < ?`
    ).bind(drv.id, weekStart).first();
    const weekRows = await env.DB.prepare(
      `SELECT fare, tip, payment, paid, COALESCE(tolls, 0) AS tolls FROM rides WHERE status = 'done' AND driver_id = ? AND updated >= ? ORDER BY updated ASC`
    ).bind(drv.id, weekStart).all();
    const list = weekRows.results || [];
    const free = num(drv.free_rides, FREE_RIDES);
    let idx = num(before && before.n), fares = 0, tips = 0, commission = 0, freeRides = 0, card = 0;
    for (const r of list) {
      idx++;
      if ((r.payment === 'kart' || r.payment === 'bakiye') && r.paid) card += num(r.fare) + num(r.tip);
      fares += num(r.fare); tips += num(r.tip);
      if (idx <= free) freeRides++;
      else commission += Math.max(0, num(r.fare) - num(r.tolls)) * COMMISSION_RATE / 100;
    }
    commission = Math.round(commission);
    const level = await driverLevel(env, drv.id);
    return json({
      ok: true,
      level, levels: LEVELS, levelMinRated: LEVEL_MIN_RATED, priority: PRIORITY, priorityNow: priorityNow(),
      trips: sum.trips, earnings: sum.fares + sum.tips, rating: sum.rating,
      balance: sum.balance, paidOut: sum.paidOut, paidIn: sum.paidIn,
      todayTrips: today.trips || 0, todayEarnings: today.earnings || 0,
      week: {
        start: weekStart, rides: list.length, gross: fares + tips, fares, tips,
        rate: COMMISSION_RATE, commission, freeRides, freeLeft: sum.freeLeft, card,
        net: fares + tips - commission
      }
    });
  }

  // --- sürücü: yolcuyu puanla (yolculuk bittikten sonra 24 saat içinde, değiştirilebilir) ---
  if (path === '/api/driver/ride/rate' && method === 'POST') {
    const drv = await checkDriver(env, driverTokenOf(request, body));
    if (!drv) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const stars = Math.round(num(body.stars));
    if (!(stars >= 1 && stars <= 5)) return json({ ok: false, error: 'Puan 1 ile 5 arasında olmalı' }, 400);
    const res = await env.DB.prepare(
      `UPDATE rides SET pax_stars = ?, pax_rated_at = ? WHERE id = ? AND driver_id = ? AND status = 'done' AND updated >= ?`
    ).bind(stars, Date.now(), str(body.id, 60), drv.id, Date.now() - 86400000).run();
    if (!res.meta || !res.meta.changes) return json({ ok: false, error: 'Bu yolculuk puanlanamaz' }, 409);
    return json({ ok: true, stars });
  }

  // --- sürücü: Hero Cüzdan ---
  if (path === '/api/driver/wallet' && method === 'GET') {
    const drv = await checkDriver(env, driverTokenOf(request, {}));
    if (!drv) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const now = Date.now();
    await env.DB.prepare('INSERT OR IGNORE INTO driver_wallets (driver_id, balance, updated) VALUES (?, 0, ?)').bind(drv.id, now).run();
    const wallet = await env.DB.prepare('SELECT balance, updated FROM driver_wallets WHERE driver_id = ?').bind(drv.id).first();
    const tx = await env.DB.prepare('SELECT id, kind, delta, balance_after, source_type, source_id, note, created FROM driver_wallet_tx WHERE driver_id = ? ORDER BY created DESC LIMIT 50').bind(drv.id).all();
    const withdrawals = await env.DB.prepare('SELECT id, request_amount, fee_amount, transfer_amount, status, due_at, bank_ref, failure_reason, created, updated, processed_at FROM driver_withdrawals WHERE driver_id = ? ORDER BY created DESC LIMIT 30').bind(drv.id).all();
    return json({ ok: true, balance: r2(num(wallet && wallet.balance)), updated: wallet && wallet.updated || 0,
      fee: 10, withdrawals: withdrawals.results || [], transactions: tx.results || [],
      bank_account: { method: drv.payout_method || 'iban', name: drv.payout_name || drv.name || '',
        iban_masked: drv.iban ? '•••• ' + String(drv.iban).replace(/\s/g, '').slice(-4) : '' } });
  }
  if (path === '/api/driver/wallet/withdraw' && method === 'POST') {
    const drv = await checkDriver(env, driverTokenOf(request, body));
    if (!drv) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const amount = Math.round(Number(body.amount) * 100) / 100, fee = 10;
    if (!Number.isFinite(amount) || amount <= fee || amount > 1000000) return jsonC({ ok: false, error: 'Çekim tutarı 10 TL masraftan büyük olmalı.' }, 400, origin);
    const iban = String(drv.iban || '').replace(/\s/g, '').toUpperCase();
    if ((drv.payout_method || 'iban') !== 'iban' || !/^TR\d{24}$/.test(iban)) return jsonC({ ok: false, error: 'Para çekmeden önce geçerli IBAN bilgini yöneticiye doğrulatmalısın.' }, 409, origin);
    const key = str(body.idempotency_key, 100);
    if (key.length < 12) return jsonC({ ok: false, error: 'İşlem güvenliği için istek anahtarı eksik.' }, 400, origin);
    const existing = await env.DB.prepare('SELECT * FROM driver_withdrawals WHERE driver_id = ? AND idempotency_key = ?').bind(drv.id, key).first();
    if (existing) {
      if (r2(num(existing.request_amount)) !== amount) return jsonC({ ok: false, error: 'Aynı işlem anahtarı farklı tutarla yeniden kullanılamaz.' }, 409, origin);
      return json({ ok: true, withdrawal: existing, duplicate: true });
    }
    const now = Date.now(), dueAt = driverWithdrawalDueAt(await payoutCfg(env), now), id = crypto.randomUUID();
    await env.DB.prepare('INSERT OR IGNORE INTO driver_wallets (driver_id, balance, updated) VALUES (?, 0, ?)').bind(drv.id, now).run();
    const batch = await env.DB.batch([
      env.DB.prepare('UPDATE driver_wallets SET balance = balance - ?, updated = ? WHERE driver_id = ? AND balance >= ?')
        .bind(amount, now, drv.id, amount),
      env.DB.prepare(
        "INSERT INTO driver_withdrawals (id, driver_id, request_amount, fee_amount, transfer_amount, status, due_at, iban, payee_name, idempotency_key, created, updated) SELECT ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ? WHERE changes() > 0"
      ).bind(id, drv.id, amount, fee, r2(amount - fee), dueAt, iban, drv.payout_name || drv.name || '', key, now, now),
      env.DB.prepare(
        "INSERT OR IGNORE INTO driver_wallet_tx (id, driver_id, kind, delta, balance_after, source_type, source_id, idempotency_key, note, created) SELECT ?, ?, 'withdrawal_reserved', ?, balance, 'withdrawal', ?, ?, ?, ? FROM driver_wallets WHERE driver_id = ? AND EXISTS (SELECT 1 FROM driver_withdrawals WHERE id = ?)"
      ).bind(crypto.randomUUID(), drv.id, -amount, id, 'withdrawal:' + id, 'Para çekme talebi · 10 TL banka masrafı dahil', now, drv.id, id)
    ]);
    if (!batch[1].meta || !batch[1].meta.changes) return jsonC({ ok: false, error: 'Cüzdan bakiyen bu çekim için yeterli değil.' }, 409, origin);
    const current = await env.DB.prepare('SELECT balance FROM driver_wallets WHERE driver_id = ?').bind(drv.id).first();
    await env.DB.prepare(
      "INSERT OR IGNORE INTO notifications (id, uid, role, sender, sender_name, reason, title, body, created) VALUES (?, ?, 'd', 'system', 'HeroTaksi', 'withdrawal', ?, ?, ?)"
    ).bind('withdrawal-request:' + id, drv.id, 'Para çekme talebin alındı',
      tlFmt(amount - fee) + ' bankaya gönderilecek; 10 TL banka masrafı çekim tutarının içinden kesildi. Talebin en geç ' + trDate(dueAt) + ' ' + trTime(dueAt) + ' için sıraya alındı.', now).run();
    return json({ ok: true, withdrawal: { id, request_amount: amount, fee_amount: fee, transfer_amount: r2(amount - fee), status: 'pending', due_at: dueAt },
      balance: r2(num(current && current.balance)) });
  }

  // --- sürücü: hakedişlerim (kesilmiş hakedişler + açık dönemde biriken) ---
  if (path === '/api/driver/payouts' && method === 'GET') {
    const drv = await checkDriver(env, driverTokenOf(request, {}));
    if (!drv) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const cfg = await payoutCfg(env), now = Date.now(), cur = periodOf(cfg, now);
    const rows = await env.DB.prepare(
      `SELECT no, period_start, period_end, due_date, trips, card_trips, cash_trips, gross, card, cash, commission, comm_kdv, comm_kdv_mode,
              stopaj_rate, stopaj, carry_in, adjust, adjust_note, fees, fees_n, fees_held, ref_bonus, net, status, pay_to_method, pay_to_account, pay_method, pay_ref, paid_at
       FROM payouts WHERE driver_id = ? AND status NOT IN ('taslak', 'iptal') ORDER BY period_start DESC, seq DESC LIMIT 30`
    ).bind(drv.id).all();
    const list = (rows.results || []).map(p => ({ ...p, pay_to_account: p.pay_to_account ? '•••• ' + String(p.pay_to_account).slice(-4) : '' }));
    // açık dönem: henüz hakedişe bağlanmamış yolculuklar (tahmini; vergi ve devir kesinleşince değişebilir)
    const rides = await payoutRides(env, drv.id, now);
    const carry = await env.DB.prepare(
      "SELECT COALESCE(SUM(net), 0) AS n FROM payouts WHERE driver_id = ? AND status = 'devredildi' AND (carried_to IS NULL OR carried_to = '')"
    ).bind(drv.id).first();
    const c = await calcPayout(env, drv, cfg, rides, num(carry && carry.n), 0, await payoutFees(env, drv.id, now + 1), await payoutRefs(env, drv.id, now + 1));
    delete c.lines; delete c.heldLines; delete c.refLines;
    return json({ ok: true, period: cfg.period, min_payout: cfg.min_payout,
      current: { start: cur.start, end: cur.end, due: dueDateOf(cfg, cur), due_note: dueNote(cfg, cur), ...c }, payouts: list });
  }

  // --- sürücü: son yolculuklar ---
  if (path === '/api/driver/trips' && method === 'GET') {
    const drv = await checkDriver(env, driverTokenOf(request, {}));
    if (!drv) return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    const limit = clampInt(url.searchParams.get('limit'), 1, 50, 20);
    const rows = await env.DB.prepare(
      `SELECT id, code, pickup, dest_label, vehicle, fare, tip, stars, dist, dur, payment, updated,
         CASE WHEN passenger_id IS NULL OR passenger_id = '' THEN 0 ELSE 1 END AS member,
         (SELECT c.status FROM complaints c WHERE c.ride_id = rides.id AND c.driver_id = rides.driver_id) AS complaint,
         (SELECT COUNT(*) FROM notifications n WHERE n.ride_id = rides.id AND n.sender = 'driver') AS notified
       FROM rides WHERE status = 'done' AND driver_id = ? ORDER BY updated DESC LIMIT ?`
    ).bind(drv.id, limit).all();
    return json({ ok: true, trips: rows.results || [] });
  }

  return json({ ok: false, error: 'bilinmeyen uç' }, 404);
}
