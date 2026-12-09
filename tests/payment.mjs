// Ödeme: nakit ve kredi kartı (Sipay ödeme sayfası). Sunucu SIPAY_TEST=1 ile başlatılmalı (Sipay taklidi).
import { B, get, post, check, summary, ride } from './lib.mjs';
const T = Date.now();

let memberN = 0;
async function member(tag) {
  const r = await post('/api/p/register', { phone: '0555' + String(T + (++memberN)).slice(-7), email: 'odeme' + tag + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1' });
  return { 'x-passenger-token': r.token };
}
let drvN = 0;
async function driver() {
  const { admin } = await import('./lib.mjs');
  const A = await admin();
  const email = 'odemesurucu' + (++drvN) + T + '@test.com';
  const d = await post('/api/admin/drivers', { name: 'Ödeme Sürücü', email, password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 OD ' + (100 + drvN), class: 'standart' }, A);
  return { id: d.id, A, H: { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token } };
}
async function doneRide(P, D, i) {
  const r = await post('/api/ride', ride(700 + i), P);
  await post('/api/ride/accept', { id: r.id }, D.H);
  for (const s of ['arriving', 'arrived', 'riding']) await post('/api/ride/status', { id: r.id, status: s }, D.H);
  const cur = (await get('/api/ride?id=' + r.id)).ride;
  await post('/api/ride/status', { id: r.id, status: 'done', fare: cur.est }, D.H);
  return { id: r.id, fare: cur.est };
}
async function callback(invoice, r = 'ok') {
  const res = await fetch(B + '/api/pay/sipay/return?r=' + r, {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'invoice_id=' + encodeURIComponent(invoice) + '&status=1&order_id=VPX&hash_key=x'
  });
  const rr = res;
  return { status: rr.status, loc: rr.headers.get('location') || '' };
}

const D = await driver();
// iyzico da tanımlıysa (IYZICO_TEST) bu dosya Sipay'i sınar
await post('/api/admin/payment', { provider: 'sipay' }, D.A);
console.log('— Seçenekler');
const opt = await get('/api/auth/options');
check('kartla ödeme açık görünür', opt.card === true, JSON.stringify(opt));
const P1 = await member(1);
check('yeni üyeye ilk yolculuk indirimi gösterilir', (await get('/api/p/me', P1)).promo?.pct === 20);

console.log('— Kredi kartı (ilk yolculuk %20 indirim)');
const r1 = await doneRide(P1, D, 1);
check('cüzdan artık ödeme yöntemi değil', !(await post('/api/ride/pay', { id: r1.id, tip: 0, stars: 5, payment: 'cuzdan' }, P1)).ok);
check('üye girişi olmadan kartla ödenmez', (await post('/api/ride/pay', { id: r1.id, tip: 0, stars: 5, payment: 'kart' })).status === 401);
check('başka yolcu bu yolculuğu kartla ödeyemez', (await post('/api/ride/pay', { id: r1.id, tip: 0, stars: 5, payment: 'kart' }, await member(2))).status === 403);
const k1 = await post('/api/ride/pay', { id: r1.id, tip: 20, stars: 5, payment: 'kart' }, P1);
const disc = Math.min(100, Math.round(r1.fare * 0.2));
check('ödeme sayfası açılır, indirim ve tutar hesaplanır', k1.ok && /sipay\.com\.tr\/ccpayment\/makepayment/.test(k1.url) && k1.discount === disc && k1.charged === r1.fare - disc + 20, JSON.stringify(k1));
let g = (await get('/api/ride?id=' + r1.id)).ride;
check('Sipay onayı gelmeden ödendi sayılmaz', g.paid === 0 && g.pay_status === 'pending' && g.payment === 'kart');
const invoiceOf = async id => (await get('/api/admin/driver?id=' + D.id, D.A)).trips.find(t => t.id === id).pay_ref;
const token = await invoiceOf(r1.id);
check('uydurma sonuç reddedilir', /odeme=hata/.test((await callback('uydurma')).loc));
const cb = await callback(token);
check('Sipay dönüşü uygulamaya "ödeme tamam" ile yönlenir', cb.status === 303 && /\/\?odeme=ok&ride=/.test(cb.loc), JSON.stringify(cb));
g = (await get('/api/ride?id=' + r1.id)).ride;
check('yolculuk kartla ödendi olarak işaretlenir', g.paid === 1 && g.pay_status === 'success' && g.tip === 20 && g.stars === 5);
check('ikinci dönüş sorun çıkarmaz', /odeme=ok/.test((await callback(token)).loc));
check('ödenmiş yolculuk yeniden ödenmez', (await post('/api/ride/pay', { id: r1.id, tip: 0, stars: 5, payment: 'nakit' }, P1)).already === true);
check('indirim yalnızca bir kez', (await get('/api/p/me', P1)).promo === null);
const st = await get('/api/driver/stats', D.H);
check('sürücü kartla tahsil edilen tutarı görür (indirim sürücüden düşmez)', st.week.card === r1.fare + 20, JSON.stringify(st.week));

console.log('— Kredi kartı reddedilirse');
const r2 = await doneRide(P1, D, 2);
const k2 = await post('/api/ride/pay', { id: r2.id, tip: 13, stars: 4, payment: 'kart' }, P1);
check('ikinci yolculukta indirim yok', k2.ok && k2.discount === 0 && k2.charged === r2.fare + 13);
const inv2 = await invoiceOf(r2.id);
const cb2 = await callback(inv2);
check('reddedilen kart uygulamaya hata ile döner', /odeme=hata/.test(cb2.loc) && /reddedildi/.test(decodeURIComponent(cb2.loc)));
g = (await get('/api/ride?id=' + r2.id)).ride;
check('reddedilen ödeme ödenmemiş kalır', g.paid === 0 && g.pay_status === 'failed');
check('ödenmemiş yolculuk uygulamada geri gelir', (await get('/api/p/ride', P1)).ride?.id === r2.id);
const k2b = await post('/api/ride/pay', { id: r2.id, tip: 0, stars: 4, payment: 'nakit' }, P1);
check('yolcu nakde geçebilir', k2b.ok && (await get('/api/ride?id=' + r2.id)).ride.paid === 1);
check('nakde geçince eski kart dönüşü yolculuğu etkilemez', /odeme=hata/.test((await callback(inv2)).loc));

console.log('— Nakit');
const P3 = await member(3);
const r3 = await doneRide(P3, D, 3);
const n3 = await post('/api/ride/pay', { id: r3.id, tip: 10, stars: 5, payment: 'nakit' }, P3);
g = (await get('/api/ride?id=' + r3.id)).ride;
check('nakitte indirim yok, yolculuk ödendi', n3.ok && g.paid === 1 && g.payment === 'nakit' && g.discount === 0);
check('nakitle ödeyen yolcunun ilk yolculuk hakkı biter', (await get('/api/p/me', P3)).promo === null);

console.log('— Yönetim');
const set = await get('/api/admin/settings', D.A);
check('ayarlarda kart ödeme durumu görünür', set.card && set.card.ready === true && set.card.provider === 'sipay');
const det = await get('/api/admin/driver?id=' + D.id, D.A);
check('sürücü ayrıntısında kart ödemesi ve indirim', det.trips.some(t => t.id === r1.id && t.discount === disc && t.pay_status === 'success') && det.summary.card === r1.fare + 20);

process.exit(summary() ? 1 : 0);
