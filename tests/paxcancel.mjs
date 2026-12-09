// Yolcunun kendi iptali: sürücü "geldim" dediyse ya da kabul ettiği yerden binme noktasına olan yolun
// %75'ini gittiyse iptal ücreti yansır; öncesinde ücretsiz. Sunucu TRIP_TEST=1 ile başlatılmalı.
import { get, post, check, summary, ride, admin } from './lib.mjs';
const T = Date.now();
const A = await admin();
await post('/api/admin/fees', { cancel_fee: 90, wait_min: 5, max_dist: 250, driver_share: 100, enabled: true, pax_enabled: true, pax_progress: 75 }, A);
// binme noktası (ride()): 41.037, 28.985 · kuzeye 0,009° ≈ 1 km
const at = km => ({ lat: 41.037 + km * 0.009, lon: 28.985 });

let n = 0;
async function driver() {
  const email = 'yiptal' + (++n) + T + '@test.com';
  const d = await post('/api/admin/drivers', { name: 'İptal Sürücü ' + n, email, password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 YI ' + (100 + n), class: 'standart' }, A);
  return { id: d.id, H: { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token } };
}
async function member(tag) {
  const r = await post('/api/p/register', { email: 'yiptal' + tag + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1' });
  return { 'x-passenger-token': r.token };
}
const move = (D, km) => post('/api/driver/location', at(km), D.H);
const info = async id => (await get('/api/ride?id=' + id)).ride;

console.log('— Arama sırasında');
const P0 = await member('arama');
const r0 = await post('/api/ride', ride(1), P0);
check('sürücü bulunmadan iptal ücretsiz', (await post('/api/ride/cancel', { id: r0.id }, P0)).ok && (await get('/api/p/account', P0)).debt === 0);

console.log('— Sürücü yolda (2 km uzaktan kabul)');
const D = await driver(), P = await member('yol');
await move(D, 2);
const r = await post('/api/ride', ride(2), P);
await post('/api/ride/accept', { id: r.id }, D.H);
let g = await info(r.id);
check('kabulde iptal ücretsiz, ilerleme %0', g.cancel && g.cancel.fee === 0 && g.cancel.progress === 0 && g.cancel.threshold === 75, JSON.stringify(g.cancel));
await move(D, 1);
g = await info(r.id);
check('yolun yarısında hâlâ ücretsiz (%50)', g.cancel.fee === 0 && g.cancel.progress === 50, JSON.stringify(g.cancel));
await move(D, 0.4);
g = await info(r.id);
check('%80 gidince ücretli olur', g.cancel.fee === 90 && g.cancel.reason === 'progress' && g.cancel.progress === 80, JSON.stringify(g.cancel));
check('onaysız (tutarı görmeden) iptal edilmez', (await post('/api/ride/cancel', { id: r.id }, P)).needConfirm === true);
check('başkası ücretli iptal yapamaz', (await post('/api/ride/cancel', { id: r.id, accept_fee: 90 }, await member('baska'))).status === 403);
check('girişsiz ücretli iptal yapılamaz', (await post('/api/ride/cancel', { id: r.id, accept_fee: 90 })).status === 401);
check('yolculuk hâlâ sürüyor', (await info(r.id)).status === 'accepted');
const c = await post('/api/ride/cancel', { id: r.id, accept_fee: 90 }, P);
check('tutarı onaylayınca iptal edilir, cari hesaba yazılır', c.ok && c.fee === 90 && c.charged === 'cari', JSON.stringify(c));
const acc = await get('/api/p/account', P);
check('yolcu borcu ve kalemi görür', acc.debt === 90 && /yolcu iptal etti/.test(acc.open[0].title));
g = await info(r.id);
check('sürücü iptali ve ücreti görür', g.status === 'cancelled' && g.cancel_by === 'passenger' && g.fee && g.fee.amount === 90 && !g.no_show, JSON.stringify(g.fee));

console.log('— Sürücü geldi');
const P2 = await member('geldi');
const r2 = await post('/api/ride', ride(3), P2);
await move(D, 0.05);
await post('/api/ride/accept', { id: r2.id }, D.H);
check('yakından kabulde (100 m altı) yüzde kuralı yok', (await info(r2.id)).cancel.fee === 0);
await post('/api/ride/status', { id: r2.id, status: 'arrived' }, D.H);
g = await info(r2.id);
check('"geldim" sonrası iptal ücretli', g.cancel.fee === 90 && g.cancel.reason === 'arrived');
check('iptal edilir', (await post('/api/ride/cancel', { id: r2.id, accept_fee: 90 }, P2)).fee === 90);

console.log('— Konum kabulden sonra gelirse');
const D3 = await driver(), P3 = await member('gec');
const r3 = await post('/api/ride', ride(4), P3);
await post('/api/ride/accept', { id: r3.id }, D3.H);
check('konum yokken ücretsiz', (await info(r3.id)).cancel.fee === 0);
await move(D3, 3);   // ilk konum başlangıç sayılır
await move(D3, 0.5);
g = await info(r3.id);
check('ilk konum başlangıç alınır (%83 → ücretli)', g.cancel.fee === 90 && g.cancel.progress === 83, JSON.stringify(g.cancel));

console.log('— Ayar kapalı');
await post('/api/admin/fees', { pax_enabled: false }, A);
check('yolcu iptal ücreti kapatılınca ücretsiz', (await info(r3.id)).cancel.fee === 0);
check('ücretsiz iptal', (await post('/api/ride/cancel', { id: r3.id }, P3)).fee === 0 && (await get('/api/p/account', P3)).debt === 0);
check('ayar panelde görünür', (await get('/api/admin/fees', A)).config.pax_enabled === false);
await post('/api/admin/fees', { pax_enabled: true }, A);

process.exit(summary() ? 1 : 0);
