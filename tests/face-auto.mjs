// Otomatik selfie onayı (HeroTaksi yüz motoru): sunucu kararı, rıza, canlılık, tekrar, geri alma, yetki.
// Yüz vektörleri sentetiktir; modelin doğruluğu gerçek cihazda ayrıca test edilmelidir.
import { get, post, check, summary, admin, JPEG } from './lib.mjs';

const A = await admin();
const stamp = Date.now();
let seed = stamp % 2147483647;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const vec = () => Array.from({ length: 128 }, () => (rnd() - 0.5) * 0.18);
const near = (v, amp) => v.map(x => x + (rnd() - 0.5) * amp);
const dist = (a, b) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0));

const ref = vec();
const same = near(ref, 0.07);        // aynı kişi (~0,23)
const other = vec();                 // başka kişi (~0,6+)
const mid = near(ref, 0.17);         // belirsiz bölge
console.log('mesafeler: aynı', dist(ref, same).toFixed(2), 'başka', dist(ref, other).toFixed(2), 'orta', dist(ref, mid).toFixed(2));

const plate = '34 FA ' + String(stamp).slice(-4);
const d = await post('/api/admin/drivers', { name: 'Yüz Testi', email: 'yuz' + stamp + '@test.com', phone: '05329990001', password: 'sifre1234' }, A);
check('sürücü oluşturulur', !!d.id, JSON.stringify(d));
await post('/api/admin/vehicle', { driver_id: d.id, plate, brand: 'Fiat', model: 'Egea', class: 'standart' }, A);
const ph = await post('/api/admin/driver/photo', { id: d.id, data: 'data:image/jpeg;base64,' + JPEG }, A);
check('fotoğraf kaydı photo_at döndürür', ph.ok && ph.photo_at > 0, JSON.stringify(ph));
await post('/api/admin/driver-shift-config', { max_minutes: 600, warn_minutes: 480, rest_minutes: 0 }, A);
const L = await post('/api/driver/login', { email: 'yuz' + stamp + '@test.com', password: 'sifre1234' });
const H = { 'x-driver-token': L.token };
const STILL = () => { const t = Date.now(); return { first: { lat: 41.0, lon: 28.6, acc: 12, t: t - 5000 }, last: { lat: 41.00003, lon: 28.60002, acc: 10, t }, max_speed: 0.2, n: 4 }; };
// Selfie oturumu: canlılık testi öncesi sunucudan alınır, en az 2 sn sonra ve bir kez kullanılabilir
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pool = [];
async function sess() {
  if (!pool.length) {
    for (let i = 0; i < 8; i++) { const r = await post('/api/driver/identity/session', {}, H); if (r.ok) pool.push(r.session); }
    await sleep(2100);
  }
  return pool.shift();
}
const selfie = async (face, motion) => {
  if (face && !('session' in face)) face = Object.assign({}, face, { session: await sess() });
  return post('/api/driver/identity/selfie', { data: JPEG, mime: 'image/jpeg', face, motion: motion === undefined ? STILL() : motion }, H);
};
const endShift = () => post('/api/driver/shift/end', { reason: 'driver' }, H);

console.log('— Referans');
let cfg = await get('/api/admin/face-config', A);
check('varsayılan: otomatik onay açık, eşik 0,50', cfg.ok && cfg.config.auto === true && cfg.config.threshold === 0.5, JSON.stringify(cfg));
const missing = await get('/api/admin/driver/face-missing', A);
check('referansı eksik sürücü fotoğrafıyla listelenir', (missing.drivers || []).some(x => x.id === d.id && x.photo.startsWith('data:image/jpeg;base64,')), JSON.stringify({ n: missing.drivers?.length }));
let st = await get('/api/driver/identity/status', H);
check('referans yokken sürücüye otomatik onay sunulmaz', st.face && st.face.auto === false, JSON.stringify(st.face));
let s0 = await selfie({ descriptor: near(ref, 0.07), live: true, consent: true });
check('referans yokken selfie panele düşer', s0.ok && s0.status === 'pending' && s0.flag === 'referans_yok', JSON.stringify(s0));
check('eski fotoğraf tarihiyle referans kaydedilmez', (await post('/api/admin/driver/face-ref', { id: d.id, descriptor: ref, photo_at: ph.photo_at - 1 }, A)).status === 409);
check('geçersiz vektör reddedilir', (await post('/api/admin/driver/face-ref', { id: d.id, descriptor: ref.slice(0, 64), photo_at: ph.photo_at }, A)).status === 400);
check('sürücü kendi referansını yazamaz', (await post('/api/admin/driver/face-ref', { id: d.id, descriptor: ref, photo_at: ph.photo_at }, H)).status === 401);
const fr = await post('/api/admin/driver/face-ref', { id: d.id, descriptor: ref, photo_at: ph.photo_at }, A);
check('yönetici referansı kaydeder', fr.ok, JSON.stringify(fr));
const drv = await get('/api/admin/driver?id=' + d.id, A);
check('biyometrik vektör yönetim yanıtında açık verilmez', drv.ok !== false && !JSON.stringify(drv).includes(String(ref[0]).slice(0, 8)) && (drv.driver ? drv.driver.has_face_ref === true : true), JSON.stringify(drv).slice(0, 200));
st = await get('/api/driver/identity/status', H);
check('referans varken sürücüye otomatik onay sunulur', st.face && st.face.auto === true, JSON.stringify(st.face));

check('durum yanıtı yüz referansının hazır olduğunu bildirir', st.face && st.face.ref === 'ok', JSON.stringify(st.face));

console.log('— Selfie oturumu (tekrar oynatma koruması)');
check('oturum sürücü girişi olmadan alınamaz', (await post('/api/driver/identity/session', {})).status === 401);
const so1 = await post('/api/driver/identity/session', {}, H);
check('sürücü tek kullanımlık oturum alır', so1.ok && /^[0-9a-f-]{36}$/.test(so1.session) && so1.expires_in === 180000, JSON.stringify(so1));
let o1 = await selfie({ descriptor: near(ref, 0.07), live: true, consent: true, session: so1.session });
check('2 sn dolmadan kullanılan oturumla otomatik onay verilmez', o1.status === 'pending' && o1.flag === 'oturum', JSON.stringify(o1));
let o2 = await selfie({ descriptor: near(ref, 0.07), live: true, consent: true, session: null });
check('oturumsuz selfie panele düşer', o2.status === 'pending' && o2.flag === 'oturum', JSON.stringify(o2));
let o3 = await selfie({ descriptor: near(ref, 0.07), live: true, consent: true, session: '00000000-0000-4000-8000-000000000000' });
check('sunucunun vermediği oturum kabul edilmez', o3.status === 'pending' && o3.flag === 'oturum', JSON.stringify(o3));
const so2 = await post('/api/driver/identity/session', {}, H); await sleep(2100);
let o4 = await selfie({ descriptor: near(ref, 0.07), live: true, consent: true, session: so2.session });
check('geçerli oturumla eşleşen selfie birkaç saniyede otomatik onaylanır', o4.ok && o4.status === 'approved' && o4.auto === true, JSON.stringify(o4));
await endShift();
let o5 = await selfie({ descriptor: near(ref, 0.07), live: true, consent: true, session: so2.session });
check('aynı oturum ikinci kez kullanılamaz', o5.status === 'pending' && o5.flag === 'oturum', JSON.stringify(o5));
const flags = await get('/api/admin/driver/identity-checks', A);
check('oturum hatası panelde anlaşılır yazılır', (flags.checks || []).some(c => c.face_flag === 'oturum' && /oturum/i.test(c.face_flag_text)), JSON.stringify((flags.checks || []).map(c => c.face_flag)));

console.log('— Araç durmuş olmalı');
const tt = Date.now();
let m1 = await selfie({ descriptor: near(ref, 0.07), live: true, consent: true }, null);
check('konum özeti yoksa selfie kabul edilmez', m1.status === 409 && m1.code === 'location_required', JSON.stringify(m1));
let m2 = await selfie({ descriptor: near(ref, 0.07), live: true, consent: true }, { first: { lat: 41, lon: 28.6, acc: 10, t: tt - 5000 }, last: { lat: 41, lon: 28.6, acc: 10, t: tt }, max_speed: 8.3, n: 5 });
check('hız 30 km/sa iken selfie reddedilir', m2.status === 409 && m2.code === 'vehicle_moving', JSON.stringify(m2));
let m3 = await selfie({ descriptor: near(ref, 0.07), live: true, consent: true }, { first: { lat: 41, lon: 28.6, acc: 10, t: tt - 6000 }, last: { lat: 41.0008, lon: 28.6, acc: 10, t: tt }, max_speed: null, n: 3 });
check('hız bilinmese de 90 m yer değiştirme hareket sayılır', m3.status === 409 && m3.code === 'vehicle_moving', JSON.stringify(m3));
let m4 = await selfie({ descriptor: near(ref, 0.07), live: true, consent: true }, { first: { lat: 41, lon: 28.6, acc: 10, t: tt - 1000 }, last: { lat: 41, lon: 28.6, acc: 10, t: tt }, max_speed: 0, n: 2 });
check('3 sn izlenmeden selfie kabul edilmez', m4.status === 409 && m4.code === 'location_weak', JSON.stringify(m4));
let m5 = await selfie({ descriptor: near(ref, 0.07), live: true, consent: true }, { first: { lat: 41, lon: 28.6, acc: 10, t: tt - 5000 }, last: { lat: 41, lon: 28.6, acc: 400, t: tt }, max_speed: 0, n: 3 });
check('konum hassasiyeti zayıfsa selfie kabul edilmez', m5.status === 409 && m5.code === 'location_weak', JSON.stringify(m5));
let m6 = await selfie({ descriptor: near(ref, 0.07), live: true, consent: true }, { first: { lat: 41, lon: 28.6, acc: 25, t: tt - 5000 }, last: { lat: 41.0002, lon: 28.6, acc: 25, t: tt }, max_speed: 0.4, n: 4 });
check('GPS oynaması (22 m, hassasiyet içinde) durgun sayılır', m6.ok && m6.status === 'approved', JSON.stringify(m6));
await endShift();

console.log('— Karar');
let s1 = await selfie({ descriptor: same, live: true, consent: false });
check('rıza yoksa panele düşer', s1.status === 'pending' && s1.flag === 'riza_yok', JSON.stringify(s1));
let s2 = await selfie({ descriptor: near(ref, 0.07), live: false, consent: true });
check('canlılık testi yoksa panele düşer', s2.status === 'pending' && s2.flag === 'canlilik', JSON.stringify(s2));
let s3 = await selfie({ descriptor: ref, live: true, consent: true });
check('profil fotoğrafının kendi vektörü reddedilir', s3.status === 'pending' && s3.flag === 'fazla_benzer', JSON.stringify(s3));
let s4 = await selfie({ descriptor: other, live: true, consent: true });
check('başka kişi: eşleşmedi, panele düşer', s4.status === 'pending' && s4.flag === 'eslesmedi', JSON.stringify(s4));
const priorApprovedShift = await post('/api/driver/shift/start', {}, H);
check('yeni selfie eşleşmese de önceki 7 günlük onay geçerliliğini korur', priorApprovedShift.ok, JSON.stringify(priorApprovedShift));
await endShift();
let s5 = await selfie({ descriptor: mid, live: true, consent: true });
check('belirsiz bölge panele düşer', s5.status === 'pending' && ['belirsiz', 'eslesmedi'].includes(s5.flag), JSON.stringify(s5));
let s6 = await selfie({ descriptor: same, live: true, consent: true });
check('aynı kişi + canlılık + rıza: otomatik onay', s6.ok && s6.status === 'approved' && s6.auto === true, JSON.stringify(s6));
const sh = await post('/api/driver/shift/start', {}, H);
check('otomatik onayla vardiya beklemeden açılır', sh.ok, JSON.stringify(sh));
st = await get('/api/driver/identity/status', H);
check('rıza kaydedildi', st.face && st.face.consent === true, JSON.stringify(st.face));
check('otomatik onaylı selfie sunucu durumunda 7 gün geçerli onay olarak kalır', st.identity && st.identity.status === 'approved', JSON.stringify(st.identity));
await endShift();
const reusedShift = await post('/api/driver/shift/start', {}, H);
check('aynı 7 günlük otomatik selfie onayı tekrar vardiyada kullanılır', reusedShift.ok, JSON.stringify(reusedShift));
st = await get('/api/driver/identity/status', H);
const I = st.identity || {};
check('onay 7 gün geçerli: bitiş zamanı onaydan 7 gün sonra', I.reused === true && I.valid_until === I.reviewed_at + 7 * 86400000, JSON.stringify(I));
check('sistem onayı 12 saatte bir kendiliğinden yeniler', I.renewed_at >= I.reviewed_at && I.next_renew_at === I.renewed_at + 12 * 3600000, JSON.stringify(I));

console.log('— Panel ve denetim');
const list = await get('/api/admin/driver/identity-checks', A);
check('otomatik onay denetim listesinde', (list.auto_checks || []).some(x => x.id === s6.check_id), JSON.stringify(list.auto_checks?.length));
const d5 = await get('/api/admin/driver/identity-check?id=' + s5.check_id, A);
check('panele düşen kontrolde neden ve mesafe yazılı', d5.ok && d5.check.face_flag_text.length > 0 && d5.check.face_dist > 0.5, JSON.stringify(d5.check));
check('yeni selfie gelince eski bekleyen kontrol listeden çıkar', !(list.checks || []).some(x => x.id === s5.check_id));
const det = await get('/api/admin/driver/identity-check?id=' + s6.check_id, A);
check('detayda mesafe, otomatik ve araç durumu bilgisi', det.ok && det.check.auto === true && det.check.face_dist > 0 && det.check.face_live === true && det.check.motion_speed === 0.2, JSON.stringify(det.check));
const rv = await post('/api/admin/driver/identity-revoke', { id: s6.check_id }, A);
check('otomatik onay geri alınınca vardiya kapanır', rv.ok && rv.shift_ended === true, JSON.stringify(rv));
st = await get('/api/driver/identity/status', H);
check('sürücü artık vardiyada değil', !st.shift || st.shift.id === 'test-shift', JSON.stringify(st.shift));
check('elle bekleyen kontrol geri alınamaz', (await post('/api/admin/driver/identity-revoke', { id: s5.check_id }, A)).status === 404);

console.log('— Tekrar ve ayarlar');
let s7 = await selfie({ descriptor: same, live: true, consent: true });
check('aynı vektörün tekrar gönderimi reddedilir', s7.status === 'pending' && s7.flag === 'tekrar', JSON.stringify(s7));
check('geçersiz eşik reddedilir', (await post('/api/admin/face-config', { auto: true, threshold: 0.9, reject: 0.95 }, A)).status === 400);
const off = await post('/api/admin/face-config', { auto: false, threshold: 0.45, reject: 0.6 }, A);
check('yönetici otomatik onayı kapatabilir', off.ok && off.config.auto === false && off.config.threshold === 0.45, JSON.stringify(off));
let s8 = await selfie({ descriptor: near(ref, 0.07), live: true, consent: true });
check('otomatik onay kapalıyken panele düşer', s8.status === 'pending' && s8.flag === 'kapali', JSON.stringify(s8));
await post('/api/admin/face-config', { auto: true, threshold: 0.5, reject: 0.65 }, A);
let s9 = await selfie({ descriptor: near(ref, 0.07), live: true, consent: true });
check('yeniden açılınca otomatik onay çalışır', s9.status === 'approved', JSON.stringify(s9));
let s10 = await selfie({ descriptor: Array(128).fill(5), live: true, consent: true });
check('bozuk vektör yok sayılır (elle onaya düşer)', s10.ok && s10.status === 'pending', JSON.stringify(s10));
let s11 = await selfie(undefined);
check('vektörsüz eski uygulama akışı çalışmaya devam eder', s11.ok && s11.status === 'pending', JSON.stringify(s11));

console.log('— Fotoğraf değişimi ve silme');
const ph2 = await post('/api/admin/driver/photo', { id: d.id, data: 'data:image/jpeg;base64,' + JPEG }, A);
st = await get('/api/driver/identity/status', H);
check('fotoğraf değişince referans sıfırlanır', ph2.ok && st.face.auto === false, JSON.stringify(st.face));
check('profil fotoğrafı değişince eski fotoğrafa verilen otomatik onay kullanılmaz', !(st.identity && st.identity.reused), JSON.stringify(st.identity));
check('fotoğraf değişince vardiya yeni selfie ister', (await post('/api/driver/shift/start', {}, H)).code === 'identity_required');
const none = await post('/api/admin/driver/face-ref', { id: d.id, none: true, photo_at: ph2.photo_at }, A);
const miss2 = await get('/api/admin/driver/face-missing', A);
check('yüz bulunamayan fotoğraf tekrar tekrar listelenmez', none.ok && !(miss2.drivers || []).some(x => x.id === d.id), JSON.stringify(none));
check('yetkisiz yüz ayarı okunamaz', (await get('/api/admin/face-config')).status === 401);
// Diğer testler varsayılan vardiya ayarını bekler
await post('/api/admin/driver-shift-config', { max_minutes: 600, warn_minutes: 480, rest_minutes: 480 }, A);

process.exit(summary() ? 1 : 0);
