// Yolcu gelmedi iptal ücreti: bekleme ve konum şartı, kayıtlı karttan otomatik çekim, cari hesaba borç,
// borcun Ödeme ekranından / sonraki yolculukta (kart · nakit) ödenmesi, yönetici işlemleri, sürücü hakedişi.
// Sunucu TRIP_TEST=1 IYZICO_TEST=1 ile başlatılmalı.
import { B, get, post, check, summary, ride, admin } from './lib.mjs';
const T = Date.now();
const A = await admin();
await post('/api/admin/payment', { provider: 'iyzico', iyzico_key: 'sandbox-ApiKeyTest1234', iyzico_secret: 'sandbox-SecretKeyTest5678', iyzico_live: 0 }, A);
await post('/api/admin/fees', { cancel_fee: 90, wait_min: 5, max_dist: 250, driver_share: 100, enabled: true }, A);
const MIN = 60000;

let n = 0;
async function driver() {
  const email = 'gelmedi' + (++n) + T + '@test.com';
  const d = await post('/api/admin/drivers', { name: 'Bekleyen Sürücü ' + n, email, password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 GM ' + (100 + n), class: 'standart' }, A);
  await post('/api/admin/driver/update', { id: d.id, fields: { free_rides: 0 } }, A);
  return { id: d.id, H: { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token } };
}
let memberN = 0;
async function member(tag) {
  const r = await post('/api/p/register', { phone: '0555' + String(T + (++memberN)).slice(-7), email: tag + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1', terms: true, noticeVersion: '2026-12-09-v1' });
  return { 'x-passenger-token': r.token };
}
// sürücü çağrıyı kabul eder ve "geldim" der (arrivedAgo dakika önce)
async function arrived(P, D, i, arrivedAgo = 6) {
  const r = await post('/api/ride', ride(900 + i), P);
  await post('/api/ride/accept', { id: r.id }, D.H);
  await post('/api/ride/status', { id: r.id, status: 'arriving' }, D.H);
  await post('/api/ride/status', { id: r.id, status: 'arrived', at: Date.now() - arrivedAgo * MIN }, D.H);
  return r.id;
}
const AT = { lat: 41.0371, lon: 28.9852 }; // binme noktasına ~30 m
async function doneRide(P, D, i) {
  const r = await post('/api/ride', ride(950 + i), P);
  await post('/api/ride/accept', { id: r.id }, D.H);
  for (const s of ['arriving', 'arrived', 'riding']) await post('/api/ride/status', { id: r.id, status: s }, D.H);
  const cur = (await get('/api/ride?id=' + r.id)).ride;
  await post('/api/ride/status', { id: r.id, status: 'done', fare: cur.est }, D.H);
  return { id: r.id, fare: cur.est };
}
async function callback(token) {
  const r = await fetch(B + '/api/pay/iyzico/callback', { method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'token=' + encodeURIComponent(token) });
  return r.headers.get('location') || '';
}
const tokenOf = url => new URL(url).searchParams.get('token');

const D = await driver(), D2 = await driver();

console.log('— Ayarlar');
const cfg = await get('/api/driver/config', D.H);
check('sürücü kuralları görür (90 ₺, 5 dk, 250 m)', cfg.noshow.fee === 90 && cfg.noshow.wait_min === 5 && cfg.noshow.max_dist === 250, JSON.stringify(cfg));
check('oturumsuz ücret ayarı değişmez', (await post('/api/admin/fees', { cancel_fee: 1 })).status === 401);

console.log('— Şartlar');
const P1 = await member('gelmedi1');
const w = await arrived(P1, D, 1, 0);
const g0 = (await get('/api/ride?id=' + w)).ride;
check('"geldim" zamanı kaydedilir, yolcuya bekleme kuralı gider', g0.arrived_at > 0 && g0.noshow && g0.noshow.fee === 90 && g0.noshow.wait_min === 5);
const early = await post('/api/driver/ride/noshow', { id: w, ...AT, at: Date.now() + 2 * MIN }, D.H);
check('5 dakika dolmadan yolcu gelmedi denemez', early.status === 409 && early.wait_left === 3, JSON.stringify(early));
const far = await post('/api/driver/ride/noshow', { id: w, lat: 41.05, lon: 29.0, at: Date.now() + 6 * MIN }, D.H);
check('binme noktasından uzakken denemez', far.status === 409 && /uzaktasın/.test(far.error), JSON.stringify(far));
check('başka sürücü iptal edemez', (await post('/api/driver/ride/noshow', { id: w, ...AT, at: Date.now() + 6 * MIN }, D2.H)).status === 403);

console.log('— Kayıtlı kart yok → cari hesaba borç');
const ns = await post('/api/driver/ride/noshow', { id: w, ...AT, at: Date.now() + 6 * MIN }, D.H);
check('iptal edilir, ücret cari hesaba yazılır', ns.ok && ns.fee === 90 && ns.charged === 'cari' && ns.driver_share === 90, JSON.stringify(ns));
const rw = (await get('/api/ride?id=' + w)).ride;
check('yolcu iptali ve ücreti görür', rw.status === 'cancelled' && rw.no_show === 1 && rw.fee && rw.fee.amount === 90 && rw.fee.paid === false, JSON.stringify(rw.fee));
let acc = await get('/api/p/account', P1);
check('cari hesapta 90 ₺ borç', acc.debt === 90 && acc.open.length === 1 && acc.card === null, JSON.stringify(acc));
check('/p/me borcu gösterir', (await get('/api/p/me', P1)).debt === 90);
check('yolcuya bildirim gider', ((await get('/api/p/notifications', P1)).notifications || []).some(x => /iptal ücreti/.test(x.title)));

console.log('— Normal iptal ücretsiz');
const P0 = await member('gelmedi0');
const w0 = await arrived(P0, D, 2, 10);
check('"yolcuyu bırak" iptali ücret yazmaz', (await post('/api/driver/ride/cancel', { id: w0 }, D.H)).ok && (await get('/api/p/account', P0)).debt === 0);

console.log('— Borç sonraki yolculukta nakit');
const r1 = await doneRide(P1, D2, 3);
const pay1 = await post('/api/ride/pay', { id: r1.id, tip: 0, stars: 5, payment: 'nakit' }, P1);
check('nakit ödemede önceki borç eklenir', pay1.ok && pay1.extra_due === 90, JSON.stringify(pay1));
const g1 = (await get('/api/ride?id=' + r1.id)).ride;
check('sürücü ekranı için ek tahsilat yolculukta görünür', g1.extra_due === 90 && g1.charged === r1.fare + 90);
acc = await get('/api/p/account', P1);
check('borç kapanır', acc.debt === 0 && acc.history[0].status === 'odendi' && acc.history[0].method === 'sonraki_nakit');

console.log('— Hakediş');
const L = await get('/api/admin/payouts', A);
const gA = await post('/api/admin/payouts/generate', { period_start: L.periods[0].start, driver_id: D.id, early: true }, A);
const pA = (await get('/api/admin/payout?id=' + gA.ids[0], A));
check('bekleyen sürücünün hakedişine iptal ücreti eklenir', pA.payout.fees === 90 && pA.payout.fees_n === 1 && pA.feeLines.length === 1 && pA.payout.net === Math.round((90 - pA.payout.stopaj) * 100) / 100, JSON.stringify(pA.payout));
const gB = await post('/api/admin/payouts/generate', { period_start: L.periods[0].start, driver_id: D2.id, early: true }, A);
const pB = (await get('/api/admin/payout?id=' + gB.ids[0], A)).payout;
check('nakit tahsil eden sürücünün hakedişinden düşülür', pB.fees_held === 90 && pB.net === Math.round((-pB.commission - 90) * 100) / 100, JSON.stringify(pB));
const sA = (await get('/api/admin/driver?id=' + D.id, A)).summary, sB = (await get('/api/admin/driver?id=' + D2.id, A)).summary;
check('hesap bakiyeleri: bekleyen +90, tahsil eden −90', sA.feesEarned === 90 && sB.feesHeld === 90 && sB.balance === -sB.commission - 90, JSON.stringify({ a: sA.balance, b: sB.balance }));
await post('/api/admin/payout/cancel', { id: gA.ids[0] }, A);
await post('/api/admin/payout/cancel', { id: gB.ids[0] }, A);
check('hakediş iptalinde ücret serbest kalır', (await get('/api/driver/payouts', D.H)).current.fees === 90);

console.log('— Kart kaydetme ve otomatik çekim');
const P2 = await member('kartkaydet');
const r2 = await doneRide(P2, D2, 4);
const k2 = await post('/api/ride/pay', { id: r2.id, tip: 0, stars: 5, payment: 'kart' }, P2);
check('kartla ödeme sayfası açılır', k2.ok && /token=/.test(k2.url), JSON.stringify(k2));
check('ödeme tamam', /odeme=ok/.test(await callback(tokenOf(k2.url))));
acc = await get('/api/p/account', P2);
check('iyzico kartı sakladıysa kayıtlı kart görünür (son 4 hane)', acc.card && acc.card.last4 === '0008' && acc.card.brand === 'MASTER_CARD', JSON.stringify(acc.card));
const adm = await get('/api/admin/passenger?id=' + (await get('/api/p/me', P2)).passenger.id, A);
check('yönetici kart jetonunu göremez', adm.passenger.card && adm.passenger.card.last4 === '0008' && !('card_token' in adm.passenger) && !('card_user_key' in adm.passenger));
const w2 = await arrived(P2, D, 5);
const ns2 = await post('/api/driver/ride/noshow', { id: w2, ...AT }, D.H);
check('kayıtlı karttan otomatik çekilir', ns2.ok && ns2.charged === 'kart', JSON.stringify(ns2));
acc = await get('/api/p/account', P2);
check('borç kalmaz, geçmişte "karttan çekildi"', acc.debt === 0 && acc.history[0].method === 'kart_oto' && acc.history[0].status === 'odendi');
check('yolcu "karttan çekildi" görür', (await get('/api/ride?id=' + w2)).ride.fee.paid === true);

console.log('— Çekim reddedilirse borç');
await post('/api/admin/fees', { cancel_fee: 13 }, A);
const w3 = await arrived(P2, D, 6);
const ns3 = await post('/api/driver/ride/noshow', { id: w3, ...AT }, D.H);
check('kart reddedilince cari hesaba yazılır', ns3.ok && ns3.charged === 'cari' && /limit/i.test(ns3.error || ''), JSON.stringify(ns3));
acc = await get('/api/p/account', P2);
check('borç 13 ₺ ve hata görünür', acc.debt === 13 && /limit/i.test(acc.open[0].error));
const chId = acc.open[0].id;
check('yönetici karttan tekrar deneyince yine reddedilir', (await post('/api/admin/charge', { id: chId, action: 'kart' }, A)).status === 402);
check('gerekçesiz silinmez', (await post('/api/admin/charge', { id: chId, action: 'sil' }, A)).status === 400);
check('yönetici elden tahsil edildi der', (await post('/api/admin/charge', { id: chId, action: 'nakit', note: 'Ofiste ödedi' }, A)).ok);
check('kapanan borç bir daha değişmez', (await post('/api/admin/charge', { id: chId, action: 'sil', note: 'deneme' }, A)).status === 409);
await post('/api/admin/fees', { cancel_fee: 90 }, A);

console.log('— Borcu Ödeme ekranından kartla öde');
const P3 = await member('gelmedi3');
const w4 = await arrived(P3, D, 7);
await post('/api/driver/ride/noshow', { id: w4, ...AT }, D.H);
check('kayıtlı kart yokken ödeme sayfasına yönlendirir', (await post('/api/p/debt/pay', { saved: true }, P3)).url);
const dp = await post('/api/p/debt/pay', {}, P3);
check('borç için ödeme sayfası açılır', dp.ok && dp.amount === 90 && /token=/.test(dp.url), JSON.stringify(dp));
const loc = await callback(tokenOf(dp.url));
check('dönüş borç ödemesi olarak tanınır', /odeme=ok&borc=1/.test(loc), loc);
acc = await get('/api/p/account', P3);
check('borç kapanır (kart)', acc.debt === 0 && acc.history[0].method === 'kart');
check('ikinci dönüş bir şey değiştirmez', /odeme=ok&borc=1/.test(await callback(tokenOf(dp.url))));

console.log('— Borç sonraki yolculukta kartla');
const w5 = await arrived(P3, D, 8);
await post('/api/driver/ride/noshow', { id: w5, ...AT }, D.H);
const r5 = await doneRide(P3, D2, 9);
const card0 = (await get('/api/admin/driver?id=' + D2.id, A)).summary.card;
const k5 = await post('/api/ride/pay', { id: r5.id, tip: 10, stars: 5, payment: 'kart' }, P3);
check('kart tutarına önceki borç eklenir (ilk yolculuk indirimi ücrete uygulanır)', k5.ok && k5.extra_due === 90 && k5.charged === r5.fare - k5.discount + 10 + 90, JSON.stringify(k5));
await callback(tokenOf(k5.url));
acc = await get('/api/p/account', P3);
check('kart onayıyla borç kapanır', acc.debt === 0 && acc.history[0].method === 'sonraki_kart');
const card1 = (await get('/api/admin/driver?id=' + D2.id, A)).summary.card;
check('bu yolculuğun sürücüsünün kart kazancına borç karışmaz', card1 - card0 === r5.fare + 10, card0 + ' → ' + card1);

console.log('— Kart silme');
check('yolcu kayıtlı kartını siler', (await post('/api/p/card/delete', {}, P2)).ok && (await get('/api/p/account', P2)).card === null);


console.log('— Sürücü akışı: Kabul et → Yolculuğu başlat → Bitir');
{
  const P9 = await member('akis'), D9 = await driver();
  const r = await post('/api/ride', ride(990), P9);
  await post('/api/ride/accept', { id: r.id }, D9.H);
  await post('/api/driver/location', { lat: 41.05, lon: 29.01, acc: 10 }, D9.H);         // uzakta
  check('uzaktayken "geldi" işaretlenmez', (await get('/api/ride?id=' + r.id)).ride.status === 'accepted');
  await post('/api/driver/location', { lat: AT.lat, lon: AT.lon, acc: 10 }, D9.H);       // binme noktasına ~30 m
  const g = (await get('/api/ride?id=' + r.id)).ride;
  check('binme noktasına yaklaşınca kendiliğinden "geldi" olur', g.status === 'arrived', g.status);
  check('yolculuk doğrudan başlatılır', (await post('/api/ride/status', { id: r.id, status: 'riding' }, D9.H)).ok);
  const r2 = await post('/api/ride', ride(991), await member('akis2'));
  const D10 = await driver();
  await post('/api/ride/accept', { id: r2.id }, D10.H);
  check('"geldim" demeden kabulden hemen sonra başlatılabilir', (await post('/api/ride/status', { id: r2.id, status: 'riding' }, D10.H)).ok);
}
process.exit(summary() ? 1 : 0);
