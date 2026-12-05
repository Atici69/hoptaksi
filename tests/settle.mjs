// Sürücü hesaplaşması (komisyon / kartla tahsil / ödemeler) ve yönetim uçlarının varsayılan koruması
import { get, post, check, summary, admin, mkDriver } from './lib.mjs';

const A = await admin();
const d = await mkDriver(A, 900 + Math.floor(Math.random() * 90));

console.log('— Yetki');
check('oturumsuz hesaplaşma kaydı reddedilir', (await post('/api/admin/settlement', { driver_id: d.id, dir: 'out', amount: 10 })).status === 401);
check('oturumsuz bakiye listesi reddedilir', (await get('/api/admin/balances')).status === 401);
check('bilinmeyen yönetim ucu da oturum ister', (await get('/api/admin/olmayan-uc')).status === 401);

console.log('— Hesaplaşma');
const s0 = (await get('/api/admin/driver?id=' + d.id, A)).summary;
check('yeni sürücünün bakiyesi sıfır', s0.balance === 0, JSON.stringify(s0));
check('geçersiz tutar reddedilir', (await post('/api/admin/settlement', { driver_id: d.id, dir: 'out', amount: -5 }, A)).status === 400);
check('yön olmadan reddedilir', (await post('/api/admin/settlement', { driver_id: d.id, amount: 5 }, A)).status === 400);
check('sürücüye ödeme kaydedilir', (await post('/api/admin/settlement', { driver_id: d.id, dir: 'out', amount: 150.5, method: 'iban', note: 'test' }, A)).ok);
check('sürücüden tahsilat kaydedilir', (await post('/api/admin/settlement', { driver_id: d.id, dir: 'in', amount: 50, method: 'nakit' }, A)).ok);
const det = await get('/api/admin/driver?id=' + d.id, A);
check('bakiye = −ödenen + alınan', det.summary.balance === -100.5 && det.summary.paidOut === 150.5 && det.summary.paidIn === 50, JSON.stringify(det.summary));
check('kayıtlar listelenir', det.settlements.length === 2);
const st = await get('/api/driver/stats', d.H);
check('sürücü kendi bakiyesini görür', st.balance === -100.5, JSON.stringify(st.balance));
const bl = await get('/api/admin/balances', A);
check('bakiye listesinde sürücü var', !!(bl.drivers || []).find(x => x.id === d.id && x.balance === -100.5));
check('kayıt silinir', (await post('/api/admin/settlement/delete', { id: det.settlements[0].id }, A)).ok);
check('silince bakiye güncellenir', (await get('/api/admin/driver?id=' + d.id, A)).settlements.length === 1);

process.exit(summary() ? 1 : 0);
