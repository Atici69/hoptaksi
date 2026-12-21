// Sistem taksimetresi: konumlarla km ve bekleme ölçülür, sürücü ölçümün çok üstünde tutar yazamaz.
// Sunucu TRIP_TEST=1 ile çalışmalı (konum zamanı istekle verilir).
import { get, post, check, summary, admin, ride, passenger } from './lib.mjs';
const A = await admin();
const d = await post('/api/admin/drivers', { name: 'Ölçüm Sürücü', email: 'olcum@test.com', phone: '05343330000', password: 'sifre1234' }, A);
await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 OL 100', class: 'standart' }, A);
const H = { 'x-driver-token': (await post('/api/driver/login', { email: 'olcum@test.com', password: 'sifre1234' })).token };
const P0 = { lat: 41.037, lon: 28.985 };
// doğuya doğru km başına boylam farkı (41° enlemde ~0,01193°)
const DLON = 1 / (111.32 * Math.cos(41.037 * Math.PI / 180));
async function startRide(phone) {
  const PX = await passenger(phone);
  const r = await post('/api/ride', { ...ride(1), dest_lat: 41.037, dest_lon: 29.06, dest_label: 'Doğu' }, PX);
  if (!r.ok || !r.id) throw new Error('Ölçüm testi yolculuk oluşturamadı: ' + JSON.stringify(r));
  const loc = await post('/api/driver/location', { ...P0 }, H);
  if (!loc.ok) throw new Error('Ölçüm testi sürücü konumu kaydedemedi: ' + JSON.stringify(loc));
  const accepted = await post('/api/ride/accept', { id: r.id }, H);
  if (!accepted.ok) throw new Error('Ölçüm testi çağrıyı kabul edemedi: ' + JSON.stringify(accepted));
  for (const s of ['arriving', 'arrived', 'riding']) {
    const step = await post('/api/ride/status', { id: r.id, status: s }, H);
    if (!step.ok) throw new Error('Ölçüm testi durum geçişi başarısız (' + s + '): ' + JSON.stringify(step));
  }
  const snapshot = await get('/api/ride?id=' + r.id);
  if (!snapshot.ride || !snapshot.ride.board) throw new Error('Ölçüm testi biniş kaydını okuyamadı: ' + JSON.stringify(snapshot));
  return { id: r.id, t0: snapshot.ride.board.at, PX };
}
console.log('— 6 km yolculuk + 4 dk bekleme');
const a = await startRide('05557771101');
let t = a.t0, lon = P0.lon;
// 24 × 250 m, her biri 30 sn (30 km/sa) = 6 km
for (let i = 0; i < 24; i++) { t += 30000; lon += 0.25 * DLON; await post('/api/driver/location', { lat: P0.lat, lon, at: t }, H); }
// ışıkta 4 dk bekleme
for (let i = 0; i < 8; i++) { t += 30000; await post('/api/driver/location', { lat: P0.lat, lon: lon + 0.00003, at: t }, H); }
// GPS sıçraması (10 sn'de 50 km) yok sayılır
await post('/api/driver/location', { lat: P0.lat, lon: lon + 50 * DLON, at: t + 10000 }, H);
// doğruluğu kötü konum yok sayılır
await post('/api/driver/location', { lat: P0.lat, lon: lon + 3 * DLON, at: t + 20000, acc: 300 }, H);
const g = (await get('/api/ride?id=' + a.id)).ride;
check('ölçülen mesafe ~6 km', g.trip && Math.abs(g.trip.km - 6) <= 0.2, JSON.stringify(g.trip));
check('ölçülen bekleme ~4 dk', g.trip && Math.abs(g.trip.waitMin - 4) <= 1, JSON.stringify(g.trip));
check('tarifeden hesaplanan tutar ~400 ₺', g.trip && Math.abs(g.trip.fare - 400) <= 25, JSON.stringify(g.trip));
check('biniş noktası kaydedilir', g.board && Math.abs(g.board.lat - P0.lat) < 0.001);
const fin = (fare) => post('/api/ride/status', { id: a.id, status: 'done', fare, lat: P0.lat, lon: lon + 0.00003, at: t + 30000 }, H);
const noFare = await post('/api/ride/status', { id: a.id, status: 'done', lat: P0.lat, lon: lon + 0.00003, at: t + 30000 }, H);
check('taksimetre tutarı girilmeden yolculuk bitmez', !noFare.ok && /taksimetre/i.test(noFare.error || ''), JSON.stringify(noFare));
const r6000 = await fin(6000);
check('6.000 ₺ kabul edilmez', !r6000.ok);
check('nedeni ölçümle açıklanır', /6 km/.test(r6000.error || '') && /bekleme/.test(r6000.error || ''), r6000.error);
check('800 ₺ kabul edilmez', !(await fin(800)).ok);
check('ölçümün %15 + 30 ₺ üstü kabul edilmez', !(await fin(r6000.max + 1)).ok);
const ok = await fin(430);
check('taksimetre ~430 ₺ kabul edilir', ok.ok, JSON.stringify(ok));
const done = (await get('/api/ride?id=' + a.id)).ride;
check('iniş noktası kaydedilir', done.drop && Math.abs(done.drop.lon - lon) < 0.001);

console.log('\n— Telefon arka planda (navigasyon) iken konum boşluğu');
const b = await startRide('05557771102');
// 10 dk konum yok, sonra 5 km ötede: 5 × 1,3 = 6,5 km sayılır
const fb = (fare) => post('/api/ride/status', { id: b.id, status: 'done', fare, lat: P0.lat, lon: P0.lon + 5 * DLON, at: b.t0 + 600000 }, H);
const r9 = await fb(5000);
check('boşluk kuş uçuşu × 1,3 ile sayılır (6,5 km)', r9.trip && Math.abs(r9.trip.km - 6.5) <= 0.1, JSON.stringify(r9.trip));
check('boşlukta yine fazla tutar kabul edilmez', !r9.ok && r9.max < 700, JSON.stringify(r9));
const rb = await fb(520);
check('boşlukta gerçek yol/trafik payıyla makul tutar kabul edilir', rb.ok, JSON.stringify(rb));

console.log('\n— Konum hiç gelmezse rota tahmini kullanılır');
const c = await startRide('05557771103');
const gc = (await get('/api/ride?id=' + c.id)).ride;
check('ölçüm yokken tahmini sınır', gc.trip === null && gc.meterMax > 0);
check('tahmini sınırın üstü yine kabul edilmez', !(await post('/api/ride/status', { id: c.id, status: 'done', fare: gc.meterMax + 1 }, H)).ok);
const missingEstimate = await post('/api/ride/status', { id: c.id, status: 'done' }, H);
check('GPS yokken de tutar girmeden bitiş reddedilir', !missingEstimate.ok && /taksimetre/i.test(missingEstimate.error || ''), JSON.stringify(missingEstimate));
const enteredEstimate = await post('/api/ride/status', { id: c.id, status: 'done', fare: gc.est }, H);
check('GPS yokken sürücünün girdiği geçerli tutar kabul edilir', enteredEstimate.ok && Math.abs(enteredEstimate.meter - gc.est) <= 1, JSON.stringify(enteredEstimate));
check('sürücünün girdiği tutar yolculuk kaydına yazılır', (await get('/api/ride?id=' + c.id)).ride.fare === enteredEstimate.fare);

console.log('\n— GPS ölçümüyle sürücünün tutar girmeden bitirmesi');
const rideD = await startRide('05557771104');
let td = rideD.t0, ld = P0.lon;
for (let i = 0; i < 8; i++) {
  td += 30000; ld += 0.2 * DLON;
  await post('/api/driver/location', { lat:P0.lat, lon:ld, at:td }, H);
}
const measuredResponse = await get('/api/ride?id=' + rideD.id);
const measured = measuredResponse.ride;
check('GPS yolculuk kaydı okunur', !!measured, JSON.stringify(measuredResponse));
check('GPS yolculuk ölçümü oluşur', !!(measured && measured.trip && measured.trip.fare > 0), JSON.stringify(measured && measured.trip));
const missingMeasured = await post('/api/ride/status', { id:rideD.id, status:'done', lat:P0.lat, lon:ld, at:td+30000 }, H);
check('GPS ölçümü varken de tutarsız/boş ücretle bitiş reddedilir', !missingMeasured.ok && /taksimetre/i.test(missingMeasured.error || ''), JSON.stringify(missingMeasured));
const enteredMeasured = await post('/api/ride/status', { id:rideD.id, status:'done', fare:measured.trip.fare, lat:P0.lat, lon:ld, at:td+30000 }, H);
check('GPS ölçümüyle sürücünün girdiği tutar kabul edilir', enteredMeasured.ok && enteredMeasured.meter === Math.round(measured.trip.fare), JSON.stringify(enteredMeasured));
check('sürücünün girdiği GPS doğrulanmış tutar kaydedilir', (await get('/api/ride?id=' + rideD.id)).ride.fare === enteredMeasured.fare);
if (summary() > 0) process.exitCode = 1;
