import { get, post, check, summary, admin, mkDriver, ride, postRide, passenger } from './lib.mjs';
const A = await admin();
check('yönetici girişi', !!A['x-admin-token']);
console.log('\n— Yetki');
check('yanlış yönetici şifresi reddedilir', (await post('/api/admin/login', { password: 'yanlis' })).status === 401);
check('anahtarsız sürücü listesi reddedilir', (await get('/api/admin/drivers')).status === 401);
check('anahtarsız sürücü akışı reddedilir', (await get('/api/driver/feed')).status === 401);
check('sahte sürücü anahtarı reddedilir', (await get('/api/driver/feed', { 'x-driver-token': 'd.x.9999999999999.abc' })).status === 401);
const d1 = await mkDriver(A, 1), d2 = await mkDriver(A, 2), d3 = await mkDriver(A, 3, false);
check('yanlış sürücü şifresi reddedilir', (await post('/api/driver/login', { email: 'surucu1@test.com', password: 'yanlis123' })).status === 401);
check('aynı e-postayla ikinci sürücü eklenemez', (await post('/api/admin/drivers', { name: 'XY', email: 'SURUCU1@test.com', password: 'sifre1234' }, A)).status === 409);
check('kısa şifreyle sürücü eklenemez', (await post('/api/admin/drivers', { name: 'X', email: 'k@test.com', password: '123' }, A)).status === 400);
check('geçersiz plaka reddedilir', (await post('/api/admin/vehicle', { driver_id: d1.id, plate: 'ABC' }, A)).status === 400);
check('geçersiz IBAN reddedilir', (await post('/api/admin/driver/update', { id: d1.id, fields: { iban: 'TR12' } }, A)).status === 400);

console.log('\n— Çağrı ve kabul');
const r1 = await postRide(ride(1));
check('çağrı oluşur', r1.ok && r1.id);
const ownerView = await get('/api/ride?id=' + r1.id);
check('yolculuk sahibi ayrıntıları görüntüler', ownerView.ok && ownerView.ride && ownerView.ride.id === r1.id);
check('oturumsuz kullanıcı yolculuk ayrıntılarını göremez', (await get('/api/ride?id=' + r1.id, {})).status === 401);
const otherPassenger = await passenger('05550000999');
check('başka yolcu bu yolculuğun ayrıntılarını göremez', (await get('/api/ride?id=' + r1.id, otherPassenger)).status === 403);
const feed = await get('/api/driver/feed', d1.H);
check('çağrı sürücü akışında görünür', (feed.rides || []).some(x => x.id === r1.id));
const both = await Promise.all([post('/api/ride/accept', { id: r1.id }, d1.H), post('/api/ride/accept', { id: r1.id }, d2.H)]);
check('aynı anda iki kabulden yalnızca biri kazanır', both.filter(x => x.ok).length === 1, JSON.stringify(both.map(x => x.ok)));
const winner = both[0].ok ? d1 : d2, loser = both[0].ok ? d2 : d1;
const r2 = await postRide(ride(2));
check('aracı olmayan sürücü kabul edemez', !(await post('/api/ride/accept', { id: r2.id }, d3.H)).ok);
check('devam eden yolculuğu olan sürücü ikinci çağrıyı alamaz', !(await post('/api/ride/accept', { id: r2.id }, winner.H)).ok);
check('başka sürücü, kabul edilmemiş yolculuğu ilerletemez',
  !(await post('/api/ride/status', { id: r1.id, status: 'arriving' }, loser.H)).ok, 'diğer sürücü durumu değiştirebiliyor');
check('başka sürücü yolculuğu bitiremez',
  !(await post('/api/ride/status', { id: r1.id, status: 'done', fare: 400 }, loser.H)).ok);
for (const st of ['arriving', 'arrived', 'riding']) await post('/api/ride/status', { id: r1.id, status: st }, winner.H);
check('tutar aralık dışındaysa reddedilir', !(await post('/api/ride/status', { id: r1.id, status: 'done', fare: 5 }, winner.H)).ok);
check('tutar girilince yolculuk biter', (await post('/api/ride/status', { id: r1.id, status: 'done', fare: 420 }, winner.H)).ok);
check('eksi bahşiş kabul edilmez', !(await post('/api/ride/pay', { id: r1.id, tip: -500, stars: 5, payment: 'nakit' }, r1.H)).ok, 'eksi bahşiş kabul edildi');
check('6+ yıldız kabul edilmez', !(await post('/api/ride/pay', { id: r1.id, tip: 0, stars: 99, payment: 'nakit' }, r1.H)).ok, '99 yıldız kabul edildi');
const pay = await post('/api/ride/pay', { id: r1.id, tip: 20, stars: 5, payment: 'nakit' }, r1.H);
check('ödeme onaylanır', pay.ok);
check('biten yolculuk iptal edilemez', !(await post('/api/ride/cancel', { id: r1.id }, r1.H)).ok || (await get('/api/ride?id=' + r1.id)).ride.status === 'done', 'biten yolculuk iptale çevrildi');
check('biten yolculuk hâlâ tamamlandı görünür', (await get('/api/ride?id=' + r1.id)).ride.status === 'done');
// Yolculuk sahipliği (sunucu denetimi): başka yolcu ya da girişsiz istek reddedilir
const yabanci = await passenger('05550009999');
check('başka yolcu bu yolculuğu ödeyemez', (await post('/api/ride/pay', { id: r1.id, tip: 0, stars: 5, payment: 'nakit' }, yabanci)).status === 403);
check('girişsiz ödeme reddedilir', (await post('/api/ride/pay', { id: r1.id, tip: 0, stars: 5, payment: 'nakit' })).status === 401);
check('başkası çağrıyı iptal edemez', (await post('/api/ride/cancel', { id: r2.id }, yabanci)).status === 403);
check('girişsiz iptal reddedilir', (await post('/api/ride/cancel', { id: r2.id })).status === 401);

console.log('\n— Girdi doğrulama');
check('boş çağrı reddedilir', !(await postRide({})).ok, 'boş çağrı oluştu');
check('koordinatsız çağrı reddedilir', !(await postRide({ ...ride(3), pickup_lat: null })).ok, 'koordinatsız çağrı oluştu');
check('çok uzun metin kırpılır', (await (async () => { const r = await postRide({ ...ride(4), pickup: 'x'.repeat(5000) }); const g = await get('/api/ride?id=' + r.id); return !g.ride || g.ride.pickup.length <= 120; })()));
check('olmayan yolculuk 404', (await get('/api/ride?id=yok')).status === 404);
check('geçersiz durum reddedilir', !(await post('/api/ride/status', { id: r2.id, status: 'hack' }, d2.H)).ok);
check('kayıp eşya: boş tarif reddedilir', !(await post('/api/lost', { ride_id: r1.id, contact: '0555', description: '' })).ok);
let lostOk = 0; for (let i = 0; i < 5; i++) if ((await post('/api/lost', { ride_id: r1.id, contact: '05551112233', description: 'Çanta ' + i })).ok) lostOk++;
check('kayıp eşya: bir yolculuk için en fazla 3 bildirim', lostOk === 3, 'kabul edilen: ' + lostOk);
check('kayıp eşya: olmayan yolculuk', (await post('/api/lost', { ride_id: 'yok', contact: '0555', description: 'çanta' })).status === 404);

console.log('\n— Sahte çağrı koruması');
let made = 0; for (let i = 0; i < 15; i++) if ((await postRide({ ...ride(9), client_phone: '05559999999' })).ok) made++;
check('aynı telefondan art arda çağrı sınırlanır', made <= 3, 'aynı numarayla ' + made + ' çağrı açıldı');

console.log('\n— Sürücü hesabı');
// Pasife alınan sürücü, yarışı KAYBEDEN olmalı: kazananın oturumuyla aşağıdaki
// "komisyonsuz hak" kontrolü yapılıyor. Sabit d2 kullanılırsa d2 yarışı kazandığında
// kendi anahtarı 401 olur ve test rastgele düşer (CI'da tam bu oluyordu).
const kaybedenNo = loser === d1 ? 1 : 2;
await post('/api/admin/driver/update', { id: loser.id, fields: { status: 'passive' } }, { ...A });
check('pasif sürücünün anahtarı geçersiz olur', (await get('/api/driver/feed', loser.H)).status === 401);
check('pasif sürücü giriş yapamaz', (await post('/api/driver/login', { email: 'surucu' + kaybedenNo + '@test.com', password: 'sifre1234' })).status === 403);
const me = await get('/api/driver/me', winner.H);
check('komisyon ilk yolculuktan itibaren %8 (komisyonsuz başlangıç kaldırıldı)', me.summary && me.summary.freeLeft === 0 && me.summary.rate === 8 && me.summary.commission > 0, JSON.stringify(me.summary));
const det = await get('/api/admin/driver?id=' + winner.id, A);
check('yönetici yolculuğu ve kayıp eşyayı görür', det.trips.length >= 1 && det.lost.length === 3);
check('şifre özeti yöneticiye gönderilmez', !('pw' in det.driver));

// Varış noktası tüm Türkiye olabilir: İstanbul Bahçelievler Şirinevler → Hatay Antakya merkez (~860 km kuş uçuşu, ~1.100 km yol)
const far = await postRide({ ...ride(90), pickup: 'Şirinevler Meydanı, Bahçelievler', pickup_lat: 41.0006, pickup_lon: 28.8445,
  dest_label: 'Antakya Merkez, Hatay', dest_lat: 36.2025, dest_lon: 36.1606, dist: 1105, dur: 720 });
const farR = far.id ? (await get('/api/ride?id=' + far.id)).ride : null;
check('İstanbul → Hatay Antakya çağrısı açılır', far.ok && farR && farR.dist > 1000, JSON.stringify(far));
check('uzun yolculuğun tahmini ücreti mesafeyle hesaplanır', farR && farR.fare > 40000, farR && farR.fare);
check('2.000 km üstü (ör. Londra) yine reddedilir', (await postRide({ ...ride(91), dest_lat: 51.507, dest_lon: -0.128, dist: 3000 })).status === 400);
process.exit(summary() ? 1 : 0);
