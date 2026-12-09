// Rezervasyonlu (ileri tarihli) yolculuk: oluşturma sınırları, sürücü üstlenme, saatinde açılma,
// üstlenen yoksa çağrıya düşme, iptal kuralı ve rezervasyon ücretinin taksimetreye eklenmesi.
import { get, post, check, summary, ride, admin } from './lib.mjs';
const T = Date.now();
const A = await admin();
const MIN = 60000;
async function driver(n, cls = 'standart') {
  const email = 'rez' + n + T + '@test.com';
  const d = await post('/api/admin/drivers', { name: 'Rez Sürücü ' + n, email, password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 RZ ' + (100 + n), class: cls }, A);
  return { id: d.id, H: { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token } };
}
async function member(tag) {
  const r = await post('/api/p/register', { email: 'rez' + tag + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1', name: 'Rez Yolcu' });
  return { 'x-passenger-token': r.token };
}
const shift = (id, sched_at, updated) => post('/api/test/res-shift', { id, sched_at, updated });
const P = await member('p'), Q = await member('q'), D1 = await driver(1), D2 = await driver(2), DL = await driver(3, 'luks');
const fees = (await get('/api/admin/fees', A)).config;
check('varsayılan rezervasyon ayarı açık', fees.res_enabled && fees.res_fee === 30 && fees.res_free_min === 60, JSON.stringify(fees));

console.log('— Oluşturma');
const tooSoon = await post('/api/ride', Object.assign(ride(1), { sched_at: Date.now() + 10 * MIN }), P);
check('30 dakikadan yakın reddedilir', tooSoon.status === 400 && /30 dakika/.test(tooSoon.error), JSON.stringify(tooSoon));
const tooFar = await post('/api/ride', Object.assign(ride(1), { sched_at: Date.now() + 8 * 86400000 }), P);
check('7 günden uzak reddedilir', tooFar.status === 400 && /7 gün/.test(tooFar.error));
const r1 = await post('/api/ride', Object.assign(ride(1), { sched_at: Date.now() + 3 * 3600000 }), P);
check('rezervasyon açılır', r1.ok && r1.scheduled && r1.res_fee === 30, JSON.stringify(r1));
const now1 = await post('/api/ride', ride(2), P);
check('rezervasyon varken hemen çağrı da açılabilir', now1.ok && !now1.scheduled, JSON.stringify(now1));
await post('/api/ride/cancel', { id: now1.id }, P);
const pv = (await get('/api/ride?id=' + r1.id)).ride;
check('durum scheduled, saat ve ücret görünür', pv.status === 'scheduled' && pv.sched_at > Date.now() && pv.res_fee === 30);
const r2b = await post('/api/ride', Object.assign(ride(3), { sched_at: Date.now() + 5 * 3600000 }), P);
const r3b = await post('/api/ride', Object.assign(ride(4), { sched_at: Date.now() + 26 * 3600000 }), P);
const r4b = await post('/api/ride', Object.assign(ride(5), { sched_at: Date.now() + 27 * 3600000 }), P);
check('en fazla 3 bekleyen rezervasyon', r2b.ok && r3b.ok && r4b.status === 429, JSON.stringify(r4b));
const mylist = await get('/api/p/reservations', P);
check('Rezervasyonlarım listesi', mylist.ok && mylist.reservations.filter(x => x.status === 'scheduled').length === 3 && mylist.config.fee === 30);
check('başka yolcu göremez', (await get('/api/p/reservations', Q)).reservations.length === 0);
check('bekleyen rezervasyon normal çağrı listesine düşmez', !(await get('/api/driver/feed', D1.H)).rides.some(x => x.id === r1.id));

console.log('— Sürücü havuzu ve üstlenme');
const pool = await get('/api/driver/reservations', D1.H);
const item = pool.open.find(x => x.id === r1.id);
check('sürücü havuzda görür, kazanç = tahmini + ücret', item && item.earn === item.fare + 30 && !item.client_phone, JSON.stringify(item));
check('lüks sürücü standart rezervasyonu görmez', !(await get('/api/driver/reservations', DL.H)).open.some(x => x.id === r1.id));
check('başka sınıf üstlenemez', (await post('/api/driver/reservation/claim', { id: r1.id }, DL.H)).status === 409);
const c1 = await post('/api/driver/reservation/claim', { id: r1.id }, D1.H);
check('sürücü üstlenir', c1.ok, JSON.stringify(c1));
check('ikinci sürücü üstlenemez', (await post('/api/driver/reservation/claim', { id: r1.id }, D2.H)).status === 409);
const clash = await post('/api/driver/reservation/claim', { id: r2b.id }, D1.H);
check('2 saat sonraki ikinci rezervasyon da üstlenilir', clash.ok, JSON.stringify(clash));
check('yolcu sürücü bilgisini görür', (await get('/api/ride?id=' + r1.id)).ride.driver.plate === '34 RZ 101');
const mine = await get('/api/driver/reservations', D1.H);
check('Üstlendiklerim listesinde', mine.mine.some(x => x.id === r1.id) && !mine.open.some(x => x.id === r1.id));
const notes = await get('/api/p/notifications', P);
check('yolcuya bildirim gider', (notes.notifications || []).some(n => /sürücü atandı/i.test(n.title)), JSON.stringify(notes).slice(0, 200));
const rel = await post('/api/driver/reservation/release', { id: r2b.id }, D1.H);
check('sürücü bırakabilir', rel.ok);
check('başka sürücü bırakamaz', (await post('/api/driver/reservation/release', { id: r1.id }, D2.H)).status === 409);

console.log('— İptal kuralı');
const freeList = (await get('/api/p/reservations', P)).reservations.find(x => x.id === r1.id);
check('saatine 3 saat varken iptal ücretsiz görünür', freeList.cancel_fee === 0);
await shift(r1.id, Date.now() + 40 * MIN);
const late = await post('/api/ride/cancel', { id: r1.id }, P);
check('sürücü atandı + 60 dk kala iptal ücreti ister', late.status === 409 && late.needConfirm && late.fee === 90 && /Rezervasyon saatine/.test(late.error), JSON.stringify(late));
check('anahtarsız iptal edilemez', (await post('/api/ride/cancel', { id: r2b.id })).status === 401);
const freeCancel = await post('/api/ride/cancel', { id: r3b.id }, P);
check('sürücüsüz rezervasyon ücretsiz iptal', freeCancel.ok && freeCancel.fee === 0, JSON.stringify(freeCancel));

console.log('— Saatinde açılma (üstlenen sürücü)');
await shift(r1.id, Date.now() + 15 * MIN);
const act = (await get('/api/ride?id=' + r1.id)).ride;
check('saatine 20 dk kala üstlenen sürücüye açılır', act.status === 'accepted' && act.driver.plate === '34 RZ 101', JSON.stringify(act).slice(0, 200));
const fd = await get('/api/driver/feed', D1.H);
check('sürücünün aktif yolculuğu olur', fd.active && fd.active.id === r1.id);
check('yolcu uygulamasında aktif yolculuk', (await get('/api/p/ride', P)).ride.id === r1.id);
await post('/api/ride/status', { id: r1.id, status: 'riding' }, D1.H);
const done = await post('/api/ride/status', { id: r1.id, status: 'done', fare: 400 }, D1.H);
check('bitirince rezervasyon ücreti taksimetreye eklenir', done.ok && done.fare === 430 && done.meter === 400, JSON.stringify(done));
check('kayıttaki ücret 430', (await get('/api/ride?id=' + r1.id)).ride.fare === 430);

console.log('— Üstlenen yoksa çağrıya düşer');
await shift(r2b.id, Date.now() + 10 * MIN);
const srch = (await get('/api/ride?id=' + r2b.id)).ride;
check('üstlenen yoksa çağrı olarak düşer', srch.status === 'searching' && !srch.driver, JSON.stringify(srch).slice(0, 160));
check('yakındaki sürücü çağrı listesinde görür', (await get('/api/driver/feed', D2.H)).rides.some(x => x.id === r2b.id));
await shift(r2b.id, Date.now() + 10 * MIN, Date.now() - 10 * MIN);
const again = (await get('/api/ride?id=' + r2b.id)).ride;
check('yolcu bakmasa da tur yenilenir (süresi dolmaz)', again.status === 'searching' && again.rounds >= 1, JSON.stringify(again).slice(0, 160));
await shift(r2b.id, Date.now() - 20 * MIN);
check('saatinden 15 dk sonra kimse almazsa süresi dolar', (await get('/api/ride?id=' + r2b.id)).ride.status === 'expired');
check('yolcuya "bulunamadı" bildirimi', ((await get('/api/p/notifications', P)).notifications || []).some(n => /bulunamadı/.test(n.title)));

console.log('— Meşgul sürücü');
const r5 = await post('/api/ride', Object.assign(ride(6), { sched_at: Date.now() + 4 * 3600000 }), Q);
await post('/api/driver/reservation/claim', { id: r5.id }, D2.H);
const busy = await post('/api/ride', ride(7), P);
await post('/api/ride/accept', { id: busy.id }, D2.H);
await shift(r5.id, Date.now() + 15 * MIN);
check('sürücü meşgulse rezervasyon bekler', (await get('/api/ride?id=' + r5.id)).ride.status === 'scheduled');
await shift(r5.id, Date.now() + 4 * MIN);
const fell = (await get('/api/ride?id=' + r5.id)).ride;
check('saatine 5 dk kala hâlâ meşgulse havuza (çağrıya) düşer', fell.status === 'searching' && !fell.driver, JSON.stringify(fell).slice(0, 160));

console.log('— Yönetici ayarı');
await post('/api/admin/fees', { res_enabled: false, res_fee: 45 }, A);
const off = await post('/api/ride', Object.assign(ride(8), { sched_at: Date.now() + 3 * 3600000 }), Q);
check('rezervasyon kapatılabilir', off.status === 400 && /kapalı/.test(off.error));
await post('/api/admin/fees', { res_enabled: true }, A);
const on = await post('/api/ride', Object.assign(ride(9), { sched_at: Date.now() + 3 * 3600000 }), Q);
check('yeni ücret uygulanır', on.ok && on.res_fee === 45, JSON.stringify(on));
await post('/api/admin/fees', { res_fee: 30 }, A);

// Temizlik: çağrıya düşmüş rezervasyon ve açık yolculuklar sonraki testlerin (e2e) sürücülerine düşmesin
for (const [id, H] of [[r5.id, Q], [busy.id, P], [on.id, Q]]) await post('/api/ride/cancel', { id }, H);
check('temizlik: açık çağrı kalmaz', (await get('/api/ride?id=' + r5.id)).ride.status === 'cancelled');
process.exit(summary() ? 1 : 0);
