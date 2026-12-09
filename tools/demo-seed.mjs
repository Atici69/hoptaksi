#!/usr/bin/env node
/* HeroTaksi · demo veritabanı için örnek veriler (demo-app.herotaksi.com.tr, D1: herotaksi-demo-db)
   Kullanım:  node tools/demo-seed.mjs > seed.sql && wrangler d1 execute herotaksi-demo-db --remote --file seed.sql
   Tüm kişiler, plakalar, IBAN'lar ve telefonlar UYDURMADIR. Tarihler çalıştırıldığı ana göre üretilir.
   Şifre özetleri (düz şifre depoda yok): demo yöneticisi, demo sürücüleri ve demo yolcuları aynı demo şifresiyle girer. */

// Demo kimlik bilgileri depoda sabitlenmez; güvenilir dağıtım Secret'larından alınır.
const ADMIN_HASH = process.env.DEMO_ADMIN_HASH || '';
const USER_HASH = process.env.DEMO_USER_HASH || '';
const HASH_FORMAT = /^pbkdf2\\$100000\\$[0-9a-f]{32}\\$[0-9a-f]{64}$/;
if (!HASH_FORMAT.test(ADMIN_HASH) || !HASH_FORMAT.test(USER_HASH)) {
  console.error('DEMO_ADMIN_HASH ve DEMO_USER_HASH geçerli PBKDF2 özetleri olarak tanımlanmalıdır.');
  process.exit(1);
}

// --sifre: yalnızca demo yöneticisi ve demo hesaplarının şifre özetlerini günceller (her yayında çalışır)
if (process.argv.includes('--sifre')) {
  const t = Date.now();
  console.log(`INSERT INTO admin (id, hash, updated) VALUES (1, '${ADMIN_HASH}', ${t}) ON CONFLICT(id) DO UPDATE SET hash = excluded.hash, updated = excluded.updated;`);
  // tanıtımda kullanılan kısa giriş adresleri: surucu@herotaksi.com.tr ve yolcu@herotaksi.com.tr
  console.log("UPDATE drivers SET email = 'surucu@herotaksi.com.tr' WHERE id = 'demo-drv-001';");
  console.log("UPDATE passengers SET email = 'yolcu@herotaksi.com.tr' WHERE id = 'demo-pax-001';");
  // sürücülerin yolcuya verdiği örnek puanlar (yalnızca puansız demo yolculuklarına)
  console.log("UPDATE rides SET pax_stars = CASE WHEN (rowid % 5) = 0 THEN 4 ELSE 5 END, pax_rated_at = updated WHERE id LIKE 'demo-ride-%' AND status = 'done' AND COALESCE(pax_stars, 0) = 0;");
  console.log(`UPDATE drivers SET pw = '${USER_HASH}', tok_ver = COALESCE(tok_ver, 0) + 1 WHERE id LIKE 'demo-%' AND pw <> '${USER_HASH}';`);
  console.log(`UPDATE passengers SET pw = '${USER_HASH}', tok_ver = COALESCE(tok_ver, 0) + 1 WHERE id LIKE 'demo-%' AND pw <> '${USER_HASH}';`);
  process.exit(0);
}

let seed = 20261207;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const q = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");
const out = [];
const ins = (table, row) => out.push(`INSERT OR REPLACE INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(q).join(', ')});`);

const NOW = Date.now(), H = 3600000, D = 86400000, IST = 3 * H;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const id = (p, n) => `demo-${p}-${String(n).padStart(3, '0')}`;

// ---- yönetici ----
out.push(`INSERT INTO admin (id, hash, updated) VALUES (1, ${q(ADMIN_HASH)}, ${NOW}) ON CONFLICT(id) DO UPDATE SET hash = excluded.hash, updated = excluded.updated;`);

// ---- sürücüler ve araçlar ----
const DRIVERS = [
  ['Mehmet Yıldız', '34 T 1842', 'Fiat', 'Doblo', 'Sarı', 2021, 'standart', 'iban', 'basit'],
  ['Ahmet Kaya', '34 T 2390', 'Hyundai', 'i20', 'Sarı', 2022, 'standart', 'iban', 'basit'],
  ['Mustafa Demir', '34 T 5127', 'Toyota', 'Corolla', 'Sarı', 2023, 'standart', 'papara', 'gercek'],
  ['Hasan Çelik', '34 TL 0413', 'Renault', 'Clio', 'Turkuaz', 2022, 'konfor', 'iban', 'basit'],
  ['Hüseyin Arslan', '34 T 7781', 'Fiat', 'Egea', 'Sarı', 2020, 'standart', 'iban', 'basit'],
  ['Emre Şahin', '34 TK 9055', 'Volkswagen', 'Caddy', 'Sarı', 2023, 'xl', 'iban', 'sirket'],
  ['Murat Öztürk', '34 T 3364', 'Dacia', 'Sandero', 'Sarı', 2021, 'standart', 'iban', 'basit'],
  ['Kemal Aydın', '34 T 6620', 'Skoda', 'Octavia', 'Sarı', 2019, 'standart', 'iban', 'basit']
];
const SPOTS = [
  ['Beylikdüzü Migros AVM', 40.9886, 28.6491], ['Taksim Meydanı', 41.0369, 28.9850], ['Kadıköy İskele', 40.9906, 29.0237],
  ['Bakırköy Sahil', 40.9755, 28.8715], ['Şişli Cevahir AVM', 41.0631, 28.9922], ['Beşiktaş Çarşı', 41.0429, 29.0076],
  ['Ümraniye Meydan', 41.0256, 29.1225], ['Ataşehir Bulvar', 40.9923, 29.1244], ['Esenyurt Cumhuriyet Meydanı', 41.0343, 28.6801],
  ['Mecidiyeköy Metro', 41.0675, 28.9971], ['İstanbul Havalimanı', 41.2753, 28.7519], ['Sabiha Gökçen Havalimanı', 40.8986, 29.3092],
  ['Büyükçekmece Sahil', 41.0207, 28.5856], ['Avcılar Merkez', 40.9799, 28.7218], ['Bahçelievler Metro', 41.0011, 28.8607],
  ['Levent Kanyon', 41.0786, 29.0108], ['Üsküdar Meydan', 41.0256, 29.0153], ['Florya Sahil', 40.9727, 28.7862]
];
DRIVERS.forEach((d, i) => {
  const did = id('drv', i + 1), created = NOW - (40 - i * 3) * D;
  const spot = pick(SPOTS);
  ins('drivers', {
    id: did, name: d[0], email: i === 0 ? 'surucu@herotaksi.com.tr' : `surucu${i + 1}@demo.herotaksi.com.tr`, phone: `0555 01${i} ${String(20 + i * 7).padStart(2, '0')} ${String(30 + i * 5).padStart(2, '0')}`,
    pw: USER_HASH, status: i === 7 ? 'passive' : 'active', nav: pick(['google', 'yandex', 'waze']),
    payout_method: d[7], payout_name: d[0], iban: d[7] === 'iban' ? `TR00 0000 0000 0000 0000 00${String(i + 10).padStart(2, '0')} 00` : '',
    papara: d[7] === 'papara' ? `19${String(10000000 + i * 7331)}` : '', payout_note: '', note: i === 7 ? 'Belge yenilemesi bekleniyor (örnek)' : '',
    free_rides: i < 2 ? int(2, 6) : 0, last_lat: spot[1] + (rnd() - 0.5) * 0.02, last_lon: spot[2] + (rnd() - 0.5) * 0.02,
    last_at: i < 5 ? NOW - int(1, 20) * 60000 : NOW - int(3, 30) * H, created, updated: created, tok_ver: 0,
    tax_type: d[8], tax_no: d[8] === 'sirket' ? '1234567890' : '', tax_office: 'Beylikdüzü', tax_title: d[8] === 'sirket' ? 'Şahin Ulaşım Ltd. Şti. (örnek)' : ''
  });
  ins('vehicles', { id: id('veh', i + 1), driver_id: did, plate: d[1], brand: d[2], model: d[3], color: d[4], year: d[5], class: d[6], active: 1, created, updated: created });
});

// ---- yolcular ----
const PAX = ['Ayşe Yılmaz', 'Fatma Koç', 'Zeynep Aksoy', 'Elif Polat', 'Can Erdem', 'Burak Güneş', 'Selin Tuna', 'Deniz Acar',
  'Merve Kurt', 'Oğuz Bulut', 'Ece Yalçın', 'Kaan Özkan', 'Gizem Sarı', 'Tolga Ateş', 'Ahmad Hasan', 'Sarah Miller'];
PAX.forEach((n, i) => {
  const created = NOW - int(1, 38) * D - int(0, 20) * H;
  const cash = i % 4 === 0 ? [250, 500, 1000][i % 3] : 0;
  ins('passengers', {
    id: id('pax', i + 1), name: n, email: i === 0 ? 'yolcu@herotaksi.com.tr' : `yolcu${i + 1}@demo.herotaksi.com.tr`, phone: `0555 2${String(i).padStart(2, '0')} ${10 + i} ${40 + i}`,
    phone_verified: 0, pw: USER_HASH, status: i === 11 ? 'blocked' : 'active', tok_ver: 0, created, updated: created,
    note: i === 11 ? 'Ödeme yapmadan ayrıldı (örnek kayıt)' : '', status_reason: i === 11 ? 'Ödeme sorunu' : '', status_at: i === 11 ? NOW - 2 * D : null,
    wallet_cash: cash, wallet_bonus: cash ? cash / 10 : 0, card_last4: i % 3 === 0 ? String(4000 + i * 37).slice(-4) : '', card_brand: i % 3 === 0 ? 'VISA' : ''
  });
  if (cash) {
    ins('wallet_tx', { id: id('wtx', i + 1), passenger_id: id('pax', i + 1), kind: 'yukleme', cash, bonus: cash / 10, ride_id: '', ride_code: '',
      ref: '', campaign_id: '', title: `${cash} ₺ bakiye yükleme`, note: 'örnek', by: 'yolcu', created: created + 2 * H });
  }
});

// ---- yolculuklar (son 21 gün) ----
const TAR = { standart: [71.94, 47.92, 230], konfor: [82.73, 55.10, 265], xl: [93.52, 62.29, 300] };
let n = 0;
const rides = [];
for (let day = 20; day >= 0; day--) {
  const count = day === 0 ? int(4, 7) : int(5, 14);
  for (let k = 0; k < count; k++) {
    n++;
    const di = int(0, 6), d = DRIVERS[di], pi = int(0, PAX.length - 1);
    let a = pick(SPOTS), b = pick(SPOTS);
    while (b === a) b = pick(SPOTS);
    const km = Math.max(2.4, Math.round(Math.hypot((a[1] - b[1]) * 111, (a[2] - b[2]) * 84) * 1.3 * 10) / 10);
    const dur = Math.round(km * 2.4 + int(4, 18));
    const t = TAR[d[6]] || TAR.standart;
    const fare = Math.max(t[2], Math.round(t[0] + km * t[1] + Math.round(dur * 0.2) * 9.98));
    const hour = pick([7, 8, 9, 12, 13, 17, 18, 19, 20, 22, 23, 1]);
    let created = NOW - day * D - (new Date(NOW + IST).getUTCHours() - hour) * H - int(0, 50) * 60000;
    if (created > NOW - 30 * 60000) created = NOW - int(30, 240) * 60000;
    const cancelled = rnd() < 0.08;
    const pay = pick(['nakit', 'nakit', 'kart', 'kart', 'bakiye']);
    const rid = id('ride', n);
    const row = {
      id: rid, code: String(100000 + n * 37).slice(-6), status: cancelled ? 'cancelled' : 'done', pickup: a[0], dest_label: b[0], vehicle: d[6],
      fare: cancelled ? 0 : fare, dist: km, dur, client: PAX[pi], client_phone: '', driver_name: d[0], driver_plate: d[1], driver_car: `${d[2]} ${d[3]}`,
      driver_rating: 4.8, verify: '', tip: !cancelled && rnd() < 0.25 ? pick([10, 20, 25, 50]) : 0, stars: cancelled ? 0 : pick([5, 5, 5, 5, 4, 4, 3]),
      payment: cancelled ? '' : pay, paid: cancelled ? 0 : 1, created, updated: created + (dur + int(3, 9)) * 60000,
      driver_id: id('drv', di + 1), passenger_id: id('pax', pi + 1), pickup_lat: a[1], pickup_lon: a[2], dest_lat: b[1], dest_lon: b[2],
      trip_km: cancelled ? 0 : Math.round(km * (0.95 + rnd() * 0.1) * 10) / 10, trip_wait: cancelled ? 0 : int(1, 9) * 60,
      charged: !cancelled && pay !== 'nakit' ? fare : 0, pay_provider: pay === 'kart' ? 'iyzico' : '',
      cancel_by: cancelled ? pick(['yolcu', 'surucu']) : '', cancel_reason: cancelled ? 'örnek iptal' : '',
      payout_id: day >= 2 ? 'eski' : '', board_at: cancelled ? null : created + int(4, 9) * 60000, drop_at: cancelled ? null : created + (dur + 6) * 60000
    };
    ins('rides', row);
    rides.push(row);
  }
}

// ---- şikâyetler, kayıp eşya, başvurular ----
const done = rides.filter((r) => r.status === 'done');
[[3, 'gelmedi', 'Binme noktasında 10 dakika bekledim, yolcu telefonu açmadı.', 'yeni'],
 [9, 'odeme', 'Yolculuk sonunda kartın çekilmediğini söyledi, nakit de vermedi.', 'inceleniyor'],
 [20, 'davranis', 'Yolculuk boyunca yüksek sesle telefonla konuştu ve kaba davrandı.', 'kapandi']].forEach(([ix, reason, text, status], i) => {
  const r = done[done.length - 1 - ix];
  ins('complaints', { id: id('cmp', i + 1), ride_id: r.id, driver_id: r.driver_id, passenger_id: r.passenger_id, reason, text, status,
    admin_note: status === 'kapandi' ? 'Yolcu uyarıldı (örnek)' : '', created: r.updated + H, updated: r.updated + H });
});
[[2, 'yolcu2@demo.herotaksi.com.tr', 'Arka koltukta siyah şemsiye unuttum.', 'yeni'],
 [14, 'yolcu7@demo.herotaksi.com.tr', 'Mavi kılıflı telefon, arka kapı cebinde.', 'bulundu']].forEach(([ix, contact, description, status], i) => {
  const r = done[done.length - 1 - ix];
  ins('lost_items', { id: id('lost', i + 1), ride_id: r.id, driver_id: r.driver_id, contact, description, status,
    admin_note: status === 'bulundu' ? 'Sürücü ofise bıraktı, yolcu teslim aldı (örnek)' : '', created: r.updated + 2 * H, updated: r.updated + 3 * H });
});
[['Serkan Uçar', 'İstanbul', '34 T 4471', 'Fiat', 'Egea', 2022, 'yeni'], ['Yusuf Tekin', 'İstanbul', '34 T 8023', 'Toyota', 'Corolla', 2021, 'inceleniyor'],
 ['Ali Rıza Kılıç', 'Bursa', '16 T 1290', 'Renault', 'Megane', 2020, 'yeni']].forEach((a, i) => {
  const created = NOW - (i + 1) * 20 * H;
  ins('applications', { id: id('app', i + 1), akey: 'demo' + i, status: a[6], name: a[0], email: `basvuru${i + 1}@demo.herotaksi.com.tr`, phone: `0555 3${i}0 11 2${i}`,
    birth_year: 1980 + i * 4, city: a[1], license_year: 2002 + i * 3, driver_card: 1, src: 1, psycho: 1, vehicle_status: 'var', plate: a[2], class: 'standart',
    brand: a[3], model: a[4], year: a[5], experience: `${8 - i * 2} yıl taksi`, message: 'HeroTaksi ile çalışmak istiyorum (örnek başvuru).', admin_note: '',
    driver_id: '', ip: '', created, updated: created });
});

// ---- site ziyaretçileri ve indirmeler (son 30 gün) ----
let ev = 0;
const CITIES = [['Istanbul', '34'], ['Istanbul', '34'], ['Istanbul', '34'], ['Ankara', '06'], ['Izmir', '35'], ['Bursa', '16'], ['Adana', '01']];
const PAGES = ['/', '/', '/', '/surucu-ol', '/taksi-ucreti-hesaplama', '/kampanyalar.html'];
for (let day = 29; day >= 0; day--) {
  const visitors = int(25, 70) + (29 - day) * 2;
  for (let v = 0; v < visitors; v++) {
    const vh = `demo${day}x${v}`, c = pick(CITIES), dev = pick(['mobile', 'mobile', 'mobile', 'desktop']);
    const os = dev === 'mobile' ? pick(['Android', 'Android', 'iOS']) : pick(['Windows', 'macOS']);
    const views = int(1, 3), ts0 = NOW - day * D - int(0, 20) * H;
    for (let k = 0; k < views; k++) {
      out.push(`INSERT INTO site_events (ts, day, kind, app, via, page, ref, src, city, region, country, device, os, browser, lang, vh) VALUES (${ts0 + k * 60000}, '${ymd(ts0)}', 'view', '', '', ${q(pick(PAGES))}, ${q(pick(['', '', 'google.com', 'instagram.com', 'facebook.com']))}, '', '${c[0]}', '${c[1]}', 'TR', '${dev}', '${os}', ${q(pick(['Chrome', 'Safari', 'Samsung']))}, 'tr', '${vh}');`);
      ev++;
    }
    if (rnd() < 0.18) {
      out.push(`INSERT INTO site_events (ts, day, kind, app, via, page, ref, src, city, region, country, device, os, browser, lang, vh) VALUES (${ts0 + 5 * 60000}, '${ymd(ts0)}', 'download', ${q(rnd() < 0.75 ? 'yolcu' : 'surucu')}, ${q(pick(['site', 'site', 'qr', 'surucu-ol']))}, '/herotaksi.apk', '', '', '${c[0]}', '${c[1]}', 'TR', 'mobile', 'Android', 'Chrome', 'tr', '${vh}');`);
      ev++;
    }
  }
}

// ---- uygulama açılışları (panel özetindeki yolcu/sürücü cihaz sayıları) ----
for (let v = 0; v < 140; v++) {
  const first = NOW - int(0, 30) * D - int(0, 20) * H, last = Math.min(NOW, first + int(0, 25) * D);
  ins('visits', { id: id('vis', v + 1), kind: v < 128 ? 'p' : 'd', first_seen: first, last_seen: v % 6 === 0 ? NOW - int(1, 300) * 60000 : last });
}

console.log('-- HeroTaksi demo verisi · ' + new Date(NOW).toISOString() + ` · ${DRIVERS.length} sürücü, ${PAX.length} yolcu, ${rides.length} yolculuk, ${ev} site olayı`);
console.log(out.join('\n'));
