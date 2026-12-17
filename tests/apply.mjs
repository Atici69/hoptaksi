// Sürücü başvurusu ("Sürücü ol"), sürücü fotoğrafı ve yalnızca e-posta + şifreyle yolcu üyeliği
import { get, post, check, summary, admin, ride, JPEG, B } from './lib.mjs';
import { readFileSync } from 'node:fs';
const driverGateHtml = readFileSync(new URL('../sofor.html', import.meta.url), 'utf8');
const driverApplyHtml = readFileSync(new URL('../surucu-basvuru.html', import.meta.url), 'utf8');
const cloudflareWorkflow = readFileSync(new URL('../.github/workflows/cloudflare.yml', import.meta.url), 'utf8');
check('sürücü giriş ekranında başvuru bağlantısı var', driverGateHtml.includes('/surucu-basvuru.html') && driverGateHtml.includes('Sürücü Ol'));
check('başvuru ekranı mevcut başvuru API akışını kullanır', driverApplyHtml.includes('/apply') && driverApplyHtml.includes('/apply/doc') && driverApplyHtml.includes('/apply/submit'));
check('başvuru ekranı Cloudflare uygulama varlıklarına dağıtılır', /cp index\.html[^\n]*surucu-basvuru\.html[^\n]*_cf\/app\//.test(cloudflareWorkflow));
check('başvuru ekranı fotoğraf, ehliyet, şoför kartı ve araç belgelerini destekler', ['fotograf','ehliyet','sofor_karti','ruhsat','ibb_taksi_ruhsati'].every(k => driverApplyHtml.includes("'" + k + "'")));


const A = await admin();
const T = Date.now();
const nowYear = new Date().getFullYear();

console.log('— Yolcu üyeliği: yalnızca e-posta + şifre');
const pe = 'sade' + T + '@test.com';
const reg = await post('/api/p/register', { email: pe, password: 'sade12345', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1', terms: true, noticeVersion: '2026-12-09-v1' });
check('ad ve telefon olmadan üye olunur', reg.ok && reg.token && reg.passenger.name === '' && reg.passenger.phone === '', JSON.stringify(reg));
check('yanlış telefon yazılırsa uyarır', (await post('/api/p/register', { email: 'x' + pe, phone: '123', password: 'sade12345', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1', terms: true, noticeVersion: '2026-12-09-v1' })).status === 400);
const P = { 'x-passenger-token': reg.token };
const rd = await post('/api/ride', { ...ride(950) }, P);
check('ad ve telefonu olmayan üye taksi çağırır', rd.ok, JSON.stringify(rd));
check('aynı üyelikten ikinci açık çağrı açılamaz', (await post('/api/ride', { ...ride(951) }, P)).status === 429);
check('profil ad ve telefon olmadan kaydedilir', (await post('/api/p/profile', { name: '', phone: '' }, P)).ok);

console.log('— Sürücü fotoğrafı');
const em = 'fotolu' + T + '@test.com';
const d = await post('/api/admin/drivers', { name: 'Fotolu Sürücü', email: em, phone: '05321110000', password: 'sifre1234' }, A);
await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 FT ' + String(T).slice(-3), brand: 'Fiat', model: 'Egea', class: 'standart' }, A);
check('fotoğraf yöneticisiz yüklenemez', (await post('/api/admin/driver/photo', { id: d.id, data: JPEG })).status === 401);
check('çok büyük fotoğraf reddedilir', (await post('/api/admin/driver/photo', { id: d.id, data: 'A'.repeat(300000) }, A)).status === 400);
check('yönetici fotoğrafı yükler', (await post('/api/admin/driver/photo', { id: d.id, data: 'data:image/jpeg;base64,' + JPEG }, A)).ok);
const det = await get('/api/admin/driver?id=' + d.id, A);
check('yönetici panelinde fotoğraf görünür, şifre dönmez', det.driver.photo.startsWith('data:image/jpeg;base64,') && !('pw' in det.driver));
const L = await post('/api/driver/login', { email: em, password: 'sifre1234' });
const H = { 'x-driver-token': L.token };
check('sürücü kendi fotoğrafını görür', (await get('/api/driver/me', H)).driver.photo.length > 100);
await post('/api/driver/location', { lat: 41.037, lon: 28.985 }, H);
const before = await get('/api/ride?id=' + rd.id);
check('eşleşmeden önce sürücü bilgisi yok', !before.ride.driver);
check('eşleşmeden önce fotoğraf açılmaz', (await fetch(B + '/api/ride/photo?id=' + rd.id)).status === 404);
const acc = await post('/api/ride/accept', { id: rd.id }, H);
check('sürücü çağrıyı kabul eder', acc.ok, JSON.stringify(acc));
const after = (await get('/api/ride?id=' + rd.id)).ride;
check('yolcu sürücünün adını, plakasını ve fotoğraf adresini alır',
  after.driver && after.driver.name === 'Fotolu Sürücü' && /^34 FT/.test(after.driver.plate) && after.driver.photo.startsWith('/api/ride/photo?id='), JSON.stringify(after.driver));
const img = await fetch(B + after.driver.photo);
const buf = new Uint8Array(await img.arrayBuffer());
check('fotoğraf JPEG olarak gelir', img.status === 200 && img.headers.get('content-type') === 'image/jpeg' && buf[0] === 0xff && buf[1] === 0xd8);
check('adı olmayan yolcu sürücüye "Yolcu" olarak görünür', (await get('/api/admin/driver?id=' + d.id, A)).trips[0].client === 'Yolcu');
await post('/api/ride/cancel', { id: rd.id });

console.log('— Sürücü başvurusu');
const ae = 'aday' + T + '@test.com', aphone = '0533' + String(T).slice(-7);
const base = {
  name: 'Mehmet Aday', phone: aphone, email: ae, birth_year: nowYear - 35, city: 'İstanbul', license_year: nowYear - 10,
  driver_card: false, driver_card_number: 'IBB-123456', src: true, psycho: false, vehicle_status: 'kendi', plate: '34 tk 4321', class: 'standart',
  brand: 'Fiat', model: 'Egea', year: 2021, experience: '3-10 yıl', message: 'Hafta içi gündüz', kvkk: true, truth: true
};
check('şoför kartı numarası alternatif olarak kabul edilir', (await post('/api/apply', { ...base, email: 'kartno' + ae })).ok);
check('kart numarası çok kısa ise reddedilir', (await post('/api/apply', { ...base, driver_card_number: '1', email: 'kisa' + ae })).status === 400);
check('2 yıldan yeni ehliyetle başvurulamaz', (await post('/api/apply', { ...base, license_year: nowYear })).status === 400);
check('yaş sınırı (22–66) uygulanır', (await post('/api/apply', { ...base, birth_year: nowYear - 20 })).status === 400);
check('aracı olan plaka yazmalı', (await post('/api/apply', { ...base, plate: 'abc' })).status === 400);
check('aydınlatma metni onayı gerekir', (await post('/api/apply', { ...base, kvkk: false })).status === 400);
const ap = await post('/api/apply', base);
check('başvuru açılır, yükleme anahtarı döner', ap.ok && ap.key && ap.required.includes('ruhsat') && ap.required.includes('fotograf'), JSON.stringify(ap));
check('yanlış anahtarla belge yüklenemez', (await post('/api/apply/doc', { id: ap.id, key: 'x', kind: 'ehliyet', mime: 'image/jpeg', data: JPEG })).status === 403);
check('profil fotoğrafı PDF olamaz', (await post('/api/apply/doc', { id: ap.id, key: ap.key, kind: 'fotograf', mime: 'application/pdf', data: JPEG })).status === 400);
const up = k => post('/api/apply/doc', { id: ap.id, key: ap.key, kind: k, name: k + '.jpg', mime: 'image/jpeg', data: JPEG });
for (const k of ['fotograf', 'ehliyet']) await up(k);
const miss = await post('/api/apply/submit', { id: ap.id, key: ap.key });
check('adli sicil, SRC ve psikoteknik olmadan da başvuru ilerler; araç evrakları eksikse engellenir', !miss.ok && miss.missing.includes('ruhsat') && miss.missing.includes('ibb_taksi_ruhsati') && !miss.missing.includes('adli_sicil'), JSON.stringify(miss));
check('taslak başvuru yöneticiye görünmez', !(await get('/api/admin/applications', A)).applications.some(a => a.id === ap.id));
await up('ruhsat'); await up('ibb_taksi_ruhsati'); await up('sigorta');
check('başvuru tamamlanır', (await post('/api/apply/submit', { id: ap.id, key: ap.key })).ok);
check('tamamlanan başvuruya belge eklenemez', (await up('src')).status === 403);
check('aynı kişi ikinci başvuru açamaz', (await post('/api/apply', base)).status === 409);
check('başvurular yöneticisiz okunamaz', (await get('/api/admin/applications')).status === 401);
const list = await get('/api/admin/applications', A);
const row = list.applications.find(a => a.id === ap.id);
check('başvuru yönetici listesine düşer', row && row.status === 'yeni' && row.docs === 5 && row.plate === '34 TK 4321', JSON.stringify(row));
check('panelde bekleyen başvuru sayısı görünür', (await get('/api/admin/stats', A)).applications.open >= 1);
const ad = await get('/api/admin/application?id=' + ap.id, A);
check('başvuru ayrıntısı: bilgiler, belgeler, fotoğraf (anahtar dönmez)',
  ad.application.name === 'Mehmet Aday' && ad.application.driver_card_number === 'IBB-123456' && ad.documents.length === 5 && ad.photo.startsWith('data:image/jpeg') && !('akey' in ad.application));
const doc = await get('/api/admin/application/doc?id=' + ad.documents[0].id, A);
check('belge açılır', doc.ok && doc.document.data === JPEG);
check('başvuru "inceleniyor" yapılır', (await post('/api/admin/application/update', { id: ap.id, status: 'inceleniyor', note: 'Adli sicil kontrol' }, A)).ok);
const appr = await post('/api/admin/application/approve', { id: ap.id, password: 'aday12345' }, A);
check('onaylanınca sürücü hesabı açılır', appr.ok && appr.driver_id, JSON.stringify(appr));
check('ikinci kez onaylanamaz', (await post('/api/admin/application/approve', { id: ap.id }, A)).status === 409);
const nd = await get('/api/admin/driver?id=' + appr.driver_id, A);
check('sürücüye fotoğraf, araç ve belgeler aktarılır',
  nd.driver.photo.startsWith('data:image/jpeg') && nd.vehicles.length === 1 && nd.vehicles[0].plate === '34 TK 4321' && nd.documents.length === 5
  && nd.documents.filter(x => x.kind === 'ruhsat')[0].vehicle_id === nd.vehicles[0].id && nd.documents.filter(x => x.kind === 'ibb_taksi_ruhsati')[0].vehicle_id === nd.vehicles[0].id, JSON.stringify({ v: nd.vehicles, d: nd.documents.map(x => x.kind) }));
check('onaylanan sürücü başvurudaki e-posta ve şifreyle giriş yapar', (await post('/api/driver/login', { email: ae, password: 'aday12345' })).ok);
check('aynı e-postayla yeniden başvurulamaz (hesap var)', (await post('/api/apply', { ...base, phone: '05339990000' })).status === 409);

const ap2 = await post('/api/apply', { ...base, email: 'yok' + ae, phone: '0534' + String(T).slice(-7), vehicle_status: 'yok', plate: '' });
check('aracı olmayan için ruhsat gerekmez', ap2.ok && !ap2.required.includes('ruhsat'), JSON.stringify(ap2));
for (const k of ['fotograf', 'ehliyet']) await post('/api/apply/doc', { id: ap2.id, key: ap2.key, kind: k, mime: 'image/jpeg', data: JPEG });
check('aracı olmayan başvuru adli sicil, SRC ve psikoteknik olmadan tamamlanır', (await post('/api/apply/submit', { id: ap2.id, key: ap2.key })).ok);

const ap3 = await post('/api/apply', { ...base, email: 'kartdosya' + ae, phone: '0535' + String(T).slice(-7), vehicle_status: 'yok', plate: '', driver_card: false, driver_card_number: '' });
await post('/api/apply/doc', { id: ap3.id, key: ap3.key, kind: 'fotograf', mime: 'image/jpeg', data: JPEG });
await post('/api/apply/doc', { id: ap3.id, key: ap3.key, kind: 'ehliyet', mime: 'image/jpeg', data: JPEG });
const noCard = await post('/api/apply/submit', { id: ap3.id, key: ap3.key });
check('şoför kartı ne numara ne belge olarak verilirse başvuru tamamlanmaz', !noCard.ok && noCard.missing.includes('sofor_karti'));
await post('/api/apply/doc', { id: ap3.id, key: ap3.key, kind: 'sofor_karti', mime: 'image/jpeg', data: JPEG });
check('şoför kartı yalnız belge yüklenerek de başvuru tamamlanır', (await post('/api/apply/submit', { id: ap3.id, key: ap3.key })).ok);
check('başvuru reddedilir', (await post('/api/admin/application/update', { id: ap2.id, status: 'reddedildi', note: 'Şoför kartı okunmuyor' }, A)).ok);
check('reddedilen başvuruda not saklanır', (await get('/api/admin/application?id=' + ap2.id, A)).application.admin_note === 'Şoför kartı okunmuyor');

console.log('— Sürücü: araç başvurusu, e-posta, telefon güncelleme');
const pem = 'profil' + T + '@test.com';
const pd = await post('/api/admin/drivers', { name: 'Profil Sürücü', email: pem, phone: '05321230000', password: 'sifre1234' }, A);
const pl = await post('/api/driver/login', { email: pem, password: 'sifre1234' });
const PH = { 'x-driver-token': pl.token };
check('girişsiz güncellenemez', (await post('/api/driver/profile', { plate: '34 A 1' })).status === 401);
check('kötü plaka reddedilir', (await post('/api/driver/profile', { plate: 'XYZ' }, PH)).status === 400);
const np = '34 PR ' + String(T).slice(-4);
check('geçerli plaka profil alanından belgesiz değiştirilemez', (await post('/api/driver/profile', { plate: np }, PH)).status === 409);
const u1 = await post('/api/driver/vehicles', {
  plate: np, brand: 'Toyota', model: 'Corolla', class: 'standart',
  documents: [{ kind: 'ruhsat', name: 'ruhsat.jpg', mime: 'image/jpeg', data: JPEG }]
}, PH);
check('ruhsatlı araç başvurusu incelemeye alınır', u1.ok && u1.approval_status === 'pending', JSON.stringify(u1));
check('onay bekleyen araç aktif araç olarak kullanılamaz', !(await get('/api/driver/me', PH)).vehicle);
const vehicleApproval = await post('/api/admin/vehicle/review', { vehicle_id: u1.id, status: 'approved' }, A);
check('yönetici araç başvurusunu onaylar', vehicleApproval.ok && vehicleApproval.approval_status === 'approved');
check('onaylanan plaka sürücü bilgisinde görünür', (await get('/api/driver/me', PH)).vehicle.plate === np);
const phoneUpdate = await post('/api/driver/profile', { email: pem, phone: '0532 999 88 77' }, PH);
check('araçtan bağımsız telefon güncellenir', phoneUpdate.ok && phoneUpdate.phone === '05329998877', JSON.stringify(phoneUpdate));
const sharedDriver = await post('/api/admin/drivers', { name:'İkinci Plaka Sürücüsü', email:'ikinci'+pem, phone:'05321112222', password:'sifre1234' }, A);
const sharedVehicle = await post('/api/admin/vehicle', { driver_id:sharedDriver.id, plate:np, brand:'Toyota', model:'Corolla', class:'standart' }, A);
check('aynı plakaya ikinci sürücü yönetim tarafından atanabilir', sharedVehicle.ok, JSON.stringify(sharedVehicle));
const thirdDriver = await post('/api/admin/drivers', { name:'Üçüncü Plaka Sürücüsü', email:'ucuncu'+pem, phone:'05321113333', password:'sifre1234' }, A);
const thirdVehicle = await post('/api/admin/vehicle', { driver_id:thirdDriver.id, plate:np, class:'standart' }, A);
check('aynı plakaya üçüncü sürücü atanamaz', thirdVehicle.status === 409);
check('şifresiz e-posta değiştirilemez', (await post('/api/driver/profile', { email: 'yeni' + pem }, PH)).status === 400);
check('başka sürücünün e-postası alınamaz', (await post('/api/driver/profile', { email: em, password: 'sifre1234' }, PH)).status === 409);
const u2 = await post('/api/driver/profile', { email: 'yeni' + pem, password: 'sifre1234' }, PH);
check('mevcut şifreyle e-posta değişir', u2.ok && u2.email === 'yeni' + pem);
check('yeni e-postayla giriş yapılır', (await post('/api/driver/login', { email: 'yeni' + pem, password: 'sifre1234' })).ok);
const detail = await get('/api/admin/driver?id=' + pd.id, A);
const pn = detail.driver.note;
check('araç başvurusu yönetici panelinde ayrı araç kaydı olarak görünür', detail.vehicles.some(v => v.plate === np && v.approval_status === 'approved'));
check('profil değişiklikleri yönetici notuna düşer', pn.includes('yeni' + pem) && pn.includes('05329998877'), pn);

process.exit(summary() ? 1 : 0);
