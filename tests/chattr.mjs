// Mesaj çevirisi: yolcu ve sürücü farklı dillerdeyse karşı tarafın mesajı alıcının diline çevrilmiş gelir,
// orijinal metin de saklanır; çeviri yapılamazsa orijinal gösterilir. (Sunucu TRANSLATE_TEST=1 ile: "[dil] metin")
import { get, post, check, summary, ride, admin } from './lib.mjs';
const T = Date.now();
const fake = (text, to) => '[' + to + '] ' + [...text].reverse().join('');   // sunucudaki çeviri taklidi
const A = await admin();
async function driver(n) {
  const email = 'ceviri' + n + T + '@test.com';
  const d = await post('/api/admin/drivers', { name: 'Çeviri Sürücü ' + n, email, password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 CV ' + (100 + n), class: 'standart' }, A);
  return { id: d.id, H: { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token } };
}
async function member(tag) {
  const r = await post('/api/p/register', { email: 'ceviri' + tag + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1', terms: true, noticeVersion: '2026-12-09-v1' });
  return { 'x-passenger-token': r.token };
}

console.log('— Arapça yolcu, Türk sürücü');
const P = await member('ar'), D = await driver(1);
const r = await post('/api/ride', ride(810), P);
await post('/api/ride/accept', { id: r.id }, D.H);
// sürücü uygulaması Türkçe açık, yolcu uygulaması Arapça
await get('/api/ride/msgs?as=d&lang=tr&id=' + r.id, D.H);
await get('/api/ride/msgs?as=p&lang=ar&id=' + r.id, P);
const a1 = await post('/api/ride/msg', { id: r.id, text: 'أنا عند الباب', as: 'p', lang: 'ar' }, P);
check('Arapça mesaj Arapça olarak kaydedilir', a1.ok && a1.msg.lang === 'ar' && a1.msg.body === 'أنا عند الباب', JSON.stringify(a1));
const d1 = await get('/api/ride/msgs?as=d&lang=tr&id=' + r.id, D.H);
const m1 = d1.msgs.find(m => m.id === a1.msg.id);
check('sürücü Türkçe çevirisini görür', m1 && m1.tr === fake('أنا عند الباب', 'tr') && m1.tr_lang === 'tr', JSON.stringify(m1));
check('orijinal metin de gelir', m1 && m1.body === 'أنا عند الباب');
const t1 = await post('/api/ride/msg', { id: r.id, text: 'Geliyorum, 2 dakika', as: 'd', lang: 'tr' }, D.H);
check('Türkçe mesaj Türkçe olarak kaydedilir', t1.ok && t1.msg.lang === 'tr');
const p1 = await get('/api/ride/msgs?as=p&lang=ar&id=' + r.id, P);
const pm = p1.msgs.find(m => m.id === t1.msg.id);
check('yolcu Arapça çevirisini görür', pm && pm.tr === fake('Geliyorum, 2 dakika', 'ar'), JSON.stringify(pm));
check('yolcu kendi mesajını çevrilmeden görür', !p1.msgs.find(m => m.id === a1.msg.id).tr);

console.log('— İngiliz yolcu, Türk sürücü · dil değişince');
const P2 = await member('en'), D2 = await driver(2);
const r2 = await post('/api/ride', ride(811), P2);
await post('/api/ride/accept', { id: r2.id }, D2.H);
await get('/api/ride/msgs?as=d&lang=tr&id=' + r2.id, D2.H);
const e1 = await post('/api/ride/msg', { id: r2.id, text: 'I am at the main entrance', as: 'p', lang: 'en' }, P2);
check('"I am …" engellenmez (Türkçe küfür listesi İngilizceye uygulanmaz)', e1.ok && e1.msg.lang === 'en', JSON.stringify(e1));
const dd = await get('/api/ride/msgs?as=d&lang=tr&id=' + r2.id, D2.H);
check('sürücü Türkçe görür', dd.msgs[0].tr === fake('I am at the main entrance', 'tr'));
const de = await get('/api/ride/msgs?as=d&lang=en&id=' + r2.id, D2.H);
check('sürücü uygulamayı İngilizceye alınca çeviri yok, orijinal', !de.msgs[0].tr && de.msgs[0].body === 'I am at the main entrance');
await get('/api/ride/msgs?as=d&lang=tr&id=' + r2.id, D2.H);

console.log('— Dil tespiti');
const g1 = await post('/api/ride/msg', { id: r2.id, text: 'Tamam geliyorum', as: 'p', lang: 'en' }, P2);
check('İngilizce uygulamada Türkçe yazılan mesaj Türkçe sayılır', g1.ok && g1.msg.lang === 'tr', JSON.stringify(g1));
const g2 = await post('/api/ride/msg', { id: r2.id, text: 'Where are you?', as: 'd', lang: 'tr' }, D2.H);
check('Türkçe uygulamada İngilizce yazılan mesaj İngilizce sayılır', g2.ok && g2.msg.lang === 'en', JSON.stringify(g2));
const pp = await get('/api/ride/msgs?as=p&lang=en&id=' + r2.id, P2);
check('aynı dildeki mesaj çevrilmez', !pp.msgs.find(m => m.id === g2.msg.id).tr);

console.log('— Çeviri yapılamazsa');
const f1 = await post('/api/ride/msg', { id: r2.id, text: 'Bu metin çevrilemez', as: 'd', lang: 'tr' }, D2.H);
const pf = await get('/api/ride/msgs?as=p&lang=en&id=' + r2.id, P2);
const fm = pf.msgs.find(m => m.id === f1.msg.id);
check('çeviri yoksa orijinal gelir', fm && !fm.tr && fm.body === 'Bu metin çevrilemez' && fm.lang === 'tr', JSON.stringify(fm));

console.log('— Denetim başka dillerde de çalışır');
const b1 = await post('/api/ride/msg', { id: r2.id, text: 'you are an idiot', as: 'p', lang: 'en' }, P2);
check('İngilizce hakaret engellenir', b1.status === 422 && b1.blocked === 'kufur', JSON.stringify(b1));
const b2 = await post('/api/ride/msg', { id: r2.id, text: 'I will cancel, not coming', as: 'p', lang: 'en' }, P2);
check('İngilizce iptal mesajı engellenir', b2.status === 422 && b2.blocked === 'iptal', JSON.stringify(b2));
const b3 = await post('/api/ride/msg', { id: r.id, text: 'سأقوم بإلغاء الرحلة', as: 'p', lang: 'ar' }, P);
check('Arapça iptal mesajı engellenir', b3.status === 422 && b3.blocked === 'iptal', JSON.stringify(b3));
check('geçersiz dil yok sayılır', (await get('/api/ride/msgs?as=p&lang=xx&id=' + r2.id, P2)).ok);

process.exit(summary() ? 1 : 0);
