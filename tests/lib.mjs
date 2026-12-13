export const B = process.env.B || 'http://127.0.0.1:3911';
export async function call(method, path, body, headers = {}) {
  const t0 = performance.now();
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  const ms = performance.now() - t0;
  let j = {}; try { j = await r.json(); } catch (e) {}
  return { status: r.status, ms, ...j };
}
// GET /api/ride artık yolcu/sürücü oturum başlığı ister. Testte oluşturulan
// yolculukların sahibi tokenı ID ile eşleştirerek çağrıyı gerçek istemci gibi yap.
const rideOwners = new Map();
const rideDrivers = new Map();
export async function get(p, h) {
  if (!h && String(p).startsWith('/api/ride?')) {
    const m = String(p).match(/[?&]id=([^&]+)/);
    if (m) {
      let id = m[1];
      try { id = decodeURIComponent(id); } catch (_) {}
      h = rideOwners.get(id);
    }
  }
  return call('GET', p, null, h);
}
export async function post(p, b, h) {
  // Test uyumluluğu: eski senaryolardaki yolcu /ride/start çağrısını gerçek sürücü PIN akışına yönlendir.
  // Yetki testleri call() ile doğrudan endpointi çağırarak yolcu bypass'ının kapalı olduğunu ayrıca doğrular.
  if (p === '/api/ride/start' && b && h && h['x-passenger-token']) {
    const driver = rideDrivers.get(b.id), owner = rideOwners.get(b.id) || h;
    if (driver) {
      const current = await call('GET', '/api/ride?id=' + encodeURIComponent(b.id), null, owner);
      return call('POST', '/api/ride/status', { id:b.id, status:'riding', pin:current.ride && current.ride.verify || '' }, driver);
    }
  }
  const payload = b && typeof b === 'object' ? { ...b } : b;
  if (p === '/api/ride/status' && payload && payload.status === 'riding' && !payload.pin && h && h['x-driver-token']) {
    const owner = rideOwners.get(payload.id);
    if (owner) {
      const current = await call('GET', '/api/ride?id=' + encodeURIComponent(payload.id), null, owner);
      payload.pin = current.ride && current.ride.verify || '';
    }
  }
  const r = await call('POST', p, payload, h);
  if (p === '/api/ride' && r.id && h && h['x-passenger-token']) rideOwners.set(r.id, h);
  if (p === '/api/ride/accept' && r.ok && b && b.id && h && h['x-driver-token']) rideDrivers.set(b.id, h);
  if (p === '/api/driver/reservation/claim' && r.ok && b && b.id && h && h['x-driver-token']) rideDrivers.set(b.id, h);
  return r;
}
let fails = 0, passes = 0; export const results = [];
export function check(name, cond, info = '') {
  if (cond) passes++; else fails++;
  results.push({ name, ok: !!cond, info });
  console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond ? '' : '  → ' + info));
}
export function summary() { console.log(`\n${passes} geçti, ${fails} kaldı`); return fails; }
export async function admin() { const r = await post('/api/admin/login', { password: 'testpass123' }); return { 'x-admin-token': r.token }; }
export async function mkDriver(A, n, withVehicle = true) {
  const email = `surucu${n}@test.com`;
  const d = await post('/api/admin/drivers', { name: 'Sürücü ' + n, email, phone: '0532000' + String(n).padStart(4, '0'), password: 'sifre1234' }, A);
  if (withVehicle) await post('/api/admin/vehicle', { driver_id: d.id, plate: `34 T ${100 + n}`, brand: 'Fiat', model: 'Egea', class: 'standart' }, A);
  const l = await post('/api/driver/login', { email, password: 'sifre1234' });
  return { id: d.id, H: { 'x-driver-token': l.token } };
}
export function ride(i = 0) {
  return { pickup: 'Taksim ' + i, dest_label: 'Kadıköy', vehicle: 'standart', fare: 409, dist: 6.4, dur: 17, client: 'Test Yolcu ' + i,
    client_phone: '0555' + String(1000000 + i).slice(-7), pickup_lat: 41.037, pickup_lon: 28.985, dest_lat: 40.99, dest_lon: 29.02 };
}

// Yolcu hesabı: telefon numarası başına bir üyelik açılır ve anahtarı saklanır
const paxCache = new Map();
export async function passenger(phone = '05551112233') {
  if (paxCache.has(phone)) return paxCache.get(phone);
  const email = 'yolcu' + phone.replace(/\D/g, '') + '@test.com';
  let r = await post('/api/p/register', { name: 'Test Yolcu', email, phone, password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1' });
  if (!r.ok) r = await post('/api/p/login', { email, password: 'yolcu1234' });
  const H = { 'x-passenger-token': r.token };
  paxCache.set(phone, H);
  return H;
}
// Çağrıyı gövdedeki client_phone numarasının üyeliğiyle açar
export async function postRide(body) {
  const ph = String(body.client_phone || '05551112233').replace(/\D/g, '').replace(/^5/, '05').slice(0, 11);
  const H = await passenger(ph);
  const r = await post('/api/ride', body, H);
  r.H = H;   // çağrı sahibinin anahtarı: /api/ride/start|pay|cancel sahiplik denetimi istiyor
  return r;
}

// 8×8 piksellik geçerli JPEG (fotoğraf testleri için)
export const JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD1iiiivzE5D//Z';
