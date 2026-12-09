import { get, post, check, summary, admin, mkDriver, passenger, ride, JPEG } from './lib.mjs';

const A = await admin();
const stamp = Date.now();
const d = await mkDriver(A, 3000 + stamp % 1000);
await post('/api/admin/driver/photo', { id:d.id, data:'data:image/jpeg;base64,' + JPEG }, A);
const sent = await post('/api/driver/identity/selfie', { data:JPEG, mime:'image/jpeg' }, d.H);
const approved = await post('/api/admin/driver/identity-review', { id:sent.check_id, status:'approved', note:'Safety event test' }, A);
const shift = await post('/api/driver/shift/start', {}, d.H);
await post('/api/driver/location', { lat:41.037, lon:28.985 }, d.H);
const P = await passenger('0555' + String(stamp).slice(-7));
const contact = await post('/api/p/trusted-contacts', { name:'Acil Kişi', phone:'05559997766' }, P);
const created = await post('/api/ride', ride(stamp), P);
const feed = await get('/api/driver/feed', d.H);
const accepted = await post('/api/ride/accept', { id:created.id }, d.H);
check('acil durum testi için aktif yolculuk hazır', approved.ok && shift.ok && contact.ok && created.ok && accepted.ok && (feed.rides || []).some(x=>x.id===created.id));

const event = await post('/api/p/safety/alert', { ride_id:created.id }, P);
check('yolcu acil durum bildirimi sunucuya kaydedilir', event.ok && event.event_id, JSON.stringify(event));
check('telefonu doğrulanmamış kişi acil SMS listesine alınmaz', event.contacts === 0, JSON.stringify(event));
const queue = await get('/api/admin/safety-events', A);
const row = (queue.events || []).find(x=>x.id===event.event_id);
check('yönetici acil durum kuyruğunda olayı görür',
  !!row && row.passenger_name && row.ride_id===created.id && row.status==='open', JSON.stringify(row));
check('yönetici kuyruğu sürücü ve yolculuk bağlamını içerir',
  !!row && row.pickup && row.dest_label && row.driver_plate);

const other = await passenger('05558886655');
const denied = await post('/api/p/safety/alert', { ride_id:created.id }, other);
check('başka yolcu bu yolculuk adına acil durum kaydedemez', denied.status===404 || denied.status===403);
const resolved = await post('/api/admin/safety-event/resolve', { id:event.event_id, note:'Test olayı kontrol edildi' }, A);
check('yönetici acil durum olayını kapatabilir', resolved.ok && resolved.resolved);
const after = await get('/api/admin/safety-events', A);
const closed = (after.events || []).find(x=>x.id===event.event_id);
check('kapatılan olay kuyrukta kapalı görünür', !!closed && closed.status==='closed');
await post('/api/ride/cancel', { id:created.id }, P);
process.exit(summary() ? 1 : 0);
