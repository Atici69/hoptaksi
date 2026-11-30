import { get, post, admin, ride, postRide } from './lib.mjs';
const DRIVERS = +process.env.D || 40, PASSENGERS = +process.env.P || 300, SPREAD = +process.env.S || 90000;
const lat = {}; let reqs = 0, errs = 0; const errSamples = {};
async function T(name, fn) {
  reqs++;
  const r = await fn().catch(e => ({ status: 0, error: String(e) }));
  (lat[name] ||= []).push(r.ms || 0);
  if (r.status >= 500 || r.status === 0) { errs++; errSamples[name] = (r.error || r.status); }
  return r;
}
const A = await admin();
const drivers = [];
for (let i = 0; i < DRIVERS; i++) {
  const email = `yuk${i}@test.com`;
  const d = await post('/api/admin/drivers', { name: 'Yük Sürücü ' + i, email, phone: '053300' + String(i).padStart(5, '0'), password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: `34 Y ${1000 + i}`, class: 'standart' }, A);
  const l = await post('/api/driver/login', { email, password: 'sifre1234' });
  drivers.push({ i, H: { 'x-driver-token': l.token }, busy: false, done: 0 });
}
console.log(`${DRIVERS} sürücü hazır · ${PASSENGERS} yolcu ${SPREAD / 1000} sn içinde çağrı açacak`);
const t0 = Date.now(); let stop = false;
const stats = { created: 0, rejected: 0, accepted: 0, finished: 0, paid: 0, expired: 0, acceptConflicts: 0 };
const assign = {};
async function driverLoop(d) {
  let lastLoc = 0;
  while (!stop) {
    if (Date.now() - lastLoc > 15000) { lastLoc = Date.now(); T('konum', () => post('/api/driver/location', { lat: 41 + Math.random() / 10, lon: 28.9 + Math.random() / 10 }, d.H)); }
    if (!d.busy) {
      const f = await T('akış', () => get('/api/driver/feed', d.H));
      const cand = (f.rides || [])[Math.floor(Math.random() * Math.min(3, (f.rides || []).length))];
      if (cand) {
        const a = await T('kabul', () => post('/api/ride/accept', { id: cand.id }, d.H));
        if (a.ok) {
          stats.accepted++; d.busy = true;
          if (assign[cand.id]) stats.double = (stats.double || 0) + 1;
          assign[cand.id] = d.i;
          (async () => {
            for (const st of ['arriving', 'arrived', 'riding']) { await sleep(1500); await T('durum', () => post('/api/ride/status', { id: cand.id, status: st }, d.H)); }
            await sleep(2000);
            const fin = await T('bitir', () => post('/api/ride/status', { id: cand.id, status: 'done', fare: cand.est }, d.H));
            if (fin.ok) { stats.finished++; d.done++; }
            d.busy = false;
          })();
        } else stats.acceptConflicts++;
      }
    }
    await sleep(2500);
  }
}
async function passenger(i) {
  await sleep(Math.random() * SPREAD);
  const r = await T('çağrı', () => postRide({ ...ride(i), client_phone: '0555' + String(2000000 + i) }));
  if (!r.ok) { stats.rejected++; return; }
  stats.created++;
  const end = Date.now() + 120000;
  while (Date.now() < end && !stop) {
    await sleep(2000);
    const g = await T('yolcu takip', () => get('/api/ride?id=' + r.id));
    const st = g.ride && g.ride.status;
    if (st === 'expired') { stats.expired++; return; }
    if (st === 'done') {
      const p = await T('ödeme', () => post('/api/ride/pay', { id: r.id, tip: 10, stars: 5, payment: 'nakit' }));
      if (p.ok) stats.paid++;
      return;
    }
  }
}
const dl = drivers.map(driverLoop);
await Promise.all(Array.from({ length: PASSENGERS }, (_, i) => passenger(i)));
stop = true; await Promise.all(dl); await sleep(4000);
const secs = (Date.now() - t0) / 1000;
function pct(a, p) { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))] || 0; }
console.log(`\nSüre ${secs.toFixed(0)} sn · ${reqs} istek (${(reqs / secs).toFixed(1)}/sn) · sunucu hatası ${errs}`);
console.log('Uç'.padEnd(14), 'adet'.padStart(6), 'p50 ms'.padStart(8), 'p95 ms'.padStart(8), 'max ms'.padStart(8));
for (const [k, v] of Object.entries(lat)) console.log(k.padEnd(14), String(v.length).padStart(6), pct(v, .5).toFixed(0).padStart(8), pct(v, .95).toFixed(0).padStart(8), Math.max(...v).toFixed(0).padStart(8));
console.log('\nSonuç', JSON.stringify(stats));
const ds = drivers.map(d => d.done); console.log('Sürücü başına yolculuk: en az', Math.min(...ds), 'en çok', Math.max(...ds));
if (Object.keys(errSamples).length) console.log('Hata örnekleri', errSamples);
const ad = await get('/api/admin/stats', A);
console.log('Panel özeti: tamamlanan', ad.rides && ad.rides.done, '· toplam çağrı', ad.rides && ad.rides.total, '· ciro', ad.rides && ad.rides.revenue);
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
