// Google Play hesap silme: yolcu uygulamadan siler, web'den talep, sürücü talebi, yönetici listesi
import { get, post, check, summary, admin } from './lib.mjs';
const T = Date.now();
const A = await admin();
const email = 'silinecek' + T + '@test.com';
const reg = await post('/api/p/register', { email, password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1', terms: true, noticeVersion: '2026-12-09-v1' });
const P = { 'x-passenger-token': reg.token };

console.log('— Yolcu uygulamadan siler');
check('onaysız silinmez', (await post('/api/p/account/delete', { password: 'yolcu1234' }, P)).status === 400);
check('yanlış şifreyle silinmez', (await post('/api/p/account/delete', { password: 'yanlis-sifre', confirm: true }, P)).status === 403);
await post('/api/admin/passenger/wallet', { id: reg.passenger.id, cash: 150, bonus: 20, note: 'Test bakiyesi' }, A);
const del = await post('/api/p/account/delete', { password: 'yolcu1234', confirm: true }, P);
check('doğru şifreyle silinir, cüzdan iadesi bildirilir', del.ok && del.refund === 150, JSON.stringify(del));
check('oturum kapanır', (await get('/api/p/me', P)).status === 401);
check('eski şifreyle giriş yapılamaz', !(await post('/api/p/login', { email, password: 'yolcu1234' })).ok);
const pd = await get('/api/admin/passenger?id=' + reg.passenger.id, A);
check('kişisel bilgiler silinir, hediye bakiye sıfırlanır', pd.passenger.status === 'deleted' && pd.passenger.name === 'Silinmiş üye' && !pd.passenger.email.includes('silinecek') && pd.wallet.bonus === 0, JSON.stringify(pd.passenger).slice(0, 200));
let dl = await get('/api/admin/deletion-requests', A);
check('iade bekleyen talep yöneticiye düşer', dl.requests.some(r => r.account_id === reg.passenger.id && r.status === 'iade' && r.refund === 150));

console.log('— Web formu');
check('geçersiz e-posta reddedilir', (await post('/api/account/delete-request', { email: 'yok', kind: 'yolcu' })).status === 400);
const w = await post('/api/account/delete-request', { email: 'kimse' + T + '@test.com', kind: 'yolcu', note: 'sil' });
check('olmayan hesapta da aynı yanıt (hesap yoklanamaz)', w.ok);
const reg2 = await post('/api/p/register', { email: 'web' + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1', terms: true, noticeVersion: '2026-12-09-v1' });
await post('/api/account/delete-request', { email: 'WEB' + T + '@test.com', kind: 'yolcu' });
dl = await get('/api/admin/deletion-requests', A);
check('talep hesabla eşleşir', dl.requests.some(r => r.account_id === reg2.passenger.id && r.status === 'yeni' && r.source === 'web'));

console.log('— Sürücü');
const demail = 'silsurucu' + T + '@test.com';
await post('/api/admin/drivers', { name: 'Silme Sürücü', email: demail, password: 'sifre1234' }, A);
const DH = { 'x-driver-token': (await post('/api/driver/login', { email: demail, password: 'sifre1234' })).token };
check('oturumsuz talep olmaz', (await post('/api/driver/delete-request', {})).status === 401);
check('sürücü uygulamadan talep eder', (await post('/api/driver/delete-request', {}, DH)).ok);
await post('/api/driver/delete-request', {}, DH);
dl = await get('/api/admin/deletion-requests', A);
const dr = dl.requests.filter(r => r.kind === 'surucu' && r.email === demail);
check('aynı sürücüden tek açık talep', dr.length === 1 && dr[0].drv_name === 'Silme Sürücü');
check('yönetici talebi kapatır', (await post('/api/admin/deletion-request', { id: dr[0].id, status: 'tamam', note: 'hakediş ödendi, silindi' }, A)).ok);
check('oturumsuz liste görülmez', (await get('/api/admin/deletion-requests')).status === 401);
process.exit(summary() ? 1 : 0);
