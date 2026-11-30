import { get, post, check, summary, admin, ride } from './lib.mjs';
const A = await admin();
async function drv(n, cls, lat, lon) {
  const email = `dag${n}@test.com`;
  const d = await post('/api/admin/drivers', { name: 'Dağıtım ' + n, email, phone: '05340000' + n, password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: `34 D ${200 + n}`, class: cls }, A);
  const H = { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token };
  if (lat != null) await post('/api/driver/location', { lat, lon }, H);
  return H;
}
console.log('— Çağrı dağıtımı');
const near = await drv(1, 'standart', 41.040, 28.986);   // Taksim'e ~0,4 km
const far = await drv(2, 'standart', 40.877, 29.233);    // Pendik ~25 km
const lux = await drv(3, 'luks', 41.038, 28.985);
const nogps = await drv(4, 'standart', null, null);
const r = await post('/api/ride', { ...ride(1), client_phone: '05557770001' });
const f1 = await get('/api/driver/feed', near), f2 = await get('/api/driver/feed', far), f3 = await get('/api/driver/feed', lux), f4 = await get('/api/driver/feed', nogps);
check('yakındaki sürücü çağrıyı görür', f1.rides.some(x => x.id === r.id));
check('yolcuya uzaklık gösterilir', f1.rides[0] && f1.rides[0].pickupKm < 1, JSON.stringify(f1.rides[0] && f1.rides[0].pickupKm));
check('25 km uzaktaki sürücü ilk turda görmez', !f2.rides.some(x => x.id === r.id));
check('lüks taksi, sarı taksi çağrısını görmez', !f3.rides.some(x => x.id === r.id));
check('konumu olmayan sürücü yine görür (konum uyarısıyla)', f4.rides.some(x => x.id === r.id) && f4.located === false);
const rl = await post('/api/ride', { ...ride(2), vehicle: 'luks', client_phone: '05557770002' });
check('lüks çağrı lüks taksiye düşer', (await get('/api/driver/feed', lux)).rides.some(x => x.id === rl.id));
check('kötü taksi türü reddedilir', !(await post('/api/ride', { ...ride(3), vehicle: 'roket', client_phone: '05557770003' })).ok);
const fare = (await get('/api/ride?id=' + r.id)).ride;
check('ücret sunucuda hesaplanır (yolcunun yazdığı yok sayılır)', (await (async () => { const x = await post('/api/ride', { ...ride(4), fare: 1, client_phone: '05557770004' }); return (await get('/api/ride?id=' + x.id)).ride.fare > 200; })()));
check('aynı numaradan ikinci açık çağrı açılamaz', !(await post('/api/ride', { ...ride(1), client_phone: '05557770001' })).ok);
console.log('\n— Süre dolunca yeniden yayın');
await post('/api/settings', { acceptSec: 5, rounds: 2 }, A);
const e = await post('/api/ride', { ...ride(5), client_phone: '05557770005' });
await new Promise(r => setTimeout(r, 5600));
const g1 = await get('/api/ride?id=' + e.id);
check('süre dolunca çağrı ikinci tura geçer', g1.ride.rounds === 1 && g1.ride.rebroadcast, JSON.stringify({ rounds: g1.ride.rounds, rb: g1.ride.rebroadcast }));
check('ikinci turda alan genişler: 25 km uzaktaki hâlâ görmez (6 km)', !(await get('/api/driver/feed', far)).rides.some(x => x.id === e.id));
await new Promise(r => setTimeout(r, 5600));
const g2 = await get('/api/ride?id=' + e.id);
check('turlar bitince "sürücü bulunamadı" olur', g2.ride.status === 'expired');
check('süresi dolan çağrı kabul edilemez', !(await post('/api/ride/accept', { id: e.id }, near)).ok);
await post('/api/settings', { acceptSec: 20, rounds: 4 }, A);
console.log('\n— İptal');
const c = await post('/api/ride', { ...ride(6), client_phone: '05557770006' });
check('yolcu aranırken iptal edebilir', (await post('/api/ride/cancel', { id: c.id })).ok);
check('iptal edilen çağrı akıştan düşer', !(await get('/api/driver/feed', near)).rides.some(x => x.id === c.id));
const c2 = await post('/api/ride', { ...ride(7), client_phone: '05557770007' });
await post('/api/ride/accept', { id: c2.id }, near);
check('sürücü yoldayken yolcu iptal edebilir', (await post('/api/ride/cancel', { id: c2.id })).ok);
check('iptalden sonra sürücü yeni çağrı alabilir', (await (async () => { const x = await post('/api/ride', { ...ride(8), client_phone: '05557770008' }); return (await post('/api/ride/accept', { id: x.id }, near)).ok; })()));
process.exit(summary() ? 1 : 0);
