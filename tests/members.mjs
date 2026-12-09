// Yolcu yönetimi (yönetim paneli) · sürücünün yolcu şikâyeti ve yolcuya bildirimi
import { get, post, check, summary, admin, ride } from './lib.mjs';
const A = await admin();
const T = Date.now();
const PH = '0533' + String(T).slice(-7);

async function mkDrv(tag) {
  const email = 'uyesurucu' + tag + T + '@test.com';
  const d = await post('/api/admin/drivers', { name: 'Kemal ' + tag, email, phone: '05341110000', password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 UY ' + (100 + tag), class: 'standart' }, A);
  return { id: d.id, H: { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token } };
}
async function finishedRide(P, D, i) {
  const r = await post('/api/ride', ride(500 + i), P);
  await post('/api/ride/accept', { id: r.id }, D.H);
  for (const s of ['arriving', 'arrived', 'riding']) await post('/api/ride/status', { id: r.id, status: s }, D.H);
  const cur = (await get('/api/ride?id=' + r.id)).ride;
  const fin = await post('/api/ride/status', { id: r.id, status: 'done', fare: cur.est }, D.H);
  if (!fin.ok) console.log('bitmedi', fin);
  return r.id;
}

const email = 'uyeyolcu' + T + '@test.com';
const reg = await post('/api/p/register', { email, password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1', terms: true, noticeVersion: '2026-12-09-v1' });
const P = { 'x-passenger-token': reg.token };
const D = await mkDrv(1), D2 = await mkDrv(2);

console.log('— Sürücü: yolcuyu şikâyet et · yolcuya bildirim');
const rid = await finishedRide(P, D, 1);
const rep = await get('/api/driver/ride/report?id=' + rid, D.H);
check('bitmiş yolculukta şikâyet ve bildirim açık', rep.ok && rep.canComplain && rep.canNotify && rep.complaintReasons.gelmedi, JSON.stringify(rep));
check('başka sürücü bu yolculuğu şikâyet edemez', (await post('/api/driver/complaint', { ride_id: rid, reason: 'davranis', text: 'Çok kaba davrandı, bağırdı.' }, D2.H)).status === 403);
check('sebepsiz şikâyet reddedilir', !(await post('/api/driver/complaint', { ride_id: rid, reason: 'yok', text: 'Çok kaba davrandı, bağırdı.' }, D.H)).ok);
check('açıklamasız şikâyet reddedilir', !(await post('/api/driver/complaint', { ride_id: rid, reason: 'davranis', text: 'kaba' }, D.H)).ok);
const c1 = await post('/api/driver/complaint', { ride_id: rid, reason: 'davranis', text: 'Yolculuk boyunca bağırdı ve kapıyı çarptı.' }, D.H);
check('sürücü sebebiyle birlikte şikâyet oluşturur', c1.ok, JSON.stringify(c1));
check('aynı yolculuğa ikinci şikâyet olmaz', (await post('/api/driver/complaint', { ride_id: rid, reason: 'odeme', text: 'Ayrıca ödeme de eksikti.' }, D.H)).status === 409);
check('şikâyet sonrası rapor durumu görünür', (await get('/api/driver/ride/report?id=' + rid, D.H)).complaint?.status === 'yeni');
check('yolculuk listesinde şikâyet işareti', (await get('/api/driver/trips', D.H)).trips.find(t => t.id === rid)?.complaint === 'yeni');
const n1 = await post('/api/driver/notify', { ride_id: rid, reason: 'esya', text: 'Arka koltukta siyah bir şemsiye kaldı.' }, D.H);
check('sürücü yolcuya bildirim gönderir', n1.ok && n1.left === 2, JSON.stringify(n1));
check('boş mesaj gönderilmez', !(await post('/api/driver/notify', { ride_id: rid, reason: 'esya', text: '' }, D.H)).ok);
await post('/api/driver/notify', { ride_id: rid, reason: 'tesekkur', text: 'İyi günler dilerim.' }, D.H);
await post('/api/driver/notify', { ride_id: rid, reason: 'diger', text: 'Şemsiyeni durakta bırakabilirim.' }, D.H);
check('yolculuk başına en fazla 3 bildirim', (await post('/api/driver/notify', { ride_id: rid, reason: 'diger', text: 'Bir tane daha' }, D.H)).status === 429);
// iptal edilen yolculuk (yolcu gelmedi)
const r2 = await post('/api/ride', ride(520), P);
await post('/api/ride/accept', { id: r2.id }, D.H);
await post('/api/ride/status', { id: r2.id, status: 'arriving' }, D.H);
check('süren yolculuk şikâyet edilemez', (await post('/api/driver/complaint', { ride_id: r2.id, reason: 'gelmedi', text: 'Yolcu 15 dakikadır gelmedi.' }, D.H)).status === 409);
await post('/api/driver/ride/cancel', { id: r2.id }, D.H);
check('iptal edilen yolculukta "yolcu gelmedi" şikâyeti', (await post('/api/driver/complaint', { ride_id: r2.id, reason: 'gelmedi', text: 'Yolcu 15 dakika boyunca gelmedi, telefona çıkmadı.' }, D.H)).ok);

console.log('— Yolcu: bildirimler');
const nl = await get('/api/p/notifications', P);
check('yolcu sürücünün bildirimini görür', nl.ok && nl.unread === 3 && nl.notifications.some(x => x.sender === 'driver' && /şemsiye/.test(x.body) && /Araçta eşyan kaldı/.test(x.title)), JSON.stringify(nl).slice(0, 300));
check('yolcu şikâyeti görmez', !JSON.stringify(nl).includes('bağırdı'));
await post('/api/p/notifications/read', { id: nl.notifications[0].id }, P);
check('tek bildirim okundu', (await get('/api/p/notifications', P)).unread === 2);
await post('/api/p/notifications/read', {}, P);
check('tümü okundu', (await get('/api/p/notifications', P)).unread === 0);

console.log('— Yönetim: yolcu listesi ve ayrıntı');
check('yetkisiz liste okunamaz', (await get('/api/admin/passengers')).status === 401);
const list = await get('/api/admin/passengers', A);
const me = (list.passengers || []).find(x => x.email === email);
check('üye yolcu listede, yolculuk ve şikâyet sayısıyla', me && me.rides === 2 && me.done === 1 && me.complaints === 2 && me.complaints_open === 2 && !('pw' in me), JSON.stringify(me));
const det = await get('/api/admin/passenger?id=' + me.id, A);
check('ayrıntıda yolculuklar, şikâyetler ve bildirimler', det.ok && det.rides.length === 2 && det.complaints.length === 2 && det.notifications.length === 3 && !('pw' in det.passenger) && !('tok_ver' in det.passenger));
check('şikâyette sürücü adı ve sebebi', det.complaints.some(c => c.driver_name === 'Kemal 1' && c.reason === 'gelmedi'));
const st = await get('/api/admin/stats', A);
check('genel bakışta açık şikâyet sayısı', st.complaints && st.complaints.open >= 2);
const cl = await get('/api/admin/complaints', A);
const cc = cl.complaints.find(c => c.passenger_id === me.id && c.reason === 'davranis');
check('şikâyetler listesi', cc && cc.passenger_email === email && cc.driver_name === 'Kemal 1');
check('şikâyet kapatılır', (await post('/api/admin/complaint/update', { id: cc.id, status: 'kapandi', note: 'Yolcu uyarıldı' }, A)).ok);
check('sürücü şikâyetin durumunu görür', (await get('/api/driver/ride/report?id=' + rid, D.H)).complaint?.status === 'kapandi');

console.log('— Yönetim: bilgileri güncelle');
check('geçersiz e-posta reddedilir', !(await post('/api/admin/passenger/update', { id: me.id, fields: { email: 'x' } }, A)).ok);
const up = await post('/api/admin/passenger/update', { id: me.id, fields: { name: 'Ayşe Yılmaz', phone: PH.replace(/^0(\d{3})(\d{3})(\d{2})(\d{2})$/, '0$1 $2 $3 $4'), note: 'VIP' } }, A);
check('ad, telefon ve not güncellenir', up.ok && (await get('/api/p/me', P)).passenger.name === 'Ayşe Yılmaz');
check('telefon biçimlenir', (await get('/api/admin/passenger?id=' + me.id, A)).passenger.phone === PH);

console.log('— Yönetim: pasif al · engelle · aktif al');
check('gerekçesiz pasife alınmaz', !(await post('/api/admin/passenger/update', { id: me.id, fields: { status: 'passive' } }, A)).ok);
const open = await post('/api/ride', ride(530), P);
const pv = await post('/api/admin/passenger/update', { id: me.id, fields: { status: 'passive', reason: 'Kimlik doğrulaması bekleniyor' } }, A);
const passiveDetail = await get('/api/admin/passenger?id=' + me.id, A);
check('pasife alınır, bekleyen çağrısı kapanır', pv.ok && pv.cancelled === 1 &&
  (passiveDetail.rides || []).some(x => x.id === open.id && x.status === 'cancelled'), JSON.stringify(pv));
const me403 = await get('/api/p/me', P);
check('pasif yolcu oturumu 403 + gerekçe alır', me403.status === 403 && me403.blocked && /pasif/.test(me403.error) && /Kimlik/.test(me403.error));
check('pasif yolcu çağrı açamaz', (await post('/api/ride', ride(531), P)).status === 403);
const lg = await post('/api/p/login', { email, password: 'yolcu1234' });
check('pasif yolcu giriş yapamaz', lg.status === 403 && /pasif/.test(lg.error));
await post('/api/admin/passenger/update', { id: me.id, fields: { status: 'blocked', reason: 'Sürücülere hakaret' } }, A);
const lb = await post('/api/p/login', { email, password: 'yolcu1234' });
check('engelli yolcu giriş yapamaz', lb.status === 403 && /engellendi/.test(lb.error) && /hakaret/.test(lb.error));
check('engelli e-postayla yeniden üye olunamaz', (await post('/api/p/register', { email, password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1', terms: true, noticeVersion: '2026-12-09-v1' })).status === 409);
check('listede engelli görünür', (await get('/api/admin/passengers', A)).passengers.find(x => x.id === me.id).status === 'blocked');
await post('/api/admin/passenger/update', { id: me.id, fields: { status: 'active' } }, A);
check('aktife alınınca eski oturum yine çalışır', (await get('/api/p/me', P)).ok);
check('aktif olunca gerekçe silinir', (await get('/api/admin/passenger?id=' + me.id, A)).passenger.status_reason === '');
const pw = await post('/api/admin/passenger/update', { id: me.id, fields: { password: 'yenisifre42' } }, A);
check('yönetici şifre belirler, eski oturum kapanır', pw.ok && (await get('/api/p/me', P)).status === 401);
const lg2 = await post('/api/p/login', { email, password: 'yenisifre42' });
check('yeni şifreyle giriş', lg2.ok);
const P2 = { 'x-passenger-token': lg2.token };

console.log('— Yönetim: bildirim gönder');
check('başlıksız bildirim gönderilmez', !(await post('/api/admin/passenger/notify', { id: me.id, title: '', body: 'x x x' }, A)).ok);
const an = await post('/api/admin/passenger/notify', { id: me.id, title: 'Hesabın hakkında', body: 'Sürücülerimize karşı nazik ol lütfen.', email: true }, A);
check('yöneticiden yolcuya bildirim (e-postayla)', an.ok && an.mailed === true, JSON.stringify(an));
const pn = await get('/api/p/notifications', P2);
check('yolcu yönetici bildirimini görür', pn.unread === 1 && pn.notifications[0].sender === 'admin' && pn.notifications[0].title === 'Hesabın hakkında');
const all = await post('/api/admin/passenger/notify', { all: true, title: 'Kampanya', body: 'Bu hafta sonu %20 indirim!' }, A);
check('tüm aktif üyelere toplu bildirim', all.ok && all.sent >= 1);
check('toplu bildirim yolcuya düşer', (await get('/api/p/notifications', P2)).notifications.some(x => x.title === 'Kampanya'));
check('yetkisiz bildirim gönderilemez', (await post('/api/admin/passenger/notify', { id: me.id, title: 'x', body: 'yyyy' })).status === 401);

process.exit(summary() ? 1 : 0);
