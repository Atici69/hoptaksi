// Sürücü güvenliği: acil durum kişisi, HeroTaksi'ye acil durum bildirimi, canlı konum paylaşımı.
import { get, post, check, summary, admin } from './lib.mjs';
const T = Date.now();
const A = await admin();
const email = 'guven' + T + '@test.com';
const d = await post('/api/admin/drivers', { name: 'Güven Sürücü', email, password: 'sifre1234' }, A);
await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 GV ' + String(T).slice(-3), brand: 'Fiat', model: 'Egea', class: 'standart' }, A);
const H = { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token };

console.log('— Acil durum kişisi');
check('kişi yokken boş döner', (await get('/api/driver/sos-contact', H)).contact === null);
check('geçersiz telefon reddedilir', (await post('/api/driver/sos-contact', { name: 'Ayşe', phone: '123' }, H)).status === 400);
const c = await post('/api/driver/sos-contact', { name: 'Ayşe (eşim)', phone: '0532 123 45 67' }, H);
check('kişi kaydedilir', c.ok && c.contact.phone === '05321234567', JSON.stringify(c));
check('kişi sunucudan okunur', (await get('/api/driver/sos-contact', H)).contact?.name === 'Ayşe (eşim)');
check('girişsiz okunamaz', (await get('/api/driver/sos-contact')).status === 401);

console.log('— HeroTaksi\'ye bildir');
const s1 = await post('/api/driver/sos', { lat: 41.01, lon: 29.02 }, H);
check('acil durum bildirimi oluşur', s1.ok && s1.id, JSON.stringify(s1));
const s2 = await post('/api/driver/sos', { lat: 41.02, lon: 29.03 }, H);
check('1 dk içinde tekrar basınca aynı bildirim güncellenir', s2.ok && s2.already && s2.id === s1.id, JSON.stringify(s2));
let L = await get('/api/admin/sos', A);
const al = (L.alerts || []).find(x => x.id === s1.id);
check('yönetim panelinde görünür (sürücü, plaka, yakın, konum)', al && al.status === 'open' && al.plate && al.sos_phone === '05321234567' && al.lat === 41.02, JSON.stringify(al));
check('yetkisiz liste alınamaz', (await get('/api/admin/sos')).status === 401);
check('ilgilenildi işaretlenir', (await post('/api/admin/sos/ack', { id: s1.id, note: 'arandı' }, A)).ok);
L = await get('/api/admin/sos', A);
check('işaretlenen bildirim kapanır', (L.alerts || []).find(x => x.id === s1.id)?.status === 'handled');

console.log('— Canlı konum paylaşımı');
check('paylaşım yokken boş', (await get('/api/driver/share', H)).share === null);
const sh = await post('/api/driver/share/start', { hours: 4 }, H);
check('paylaşım linki oluşur', sh.ok && /\/izle\?t=[a-f0-9]{36}$/.test(sh.share.url) && sh.share.until > Date.now() + 3.9 * 3600000, JSON.stringify(sh));
const t = sh.share.token;
let v = await get('/api/izle?t=' + t);
check('link herkese açık, yalnız ad, plaka ve araç döner', v.ok && v.active && v.name === 'Güven' && v.plate && v.car === 'Fiat Egea' && !('phone' in v) && !('email' in v), JSON.stringify(v));
check('yanlış link geçersiz', (await get('/api/izle?t=' + 'a'.repeat(36))).status === 404);
check('biçimsiz link geçersiz', (await get('/api/izle?t=x')).status === 404);
const sh2 = await post('/api/driver/share/start', { hours: 1 }, H);
v = await get('/api/izle?t=' + t);
check('yeni paylaşım eskisini kapatır', sh2.ok && v.ok && v.active === false, JSON.stringify(v));
await post('/api/driver/share/stop', {}, H);
v = await get('/api/izle?t=' + sh2.share.token);
check('durdurulan paylaşım görünmez', v.active === false);
check('girişsiz paylaşım başlatılamaz', (await post('/api/driver/share/start', { hours: 1 })).status === 401);
process.exit(summary() ? 1 : 0);
