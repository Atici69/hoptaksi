import { post, get, admin, passenger, check, summary } from './lib.mjs';

const A = await admin();
const T = Date.now();
const D = await post('/api/admin/drivers', {
  name: 'Bildirim Sürücüsü',
  email: 'bildirim-surucu-' + T + '@test.com',
  password: 'sifre1234'
}, A);
const DL = await post('/api/driver/login', { email: 'bildirim-surucu-' + T + '@test.com', password: 'sifre1234' });
const DH = { 'x-driver-token': DL.token };
check('test sürücüsü oluşturulur', !!D.id && !!DL.token);

const P = await post('/api/p/register', {
  name: 'Bildirim Yolcusu',
  email: 'bildirim-yolcu-' + T + '@test.com',
  phone: '0555' + String(T).slice(-7),
  password: 'yolcu1234',
  kvkk: true, terms: true, noticeVersion: '2026-12-09-v1'
});
const PH = { 'x-passenger-token': P.token };
const passengerId = P.passenger && P.passenger.id;
check('test yolcusu oluşturulur', !!passengerId && !!P.token);

const dn = await post('/api/admin/driver/notify', {
  id: D.id, title: 'Sürücü duyurusu', body: 'Bu sürücüye özel bildirimdir.'
}, A);
check('yönetici sürücüye bildirim gönderebilir', dn.ok && dn.sent === 1, JSON.stringify(dn));
const dlist = await get('/api/driver/notifications', DH);
check('sürücü kendi okunmamış bildirimini görür', dlist.ok && dlist.unread === 1 && dlist.notifications[0].title === 'Sürücü duyurusu', JSON.stringify(dlist));
check('yolcu uç noktası sürücü bildirimini göstermez', (await get('/api/p/notifications', PH)).notifications.length === 0);
const did = dlist.notifications[0] && dlist.notifications[0].id;
const dr = await post('/api/driver/notifications/read', { id: did }, DH);
check('sürücü bildirimi okundu olarak işaretlenir', dr.ok);
const dAfter = await get('/api/driver/notifications', DH);
check('okunan sürücü bildirimi listeden kaybolur', dAfter.ok && dAfter.unread === 0 && dAfter.notifications.length === 0, JSON.stringify(dAfter));

const pn = await post('/api/admin/passenger/notify', {
  id: passengerId, title: 'Yolcu duyurusu', body: 'Bu yolcuya özel bildirimdir.'
}, A);
check('yönetici yolcuya bildirim gönderebilir', pn.ok && pn.sent === 1, JSON.stringify(pn));
const plist = await get('/api/p/notifications', PH);
check('yolcu kendi okunmamış bildirimini görür', plist.ok && plist.unread === 1 && plist.notifications[0].title === 'Yolcu duyurusu', JSON.stringify(plist));
check('sürücü uç noktası yolcu bildirimini göstermez', (await get('/api/driver/notifications', DH)).notifications.length === 0);
const pid = plist.notifications[0] && plist.notifications[0].id;
const pr = await post('/api/p/notifications/read', { id: pid }, PH);
check('yolcu bildirimi okundu olarak işaretlenir', pr.ok);
const pAfter = await get('/api/p/notifications', PH);
check('okunan yolcu bildirimi listeden kaybolur', pAfter.ok && pAfter.unread === 0 && pAfter.notifications.length === 0, JSON.stringify(pAfter));

if (summary()) process.exit(1);
