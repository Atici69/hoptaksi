// Yolcu bakiyesi (cüzdan) ve yükleme kampanyaları. Sunucu SIPAY_TEST=1 ve IYZICO_TEST=1 ile başlatılmalı (ödeme taklitleri).
import { B, get, post, check, summary, ride, admin } from './lib.mjs';
const T = Date.now();
const A = await admin();

let memberN = 0;
async function member(tag) {
  const r = await post('/api/p/register', { phone: '0555' + String(T + (++memberN)).slice(-7), email: 'cuzdan' + tag + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1' });
  return { 'x-passenger-token': r.token, id: r.passenger && r.passenger.id };
}
const H = P => ({ 'x-passenger-token': P['x-passenger-token'] });
const demail = 'cuzdansurucu' + T + '@test.com';
const d = await post('/api/admin/drivers', { name: 'Cüzdan Sürücü', email: demail, password: 'sifre1234' }, A);
await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 CZ ' + (T % 900 + 100), class: 'standart' }, A);
const D = { id: d.id, H: { 'x-driver-token': (await post('/api/driver/login', { email: demail, password: 'sifre1234' })).token } };
let rideN = 0;
async function doneRide(P) {
  const r = await post('/api/ride', ride(900 + (++rideN)), H(P));
  if (!r.id) console.log('   çağrı açılamadı:', JSON.stringify(r));
  await post('/api/ride/accept', { id: r.id }, D.H);
  for (const s of ['arriving', 'arrived', 'riding']) await post('/api/ride/status', { id: r.id, status: s }, D.H);
  const cur = (await get('/api/ride?id=' + r.id)).ride;
  await post('/api/ride/status', { id: r.id, status: 'done', fare: cur.est }, D.H);
  return { id: r.id, fare: cur.est };
}
async function sipayBack(invoice, r = 'ok') {
  const res = await fetch(B + '/api/pay/sipay/return?r=' + r, { method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'invoice_id=' + encodeURIComponent(invoice) });
  return res.headers.get('location') || '';
}
async function iyzBack(token) {
  const res = await fetch(B + '/api/pay/iyzico/callback', { method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'token=' + encodeURIComponent(token) });
  return res.headers.get('location') || '';
}
const lastRef = async () => (await get('/api/admin/wallet', A)).recent[0].pay_ref;
const wallet = async P => (await get('/api/p/wallet', H(P)));

await post('/api/admin/payment', { provider: 'sipay' }, A);
await post('/api/admin/wallet/config', { enabled: true, min_topup: 100, max_topup: 5000, max_balance: 10000, presets: [250, 500, 1000] }, A);
// 2026-12 davet kampanyasıyla örnek yükleme kampanyaları kapatıldı; yönetici yeniden açabilir (burada test için açılır)
const adminCamps = (await get('/api/admin/wallet', A)).campaigns || [];
check('örnek kampanyalar varsayılan olarak kapalı', adminCamps.filter(c => /yükle, \d+ ₺ hediye/.test(c.title)).every(c => !c.active), JSON.stringify(adminCamps.map(c => [c.title, c.active])));
for (const c of adminCamps) if (/yükle, \d+ ₺ hediye/.test(c.title)) await post('/api/admin/wallet/campaign', { id: c.id, active: true }, A);

console.log('— Kampanyalar');
const pub = await get('/api/wallet/campaigns');
check('örnek kampanyalar herkese açık listelenir', pub.ok && pub.enabled && pub.campaigns.length >= 3 && pub.campaigns.every(c => c.summary), JSON.stringify(pub).slice(0, 300));
check('oturumsuz kampanya eklenemez', (await post('/api/admin/wallet/campaign', { title: 'X', min_amount: 100, bonus: 10 })).status === 401);
check('kazandırmayan kampanya reddedilir', (await post('/api/admin/wallet/campaign', { title: 'Boş kampanya', min_amount: 100 }, A)).status === 400);
check('yüzde var sayı yoksa reddedilir', (await post('/api/admin/wallet/campaign', { title: 'Eksik', min_amount: 100, disc_pct: 10 }, A)).status === 400);
const big = await post('/api/admin/wallet/campaign', { title: '2000 ₺ yükle, %15 hediye + 10 yolculukta %20', min_amount: 2000, bonus_pct: 15, bonus_max: 250,
  disc_pct: 20, disc_rides: 10, disc_max: 60, disc_days: 45 }, A);
check('yüzdelik hediye + yolculuk indirimli kampanya eklenir', big.ok && /%15/.test(big.campaign.summary) && /10 yolculukta %20/.test(big.campaign.summary), JSON.stringify(big));
const once = await post('/api/admin/wallet/campaign', { title: 'İlk yüklemene özel', min_amount: 150, bonus: 30, once: true }, A);
check('yolcu başına bir kez kampanyası eklenir', once.ok);

console.log('— Bakiye yükleme (Sipay ödeme sayfası)');
const P1 = await member(1);
let w = await wallet(P1);
check('yeni üyenin bakiyesi 0', w.ok && w.wallet.total === 0 && w.cfg.min === 100 && w.cfg.presets.length === 3);
check('en az tutarın altı reddedilir', (await post('/api/p/wallet/topup', { amount: 50 }, H(P1))).status === 400);
check('en fazla tutarın üstü reddedilir', (await post('/api/p/wallet/topup', { amount: 6000 }, H(P1))).status === 400);
check('oturumsuz yükleme yapılamaz', (await post('/api/p/wallet/topup', { amount: 500 })).status === 401);
const ch = await post('/api/p/wallet/topup', { amount: 500, campaign_id: 'eski-kampanya' }, H(P1));
check('kampanya değiştiyse yeniden onay istenir', ch.status === 409 && ch.needConfirm && ch.grant && ch.grant.bonus === 50, JSON.stringify(ch));
const t1 = await post('/api/p/wallet/topup', { amount: 500, campaign_id: ch.grant.campaign_id }, H(P1));
check('500 ₺ yüklemede ödeme sayfası açılır, 50 ₺ hediye belirlenir', t1.ok && /sipay/.test(t1.url) && t1.grant.bonus === 50, JSON.stringify(t1));
check('ödeme onaylanmadan bakiye yazılmaz', (await wallet(P1)).wallet.total === 0);
const inv1 = await lastRef();
const loc1 = await sipayBack(inv1);
check('Sipay dönüşü bakiye ekranına yönlenir', /odeme=ok&bakiye=1/.test(loc1), loc1);
w = await wallet(P1);
check('bakiye: 500 yüklenen + 50 hediye', w.wallet.cash === 500 && w.wallet.bonus === 50 && w.wallet.total === 550, JSON.stringify(w.wallet));
check('hareketlerde yükleme ve hediye görünür', w.history.some(x => x.kind === 'yukleme' && x.cash === 500) && w.history.some(x => x.kind === 'hediye' && x.bonus === 50));
await sipayBack(inv1);
check('ikinci dönüş bakiyeyi iki kez yazmaz', (await wallet(P1)).wallet.total === 550);

console.log('— Reddedilen yükleme');
await post('/api/p/wallet/topup', { amount: 1313 }, H(P1));
const loc2 = await sipayBack(await lastRef());
check('reddedilen kart hata ile döner', /odeme=hata&bakiye=1/.test(loc2), loc2);
check('reddedilen yüklemede bakiye değişmez', (await wallet(P1)).wallet.total === 550);

console.log('— Bakiye yükleme (iyzico) ve yolculuk indirimi hakkı');
await post('/api/admin/payment', { provider: 'iyzico', iyzico_key: 'sandbox-ApiKeyTest1234', iyzico_secret: 'sandbox-SecretKeyTest5678' }, A);
const P2 = await member('kartkaydet');
const t2 = await post('/api/p/wallet/topup', { amount: 1000 }, H(P2));
check('1000 ₺: 100 ₺ hediye + 5 yolculukta %10', t2.ok && /iyzipay/.test(t2.url) && t2.grant.bonus === 100 && t2.grant.disc_rides === 5 && t2.grant.disc_pct === 10, JSON.stringify(t2));
const loc3 = await iyzBack(new URL(t2.url).searchParams.get('token'));
check('iyzico dönüşü bakiye ekranına yönlenir', /odeme=ok&bakiye=1/.test(loc3), loc3);
w = await wallet(P2);
check('bakiye 1100, 5 yolculuk indirim hakkı', w.wallet.total === 1100 && w.wallet.perks.length === 1 && w.wallet.perks[0].rides_left === 5, JSON.stringify(w.wallet));
check('iyzico ödemesinde kart kaydedildi', !!w.card && w.savedPay);
const t3 = await post('/api/p/wallet/topup', { amount: 200, saved: true }, H(P2));
check('kayıtlı kartla anında yüklenir (200 ₺ → ilk yüklemeye özel 30 ₺)', t3.ok && t3.paid && t3.grant.bonus === 30 && t3.wallet.total === 1330, JSON.stringify(t3));
await post('/api/admin/wallet/config', { max_topup: 1000, max_balance: 2000, presets: [250, 500, 1000] }, A);
check('bakiye sınırı aşılırsa reddedilir', (await post('/api/p/wallet/topup', { amount: 1000 }, H(P2))).status === 400);
await post('/api/admin/wallet/config', { max_topup: 5000, max_balance: 10000 }, A);

console.log('— Yolculuğu bakiyeyle ödeme');
const r1 = await doneRide(P2);
const promo = 0; // ilk yolculuk indirimi kaldırıldı (2026-12)
const perk = Math.min(50, Math.round(r1.fare * 0.1));
const disc1 = Math.max(promo, perk);
const p1 = await post('/api/ride/pay', { id: r1.id, tip: 10, stars: 5, payment: 'bakiye' }, H(P2));
check('bakiyeyle anında ödenir, büyük indirim uygulanır (birleşmez)', p1.ok && p1.paid && p1.discount === disc1 && p1.charged === r1.fare - disc1 + 10, JSON.stringify(p1));
check('önce hediye bakiye kullanılır', p1.used.bonus === Math.min(130, p1.charged) && p1.used.cash === Math.max(0, p1.charged - 130), JSON.stringify(p1.used));
const g1 = (await get('/api/ride?id=' + r1.id)).ride;
check('yolculuk bakiyeyle ödendi görünür', g1.paid === 1 && g1.payment === 'bakiye');
check('ilk yolculuk indirimi kullanıldıysa hak düşmez', (await wallet(P2)).wallet.perks[0].rides_left === (p1.discount_kind === 'perk' ? 4 : 5));
check('ikinci ödeme isteği bakiyeden düşmez', (await post('/api/ride/pay', { id: r1.id, tip: 10, stars: 5, payment: 'bakiye' }, H(P2))).already === true
  && (await wallet(P2)).wallet.total === r2(1330 - p1.charged));
const r2b = await doneRide(P2);
const p2 = await post('/api/ride/pay', { id: r2b.id, tip: 0, stars: 5, payment: 'bakiye' }, H(P2));
check('sonraki yolculukta kampanya indirimi (%10, en fazla 50 ₺)', p2.ok && p2.discount_kind === 'perk' && p2.discount === Math.min(50, Math.round(r2b.fare * 0.1)), JSON.stringify(p2));
const left = (await wallet(P2)).wallet.perks[0].rides_left;
check('indirim hakkı bir azalır', left === (p1.discount_kind === 'perk' ? 3 : 4), String(left));
const sum = await get('/api/admin/driver?id=' + D.id, A);
check('sürücü hesabında bakiyeyle ödenen kartla tahsil gibi sayılır', sum.summary.card >= r1.fare + 10 + r2b.fare, JSON.stringify(sum.summary));
const stats = await get('/api/driver/stats', D.H);
check('sürücü kazancında bakiyeyle ödenen uygulamadan tahsil sayılır', stats.week.card >= r1.fare + 10 + r2b.fare);
const po = await get('/api/driver/payouts', D.H);
check('açık dönem hakedişinde sürücü taksimetrenin tamamını alır (indirim HeroTaksi\'den)', po.current.card >= r1.fare + 10 + r2b.fare && po.current.discount >= p1.discount + p2.discount, JSON.stringify(po.current).slice(0, 300));

console.log('— Bakiye yetmezse');
const P3 = await member(3);
const r3 = await doneRide(P3);
const p3 = await post('/api/ride/pay', { id: r3.id, tip: 0, stars: 5, payment: 'bakiye' }, H(P3));
check('bakiye yetmezse 402 ve eksik tutar döner', p3.status === 402 && p3.wallet && p3.short > 0, JSON.stringify(p3));
check('yetmeyen bakiyede yolculuk ödenmemiş kalır', (await get('/api/ride?id=' + r3.id)).ride.paid === 0);
check('başkasının yolculuğu bakiyeyle ödenemez', (await post('/api/ride/pay', { id: r3.id, tip: 0, stars: 5, payment: 'bakiye' }, H(P2))).status === 403);
check('yolcu nakde geçebilir', (await post('/api/ride/pay', { id: r3.id, tip: 0, stars: 5, payment: 'nakit' }, H(P3))).ok);

console.log('— Kartla ödemede kampanya indirimi');
const r4 = await doneRide(P2);
const k4 = await post('/api/ride/pay', { id: r4.id, tip: 0, stars: 5, payment: 'kart' }, H(P2));
check('kartla ödemede de kampanya indirimi uygulanır', k4.ok && k4.discount_kind === 'perk' && k4.discount === Math.min(50, Math.round(r4.fare * 0.1)), JSON.stringify(k4));
const before = (await wallet(P2)).wallet.perks[0].rides_left;
await iyzBack(new URL(k4.url).searchParams.get('token'));
check('hak kart ödemesi onaylanınca düşer', (await wallet(P2)).wallet.perks[0].rides_left === before - 1);

console.log('— Tek seferlik kampanya');
const P4 = await member(4);
await post('/api/admin/payment', { provider: 'sipay' }, A);
const o1 = await post('/api/p/wallet/topup', { amount: 150 }, H(P4));
check('150 ₺: ilk yüklemeye özel 30 ₺', o1.grant && o1.grant.bonus === 30, JSON.stringify(o1));
await sipayBack(await lastRef());
const o2 = await post('/api/p/wallet/topup', { amount: 150 }, H(P4));
check('aynı yolcuya ikinci kez uygulanmaz', !o2.grant, JSON.stringify(o2));
check('kampanya listesinden de düşer', !(await wallet(P4)).campaigns.some(c => c.title === 'İlk yüklemene özel'));

console.log('— Yönetim');
const aw = await get('/api/admin/wallet', A);
check('yönetimde toplam yükümlülük ve kampanya kullanımları görünür', aw.ok && aw.totals.cash > 0 && aw.totals.bonus > 0 && aw.campaigns.some(c => c.uses > 0 && c.given > 0), JSON.stringify(aw.totals));
check('yönetimde son yüklemeler listelenir', aw.recent.some(x => x.status === 'failed') && aw.recent.some(x => x.status === 'success' && x.grant));
const pd = await get('/api/admin/passenger?id=' + P1.id, A);
check('yolcu ayrıntısında bakiye ve hareketler', pd.wallet && pd.wallet.total === 550 && pd.wallet.tx.length >= 2 && pd.wallet.topups.length >= 2);
check('gerekçesiz düzeltme reddedilir', (await post('/api/admin/passenger/wallet', { id: P1.id, bonus: 25 }, A)).status === 400);
const adj = await post('/api/admin/passenger/wallet', { id: P1.id, bonus: 25, note: 'Şikâyet telafisi' }, A);
check('yönetici hediye bakiye ekler', adj.ok && adj.wallet.bonus === 75);
check('bakiye eksiye düşürülemez', (await post('/api/admin/passenger/wallet', { id: P1.id, cash: -900, note: 'deneme' }, A)).status === 400);
check('hediye bakiye iade edilemez', (await post('/api/admin/passenger/wallet', { id: P1.id, bonus: -10, kind: 'iade', note: 'iade' }, A)).status === 400);
check('üyenin yüklenmiş bakiyesi varken silinemez', (await post('/api/admin/passenger/delete', { id: P1.id, confirm: true }, A)).status === 409);
const ref = await post('/api/admin/passenger/wallet', { id: P1.id, cash: -500, kind: 'iade', note: 'Yolcu istedi, IBAN\'a gönderildi' }, A);
check('yüklenen bakiye iade edildi olarak düşülür', ref.ok && ref.wallet.cash === 0);
check('iade sonrası üye silinebilir', (await post('/api/admin/passenger/delete', { id: P1.id, confirm: true }, A)).ok);
const cmp = aw.campaigns.find(c => c.title === 'İlk yüklemene özel');
check('kampanya kapatılabilir', (await post('/api/admin/wallet/campaign', { id: cmp.id, active: false }, A)).ok
  && !(await get('/api/wallet/campaigns')).campaigns.some(c => c.id === cmp.id));
check('kampanya silinir, yüklemelerin kaydı kalır', (await post('/api/admin/wallet/campaign/delete', { id: big.campaign.id }, A)).ok
  && !(await get('/api/admin/wallet', A)).campaigns.some(c => c.id === big.campaign.id));
check('geçersiz ayar reddedilir', (await post('/api/admin/wallet/config', { min_topup: 500, max_topup: 100 }, A)).status === 400);


console.log('— Eşzamanlı cüzdan ödemesi');
const P6 = await member(6);
await post('/api/admin/passenger/wallet', { id: P6.id, cash: 1000, note: 'Eşzamanlı ödeme regresyon testi' }, A);
const r6 = await doneRide(P6);
const before6 = (await wallet(P6)).wallet.total;
const [pay6a, pay6b] = await Promise.all([
  post('/api/ride/pay', { id: r6.id, tip: 0, stars: 5, payment: 'bakiye' }, H(P6)),
  post('/api/ride/pay', { id: r6.id, tip: 0, stars: 5, payment: 'bakiye' }, H(P6))
]);
const after6 = (await wallet(P6)).wallet.total;
const success6 = [pay6a, pay6b].filter(x => x.ok && x.paid);
const already6 = [pay6a, pay6b].filter(x => x.ok && x.already);
check('Aynı yolculuğa iki eşzamanlı cüzdan isteği yalnız bir kez tahsil eder',
  success6.length === 1 && already6.length === 1 && Math.abs((before6 - after6) - success6[0].charged) < 0.01,
  JSON.stringify({ pay6a, pay6b, before6, after6 }));

console.log('— Kapatma');
const P5 = await member(5);
await post('/api/admin/passenger/wallet', { id: P5.id, bonus: 2000, note: 'Test bakiyesi' }, A);
const r5 = await doneRide(P5);
await post('/api/admin/wallet/config', { enabled: false }, A);
check('kapalıyken yükleme yapılamaz', (await post('/api/p/wallet/topup', { amount: 500 }, H(P5))).status === 503);
check('kapalıyken kampanya listesi boş', (await get('/api/wallet/campaigns')).campaigns.length === 0);
const me5 = await get('/api/p/me', H(P5));
check('kapalıyken de yolcu bakiyesini görür (yükleme kapalı işaretli)', me5.wallet && me5.wallet.total === 2000 && me5.walletTopup === false, JSON.stringify(me5.wallet));
const pay5 = await post('/api/ride/pay', { id: r5.id, tip: 0, stars: 5, payment: 'bakiye' }, H(P5));
check('kapalıyken de yöneticinin yüklediği bakiyeyle ödenir', pay5.ok && pay5.paid, JSON.stringify(pay5));
await post('/api/admin/wallet/config', { enabled: true }, A);

function r2(v) { return Math.round(v * 100) / 100; }
process.exit(summary() ? 1 : 0);
