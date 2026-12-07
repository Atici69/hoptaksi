// Kahraman seviyeleri (sürücü) · sürücünün yolcuyu puanlaması
import { get, post, check, summary, admin, ride } from './lib.mjs';
const A = await admin();
const T = Date.now();

async function mkDrv(tag) {
  const email = 'seviye' + tag + T + '@test.com';
  const d = await post('/api/admin/drivers', { name: 'Seviye ' + tag, email, phone: '05341112' + String(tag).padStart(3, '0'), password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 SV ' + (100 + tag), class: 'standart' }, A);
  return { id: d.id, H: { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token } };
}
async function mkPax(tag) {
  const r = await post('/api/p/register', { email: 'seviyeyolcu' + tag + T + '@test.com', password: 'yolcu1234', kvkk: true });
  return { 'x-passenger-token': r.token };
}
async function finished(P, D, i, stars) {
  const r = await post('/api/ride', ride(900 + i), P);
  const acc = await post('/api/ride/accept', { id: r.id }, D.H);
  for (const s of ['arriving', 'arrived', 'riding']) await post('/api/ride/status', { id: r.id, status: s }, D.H);
  const cur = (await get('/api/ride?id=' + r.id)).ride;
  await post('/api/ride/status', { id: r.id, status: 'done', fare: cur.est }, D.H);
  if (stars) await post('/api/ride/pay', { id: r.id, tip: 0, stars, payment: 'nakit' });
  return { id: r.id, acc };
}

const D = await mkDrv(1), D2 = await mkDrv(2);
const P = await mkPax(1);

console.log('— Seviye');
let st = await get('/api/driver/stats', D.H);
check('yeni sürücü Acemi Kahraman', st.level && st.level.key === 'acemi' && st.level.name === 'Acemi Kahraman', JSON.stringify(st.level));
check('5 seviye tanımlı', Array.isArray(st.levels) && st.levels.length === 5 && st.levels[4].name === 'Efsane Kahraman');
check('sıradaki seviye ve kalan yolculuk', st.level.next && st.level.next.key === 'kahraman' && st.level.next.tripsLeft === 25, JSON.stringify(st.level.next));
const first = await finished(P, D, 1, 5);
st = await get('/api/driver/stats', D.H);
check('tamamlanan yolculuk sayılır', st.level.trips === 1 && st.level.next.tripsLeft === 24, JSON.stringify(st.level));

console.log('— Yolcuya görünen seviye');
const r2 = await post('/api/ride', ride(950), P);
await post('/api/ride/accept', { id: r2.id }, D.H);
const pv = await get('/api/ride?id=' + r2.id);
check('yolcu sürücünün seviyesini görür', pv.ride && pv.ride.driver && pv.ride.driver.level === 'Acemi Kahraman', JSON.stringify(pv.ride && pv.ride.driver));
await post('/api/ride/cancel', { id: r2.id }, P);

console.log('— Sürücü yolcuyu puanlar');
check('geçersiz puan reddedilir', !(await post('/api/driver/ride/rate', { id: first.id, stars: 9 }, D.H)).ok);
check('başka sürücü puanlayamaz', !(await post('/api/driver/ride/rate', { id: first.id, stars: 4 }, D2.H)).ok);
const rt = await post('/api/driver/ride/rate', { id: first.id, stars: 4 }, D.H);
check('yolculuğun sürücüsü puanlar', rt.ok && rt.stars === 4, JSON.stringify(rt));
check('puan değiştirilebilir', (await post('/api/driver/ride/rate', { id: first.id, stars: 5 }, D.H)).ok);
check('oturumsuz puanlanamaz', (await post('/api/driver/ride/rate', { id: first.id, stars: 5 })).status === 401);

console.log('— Çağrıda yolcu puanı ve yönetim');
await post('/api/driver/location', { lat: 41.037, lon: 28.985 }, D2.H);
const r3 = await post('/api/ride', ride(960), P);
const feed = await get('/api/driver/feed', D2.H);
const offer = (feed.rides || []).find(x => x.id === r3.id);
check('sürücü çağrıda yolcunun puanını görür', offer && offer.pax_rating === 5 && offer.pax_rated === 1, JSON.stringify(offer && { r: offer.pax_rating, n: offer.pax_rated }));
await post('/api/ride/cancel', { id: r3.id }, P);
const ap = await get('/api/admin/passengers', A);
const me = (ap.passengers || []).find(p => p.email === 'seviyeyolcu1' + T + '@test.com');
check('yönetimde yolcu puanı', me && me.pax_rated === 1 && Number(me.pax_rating) === 5, JSON.stringify(me && { r: me.pax_rating, n: me.pax_rated }));
const ad = await get('/api/admin/drivers', A);
const dm = (ad.drivers || []).find(d => d.id === D.id);
check('yönetimde sürücü seviyesi', dm && dm.level === 'Acemi Kahraman' && dm.level_icon, JSON.stringify(dm && dm.level));

process.exit(summary() ? 1 : 0);
