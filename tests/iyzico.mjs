// Kartla ödeme: iyzico (anahtarlar yönetim panelinden). Sunucu IYZICO_TEST=1 ile başlatılmalı (iyzico taklidi).
import { B, get, post, check, summary, ride, admin } from './lib.mjs';
const T = Date.now();
const A = await admin();
const KEY = 'sandbox-ApiKeyTest1234', SECRET = 'sandbox-SecretKeyTest5678';

async function member(tag) {
  const r = await post('/api/p/register', { email: 'iyz' + tag + T + '@test.com', phone: '0555' + String(T + tag).slice(-7), password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1', terms: true, noticeVersion: '2026-12-09-v1' });
  return { 'x-passenger-token': r.token };
}
const demail = 'iyzsurucu' + T + '@test.com';
const d = await post('/api/admin/drivers', { name: 'iyzico Sürücü', email: demail, password: 'sifre1234' }, A);
await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 IY ' + (T % 900 + 100), class: 'standart' }, A);
const D = { id: d.id, H: { 'x-driver-token': (await post('/api/driver/login', { email: demail, password: 'sifre1234' })).token } };
async function doneRide(P, i) {
  const r = await post('/api/ride', ride(800 + i), P);
  await post('/api/ride/accept', { id: r.id }, D.H);
  for (const s of ['arriving', 'arrived', 'riding']) await post('/api/ride/status', { id: r.id, status: s }, D.H);
  const cur = (await get('/api/ride?id=' + r.id)).ride;
  await post('/api/ride/status', { id: r.id, status: 'done', fare: cur.est }, D.H);
  return { id: r.id, fare: cur.est };
}
async function callback(token) {
  const r = await fetch(B + '/api/pay/iyzico/callback', {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'token=' + encodeURIComponent(token)
  });
  return { status: r.status, loc: r.headers.get('location') || '' };
}

console.log('— Panel: iyzico anahtarları');
check('oturumsuz ödeme ayarı okunamaz', (await get('/api/admin/payment')).status === 401);
check('oturumsuz anahtar girilemez', (await post('/api/admin/payment', { provider: 'iyzico', iyzico_key: KEY, iyzico_secret: SECRET })).status === 401);
check('tek anahtarla kaydedilmez', (await post('/api/admin/payment', { provider: 'iyzico', iyzico_key: KEY }, A)).status === 400);
const bad = await post('/api/admin/payment', { provider: 'iyzico', iyzico_key: KEY, iyzico_secret: 'yanlis-anahtar-123' }, A);
check('yanlış anahtar iyzico\'da denenir ve kaydedilmez', bad.status === 400 && /doğrulanamadı/.test(bad.error), JSON.stringify(bad));
const ok = await post('/api/admin/payment', { provider: 'iyzico', iyzico_key: KEY, iyzico_secret: SECRET, iyzico_live: false }, A);
check('doğru anahtar kaydedilir, iyzico etkin olur', ok.ok && ok.provider === 'iyzico', JSON.stringify(ok));
const pg = await get('/api/admin/payment', A);
check('panelde anahtarın yalnız başı/sonu görünür', pg.iyzico.keyHint === KEY.slice(0, 8) + '…' + KEY.slice(-4) && pg.iyzico.live === false && pg.iyzico.fromDb === true, JSON.stringify(pg));
check('gizli anahtar hiçbir yanıtta dönmez', !JSON.stringify(pg).includes(SECRET) && !JSON.stringify(await get('/api/admin/settings', A)).includes(SECRET));
check('bağlantı testi başarılı', (await post('/api/admin/payment/test', {}, A)).ok);
check('anahtarı yeniden girmeden sağlayıcı değiştirilebilir', (await post('/api/admin/payment', { provider: 'sipay' }, A)).provider === 'sipay'
  && (await post('/api/admin/payment', { provider: 'iyzico' }, A)).provider === 'iyzico');
check('ayarlarda etkin sağlayıcı iyzico', (await get('/api/admin/settings', A)).card.provider === 'iyzico');
check('yolcuya kartla ödeme açık görünür', (await get('/api/auth/options')).card === true);

console.log('— iyzico ile ödeme');
const P1 = await member(1);
const r1 = await doneRide(P1, 1);
const k1 = await post('/api/ride/pay', { id: r1.id, tip: 20, stars: 5, payment: 'kart' }, P1);
const disc = 0; // ilk yolculuk indirimi kaldırıldı (2026-12, yerine davet kampanyası)
check('iyzico ödeme sayfası açılır, indirim ve tutar doğru', k1.ok && k1.provider === 'iyzico' && /iyzipay\.com/.test(k1.url) && k1.discount === disc && k1.charged === r1.fare - disc + 20, JSON.stringify(k1));
let g = (await get('/api/ride?id=' + r1.id)).ride;
check('iyzico onayı gelmeden ödendi sayılmaz', g.paid === 0 && g.pay_status === 'pending');
const token = new URL(k1.url).searchParams.get('token');
check('uydurma token reddedilir', /odeme=hata/.test((await callback('uydurma')).loc));
const sp = await fetch(B + '/api/pay/sipay/return?r=ok', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'invoice_id=' + encodeURIComponent(token) });
check('iyzico ödemesi Sipay dönüşüyle onaylanamaz', /odeme=hata/.test(sp.headers.get('location') || ''));
const cb = await callback(token);
check('iyzico dönüşü "ödeme tamam" ile yönlenir', cb.status === 303 && /\/\?odeme=ok&ride=/.test(cb.loc), JSON.stringify(cb));
g = (await get('/api/ride?id=' + r1.id)).ride;
check('yolculuk kartla ödendi', g.paid === 1 && g.pay_status === 'success' && g.tip === 20);
const det = await get('/api/admin/driver?id=' + D.id, A);
check('yönetimde ödeme sağlayıcısı iyzico görünür', det.trips.some(t => t.id === r1.id && t.pay_provider === 'iyzico'));

console.log('— Kayıtlı kartın sağlayıcıdan kaldırılması');
const cardReg = await post('/api/p/register', {
  email: 'kartkaydet' + T + '@test.com', phone: '0555' + String(T + 4).slice(-7), password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1', terms: true, noticeVersion: '2026-12-09-v1'
});
const PC = { 'x-passenger-token': cardReg.token };
const cardRide = await doneRide(PC, 4);
const cardInit = await post('/api/ride/pay', { id: cardRide.id, tip: 0, stars: 5, payment: 'kart' }, PC);
await callback(new URL(cardInit.url).searchParams.get('token'));
const cardBefore = await get('/api/p/account', PC);
check('iyzico başarılı ödemeden sonra kart saklanır', !!cardBefore.card && cardBefore.card.last4 === '0008', JSON.stringify(cardBefore.card));
const cardRemoved = await post('/api/p/card/delete', {}, PC);
const cardAfter = await get('/api/p/account', PC);
check('Kart silme isteği sağlayıcıyı ve yerel kaydı temizler', cardRemoved.ok && !cardAfter.card, JSON.stringify({ cardRemoved, card: cardAfter.card }));

const eraseReg = await post('/api/p/register', {
  email: 'kartkaydet-sil' + T + '@test.com', phone: '0555' + String(T + 5).slice(-7), password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1', terms: true, noticeVersion: '2026-12-09-v1'
});
const PE = { 'x-passenger-token': eraseReg.token };
const eraseRide = await doneRide(PE, 5);
const eraseInit = await post('/api/ride/pay', { id: eraseRide.id, tip: 0, stars: 5, payment: 'kart' }, PE);
await callback(new URL(eraseInit.url).searchParams.get('token'));
const eraseAccount = await post('/api/admin/passenger/delete', { id: eraseReg.passenger.id, confirm: true }, A);
check('Hesap silme kayıtlı kartı ödeme kuruluşundan kaldırdıktan sonra tamamlanır',
  eraseAccount.ok, JSON.stringify(eraseAccount));

console.log('— Kart reddedilirse');
const r2 = await doneRide(P1, 2);
const k2 = await post('/api/ride/pay', { id: r2.id, tip: 13, stars: 4, payment: 'kart' }, P1);
const cb2 = await callback(new URL(k2.url).searchParams.get('token'));
check('reddedilen kart hata ile döner', /odeme=hata/.test(cb2.loc) && /reddedildi/.test(decodeURIComponent(cb2.loc)));
check('ödenmemiş kalır', (await get('/api/ride?id=' + r2.id)).ride.paid === 0);
check('yolcu nakde geçebilir', (await post('/api/ride/pay', { id: r2.id, tip: 0, stars: 4, payment: 'nakit' }, P1)).ok);

console.log('— Kapatma');
check('kart ödemesi panelden kapatılabilir', (await post('/api/admin/payment', { provider: 'kapali' }, A)).ok && (await get('/api/auth/options')).card === false);
const r3 = await doneRide(P1, 3);
check('kapalıyken kartla ödeme reddedilir, nakit önerilir', (await post('/api/ride/pay', { id: r3.id, tip: 0, stars: 5, payment: 'kart' }, P1)).status === 503);
check('anahtarlar silinebilir', (await post('/api/admin/payment', { provider: '', clear_iyzico: true }, A)).ok && (await get('/api/admin/payment', A)).iyzico.fromDb === false);
// sonraki testler için Sipay'e dön
await post('/api/admin/payment', { provider: 'sipay' }, A);

process.exit(summary() ? 1 : 0);
