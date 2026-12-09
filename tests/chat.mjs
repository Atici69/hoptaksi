// Yolcu ↔ sürücü uygulama içi mesajlaşma: yetki, yazma penceresi, sayaç, sınırlar.
import { get, post, check, summary, ride, admin } from './lib.mjs';
const T = Date.now();
const A = await admin();
async function driver(n) {
  const email = 'mesaj' + n + T + '@test.com';
  const d = await post('/api/admin/drivers', { name: 'Mesaj Sürücü ' + n, email, password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 MS ' + (100 + n), class: 'standart' }, A);
  return { id: d.id, H: { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token } };
}
const memberIds = new Map();
async function member(tag) {
  const r = await post('/api/p/register', { email: 'mesaj' + tag + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1', terms: true, noticeVersion: '2026-12-09-v1' });
  const h = { 'x-passenger-token': r.token };
  memberIds.set(r.token, r.passenger.id);
  return h;
}
const P = await member('p'), X = await member('x'), D = await driver(1), D2 = await driver(2);
const r = await post('/api/ride', ride(700), P);

console.log('— Yazma penceresi ve yetki');
check('kabulden önce yazılamaz', (await post('/api/ride/msg', { id: r.id, text: 'merhaba' }, P)).status === 409);
await post('/api/ride/accept', { id: r.id }, D.H);
const m1 = await post('/api/ride/msg', { id: r.id, text: 'Geldim, bekliyorum' }, D.H);
check('sürücü yazar', m1.ok && m1.msg.sender === 'd');
const m2 = await post('/api/ride/msg', { id: r.id, text: '  Geliyorum, 1 dk  ' }, P);
check('yolcu yazar (boşluklar kırpılır)', m2.ok && m2.msg.sender === 'p' && m2.msg.body === 'Geliyorum, 1 dk');
check('başka yolcu okuyamaz', (await get('/api/ride/msgs?id=' + r.id, X)).status === 403);
check('başka sürücü yazamaz', (await post('/api/ride/msg', { id: r.id, text: 'x' }, D2.H)).status === 403);
check('anahtarsız okunamaz', (await get('/api/ride/msgs?id=' + r.id)).status === 403);
const lp = await get('/api/ride/msgs?id=' + r.id, P), ld = await get('/api/ride/msgs?id=' + r.id, D.H);
check('iki taraf aynı sırayla görür', lp.ok && ld.ok && lp.msgs.length === 2 && lp.msgs[0].sender === 'd' && ld.me === 'd' && lp.me === 'p');
const pub = (await get('/api/ride?id=' + r.id)).ride;
check('yolculuk kaydında yalnız sayı var, içerik yok', pub.msg_n === 2 && !JSON.stringify(pub).includes('Geliyorum'));
check('boş mesaj reddedilir', (await post('/api/ride/msg', { id: r.id, text: '   ' }, P)).status === 400);
const long = await post('/api/ride/msg', { id: r.id, text: 'a'.repeat(1000) }, P);
check('uzun mesaj 300 karaktere kırpılır', long.ok && long.msg.body.length === 300);

console.log('— Denetim: küfür / hakaret ve mesajla iptal');
for (const t of ['amk', 's i k t i r', 'Salak mısın', 'lan neredesin', '0r0spu']) {
  const x = await post('/api/ride/msg', { id: r.id, text: t }, P);
  check('engellenir (küfür): ' + t, x.status === 422 && x.blocked === 'kufur', JSON.stringify(x));
}
for (const t of ['İptal ediyorum', 'iptal et', 'yolculuğu bitir', 'gelmiyorum', 'vazgeçtim', 'başka taksiye bindim']) {
  const x = await post('/api/ride/msg', { id: r.id, text: t }, D.H);
  check('engellenir (iptal): ' + t, x.status === 422 && x.blocked === 'iptal', JSON.stringify(x));
}
for (const t of ['Geliyorum, 1 dk', 'Kapının önündeyim', 'Beni görebiliyor musun?', 'Trafikteyim, 5 dk', 'Neredesiniz?', 'Malzemeleri bagaja koyabilir miyiz', 'Bitişik binadayım']) {
  const x = await post('/api/ride/msg', { id: r.id, text: t }, P);
  check('geçer: ' + t, x.ok, JSON.stringify(x));
}
check('engellenen mesaj kaydedilmez', !(await get('/api/ride/msgs?id=' + r.id, P)).msgs.some(m => /iptal|salak|amk/i.test(m.body)));

console.log('— Hız sınırı');
let lim = 0;
for (let i = 0; i < 25; i++) { const x = await post('/api/ride/msg', { id: r.id, text: 'hızlı ' + i }, D.H); if (x.status === 429) lim++; }
check('dakikada 20 mesajdan fazlası engellenir', lim > 0, lim);

console.log('— Yolculuk bitince');
await post('/api/ride/status', { id: r.id, status: 'riding' }, D.H);
const ridingTry = await post('/api/ride/msg', { id: r.id, text: 'Yoldayız' }, P);
check('yolculuk başlayınca yazılamaz', ridingTry.status === 409 && /başladı/.test(ridingTry.error), JSON.stringify(ridingTry));
check('yolculuk sırasında geçmiş okunur, yazma kapalı', (await get('/api/ride/msgs?id=' + r.id, D.H)).open === false);
const cur = (await get('/api/ride?id=' + r.id)).ride;
await post('/api/ride/status', { id: r.id, status: 'done', fare: cur.est || cur.fare }, D.H);
const after = await get('/api/ride/msgs?id=' + r.id, P);
check('bittikten sonra geçmiş okunur ama yazma kapalı', after.ok && after.open === false && after.msgs.length >= 2);
check('bittikten sonra yazılamaz', (await post('/api/ride/msg', { id: r.id, text: 'son' }, P)).status === 409);

console.log('— Aynı telefonda iki rol');
{
  const P2 = await member('iki'), D3 = await driver(3);
  const r2 = await post('/api/ride', ride(701), P2);
  await post('/api/ride/accept', { id: r2.id }, D3.H);
  const both = { ...P2, ...D3.H };
  const a = await post('/api/ride/msg', { id: r2.id, text: 'yolcu olarak', as: 'p' }, both);
  const b = await post('/api/ride/msg', { id: r2.id, text: 'sürücü olarak', as: 'd' }, both);
  check('iki anahtar birlikteyken rol "as" ile seçilir', a.ok && a.msg.sender === 'p' && b.ok && b.msg.sender === 'd', JSON.stringify([a.msg, b.msg]));
  check('yanlış rol iddiası reddedilir', (await post('/api/ride/msg', { id: r2.id, text: 'x', as: 'd' }, P2)).status === 403);
  await post('/api/ride/status', { id: r2.id, status: 'riding' }, D3.H);
  const cur2 = (await get('/api/ride?id=' + r2.id)).ride;
  await post('/api/ride/status', { id: r2.id, status: 'done', fare: cur2.est || cur2.fare }, D3.H);
  const deletedDriver = await post('/api/admin/driver/delete', { id: D3.id, confirm: true }, A);
  check('sürücü silme işlemi tamamlanır', deletedDriver.ok, JSON.stringify(deletedDriver));
  const afterDriverDelete = await get('/api/ride/msgs?id=' + r2.id + '&as=p', P2);
  check('sürücü silinince mesaj geçmişi de silinir', afterDriverDelete.ok && afterDriverDelete.msgs.length === 0, JSON.stringify(afterDriverDelete));
}
const deletedPassenger = await post('/api/admin/passenger/delete', { id: memberIds.get(P['x-passenger-token']), confirm: true }, A);
check('yolcu silme işlemi tamamlanır', deletedPassenger.ok, JSON.stringify(deletedPassenger));
const afterPassengerDelete = await get('/api/ride/msgs?id=' + r.id + '&as=d', D.H);
check('yolcu silinince mesaj geçmişi de silinir', afterPassengerDelete.ok && afterPassengerDelete.msgs.length === 0, JSON.stringify(afterPassengerDelete));
process.exit(summary() ? 1 : 0);
