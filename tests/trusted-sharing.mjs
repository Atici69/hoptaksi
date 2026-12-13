import { get, post, call, check, summary, admin, mkDriver, passenger, ride, JPEG } from './lib.mjs';

const A = await admin();
const stamp = Date.now();
const d = await mkDriver(A, 2000 + stamp % 1000);
await post('/api/admin/driver/photo', { id:d.id, data:'data:image/jpeg;base64,' + JPEG }, A);
const sent = await post('/api/driver/identity/selfie', { data:JPEG, mime:'image/jpeg' }, d.H);
const approved = await post('/api/admin/driver/identity-review', { id:sent.check_id, status:'approved', note:'Trusted sharing test' }, A);
const shift = await post('/api/driver/shift/start', {}, d.H);
await post('/api/driver/location', { lat:41.037, lon:28.985 }, d.H);
check('paylaşım testi için sürücü hazır', approved.ok && shift.ok);

const P = await passenger('0555' + String(stamp).slice(-7));
const contact = await post('/api/p/trusted-contacts', { name:'Aile Yakını', phone:'05559998877' }, P);
check('güvenilir kişi kaydedilir', contact.ok && contact.contact && contact.contact.id, JSON.stringify(contact));
const contacts = await get('/api/p/trusted-contacts', P);
check('yalnız hesap sahibinin güvenilir kişi listesi gelir',
  (contacts.contacts || []).some(x => x.id === contact.contact.id && x.phone === '05559998877'));

const created = await post('/api/ride', ride(stamp), P);
const feed = await get('/api/driver/feed', d.H);
check('sürücü çağrıyı görür', (feed.rides || []).some(x => x.id === created.id));
const accepted = await post('/api/ride/accept', { id:created.id }, d.H);
check('yolculuk kabul edilir', accepted.ok, JSON.stringify(accepted));
await post('/api/driver/location', { lat:41.038, lon:28.986 }, d.H);

const shared = await post('/api/p/ride/share', { ride_id:created.id, contact_id:contact.contact.id }, P);
check('12 saatlik özel paylaşım bağlantısı üretilir',
  shared.ok && shared.share_id && shared.url && shared.expires_at > Date.now(),
  JSON.stringify(shared));
const token = new URL(shared.url).searchParams.get('t');
const publicView = await call('GET', '/api/ride/shared?token=' + encodeURIComponent(token));
check('güvenilir kişi aktif yolculuğu görebilir',
  publicView.ok && publicView.ride && publicView.ride.pickup && publicView.ride.destination,
  JSON.stringify(publicView));
check('paylaşımda PIN, telefon, ödeme ve hesap kimliği sızmaz',
  publicView.ride && !('verify' in publicView.ride) && !('client_phone' in publicView.ride) &&
  !('passenger_id' in publicView.ride) && !('fare' in publicView.ride));
check('paylaşımda güncel sürücü konumu döner',
  publicView.ride && publicView.ride.driver_location &&
  Math.abs(publicView.ride.driver_location.lat - 41.038) < 0.001);

const other = await passenger('05558887766');
const denied = await post('/api/p/ride/share', { ride_id:created.id, contact_id:contact.contact.id }, other);
check('başka hesap yolculuk için paylaşım bağlantısı üretemez', denied.status === 404 || denied.status === 403);
const revoked = await post('/api/p/ride/share/revoke', { share_id:shared.share_id }, P);
check('yolcu paylaşım bağlantısını anında iptal edebilir', revoked.ok && revoked.revoked);
const closed = await call('GET', '/api/ride/shared?token=' + encodeURIComponent(token));
check('iptal edilen bağlantı artık bilgi vermez', closed.status === 404);
await post('/api/p/trusted-contacts/delete', { id:contact.contact.id }, P);
const empty = await get('/api/p/trusted-contacts', P);
check('güvenilir kişi silinebilir', !(empty.contacts || []).some(x => x.id === contact.contact.id));
await post('/api/ride/cancel', { id:created.id }, P);
process.exit(summary() ? 1 : 0);
