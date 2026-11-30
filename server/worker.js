// HeroTaksi — statik uygulama + yolcu/sürücü eşleştirme API'si (D1)
const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store'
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

function str(v, max = 60) {
  return String(v == null ? '' : v).trim().slice(0, max);
}

function num(v, def = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

let schemaReady = false;
async function ensure(env) {
  if (schemaReady) return;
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
  schemaReady = true;
}

// ---- yönetim paneli: şifre, oturum, CORS ----
const ADMIN_SALT = 'hoptaksi-admin-v1';
// İlk giriş şifresinin SHA-256 özeti. Düz şifre kodda tutulmaz; panelden değiştirilebilir.
const DEFAULT_ADMIN_HASH = '3f476a663e228b4fa5c13cf923c81faec23dc30448fbfae69eba3c1f926d3ea6';
const ADMIN_ORIGINS = [
  'https://herotaksi.com.tr',
  'https://www.herotaksi.com.tr',
  'https://app.herotaksi.com.tr',
  'https://hoptaksi-tanitim-4ykvzd.freebuff.site',
  'https://hoptaksi-tanitim-4ykvzd-preview.freebuff.site',
  'https://atici69.github.io',
  'https://hoptaksi-test-qz0b8g.freebuff.site'
];

function corsHeaders(origin) {
  const allow = ADMIN_ORIGINS.indexOf(origin) >= 0 ? origin : ADMIN_ORIGINS[0];
  return {
    'access-control-allow-origin': allow,
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'content-type,x-admin-token,x-driver-token',
    'access-control-max-age': '600',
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
  return DEFAULT_ADMIN_HASH;
}

async function hmacKey(env) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode('sig:' + (await adminHash(env))),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

async function makeToken(env) {
  const exp = Date.now() + 12 * 3600 * 1000;
  const key = await hmacKey(env);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('admin|' + exp));
  return exp + '.' + b64url(sig);
}

async function checkToken(env, token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return false;
  const exp = Number(parts[0]);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const key = await hmacKey(env);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('admin|' + exp));
  return b64url(sig) === parts[1];
}

// ---- sürücü girişi: tek ortak erişim kodu, cihazda 60 gün geçerli imzalı anahtar ----
const DRIVER_SALT = 'hoptaksi-driver-v1';
// Fabrika giriş kodu: HOPT-4821 (panelden değiştirilebilir, kod düz metin tutulmaz)
const DEFAULT_DRIVER_HASH = '7b6947c5538120f9b5ac888255b518590a3b2fb24f01ddc1b1d499a1b01033fe';

const loginFails = new Map();

function tooManyFails(ip) {
  const rec = loginFails.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.at > 10 * 60 * 1000) return false;
  return rec.n >= 8;
}

function noteFail(ip) {
  const rec = loginFails.get(ip);
  if (!rec || Date.now() - rec.at > 10 * 60 * 1000) loginFails.set(ip, { n: 1, at: Date.now() });
  else { rec.n += 1; rec.at = Date.now(); }
}

async function driverHash(env) {
  let row = null;
  try {
    row = await env.DB.prepare('SELECT driver_hash FROM settings WHERE id = 1').first();
  } catch (e) {
    row = null;
  }
  return (row && row.driver_hash) || DEFAULT_DRIVER_HASH;
}

function normCode(v) {
  return String(v == null ? '' : v).trim().toUpperCase().replace(/\s+/g, '').slice(0, 40);
}

async function driverKey(env) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode('dtok:' + (await driverHash(env))),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

async function makeDriverToken(env) {
  const exp = Date.now() + 60 * 24 * 3600 * 1000;
  const sig = await crypto.subtle.sign('HMAC', await driverKey(env), new TextEncoder().encode('driver|' + exp));
  return exp + '.' + b64url(sig);
}

async function checkDriver(env, token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return false;
  const exp = Number(parts[0]);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const sig = await crypto.subtle.sign('HMAC', await driverKey(env), new TextEncoder().encode('driver|' + exp));
  return b64url(sig) === parts[1];
}

function driverTokenOf(request, body) {
  return request.headers.get('x-driver-token') || (body && body.driver_token) || '';
}

async function saveDriverCode(env, code) {
  const hash = await sha256hex(DRIVER_SALT + ':' + normCode(code));
  await env.DB.prepare(
    `INSERT INTO settings (id, driver_hash, updated) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET driver_hash = excluded.driver_hash, updated = excluded.updated`
  ).bind(hash, Date.now()).run();
  cfgCache = { value: null, at: 0 };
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

// Sürücü kampanya parametreleri (kampanyalar sayfasındaki oranlarla aynı)
const COMMISSION_TIERS = [
  { min: 320, rate: 5, tier: 'Elmas' },
  { min: 200, rate: 6, tier: 'Altın' },
  { min: 100, rate: 7, tier: 'Gümüş' },
  { min: 0, rate: 8, tier: 'Başlangıç' }
];
const PEAK_PRIME = 10;      // yoğun saatte kabul edilen çağrı başına
const PEAK_CAP_DAY = 5;     // günde en çok kaç çağrıya prim
const PEAK_CAP_WEEK = 250;  // haftada en çok prim
const NIGHT_BONUS = 100;    // haftada 3 gece + 15 gece yolculuğu
const WEEK_BONUS_CAP = 0.3; // prim+bonus, komisyonun en çok %30'u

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
function fareBounds(row) {
  const e = fareEstimate(row.dist, row.dur, row.vehicle);
  return {
    est: e.est,
    min: Math.max(e.t.min, Math.round(e.est * 0.8)),
    max: Math.max(Math.round(e.est * 1.6), e.est + 150)
  };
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
    fare: r.fare,
    dist: r.dist,
    dur: r.dur,
    tip: r.tip,
    stars: r.stars,
    payment: r.payment || '',
    paid: r.paid || 0,
    est: fb.est,
    meterMin: fb.min,
    meterMax: fb.max,
    verify: r.verify || null,
    rounds: r.rounds || 0,
    created: r.created,
    updated: r.updated,
    expiresIn: r.status === 'searching'
      ? Math.max(0, win - (Date.now() - r.updated))
      : null
  };
  if (forDriver) {
    base.client = r.client;
  } else {
    base.driver = r.driver_name
      ? {
          name: r.driver_name,
          plate: r.driver_plate,
          car: r.driver_car,
          rating: r.driver_rating
        }
      : null;
  }
  return base;
}

async function freshCode(env) {
  for (let i = 0; i < 8; i++) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    const hit = await env.DB
      .prepare(`SELECT id FROM rides WHERE code = ? AND status IN ('searching','accepted','arriving','arrived','riding')`)
      .bind(code)
      .first();
    if (!hit) return code;
  }
  return String(Math.floor(1000 + Math.random() * 9000));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path.startsWith('/api/')) {
        if (request.method === 'OPTIONS') {
          return new Response(null, { status: 204, headers: corsHeaders(request.headers.get('Origin')) });
        }
        await ensure(env);
        return await api(request, env, url);
      }
      return env.ASSETS.fetch(request);
    } catch (err) {
      return json({ ok: false, error: String(err && err.message ? err.message : err) }, 500);
    }
  }
};

async function api(request, env, url) {
  const method = request.method;
  const path = url.pathname;
  const body = method === 'POST' ? await request.json().catch(() => ({})) : {};
  const origin = request.headers.get('Origin');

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
    const h = await sha256hex(ADMIN_SALT + ':' + String(body.password == null ? '' : body.password).slice(0, 200));
    if (h !== (await adminHash(env))) return jsonC({ ok: false, error: 'Şifre hatalı' }, 401, origin);
    return jsonC({ ok: true, token: await makeToken(env) }, 200, origin);
  }

  // --- yönetim paneli: şifre değiştir ---
  if (path === '/api/admin/password' && method === 'POST') {
    if (!(await checkToken(env, body.token))) return jsonC({ ok: false, error: 'Oturum geçersiz' }, 401, origin);
    const pw = String(body.password == null ? '' : body.password);
    if (pw.length < 8) return jsonC({ ok: false, error: 'Şifre en az 8 karakter olmalı' }, 400, origin);
    const h = await sha256hex(ADMIN_SALT + ':' + pw);
    await env.DB.prepare(
      `INSERT INTO admin (id, hash, updated) VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET hash = excluded.hash, updated = excluded.updated`
    ).bind(h, Date.now()).run();
    return jsonC({ ok: true }, 200, origin);
  }

  // --- yönetim paneli: gerçek sayılar ---
  if (path === '/api/admin/stats' && method === 'GET') {
    const token = request.headers.get('x-admin-token') || url.searchParams.get('token');
    if (!(await checkToken(env, token))) return jsonC({ ok: false, error: 'Oturum geçersiz' }, 401, origin);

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

    const v = { p: { total: 0, today: 0 }, d: { total: 0, today: 0 } };
    (visits.results || []).forEach(function (r) {
      const k = r.kind === 'd' ? 'd' : 'p';
      v[k].total += r.n || 0;
      v[k].today += r.today || 0;
    });

    return jsonC({
      ok: true,
      passengers: v.p,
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

  // --- sürücü girişi ---
  if (path === '/api/driver/login' && method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') || 'x';
    if (tooManyFails(ip)) {
      return jsonC({ ok: false, error: 'Çok fazla hatalı deneme. 10 dakika sonra tekrar dene.' }, 429, origin);
    }
    const code = normCode(body.code);
    if (!code) return jsonC({ ok: false, error: 'Giriş kodu gerekli' }, 400, origin);
    const h = await sha256hex(DRIVER_SALT + ':' + code);
    if (h !== (await driverHash(env))) {
      noteFail(ip);
      return jsonC({ ok: false, error: 'Giriş kodu hatalı' }, 401, origin);
    }
    loginFails.delete(ip);
    return jsonC({ ok: true, token: await makeDriverToken(env) }, 200, origin);
  }

  // --- yönetim paneli: çağrı ayarları ---
  if (path === '/api/admin/settings' && method === 'GET') {
    const token = request.headers.get('x-admin-token') || url.searchParams.get('token');
    if (!(await checkToken(env, token))) return jsonC({ ok: false, error: 'Oturum geçersiz' }, 401, origin);
    const cfg = await getCfg(env);
    let driverCodeDefault = true;
    try {
      const row = await env.DB.prepare('SELECT driver_hash FROM settings WHERE id = 1').first();
      driverCodeDefault = !(row && row.driver_hash);
    } catch (e) { /* yoksay */ }
    return jsonC({ ok: true, acceptSec: cfg.acceptSec, rounds: cfg.rounds,
      minSec: MIN_ACCEPT_SEC, maxSec: MAX_ACCEPT_SEC, minRounds: MIN_ROUNDS, maxRounds: MAX_ROUNDS_LIMIT,
      driverCodeDefault }, 200, origin);
  }
  if (path === '/api/admin/settings' && method === 'POST') {
    const token = request.headers.get('x-admin-token') || body.token;
    if (!(await checkToken(env, token))) return jsonC({ ok: false, error: 'Oturum geçersiz' }, 401, origin);
    const saved = await saveCfg(env, body.acceptSec, body.rounds);
    return jsonC({ ok: true, acceptSec: saved.acceptSec, rounds: saved.rounds }, 200, origin);
  }

  // --- yönetim paneli: sürücü giriş kodu ---
  if (path === '/api/admin/driver-code' && method === 'POST') {
    const token = request.headers.get('x-admin-token') || body.token;
    if (!(await checkToken(env, token))) return jsonC({ ok: false, error: 'Oturum geçersiz' }, 401, origin);
    const code = normCode(body.code);
    if (code.length < 6) return jsonC({ ok: false, error: 'Kod en az 6 karakter olmalı' }, 400, origin);
    await saveDriverCode(env, code);
    return jsonC({ ok: true }, 200, origin);
  }

  // --- çağrı ayarları (herkese açık okuma, değiştirme yalnız yönetici) ---
  if (path === '/api/settings' && method === 'GET') {
    const cfg = await getCfg(env);
    return json({ ok: true, acceptSec: cfg.acceptSec, rounds: cfg.rounds,
      minSec: MIN_ACCEPT_SEC, maxSec: MAX_ACCEPT_SEC, minRounds: MIN_ROUNDS, maxRounds: MAX_ROUNDS_LIMIT });
  }
  if (path === '/api/settings' && method === 'POST') {
    const token = request.headers.get('x-admin-token') || body.token;
    if (!(await checkToken(env, token))) return jsonC({ ok: false, error: 'Bu ayarı yalnızca yönetici değiştirebilir' }, 401, origin);
    const saved = await saveCfg(env, body.acceptSec, body.rounds);
    return jsonC({ ok: true, acceptSec: saved.acceptSec, rounds: saved.rounds }, 200, origin);
  }

  const cfg = await getCfg(env);
  const windowMs = cfg.acceptSec * 1000;
  const maxRounds = cfg.rounds;

  // --- çağrı oluştur (yolcu) ---
  if (path === '/api/ride' && method === 'POST') {
    const id = crypto.randomUUID();
    const code = await freshCode(env);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO rides (id, code, status, pickup, dest_label, vehicle, fare, dist, dur, client, created, updated)
       VALUES (?, ?, 'searching', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id,
      code,
      str(body.pickup, 80),
      str(body.dest_label, 80),
      str(body.vehicle, 20),
      Math.round(num(body.fare)),
      num(body.dist),
      num(body.dur),
      str(body.client || 'Yolcu', 40),
      now,
      now
    ).run();
    return json({ ok: true, id, code });
  }

  // --- çağrı durumu (yolcu yoklar) ---
  if (path === '/api/ride' && method === 'GET') {
    const id = str(url.searchParams.get('id'), 60);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);

    let rebroadcast = false;
    if (row.status === 'searching') {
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
        }
      }
    }

    const out = publicRide(row, false, windowMs);
    out.rebroadcast = rebroadcast;
    return json({ ok: true, ride: out });
  }

  // --- sürücü: açık çağrılar ---
  if (path === '/api/driver/feed' && method === 'GET') {
    if (!(await checkDriver(env, driverTokenOf(request, {})))) {
      return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    }
    const rows = await env.DB.prepare(
      `SELECT * FROM rides WHERE status = 'searching' AND updated > ? ORDER BY created DESC LIMIT 10`
    ).bind(Date.now() - windowMs).all();
    return json({ ok: true, rides: (rows.results || []).map(r => publicRide(r, true, windowMs)) });
  }

  // --- sürücü: kabul et ---
  if (path === '/api/ride/accept' && method === 'POST') {
    if (!(await checkDriver(env, driverTokenOf(request, body)))) {
      return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    }
    const id = str(body.id, 60);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);
    if (row.status !== 'searching') return json({ ok: false, error: 'Bu çağrı artık müsait değil' }, 409);
    if (Date.now() - row.updated > windowMs) {
      return json({ ok: false, error: 'Çağrının süresi doldu, başka sürücüye yönlendirildi' }, 409);
    }

    const verify = String(Math.floor(1000 + Math.random() * 9000));
    await env.DB.prepare(
      `UPDATE rides SET status = 'accepted', driver_name = ?, driver_plate = ?, driver_car = ?,
        driver_rating = ?, verify = ?, updated = ? WHERE id = ?`
    ).bind(
      str(body.driver_name || 'Sürücü', 40),
      str(body.driver_plate, 16),
      str(body.driver_car, 60),
      num(body.driver_rating, 4.9),
      verify,
      Date.now(),
      id
    ).run();
    return json({ ok: true, verify });
  }

  // --- tarife (İBB) ---
  if (path === '/api/tariff' && method === 'GET') {
    return jsonC({ ok: true, updated: TARIFF_UPDATED, source: TARIFF_SOURCE, url: TARIFF_URL, switchKmh: TARIFF_SWITCH_KMH, classes: TARIFFS }, 200, origin);
  }

  // --- sürücü: durum ilerlet ---
  if (path === '/api/ride/status' && method === 'POST') {
    if (!(await checkDriver(env, driverTokenOf(request, body)))) {
      return jsonC({ ok: false, error: 'Sürücü girişi gerekli' }, 401, origin);
    }
    const id = str(body.id, 60);
    const next = str(body.status, 20);
    const allowed = ['arriving', 'arrived', 'riding', 'done'];
    if (!allowed.includes(next)) return json({ ok: false, error: 'geçersiz durum' }, 400);

    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);

    // Yolculuğu bitirirken tutar sürücünün yazdığı taksimetre tutarıdır; tahmini ücret kullanılmaz.
    if (next === 'done') {
      const meter = Math.round(num(body.fare));
      if (!(meter > 0) || meter > 100000) {
        return json({ ok: false, error: 'Taksimetre tutarını yaz' }, 400);
      }
      const fb = fareBounds(row);
      if (meter < fb.min || meter > fb.max) {
        return json(
          {
            ok: false,
            error: `Tutar ${fb.min}–${fb.max} ₺ aralığında olmalı (tahmini ${fb.est} ₺)`,
            est: fb.est,
            min: fb.min,
            max: fb.max
          },
          400
        );
      }
      if (row.status !== 'riding') {
        return json({ ok: false, error: 'Yolculuk başlamadan bitirilemez' }, 409);
      }
      await env.DB.prepare(
        `UPDATE rides SET status = 'done', fare = ?, tip = 0, paid = 0, payment = '', updated = ? WHERE id = ?`
      ).bind(meter, Date.now(), id).run();
      return json({ ok: true, status: 'done', fare: meter });
    }

    await env.DB.prepare('UPDATE rides SET status = ?, updated = ? WHERE id = ?')
      .bind(next, Date.now(), id).run();
    return json({ ok: true, status: next });
  }

  // --- yolcu: yolculuğu başlat (sürücü geldiğinde, kendi çağrısı) ---
  if (path === '/api/ride/start' && method === 'POST') {
    const id = str(body.id, 60);
    const row = await env.DB.prepare('SELECT status FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);
    if (['accepted', 'arriving', 'arrived'].indexOf(row.status) < 0) {
      return json({ ok: false, error: 'Yolculuk bu durumda başlatılamaz' }, 409);
    }
    await env.DB.prepare(`UPDATE rides SET status = 'riding', updated = ? WHERE id = ?`)
      .bind(Date.now(), id).run();
    return json({ ok: true, status: 'riding' });
  }

  // --- yolcu: ödeme + puan ---
  if (path === '/api/ride/pay' && method === 'POST') {
    const id = str(body.id, 60);
    const payment = str(body.payment, 10);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);
    if (['nakit', 'kart', 'cuzdan'].indexOf(payment) < 0) {
      return json({ ok: false, error: 'Ödeme yöntemi seçilmedi' }, 400);
    }
    if (row.status !== 'done') {
      return json({ ok: false, error: 'Tutar henüz girilmedi' }, 409);
    }
    if (row.paid) return json({ ok: true, already: true, payment: row.payment });
    await env.DB.prepare(
      `UPDATE rides SET tip = ?, stars = ?, payment = ?, paid = 1, updated = ? WHERE id = ?`
    ).bind(Math.round(num(body.tip)), Math.round(num(body.stars)), payment, Date.now(), id).run();
    return json({ ok: true, payment });
  }

  // --- iptal ---
  if (path === '/api/ride/cancel' && method === 'POST') {
    const id = str(body.id, 60);
    await env.DB.prepare(`UPDATE rides SET status = 'cancelled', updated = ? WHERE id = ?`)
      .bind(Date.now(), id).run();
    return json({ ok: true });
  }

  // --- sürücü kazanç özeti ---
  if (path === '/api/driver/stats' && method === 'GET') {
    // sayaç sürücü bazlı: plaka zorunlu, yoksa boş toplam döner
    const plate = str(url.searchParams.get('plate'), 16);
    if (!plate) return json({ ok: true, trips: 0, earnings: 0, rating: 0, todayTrips: 0, todayEarnings: 0 });
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS trips, COALESCE(SUM(fare + tip), 0) AS earnings,
              COALESCE(AVG(CASE WHEN stars > 0 THEN stars END), 0) AS rating
       FROM rides WHERE status = 'done' AND UPPER(TRIM(driver_plate)) = UPPER(?)`
    ).bind(plate).first();
    const dayStart = istanbulDayStart();
    const today = await env.DB.prepare(
      `SELECT COUNT(*) AS trips, COALESCE(SUM(fare + tip), 0) AS earnings
       FROM rides WHERE status = 'done' AND UPPER(TRIM(driver_plate)) = UPPER(?) AND updated >= ?`
    ).bind(plate, dayStart).first();

    const weekStart = istWeekStart();
    const weekRows = await env.DB.prepare(
      `SELECT fare, tip, updated FROM rides
       WHERE status = 'done' AND UPPER(TRIM(driver_plate)) = UPPER(?) AND updated >= ?
       ORDER BY updated ASC`
    ).bind(plate, weekStart).all();
    const last30 = await env.DB.prepare(
      `SELECT COUNT(*) AS trips FROM rides
       WHERE status = 'done' AND UPPER(TRIM(driver_plate)) = UPPER(?) AND updated >= ?`
    ).bind(plate, Date.now() - 30 * 86400000).first();

    const list = weekRows.results || [];
    const IST = 3 * 3600 * 1000;
    let gross = 0, fares = 0, tips = 0, prime = 0, peakRides = 0, nightRides = 0;
    const peakPerDay = {}, nights = {};
    for (const r of list) {
      const f = num(r.fare), t = num(r.tip);
      fares += f;
      tips += t;
      gross += f + t;
      const local = num(r.updated) + IST;
      const d = new Date(local);
      const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
      const dayKey = Math.floor(local / 86400000);
      if ((mins >= 450 && mins < 540) || (mins >= 1020 && mins < 1140)) {
        peakRides++;
        const used = peakPerDay[dayKey] || 0;
        if (used < PEAK_CAP_DAY) {
          peakPerDay[dayKey] = used + 1;
          prime += PEAK_PRIME;
        }
      }
      if (mins >= 1320 || mins < 120) { nightRides++; nights[dayKey] = 1; }
    }

    const count30 = num(last30 && last30.trips);
    const tier = COMMISSION_TIERS.find((t) => count30 >= t.min) || COMMISSION_TIERS[COMMISSION_TIERS.length - 1];
    // komisyon yalnızca taksimetre tutarı üzerinden; bahşişin tamamı sürücüde kalır
    const commission = Math.round((fares * tier.rate) / 100);
    const quest = list.length >= 160 ? 500 : list.length >= 120 ? 300 : list.length >= 80 ? 150 : 0;
    const night = Object.keys(nights).length >= 3 && nightRides >= 15 ? NIGHT_BONUS : 0;
    const bonusCap = Math.round(commission * WEEK_BONUS_CAP);
    const primeCapped = Math.min(prime, PEAK_CAP_WEEK, Math.max(0, bonusCap - quest - night));
    const net = gross - commission + primeCapped + quest + night;
    const nextTier = COMMISSION_TIERS.filter((t) => t.min > count30).sort((a, b) => a.min - b.min)[0];

    return json({
      ok: true,
      trips: row.trips || 0,
      earnings: row.earnings || 0,
      rating: row.rating || 0,
      todayTrips: today.trips || 0,
      todayEarnings: today.earnings || 0,
      week: {
        start: weekStart,
        rides: list.length,
        gross,
        fares,
        tips,
        tier: tier.tier,
        rate: tier.rate,
        count30,
        commission,
        prime: primeCapped,
        peakRides,
        quest,
        night,
        net,
        nextTier: nextTier ? { tier: nextTier.tier, rate: nextTier.rate, need: nextTier.min - count30 } : null
      }
    });
  }

  // --- sürücü: son yolculuklar ---
  if (path === '/api/driver/trips' && method === 'GET') {
    const plate = str(url.searchParams.get('plate'), 16);
    const limit = clampInt(url.searchParams.get('limit'), 1, 50, 20);
    if (!plate) return json({ ok: true, trips: [] });
    const rows = await env.DB.prepare(
      `SELECT id, code, pickup, dest_label, vehicle, fare, tip, stars, dist, dur, updated
       FROM rides WHERE status = 'done' AND UPPER(TRIM(driver_plate)) = UPPER(?)
       ORDER BY updated DESC LIMIT ?`
    ).bind(plate, limit).all();
    return json({ ok: true, trips: rows.results || [] });
  }

  return json({ ok: false, error: 'bilinmeyen uç' }, 404);
}
