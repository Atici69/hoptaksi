// Ödeme yöntemi: kilit şimdilik kapalı (server/worker.js PAY_LOCK = false). Yolcu yöntemi sürücü kabul ettikten sonra da değiştirebilir.
import { get, post, check, summary, ride, admin } from './lib.mjs';
const T = Date.now();
const A = await admin();
const email = 'kilitsurucu' + T + '@test.com';
const d = await post('/api/admin/drivers', { name: 'Kilit Sürücü', email, password: 'sifre1234' }, A);
await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 KL ' + String(T).slice(-3), class: 'standart' }, A);
const D = { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token };
const reg = await post('/api/p/register', { phone: '0555' + String(T).slice(-7), email: 'kilit' + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1' });
const P = { 'x-passenger-token': reg.token };
check('yolcu üye olur', !!reg.token, JSON.stringify(reg).slice(0, 200));

console.log('— Kabulden önce');
const r = await post('/api/ride', { ...ride(900), pay: 'kart' }, P);
check('çağrı ödeme yöntemiyle oluşur', r.ok, JSON.stringify(r));
let cur = (await get('/api/ride?id=' + r.id, P)).ride;
check('seçilen yöntem kayıtlı', cur.pay_pref === 'kart', JSON.stringify(cur.pay_pref));
const ch = await post('/api/ride/pay-pref', { id: r.id, payment: 'nakit' }, P);
check('sürücü kabul etmeden yöntem değiştirilebilir', ch.ok && ch.pay_pref === 'nakit', JSON.stringify(ch));
check('başkası yöntemi değiştiremez', (await post('/api/ride/pay-pref', { id: r.id, payment: 'kart' })).ok !== true);
check('geçersiz yöntem reddedilir', (await post('/api/ride/pay-pref', { id: r.id, payment: 'kripto' }, P)).status === 400);

console.log('— Kabulden sonra (kilit kapalı)');
await post('/api/ride/accept', { id: r.id }, D);
const lk = await post('/api/ride/pay-pref', { id: r.id, payment: 'kart' }, P);
check('kabulden sonra da yöntem değiştirilebilir', lk.ok && lk.pay_pref === 'kart', JSON.stringify(lk));
for (const s of ['arriving', 'arrived', 'riding']) await post('/api/ride/status', { id: r.id, status: s }, D);
const mid = await post('/api/ride/pay-pref', { id: r.id, payment: 'nakit' }, P);
check('yolculuk sürerken yöntem değiştirilebilir', mid.ok && mid.pay_pref === 'nakit', JSON.stringify(mid));
cur = (await get('/api/ride?id=' + r.id, P)).ride;
check('son seçilen yöntem kayıtlı', cur.pay_pref === 'nakit');
await post('/api/ride/status', { id: r.id, status: 'done', fare: cur.est }, D);
const good = await post('/api/ride/pay', { id: r.id, tip: 0, stars: 5, payment: 'nakit' }, P);
check('yolculuk sonunda ödeme yapılır', good.ok && good.payment === 'nakit', JSON.stringify(good));
const after = await post('/api/ride/pay-pref', { id: r.id, payment: 'kart' }, P);
check('ödenmiş yolculukta yöntem değişmez', after.ok !== true, JSON.stringify(after));

console.log('— Eski uygulama');
const old = await post('/api/ride', ride(901), P);
await post('/api/ride/accept', { id: old.id }, D);
cur = (await get('/api/ride?id=' + old.id, P)).ride;
check('yöntem göndermeyen eski uygulamada kilit yok', cur.pay_pref === '', JSON.stringify(cur.pay_pref));
await post('/api/ride/cancel', { id: old.id }, P);
process.exit(summary() ? 1 : 0);
