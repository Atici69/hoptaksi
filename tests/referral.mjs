// Davet kampanyası: her sürücü ve yolcunun değişmeyen davet kodu, yolcu daveti (50 + 50 ₺ kartlı 2 yolculuk),
// sürücü daveti (5 farklı yolcuyla kartlı yolculuk → 250 ₺ davet edene, 100 ₺ yeni sürücüye), hakedişe ekleme ve kötüye kullanım kuralları.
// Sunucu SIPAY_TEST=1 ile başlatılmalı.
import { B, get, post, check, summary, ride, admin } from './lib.mjs';
const T = Date.now();
const A = await admin();
await post('/api/admin/payment', { provider: 'sipay' }, A);

let n = 0;
async function member(name) {
  const i = ++n;
  const body = { name, phone: '0556' + String(T + i).slice(-7), email: 'davet' + i + '_' + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1' };
  return body;
}
async function reg(name, ref) {
  const b = await member(name); if (ref) b.ref = ref;
  const r = await post('/api/p/register', b);
  return { r, H: { 'x-passenger-token': r.token } };
}
let dn = 0;
async function driver(name) {
  const i = ++dn, email = 'davetsurucu' + i + '_' + T + '@test.com';
  const d = await post('/api/admin/drivers', { name, email, phone: '0533' + String(T + i).slice(-7), password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 D' + String.fromCharCode(65 + (T % 26)) + ' ' + (1000 + (T % 8000 + i) % 9000), class: 'standart' }, A);
  return { id: d.id, H: { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token } };
}
async function cardRide(P, D, i) {
  const r = await post('/api/ride', { ...ride(T % 500000 + i), pay: 'kart' }, P);
  if (!r.id) console.log('   çağrı açılamadı:', JSON.stringify(r));
  const acc = await post('/api/ride/accept', { id: r.id }, D.H);
  if (!acc.ok) console.log('   kabul edilemedi:', JSON.stringify(acc));
  for (const s of ['arriving', 'arrived', 'riding']) await post('/api/ride/status', { id: r.id, status: s }, D.H);
  const cur = (await get('/api/ride?id=' + r.id, P)).ride;
  await post('/api/ride/status', { id: r.id, status: 'done', fare: cur.est }, D.H);
  const k = await post('/api/ride/pay', { id: r.id, tip: 0, stars: 5, payment: 'kart' }, P);
  const inv = (await get('/api/admin/driver?id=' + D.id, A)).trips.find(t => t.id === r.id).pay_ref;
  await fetch(B + '/api/pay/sipay/return?r=ok', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'invoice_id=' + encodeURIComponent(inv) + '&status=1&order_id=VPX' + i + '&hash_key=x' });
  return { id: r.id, ok: k.ok };
}

console.log('— Davet kodları');
const ayse = await reg('Ayşe Yılmaz');
const r1 = await get('/api/p/ref', ayse.H);
check('yolcunun davet kodu ve linki var', r1.ok && /^AYSE-[A-Z0-9]{3}$/.test(r1.ref.code) && r1.ref.link.endsWith('/d/' + r1.ref.code), JSON.stringify(r1).slice(0, 200));
check('kod değişmez', (await get('/api/p/ref', ayse.H)).ref.code === r1.ref.code);
const D1 = await driver('Ahmet Kaya');
const d1 = await get('/api/driver/ref', D1.H);
check('sürücünün kendi davet kodu var', d1.ok && /^AHMET-/.test(d1.ref.code) && d1.ref.code !== r1.ref.code, JSON.stringify(d1).slice(0, 200));
const D2 = await driver('Ahmet Demir');
check('aynı adlı sürücülere farklı kod', (await get('/api/driver/ref', D2.H)).ref.code !== d1.ref.code);
const info = await get('/api/ref/info?code=' + d1.ref.code.toLowerCase());
check('link bilgisi: küçük harfle de bulunur, yalnız ilk ad', info.ok && info.inviter === 'Ahmet' && info.role === 'd', JSON.stringify(info));
check('uydurma kod bulunamaz', (await get('/api/ref/info?code=YOKYOK-999')).status === 404);
const lnk = await fetch(B + '/d/' + r1.ref.code, { redirect: 'manual' });
check('davet linki yolcu uygulamasına yönlenir', lnk.status === 302 && lnk.headers.get('location') === '/?davet=' + r1.ref.code);

console.log('— Yolcu daveti');
const bad = await reg('Mehmet', 'YANLIS-KOD');
check('geçersiz kodla üyelik açılmaz', !bad.r.ok && bad.r.field === 'ref', JSON.stringify(bad.r));
const mehmet = await reg('Mehmet Öz', r1.ref.code.replace('-', '').toLowerCase());
check('davet koduyla üyelik', mehmet.r.ok && mehmet.r.ref && mehmet.r.ref.inviter === 'Ayşe', JSON.stringify(mehmet.r).slice(0, 200));
const m0 = (await get('/api/p/ref', mehmet.H)).ref;
check('yeni yolcu davetini görür, ikinci kod giremez', m0.mine && m0.mine.status === 'bekliyor' && !m0.canApply);
check('ikinci kod reddedilir', (await post('/api/p/ref/apply', { code: d1.ref.code }, mehmet.H)).status === 409);
check('kendi kodunu giremez', (await post('/api/p/ref/apply', { code: r1.ref.code }, ayse.H)).ok !== true);

const DX = await driver('Kemal Taş');
await cardRide(mehmet.H, DX, 1);
let wm = await get('/api/p/wallet', mehmet.H), wa = await get('/api/p/wallet', ayse.H);
check('1. kartlı yolculuk: yeni yolcuya 50 ₺ hediye', wm.wallet ? wm.wallet.bonus === 50 : wm.bonus === 50, JSON.stringify(wm).slice(0, 200));
check('1. kartlı yolculuk: davet edene 50 ₺', (wa.wallet ? wa.wallet.bonus : wa.bonus) === 50, JSON.stringify(wa).slice(0, 200));
// nakit yolculuk sayılmaz
const rc = await post('/api/ride', ride(T % 500000 + 50), mehmet.H);
await post('/api/ride/accept', { id: rc.id }, DX.H);
for (const s of ['arriving', 'arrived', 'riding']) await post('/api/ride/status', { id: rc.id, status: s }, DX.H);
const rcur = (await get('/api/ride?id=' + rc.id, mehmet.H)).ride;
await post('/api/ride/status', { id: rc.id, status: 'done', fare: rcur.est }, DX.H);
const cashPay = await post('/api/ride/pay', { id: rc.id, tip: 0, stars: 5, payment: 'nakit' }, mehmet.H);
check('nakit ödeme yapılır', cashPay.ok, JSON.stringify(cashPay));
wa = await get('/api/p/wallet', ayse.H);
check('nakit yolculuk sayılmaz', (wa.wallet ? wa.wallet.bonus : wa.bonus) === 50);
await cardRide(mehmet.H, DX, 2);
wm = await get('/api/p/wallet', mehmet.H); wa = await get('/api/p/wallet', ayse.H);
check('2. yolculukla toplam 100 + 100', (wm.wallet ? wm.wallet.bonus : wm.bonus) === 100 && (wa.wallet ? wa.wallet.bonus : wa.bonus) === 100, JSON.stringify([wm, wa]).slice(0, 300));
const a2 = (await get('/api/p/ref', ayse.H)).ref;
check('davet eden listede tamamlandı görür', a2.invited.length === 1 && a2.invited[0].status === 'tamam' && a2.invited[0].earned === 100 && a2.earned === 100, JSON.stringify(a2.invited));

console.log('— Sürücünün yolcu daveti (kendi yolculuğu sayılmaz)');
const zeynep = await reg('Zeynep Ak', d1.ref.code);
await cardRide(zeynep.H, D1, 4);
let s1 = (await get('/api/driver/me', D1.H)).summary;
check('davet eden sürücünün kendi yolculuğu sayılmaz', s1.refs === 0, JSON.stringify(s1));
await cardRide(zeynep.H, DX, 5);
s1 = (await get('/api/driver/me', D1.H)).summary;
check('başka sürücüyle yolculukta sürücüye 50 ₺ hakediş', s1.refs === 50, JSON.stringify(s1));

console.log('— Sürücü daveti');
const Y = new Date().getUTCFullYear();
const abody = { name: 'Ali Veli', email: 'davetbasvuru' + T + '@test.com', phone: '0534' + String(T).slice(-7), birth_year: Y - 35, city: 'İstanbul', license_year: Y - 10,
  driver_card: false, driver_card_number: 'IBB-123456', src: true, psycho: false, vehicle_status: 'yok', class: 'standart', experience: '3-10 yıl', kvkk: true, truth: true };
const ap = await post('/api/apply', { ...abody, ref: 'YOK-KOD' });
check('başvuruda geçersiz davet kodu söylenir', ap.status === 400 && ap.field === 'ref', JSON.stringify(ap));
check('yolcu kodu sürücü başvurusunda geçmez', (await post('/api/apply', { ...abody, ref: r1.ref.code })).field === 'ref');
const apOk = await post('/api/apply', { ...abody, ref: d1.ref.code.toLowerCase() });
check('sürücü koduyla başvuru alınır', apOk.ok, JSON.stringify(apOk));
const D3 = await driver('Hasan Er');
check('yolcu kodu sürücü davetinde geçmez', (await post('/api/driver/ref/apply', { code: r1.ref.code }, D3.H)).status === 400);
const ok3 = await post('/api/driver/ref/apply', { code: d1.ref.code }, D3.H);
check('yeni sürücü davet kodunu girer', ok3.ok && ok3.ref.mine && ok3.ref.mine.goal === 5, JSON.stringify(ok3).slice(0, 200));
const pax = [];
for (let i = 0; i < 5; i++) pax.push((await reg('Yolcu ' + i)).H);
await cardRide(pax[0], D3, 10); await cardRide(pax[0], D3, 11);
let st = (await get('/api/driver/ref', D3.H)).ref.mine;
check('aynı yolcuyla iki yolculuk tek sayılır', st.progress === 1, JSON.stringify(st));
for (let i = 1; i < 4; i++) await cardRide(pax[i], D3, 12 + i);
check('4 farklı yolcuda henüz ödül yok', (await get('/api/driver/me', D3.H)).summary.refs === 0);
await cardRide(pax[4], D3, 20);
const s3 = (await get('/api/driver/me', D3.H)).summary;
s1 = (await get('/api/driver/me', D1.H)).summary;
check('5. farklı yolcu: yeni sürücüye 100 ₺', s3.refs === 100, JSON.stringify(s3));
check('davet eden sürücüye 250 ₺ (toplam 300 ₺)', s1.refs === 300, JSON.stringify(s1));
const dl = (await get('/api/driver/ref', D1.H)).ref;
check('sürücü listesinde iki davet', dl.invited.length === 2 && dl.invited.some(x => x.kind === 'surucu' && x.status === 'tamam' && x.earned === 250), JSON.stringify(dl.invited));
check('ilk yolculuktan sonra kod girilemez', (await post('/api/driver/ref/apply', { code: d1.ref.code }, DX.H)).status === 409);

console.log('— Hakediş');
const per = (await get('/api/admin/payouts', A)).periods[0];
const g = await post('/api/admin/payouts/generate', { early: true, driver_id: D1.id, period_start: per.start }, A);
const p = g.ok && g.ids && g.ids[0] ? (await get('/api/admin/payout?id=' + g.ids[0], A)).payout : null;
check('davet ödülleri hakedişe girer', p && p.ref_bonus === 300, JSON.stringify(g).slice(0, 300) + ' ' + JSON.stringify(p).slice(0, 200));
if (p) {
  const pd = await get('/api/admin/payout?id=' + p.id, A);
  check('hakediş ayrıntısında davet satırları', pd.refLines && pd.refLines.length === 2, JSON.stringify(pd.refLines));
  await post('/api/admin/payout/cancel', { id: p.id }, A);
  const after = (await get('/api/driver/me', D1.H)).summary;
  check('hakediş iptalinde davet ödülü kaybolmaz', after.refs === 300, JSON.stringify(after));
}

console.log('— Yönetim ve eski kampanyalar');
const adm = await get('/api/admin/referrals', A);
check('yönetim davet listesini görür', adm.ok && adm.list.length >= 3 && adm.totals.drivers >= 350 && adm.totals.passengers >= 150, JSON.stringify(adm.totals));
const fresh = await reg('Yeni Üye');
check('ilk yolculuk indirimi kaldırıldı', (await get('/api/p/me', fresh.H)).promo == null);
check('yeni sürücüye komisyonsuz yolculuk hakkı yok', (await get('/api/driver/me', D3.H)).summary.freeLeft === 0);
process.exit(summary() ? 1 : 0);
