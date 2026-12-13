// Hero Destek: destek hattı bilgisi, yolcu / sürücü talepleri, yetki, yönetici yanıtı, bildirim.
import { get, post, check, summary, ride, admin } from './lib.mjs';
const T = Date.now();
const A = await admin();
async function driver(n) {
  const email = 'destek' + n + T + '@test.com';
  const d = await post('/api/admin/drivers', { name: 'Destek Sürücü ' + n, email, password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 DS ' + (100 + n), class: 'standart' }, A);
  return { id: d.id, H: { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token } };
}
async function member(tag) {
  const r = await post('/api/p/register', { email: 'destek' + tag + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1' });
  return { H: { 'x-passenger-token': r.token }, id: r.passenger.id };
}
const P = await member('p'), X = await member('x'), D = await driver(1);

console.log('— Destek hattı bilgisi ve konular');
const i0 = await get('/api/support/info?as=p');
check('girişsiz okunur, e-posta varsayılan', i0.ok && i0.line.email === 'info@herotaksi.com.tr' && i0.topics.length >= 8, JSON.stringify(i0.line));
check('yolcu konularında yol güvenliği ve kayıp eşya var', i0.topics.some(t => t.key === 'guvenlik') && i0.topics.some(t => t.key === 'kayip'));
const i1 = await get('/api/support/info?as=d');
check('sürücü konularında hakediş ve belgeler var', i1.topics.some(t => t.key === 'hakedis') && i1.topics.some(t => t.key === 'belge'));
check('yönetici olmadan hat ayarlanamaz', (await post('/api/admin/support/config', { phone: '05000000000' })).status === 401);
const cf = await post('/api/admin/support/config', { phone: '0850 123 45 67', hours: 'Her gün 08:00 – 24:00', email: 'destek@herotaksi.com.tr', whatsapp: '+90 532 000 00 00' }, A);
check('yönetici telefonu, saatleri ve e-postayı kaydeder', cf.ok && cf.line.phone === '0850 123 45 67' && cf.line.whatsapp === '+905320000000');
check('kayıtlı hat herkese görünür', (await get('/api/support/info?as=d')).line.hours === 'Her gün 08:00 – 24:00');
check('geçersiz e-posta reddedilir', (await post('/api/admin/support/config', { email: 'yok' }, A)).status === 400);

console.log('— Yolcu talebi');
check('girişsiz talep açılamaz', (await post('/api/support/ticket', { topic: 'odeme', body: 'Fazla ücret çekildi' })).status === 401);
check('konu zorunlu', (await post('/api/support/ticket', { as: 'p', topic: 'yok', body: 'Fazla ücret çekildi' }, P.H)).status === 400);
check('kısa metin reddedilir', (await post('/api/support/ticket', { as: 'p', topic: 'odeme', body: 'x' }, P.H)).status === 400);
const r = await post('/api/ride', ride(730), P.H);
const t1 = await post('/api/support/ticket', { as: 'p', topic: 'odeme', body: 'Kartımdan iki kez çekim yapıldı', ride_id: r.id }, P.H);
check('yolcu talep açar (yolculuğu bağlı)', t1.ok && t1.ticket.status === 'acik' && t1.ticket.ride_id === r.id && t1.ticket.code, JSON.stringify(t1));
const r2 = await post('/api/ride', ride(731), X.H);
const t2 = await post('/api/support/ticket', { as: 'p', topic: 'guvenlik', body: 'Sürücü çok hızlı gidiyordu', ride_id: r2.id }, P.H);
check('başkasının yolculuğu bağlanmaz; güvenlik talebi öncelikli', t2.ok && t2.ticket.ride_id === '' && t2.ticket.urgent === true);
check('başka yolcu talebi göremez', (await get('/api/support/ticket?as=p&id=' + t1.ticket.id, X.H)).status === 404);
check('sürücü yolcunun talebini göremez', (await get('/api/support/ticket?as=d&id=' + t1.ticket.id, D.H)).status === 404);
const m1 = await post('/api/support/msg', { as: 'p', id: t1.ticket.id, body: 'Ekran görüntüsü de var' }, P.H);
check('yolcu yazışmaya ekler', m1.ok && m1.msg.sender === 'u');
const l1 = await get('/api/support/tickets?as=p', P.H);
check('taleplerim listesi', l1.ok && l1.tickets.length === 2 && l1.tickets[0].id === t1.ticket.id);

console.log('— Sürücü talebi');
const td = await post('/api/support/ticket', { as: 'd', topic: 'hakedis', body: 'Dünkü hakedişim yatmadı' }, D.H);
check('sürücü talep açar', td.ok && td.ticket.topic_label === 'Hakediş ve ödemeler');
check('yolcu konusu sürücüde geçersiz', (await post('/api/support/ticket', { as: 'd', topic: 'kayip', body: 'Bir şey unutuldu' }, D.H)).status === 400);

console.log('— Yönetici');
check('yönetici olmadan liste yok', (await get('/api/admin/support')).status === 401);
const al = await get('/api/admin/support', A);
const mine = al.tickets.filter(t => [t1.ticket.id, t2.ticket.id, td.ticket.id].includes(t.id));
check('yönetici tüm talepleri görür, güvenlik en üstte', al.ok && mine.length === 3 && al.tickets.findIndex(t => t.id === t2.ticket.id) < al.tickets.findIndex(t => t.id === t1.ticket.id));
const ad = await get('/api/admin/support/ticket?id=' + t1.ticket.id, A);
check('yönetici yazışmayı ve yolculuğu görür', ad.ok && ad.msgs.length === 2 && ad.ride && ad.ride.id === r.id);
const rep = await post('/api/admin/support/reply', { id: t1.ticket.id, body: 'İade başlattık, 3 iş günü içinde kartına yansır.' }, A);
check('yönetici yanıtlar → yanıtlandı', rep.ok && rep.status === 'yanitlandi');
const l2 = await get('/api/support/tickets?as=p', P.H);
check('yolcuda okunmamış yanıt görünür', l2.unread === 1 && l2.tickets.find(t => t.id === t1.ticket.id).status === 'yanitlandi');
const nt = await get('/api/p/notifications', P.H);
check('yolcuya "Hero Destek yanıtladı" bildirimi düşer', nt.ok && nt.notifications.some(n => n.reason === 'destek' && /yanıtladı/.test(n.title)));
const g = await get('/api/support/ticket?as=p&id=' + t1.ticket.id, P.H);
check('yolcu yanıtı okur, okunmamış sıfırlanır', g.ok && g.msgs.some(m => m.sender === 'a') && (await get('/api/support/tickets?as=p', P.H)).unread === 0);
await post('/api/admin/support/reply', { id: td.ticket.id, body: 'Hakedişin bugün yattı.', close: true }, A);
const ld = await get('/api/support/tickets?as=d', D.H);
check('kapatarak yanıt → kapandı, sürücüde rozet', ld.tickets[0].status === 'kapandi' && ld.unread === 1);
const re = await post('/api/support/msg', { as: 'd', id: td.ticket.id, body: 'Hâlâ görünmüyor' }, D.H);
check('kapalı talebe yazınca yeniden açılır', re.ok && re.status === 'acik');
check('durum değiştirilir', (await post('/api/admin/support/status', { id: t2.ticket.id, status: 'kapandi' }, A)).ok);

console.log('— Sınır');
let lim = 0;
for (let i = 0; i < 8; i++) if ((await post('/api/support/ticket', { as: 'p', topic: 'diger', body: 'Deneme talebi ' + i }, X.H)).status === 429) lim++;
check('saatte 6 talepten fazlası engellenir', lim > 0, lim);

process.exit(summary() ? 1 : 0);
