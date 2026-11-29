// HopTaksi — statik uygulama + yolcu/şoför eşleştirme API'si (D1)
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
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY,
      accept_sec INTEGER DEFAULT 20,
      rounds INTEGER DEFAULT 4,
      updated INTEGER
    )`
  ).run();
  schemaReady = true;
}

// Türkiye saatiyle günün başlangıcı (UTC+3)
function istanbulDayStart() {
  const d = new Date(Date.now() + 3 * 3600 * 1000);
  d.setUTCHours(0, 0, 0, 0);
  return d.getTime() - 3 * 3600 * 1000;
}

function publicRide(r, forDriver, windowMs) {
  if (!r) return null;
  const win = windowMs == null ? DEFAULT_ACCEPT_SEC * 1000 : windowMs;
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

  // --- çağrı ayarları (uygulama içi ekran) ---
  if (path === '/api/settings' && method === 'GET') {
    const cfg = await getCfg(env);
    return json({ ok: true, acceptSec: cfg.acceptSec, rounds: cfg.rounds,
      minSec: MIN_ACCEPT_SEC, maxSec: MAX_ACCEPT_SEC, minRounds: MIN_ROUNDS, maxRounds: MAX_ROUNDS_LIMIT });
  }
  if (path === '/api/settings' && method === 'POST') {
    const saved = await saveCfg(env, body.acceptSec, body.rounds);
    return json({ ok: true, acceptSec: saved.acceptSec, rounds: saved.rounds });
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

  // --- şoför: açık çağrılar ---
  if (path === '/api/driver/feed' && method === 'GET') {
    const rows = await env.DB.prepare(
      `SELECT * FROM rides WHERE status = 'searching' AND updated > ? ORDER BY created DESC LIMIT 10`
    ).bind(Date.now() - windowMs).all();
    return json({ ok: true, rides: (rows.results || []).map(r => publicRide(r, true, windowMs)) });
  }

  // --- şoför: kodla çağrı bul ---
  if (path === '/api/driver/lookup' && method === 'POST') {
    const code = str(body.code, 8);
    const row = await env.DB.prepare(
      `SELECT * FROM rides WHERE code = ? AND status IN ('searching','accepted','arriving','arrived','riding') ORDER BY created DESC LIMIT 1`
    ).bind(code).first();
    if (!row) return json({ ok: false, error: 'Bu kodla açık çağrı yok' }, 404);
    return json({ ok: true, ride: publicRide(row, true, windowMs) });
  }

  // --- şoför: kabul et ---
  if (path === '/api/ride/accept' && method === 'POST') {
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

  // --- şoför: durum ilerlet ---
  if (path === '/api/ride/status' && method === 'POST') {
    const id = str(body.id, 60);
    const next = str(body.status, 20);
    const allowed = ['arriving', 'arrived', 'riding', 'done'];
    if (!allowed.includes(next)) return json({ ok: false, error: 'geçersiz durum' }, 400);

    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);

    await env.DB.prepare('UPDATE rides SET status = ?, updated = ? WHERE id = ?')
      .bind(next, Date.now(), id).run();
    return json({ ok: true, status: next });
  }

  // --- yolcu: ödeme + puan ---
  if (path === '/api/ride/pay' && method === 'POST') {
    const id = str(body.id, 60);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);
    await env.DB.prepare(
      `UPDATE rides SET status = 'done', tip = ?, stars = ?, updated = ? WHERE id = ?`
    ).bind(Math.round(num(body.tip)), Math.round(num(body.stars)), Date.now(), id).run();
    return json({ ok: true });
  }

  // --- iptal ---
  if (path === '/api/ride/cancel' && method === 'POST') {
    const id = str(body.id, 60);
    await env.DB.prepare(`UPDATE rides SET status = 'cancelled', updated = ? WHERE id = ?`)
      .bind(Date.now(), id).run();
    return json({ ok: true });
  }

  // --- şoför kazanç özeti ---
  if (path === '/api/driver/stats' && method === 'GET') {
    // sayaç şoför bazlı: plaka zorunlu, yoksa boş toplam döner
    const plate = str(url.searchParams.get('plate'), 16);
    if (!plate) return json({ ok: true, trips: 0, earnings: 0, rating: 0, todayTrips: 0, todayEarnings: 0 });
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS trips, COALESCE(SUM(fare + tip), 0) AS earnings,
              COALESCE(AVG(CASE WHEN stars > 0 THEN stars END), 0) AS rating
       FROM rides WHERE status = 'done' AND UPPER(TRIM(driver_plate)) = UPPER(?)`
    ).bind(plate).first();
    const today = await env.DB.prepare(
      `SELECT COUNT(*) AS trips, COALESCE(SUM(fare + tip), 0) AS earnings
       FROM rides WHERE status = 'done' AND UPPER(TRIM(driver_plate)) = UPPER(?) AND updated >= ?`
    ).bind(plate, istanbulDayStart()).first();
    return json({
      ok: true,
      trips: row.trips || 0,
      earnings: row.earnings || 0,
      rating: row.rating || 0,
      todayTrips: today.trips || 0,
      todayEarnings: today.earnings || 0
    });
  }

  // --- şoför: son yolculuklar ---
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
