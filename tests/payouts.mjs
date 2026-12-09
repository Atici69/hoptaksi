import fs from 'node:fs';
// Sürücü hakedişleri: dönem, komisyon + KDV, %1 stopaj, devir, onay, ödendi, iptal, CSV.
// Sunucu SIPAY_TEST=1 ile başlatılmalı (kart ödemesi Sipay taklidiyle onaylanır).
import { B, get, post, check, summary, ride, admin } from './lib.mjs';
const T = Date.now();
const A = await admin();
await post('/api/admin/payment', { provider: 'sipay' }, A);

let n = 0;
async function driver(free = 0) {
  const email = 'hakedis' + (++n) + T + '@test.com';
  const d = await post('/api/admin/drivers', { name: 'Hakediş Sürücü ' + n, email, password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 HK ' + (100 + n), class: 'standart' }, A);
  await post('/api/admin/driver/update', { id: d.id, fields: { free_rides: free, iban: 'TR330006100519786457841326', payout_name: 'Hakediş Sürücü ' + n, phone: '0532 100 00 ' + String(10 + n) } }, A);
  return { id: d.id, H: { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token } };
}
async function member(tag) {
  const r = await post('/api/p/register', { email: 'hk' + tag + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1' });
  return { 'x-passenger-token': r.token };
}
async function doneRide(D, i, payment, tip = 0) {
  const P = await member(i);
  const r = await post('/api/ride', ride(800 + i), P);
  await post('/api/ride/accept', { id: r.id }, D.H);
  for (const s of ['arriving', 'arrived', 'riding']) await post('/api/ride/status', { id: r.id, status: s }, D.H);
  const cur = (await get('/api/ride?id=' + r.id)).ride;
  await post('/api/ride/status', { id: r.id, status: 'done', fare: cur.est }, D.H);
  const k = await post('/api/ride/pay', { id: r.id, tip, stars: 5, payment }, P);
  if (payment === 'kart') {
    const inv = (await get('/api/admin/driver?id=' + D.id, A)).trips.find(t => t.id === r.id).pay_ref;
    await fetch(B + '/api/pay/sipay/return?r=ok', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'invoice_id=' + encodeURIComponent(inv) + '&status=1&order_id=VPX&hash_key=x' });
  }
  return { id: r.id, fare: cur.est, discount: k.discount || 0 };
}
const near = (a, b) => Math.abs(a - b) < 0.011;

console.log('— Yetki ve ayarlar');
check('oturumsuz hakediş listesi reddedilir', (await get('/api/admin/payouts')).status === 401);
check('oturumsuz sürücü hakedişi reddedilir', (await get('/api/driver/payouts')).status === 401);
const cfg0 = (await get('/api/admin/payouts/config', A)).config;
check('varsayılanlar: günlük, %1 stopaj, KDV dahil', cfg0.period === 'gunluk' && cfg0.stopaj_rate === 1 && cfg0.comm_kdv_mode === 'dahil', JSON.stringify(cfg0));

console.log('— Günlük ödeme planı (03:00–03:00, ertesi gün; cuma–pazar pazartesi)');
const H = 3600000, DY = 86400000;
const ist = ms => new Date(ms + 3 * H); // İstanbul saati (UTC+3)
const LD = await get('/api/admin/payouts', A);
check('15 günlük dilim listelenir, ilki açık', LD.periods.length === 15 && LD.periods[0].open && !LD.periods[1].open);
check('her dilim 24 saat ve 03:00\'te başlar', LD.periods.every(p => p.end - p.start === DY && ist(p.start).getUTCHours() === 3 && ist(p.start).getUTCMinutes() === 0));
check('içinde bulunulan dilim şu anı kapsar', LD.periods[0].start <= Date.now() && Date.now() < LD.periods[0].end);
const HOL = await get('/api/admin/payouts/holidays', A);
check('resmî tatiller: millî bayramlar ve Diyanet takvimindeki dinî bayramlar', HOL.ok && HOL.holidays.some(h => h.kind === 'sabit' && h.day.endsWith('-10-29'))
  && HOL.holidays.some(h => h.day === '2027-05-17' && h.kind === 'dini') && HOL.holidays.some(h => h.day === '2027-03-09'), JSON.stringify(HOL.holidays.slice(0, 3)));
const ymdI = ms => ist(ms).toISOString().slice(0, 10);
const bankDay = (ms, hol) => { const w = ist(ms).getUTCDay(); return w !== 0 && w !== 6 && !hol.has(ymdI(ms)); };
const expectDue = (p, hol) => { let d = p.start - 3 * H + DY; while (!bankDay(d, hol)) d += DY; return d; }; // dilimin ertesi günü → ilk iş günü
const DOW = ['pazar', 'pazartesi', 'salı', 'çarşamba', 'perşembe', 'cuma', 'cumartesi'];
const holSet = new Set(HOL.holidays.map(h => h.day));
let dueOk = true, dueInfo = '';
for (const p of LD.periods) {
  if (p.due !== expectDue(p, holSet) || ist(p.due).getUTCHours() !== 0) { dueOk = false; dueInfo += DOW[ist(p.start).getUTCDay()] + '→' + DOW[ist(p.due).getUTCDay()] + ' '; }
}
check('ödeme günü: ertesi gün; cuma–cumartesi–pazar pazartesi; tatilse ilk iş günü', dueOk, dueInfo);

console.log('— Resmî tatil ödeme gününü kaydırır');
const cur0 = LD.periods[0];
const hDay = ymdI(cur0.due);
check('geçersiz tarih reddedilir', (await post('/api/admin/payouts/holidays/add', { day: '2026-02-30', name: 'x' }, A)).status === 400);
check('millî bayram değiştirilemez', (await post('/api/admin/payouts/holidays/add', { day: '2027-10-29', name: 'x' }, A)).status === 400);
check('tatil eklenir', (await post('/api/admin/payouts/holidays/add', { day: hDay, name: 'Test Tatili' }, A)).ok);
const LH = await get('/api/admin/payouts', A);
const shifted = LH.periods.find(p => p.start === cur0.start);
check('ödeme tatilden sonraki ilk iş gününe kayar', shifted.due > cur0.due && bankDay(shifted.due, new Set([...holSet, hDay])) && shifted.due === expectDue(cur0, new Set([...holSet, hDay])),
  ymdI(cur0.due) + ' → ' + ymdI(shifted.due));
check('kayma nedeni görünür', shifted.due_note === 'Test Tatili', shifted.due_note);
check('tatil silinir, ödeme günü geri gelir', (await post('/api/admin/payouts/holidays/delete', { day: hDay }, A)).ok
  && (await get('/api/admin/payouts', A)).periods.find(p => p.start === cur0.start).due === cur0.due);
check('dilim etiketi saatli', / 03:00 – .* 03:00$/.test(LD.periods[1].label), LD.periods[1].label);
check('bitmemiş günlük dilim erken seçeneği olmadan kesilmez', (await post('/api/admin/payouts/generate', { period_start: LD.periods[0].start }, A)).status === 400);

// Aşağıdaki hesap testleri haftalık dönemle yazıldı
await post('/api/admin/payouts/config', { period: 'haftalik', pay_weekday: 2 }, A);
await post('/api/admin/payouts/config', { min_payout: 100, stopaj_rate: 1, fare_kdv: 20, comm_kdv: 20, comm_kdv_mode: 'dahil' }, A);
const L0 = await get('/api/admin/payouts', A);
check('12 dönem listelenir, ilki açık', L0.periods.length === 12 && L0.periods[0].open && !L0.periods[1].open);
const p0 = L0.periods[0];
check('haftalık dönem pazartesi başlar, 7 gün, ödeme çarşamba (tatilse ilk iş günü)',
  p0.end - p0.start === 7 * 86400000 && new Date(p0.start + 3 * 3600000).getUTCDay() === 1 && p0.due === (() => { let d = p0.end + 2 * DY; while (!bankDay(d, holSet)) d += DY; return d; })());
check('bitmemiş dönem erken seçeneği olmadan kesilmez', (await post('/api/admin/payouts/generate', { period_start: p0.start }, A)).status === 400);

console.log('— Hakediş hesabı (basit usul, KDV dahil)');
const D = await driver(1); // ilk yolculuk komisyonsuz
const k1 = await doneRide(D, 1, 'kart', 20);   // komisyonsuz, kart, %20 ilk yolculuk indirimi
const c2 = await doneRide(D, 2, 'nakit');        // komisyonlu, nakit
const k3 = await doneRide(D, 3, 'kart');         // komisyonlu, kart
const pre = await get('/api/driver/payouts', D.H);
check('sürücü açık dönemde biriken tutarı görür', pre.ok && pre.current.trips === 3 && pre.payouts.length === 0, JSON.stringify(pre.current));
const g = await post('/api/admin/payouts/generate', { period_start: p0.start, driver_id: D.id, early: true }, A);
check('dönem bitmeden (erken) taslak kesilir', g.ok && g.created === 1, JSON.stringify(g));
const id = g.ids[0];
let P = (await get('/api/admin/payout?id=' + id, A)).payout;
const card = k1.fare + 20 + k3.fare, comm = Math.round((c2.fare + k3.fare) * 0.08);
check('yolculuk sayıları', P.trips === 3 && P.card_trips === 2 && P.cash_trips === 1 && P.free_trips === 1, JSON.stringify(P));
check('kartla tahsil = ücret + bahşiş (indirimi HeroTaksi karşılar)', near(P.card, card) && near(P.discount, k1.discount + k3.discount) && near(P.cash, c2.fare), P.card + ' ' + card);
check('komisyon yalnız komisyonlu yolculukların ücretinden %8', P.commission === comm, P.commission + ' ' + comm);
check('komisyon KDV dahil: KDV = komisyon − komisyon/1,20', near(P.comm_kdv, Math.round((comm - comm / 1.2) * 100) / 100));
check('basit usulde stopaj matrahı kartla tahsil edilen brüt tutar, %1', near(P.stopaj_base, card) && near(P.stopaj, Math.round(card) / 100), P.stopaj_base + ' / ' + P.stopaj);
const net = Math.round((card - comm - P.stopaj) * 100) / 100;
check('net = kart − komisyon − stopaj', near(P.net, net), P.net + ' ' + net);
check('ödeme tarihi ve no', P.due_date === p0.due && /^HK-\d{4}-\d{6}$/.test(P.no) && P.pay_to_account === 'TR330006100519786457841326');
const det = await get('/api/admin/payout?id=' + id, A);
check('detayda 3 yolculuk satırı', det.lines.length === 3 && det.lines.filter(l => l.free).length === 1);
check('aynı sürücüye ikinci taslak açılmaz', (await post('/api/admin/payouts/generate', { period_start: p0.start, driver_id: D.id, early: true }, A)).skipped.length === 1);

console.log('— Vergi durumu ve düzeltme');
check('geçersiz vergi no reddedilir', (await post('/api/admin/driver/update', { id: D.id, fields: { tax_no: '123' } }, A)).status === 400);
check('gerçek usul + VKN kaydedilir', (await post('/api/admin/driver/update', { id: D.id, fields: { tax_type: 'gercek', tax_no: '1234567890', tax_office: 'Şişli', tax_title: 'Hakediş Sürücü 1' } }, A)).ok);
P = (await post('/api/admin/payout/recalc', { id }, A)).payout;
check('gerçek usulde matrah KDV hariç (kart / 1,20)', near(P.stopaj_base, Math.round(card / 1.2 * 100) / 100) && P.tax_no === '1234567890', P.stopaj_base);
check('gerekçesiz düzeltme reddedilir', (await post('/api/admin/payout/adjust', { id, amount: 50 }, A)).status === 400);
P = (await post('/api/admin/payout/adjust', { id, amount: 50, note: 'Havalimanı otopark ücreti' }, A)).payout;
check('düzeltme nete eklenir', near(P.net, Math.round((card - comm - P.stopaj + 50) * 100) / 100) && P.adjust_note === 'Havalimanı otopark ücreti');

console.log('— Onay ve ödeme');
const bal0 = (await get('/api/admin/driver?id=' + D.id, A)).summary.balance;
const ap = await post('/api/admin/payout/approve', { ids: [id] }, A);
check('onaylanır', ap.ok && ap.approved[0].status === 'onaylandi', JSON.stringify(ap));
check('sürücüye onay e-postası gider (tutar ve ödeme tarihi)', ap.approved[0].mailed === true, JSON.stringify(ap.approved[0]));
const OB = process.env.OUTBOX;
const outbox = () => OB ? (fs.readFileSync(OB, 'utf8').trim().split('\n').map(l => JSON.parse(l))) : null;
check('onaydan sonra düzeltme yapılamaz', (await post('/api/admin/payout/adjust', { id, amount: 1, note: 'deneme' }, A)).status === 409);
const bal1 = (await get('/api/admin/driver?id=' + D.id, A)).summary.balance;
check('onayda stopaj düşülür, düzeltme eklenir', near(bal1, bal0 - P.stopaj + 50), bal0 + ' → ' + bal1);
const bank = await get('/api/admin/payouts/bank.csv', A);
check('banka listesinde IBAN ve tutar', bank.ok && bank.csv.includes('TR33 0006 1005 1978 6457 8413 26') && bank.csv.includes(P.no));
check('hakedişe bağlı hesap kaydı elle silinemez', (await post('/api/admin/settlement/delete', { id: (await get('/api/admin/driver?id=' + D.id, A)).settlements[0].id }, A)).status === 409);
const pd = await post('/api/admin/payout/paid', { id, method: 'iban', ref: 'DEKONT-77' }, A);
check('ödendi işaretlenir', pd.ok);
check('sürücüye ödeme e-postası gider', pd.mailed === true, JSON.stringify(pd));
if (OB) {
  const mails = outbox().filter(m => m.type === 'mail' && m.to && m.to[0] && m.to[0].startsWith('hakedis1'));
  check('e-postalarda net tutar, ödeme tarihi ve dekont no', mails.some(m => /onaylandı/.test(m.subject) && m.text.includes('Ödeme tarihi'))
    && mails.some(m => /gönderildi/.test(m.subject) && m.text.includes('DEKONT-77')), JSON.stringify(mails.map(m => m.subject)));
  const sms = outbox().filter(m => m.type === 'sms' && m.phone === '05321000011');
  if (sms.length) check('SMS açıkken sürücüye Türkçe karaktersiz SMS gider (onay + ödeme)', sms.length === 2 && sms.every(m => /^[\x20-\x7e]+$/.test(m.text)) && sms[1].text.includes('DEKONT-77'), JSON.stringify(sms));
}
const after = await get('/api/admin/driver?id=' + D.id, A);
check('ödeme hesaba "sürücüye ödendi" olarak işlenir', after.settlements.some(s => s.dir === 'out' && near(s.amount, P.net) && s.payout_id === id));
check('ödemeden sonra sürücünün hesabı kapanır (bakiye 0)', near(after.summary.balance, 0), JSON.stringify(after.summary));
check('düzeltme hesaba ayrı kayıt olarak işlenir', after.settlements.some(s => s.dir === 'adj' && near(s.amount, 50)));
check('ödenen hakediş iptal edilemez', (await post('/api/admin/payout/cancel', { id }, A)).status === 409);
const mine = await get('/api/driver/payouts', D.H);
const m0 = mine.payouts[0];
check('sürücü ödenen hakedişini, tarihini ve dekontunu görür', m0 && m0.status === 'odendi' && m0.pay_ref === 'DEKONT-77' && m0.paid_at > 0 && m0.pay_to_account === '•••• 1326');
check('kesilmiş yolculuklar açık dönemde görünmez', mine.current.trips === 0);
const tax = await get('/api/admin/payouts/tax.csv?month=' + new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 7), A);
check('stopaj dökümünde VKN ve tutar', tax.ok && tax.csv.includes('1234567890') && tax.csv.includes(P.no) && tax.stopaj >= P.stopaj, JSON.stringify({ s: tax.stopaj, n: tax.count }));

console.log('— Devir (en düşük tutarın altı / sürücü borçlu)');
const E = await driver(0);
await post('/api/admin/driver/update', { id: E.id, fields: { tax_type: 'muaf' } }, A);
await doneRide(E, 20, 'nakit');
const g2 = await post('/api/admin/payouts/generate', { period_start: p0.start, driver_id: E.id, early: true }, A);
const e1 = g2.ids[0];
let Q = (await get('/api/admin/payout?id=' + e1, A)).payout;
check('yalnız nakit: net eksi (sürücü komisyon borçlu), muafta stopaj yok', Q.net < 0 && Q.stopaj === 0, JSON.stringify({ net: Q.net, s: Q.stopaj }));
check('eksi hakediş onayda devreder', (await post('/api/admin/payout/approve', { id: e1 }, A)).approved[0].status === 'devredildi');
await doneRide(E, 21, 'kart');
await doneRide(E, 22, 'kart');
const g3 = await post('/api/admin/payouts/generate', { period_start: p0.start, driver_id: E.id, early: true }, A);
const e2 = g3.ids[0];
const Q2 = (await get('/api/admin/payout?id=' + e2, A));
check('sonraki hakediş önceki borcu devralır', near(Q2.payout.carry_in, Q.net) && Q2.carried.length === 1 && Q2.carried[0].id === e1, JSON.stringify(Q2.payout.carry_in));
check('devreden hakediş tahsil edilemez (zaten devretti)', (await post('/api/admin/payout/collected', { id: e1 }, A)).status === 409);
check('devralınan hakediş, devralan iptal edilmeden iptal edilemez', (await post('/api/admin/payout/cancel', { id: e1 }, A)).status === 409);
check('taslak iptal edilir', (await post('/api/admin/payout/cancel', { id: e2, reason: 'test' }, A)).ok);
const freed = await get('/api/driver/payouts', E.H);
check('iptalde yolculuklar ve devir serbest kalır', freed.current.trips === 2 && near(freed.current.carry_in, Q.net), JSON.stringify({ t: freed.current.trips, c: freed.current.carry_in }));
check('borçlu devir tahsil edildi işaretlenir', (await post('/api/admin/payout/collected', { id: e1, method: 'nakit' }, A)).ok);
const fresh = await get('/api/driver/payouts', E.H);
check('tahsil edilen borç artık devretmez', fresh.current.carry_in === 0);
const eb = (await get('/api/admin/driver?id=' + E.id, A)).summary;
check('hesap bakiyesi = yeni kart yolculukları − komisyonları', eb.balance > 0, JSON.stringify(eb));

console.log('— Liste');
const L = await get('/api/admin/payouts', A);
check('liste ve özet', L.payouts.some(p => p.id === id) && L.payouts.every(p => p.status !== 'iptal') && typeof L.kpi.toPay === 'number');
check('iptaller "hepsi" filtresinde görünür', (await get('/api/admin/payouts?status=hepsi', A)).payouts.some(p => p.id === e2));

process.exit(summary() ? 1 : 0);
