import { get, post, call, check, summary, admin, mkDriver, passenger, ride, JPEG } from './lib.mjs';

const A = await admin();
const stamp = Date.now();
const d = await mkDriver(A, 1000 + stamp % 1000);
await post('/api/admin/driver/photo', { id:d.id, data:'data:image/jpeg;base64,' + JPEG }, A);
const sent = await post('/api/driver/identity/selfie', { data:JPEG, mime:'image/jpeg' }, d.H);
const approved = await post('/api/admin/driver/identity-review', { id:sent.check_id, status:'approved', note:'Delegated booking test' }, A);
const shift = await post('/api/driver/shift/start', {}, d.H);
check('test sürücüsü kimlik onayı ve vardiya açılışı', approved.ok && shift.ok);
await post('/api/driver/location', { lat:41.037, lon:28.985 }, d.H);

const bookerPhone = '0555' + String(stamp).slice(-7);
const guestPhone = '0555' + String(stamp + 1).slice(-7);
const P = await passenger(bookerPhone);
const body = {
  ...ride(stamp),
  booking_for: 1,
  guest_name: 'Misafir Yolcu',
  guest_phone: guestPhone,
  client: 'Sahte İstemci Adı',
  client_phone: '05000000000'
};
const created = await post('/api/ride', body, P);
check('başkası adına çağrı oluşturulur', created.ok && created.id, JSON.stringify(created));

const ownerView = await get('/api/ride?id=' + encodeURIComponent(created.id), P);
check('rezervasyonu yapan hesap misafir adı ve telefonunu görür',
  ownerView.ride && ownerView.ride.booking_for === 1 &&
  ownerView.ride.guest_name === 'Misafir Yolcu' && ownerView.ride.guest_phone === guestPhone,
  JSON.stringify(ownerView.ride));

const feed = await get('/api/driver/feed', d.H);
const incoming = (feed.rides || []).find(x => x.id === created.id);
check('sürücü çağrıda gerçek yolcunun adını görür',
  incoming && incoming.client === 'Misafir Yolcu' && incoming.booking_for === 1,
  JSON.stringify(incoming));
check('çağrı beklerken misafir telefonu sürücüye açılmaz',
  incoming && !Object.prototype.hasOwnProperty.call(incoming, 'client_phone'));

const accepted = await post('/api/ride/accept', { id:created.id }, d.H);
check('sürücü misafir yolculuğunu kabul eder', accepted.ok, JSON.stringify(accepted));
const driverView = await get('/api/ride?id=' + encodeURIComponent(created.id), d.H);
check('kabulden sonra sürücü misafir yolcunun telefonunu görür',
  driverView.ride && driverView.ride.client === 'Misafir Yolcu' &&
  driverView.ride.client_phone === guestPhone,
  JSON.stringify(driverView.ride));
check('sürücü rezervasyonu yapanın telefonunu alamaz',
  driverView.ride && !Object.prototype.hasOwnProperty.call(driverView.ride, 'booker_phone'));

const passengerAcceptedView = await get('/api/ride?id=' + encodeURIComponent(created.id), P);
const pin = passengerAcceptedView.ride && passengerAcceptedView.ride.verify;
check('kabulden sonra biniş PIN’i yolcu hesabına gösterilir', /^[0-9]{6}$/.test(String(pin || '')), JSON.stringify(passengerAcceptedView.ride));
const start = await call('POST', '/api/ride/status', { id:created.id, status:'riding', pin }, d.H);
check('misafir adına yolculuk normal biniş PIN kontrolüyle başlar',
  start.ok && start.status === 'riding', JSON.stringify(start));
const done = await post('/api/ride/status', { id:created.id, status:'done', fare:410, meter:410 }, d.H);
check('misafir adına yolculuk normal şekilde tamamlanır', done.ok, JSON.stringify(done));

const scheduled = await post('/api/ride', {
  ...ride(stamp + 2),
  booking_for: 1,
  guest_name: 'Rezervasyon Misafiri',
  guest_phone: guestPhone,
  sched_at: Date.now() + 3 * 60 * 60 * 1000
}, P);
check('başkası adına ileri tarihli rezervasyon oluşturulur',
  scheduled.ok && scheduled.scheduled, JSON.stringify(scheduled));
const reservations = await get('/api/p/reservations', P);
check('misafir adına rezervasyon rezervasyonlar listesine kaydedilir',
  (reservations.reservations || []).some(x => x.id === scheduled.id));

const other = await passenger('05559990001');
const denied = await get('/api/ride?id=' + encodeURIComponent(created.id), other);
check('başka yolcu rezervasyon ve misafir bilgilerini okuyamaz', denied.status === 403 || denied.status === 404, JSON.stringify(denied));

await post('/api/ride/cancel', { id:scheduled.id }, P);
process.exit(summary() ? 1 : 0);
