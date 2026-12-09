import { call, get, post, check, summary, admin, mkDriver, passenger, ride, JPEG } from './lib.mjs';

const A = await admin();
const stamp = Date.now();
const d = await mkDriver(A, stamp % 1000);
await post('/api/admin/driver/photo', { id:d.id, data:'data:image/jpeg;base64,' + JPEG }, A);
const sent = await post('/api/driver/identity/selfie', { data:JPEG, mime:'image/jpeg' }, d.H);
const queue = await get('/api/admin/driver/identity-checks', A);
const item = (queue.checks || []).find(x => x.id === sent.check_id);
const approved = await post('/api/admin/driver/identity-review', { id:sent.check_id, status:'approved', note:'PIN test' }, A);
const shift = await post('/api/driver/shift/start', {}, d.H);
check('test sürücüsü kimlik onayı ve vardiya açılışı', !!item && approved.ok && shift.ok);

const phone = '0555' + String(stamp).slice(-7);
const PX = await passenger(phone);
const created = await post('/api/ride', { ...ride(stamp), client_phone:phone }, PX);
await post('/api/driver/location', { lat:41.037, lon:28.985 }, d.H);
const accepted = await post('/api/ride/accept', { id:created.id }, d.H);
check('sürücü çağrıyı kabul eder', accepted.ok, JSON.stringify(accepted));
check('kabul yanıtı PIN içermez', !Object.prototype.hasOwnProperty.call(accepted, 'verify'));

const feed = await get('/api/driver/feed', d.H);
check('sürücü aktif yolculuk yanıtı PIN içermez', !!feed.active && !Object.prototype.hasOwnProperty.call(feed.active, 'verify'));
const driverRide = await get('/api/ride?id=' + encodeURIComponent(created.id), d.H);
check('sürücü yolculuk ayrıntısı yanıtı PIN içermez', driverRide.ride && !Object.prototype.hasOwnProperty.call(driverRide.ride, 'verify'));
const bothSessions = await get('/api/ride?id=' + encodeURIComponent(created.id), { ...PX, ...d.H });
const passengerRide = await get('/api/ride?id=' + encodeURIComponent(created.id), PX);
const pin = passengerRide.ride && passengerRide.ride.verify;
check('yolcu altı haneli biniş kodunu görür', String(pin || '').length === 6 && /^[0-9]{6}$/.test(String(pin)), String(pin));
check('iki oturum başlığında da yolcu sahibi PIN görür', bothSessions.ride && bothSessions.ride.verify === pin, JSON.stringify(bothSessions));

const passengerStart = await call('POST', '/api/ride/start', { id:created.id }, PX);
check('yolcu endpointi yolculuğu başlatamaz', passengerStart.status === 403, JSON.stringify(passengerStart));
const missing = await call('POST', '/api/ride/status', { id:created.id, status:'riding' }, d.H);
check('sürücü PIN olmadan başlatamaz', missing.status === 403, JSON.stringify(missing));
const wrong = await call('POST', '/api/ride/status', { id:created.id, status:'riding', pin:String(pin) === '000000' ? '000001' : '000000' }, d.H);
check('yanlış PIN reddedilir', wrong.status === 403, JSON.stringify(wrong));
const started = await call('POST', '/api/ride/status', { id:created.id, status:'riding', pin:String(pin) }, d.H);
check('doğru PIN ile yolculuk başlar', started.ok && started.status === 'riding', JSON.stringify(started));
const after = await get('/api/ride?id=' + encodeURIComponent(created.id), PX);
check('başlatma durumu yolcu ekranına yansır', after.ride && after.ride.status === 'riding');

process.exit(summary() ? 1 : 0);
