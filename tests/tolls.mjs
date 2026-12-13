// Köprü, tünel ve otoyol geçiş ücretleri: konumlardan köprü / tünel geçişi algılanıp yolculuğa eklenir,
// otoyol (HGS) ücretini sürücü yazar; komisyon geçiş ücretinden alınmaz. Sunucu TRIP_TEST=1 ile çalışmalı.
import { get, post, check, summary, admin, ride, passenger } from './lib.mjs';
const T = Date.now();
const A = await admin();
const email = 'gecis' + T + '@test.com';
const d = await post('/api/admin/drivers', { name: 'Geçiş Sürücü', email, phone: '0535' + String(T).slice(-7), password: 'sifre1234' }, A);
await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 GC ' + (100 + T % 800), class: 'standart' }, A);
const H = { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token };

const pub = await get('/api/tolls');
check('geçiş tarifesi herkese açık', pub.ok && pub.tolls.some(t => t.id === '15temmuz' && t.price === 59) && pub.tolls.some(t => t.id === 'avrasya' && t.night === 165), JSON.stringify(pub).slice(0, 200));

let n = 0;
async function startRide(start, dest) {
  const PX = await passenger('0557' + String(T + (++n)).slice(-7));
  const r = await post('/api/ride', { ...ride(T % 100000 + n), pickup_lat: start[0], pickup_lon: start[1], dest_lat: dest[0], dest_lon: dest[1], dest_label: 'Karşı yaka' }, PX);
  await post('/api/driver/location', { lat: start[0], lon: start[1] }, H);
  await post('/api/ride/accept', { id: r.id }, H);
  for (const s of ['arriving', 'arrived', 'riding']) await post('/api/ride/status', { id: r.id, status: s }, H);
  const g = (await get('/api/ride?id=' + r.id, PX)).ride;
  return { id: r.id, t: g.board.at, PX };
}
// iki nokta arasında 20 sn aralıklarla konum gönderir
async function drive(a, from, to, steps, stepMs = 20000) {
  for (let i = 1; i <= steps; i++) {
    a.t += stepMs;
    await post('/api/driver/location', { lat: from[0] + (to[0] - from[0]) * i / steps, lon: from[1] + (to[1] - from[1]) * i / steps, at: a.t }, H);
  }
}
const finish = async (a, at, extra = {}) => {
  const g = (await get('/api/ride?id=' + a.id, a.PX)).ride;
  return post('/api/ride/status', { id: a.id, status: 'done', fare: g.trip ? g.trip.fare : g.est, lat: at[0], lon: at[1], at: a.t + 20000, ...extra }, H);
};

console.log('— 15 Temmuz Köprüsü: Avrupa → Anadolu ücretli');
const ortakoy = [41.0490, 29.0200], beylerbeyi = [41.0425, 29.0480];
const a = await startRide(ortakoy, beylerbeyi);
await drive(a, ortakoy, beylerbeyi, 8);
let g = (await get('/api/ride?id=' + a.id, a.PX)).ride;
check('köprü geçişi yolculuk sürerken görünür', g.tolls === 59 && g.toll_list.length === 1 && g.toll_list[0].id === '15temmuz', JSON.stringify(g.toll_list));
const fa = await finish(a, beylerbeyi, { hgs: 120 });
check('bitirince otoyol (HGS) ücreti de eklenir', fa.ok && fa.tolls === 179 && fa.fare === fa.meter + 179, JSON.stringify(fa));
g = (await get('/api/ride?id=' + a.id, a.PX)).ride;
check('yolcu fişinde geçişler ayrı satır', g.toll_list.length === 2 && g.toll_list[1].manual === true && g.fare === fa.fare);

console.log('— Anadolu → Avrupa yönü 15 Temmuz ücretsiz');
const b = await startRide(beylerbeyi, ortakoy);
await drive(b, beylerbeyi, ortakoy, 8);
g = (await get('/api/ride?id=' + b.id, b.PX)).ride;
check('ters yönde köprü ücreti eklenmez', g.tolls === 0, JSON.stringify(g.toll_list));
check('çok yüksek HGS tutarı reddedilir', (await finish(b, ortakoy, { hgs: 99999 })).status === 400);
await finish(b, ortakoy);

console.log('— Yavuz Sultan Selim: iki yönde ücretli, GPS oynaması iki kez saymaz');
const garipce = [41.2040, 29.0950], poyraz = [41.2015, 29.1290];
const c = await startRide(poyraz, garipce);
await drive(c, poyraz, garipce, 6);
// köprünün ortasında ileri-geri oynama
await drive(c, garipce, [41.2027, 29.1110], 2);
await drive(c, [41.2027, 29.1110], garipce, 2);
g = (await get('/api/ride?id=' + c.id, c.PX)).ride;
check('YSS Anadolu → Avrupa da ücretli, tek kez', g.tolls === 110 && g.toll_list.length === 1, JSON.stringify(g.toll_list));
const fc = await finish(c, garipce);

console.log('— Avrasya Tüneli: tünelde GPS yok (uzun boşluk) gerekir');
const kazlicesme = [40.9935, 28.9300], goztepe = [40.9840, 29.0650];
const e = await startRide(kazlicesme, goztepe);
e.t += 240000;   // 4 dk konum yok (tünel), sonra Anadolu çıkışı
await post('/api/driver/location', { lat: goztepe[0], lon: goztepe[1], at: e.t }, H);
g = (await get('/api/ride?id=' + e.id, e.PX)).ride;
const hour = new Date(e.t + 3 * 3600000).getUTCHours();
check('Avrasya Tüneli geçişi algılanır (gece yarı fiyat)', g.toll_list.length === 1 && g.toll_list[0].id === 'avrasya' && g.tolls === (hour < 5 ? 165 : 330), JSON.stringify(g.toll_list));
await finish(e, goztepe);

console.log('— Sirkeci–Harem araba vapuru tüneli tetiklemez');
const sirkeci = [41.0150, 28.9780], harem = [41.0050, 29.0190];
const f = await startRide(sirkeci, harem);
await drive(f, sirkeci, harem, 12);
g = (await get('/api/ride?id=' + f.id, f.PX)).ride;
check('vapurla karşıya geçişte ücret eklenmez', g.tolls === 0, JSON.stringify(g.toll_list));
await finish(f, harem);

console.log('— Komisyon geçiş ücretinden alınmaz');
const st = await get('/api/driver/me', H);
const rides = (await get('/api/admin/driver?id=' + d.id, A)).trips.filter(x => x.status === 'done');
const fares = rides.reduce((s, x) => s + x.fare, 0);
const tolls = 179 + 110 + (hour < 5 ? 165 : 330);
check('komisyon = (toplam − geçiş) × %8', st.summary.commission === Math.round((fares - tolls) * 0.08), JSON.stringify({ c: st.summary.commission, fares, tolls }));
process.exit(summary() ? 1 : 0);
