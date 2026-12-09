// Tanıtım sitesindeki (herotaksi.com.tr) uygulama ekran görüntülerini yeni temadan üretir.
// Yerel test sunucusu (TRIP_TEST=1) ve internet (harita) gerekir; GitHub Actions'ta "Tanıtım ekranları" iş akışı çalıştırır.
// Çıktı: marketing/public/assets/app-passenger.png, app-reserve.png, app-driver-offer.png, app-driver-res.png
process.env.TZ = 'Europe/Istanbul';   // rezervasyon saatleri Türkiye saatiyle kurulur
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { post, admin } from './lib.mjs';
const B = process.env.B || 'http://127.0.0.1:3911';
const OUT = process.env.OUT || 'marketing/public/assets';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const T = Date.now();
const TAKSIM = { lat: 41.0369, lon: 28.9855 };

const A = await admin();
async function driver(n, name, plate) {
  const email = 'tanitim' + n + T + '@test.com';
  const d = await post('/api/admin/drivers', { name, email, phone: '0532555' + String(1000 + n), password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate, brand: 'Fiat', model: 'Egea', color: 'Sarı', class: 'standart' }, A);
  const tok = (await post('/api/driver/login', { email, password: 'sifre1234' })).token;
  await post('/api/driver/location', { lat: TAKSIM.lat + 0.004, lon: TAKSIM.lon - 0.003 }, { 'x-driver-token': tok });
  return { id: d.id, tok, H: { 'x-driver-token': tok } };
}
async function member(name, tag) {
  const r = await post('/api/p/register', { name, email: 'tanitim' + tag + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1' });
  return { tok: r.token, user: r.passenger, H: { 'x-passenger-token': r.token } };
}
const at = (days, h, m) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d.getTime(); };
const RIDE = { pickup: 'Taksim Meydanı', dest_label: 'İstanbul Havalimanı', vehicle: 'standart', fare: 1500, dist: 42, dur: 45,
  pickup_lat: TAKSIM.lat, pickup_lon: TAKSIM.lon, dest_lat: 41.2619, dest_lon: 28.7414 };

const D1 = await driver(1, 'Ahmet Kahraman', '34 HRO 77');
const D2 = await driver(2, 'Mehmet Yıldız', '34 HRO 12');
const P = await member('Ayşe Yılmaz', 'p');
const R1 = await post('/api/ride', Object.assign({}, RIDE, { sched_at: at(1, 6, 30) }), P.H);
await post('/api/driver/reservation/claim', { id: R1.id }, D2.H);
const Q = await member('Can Demir', 'q');
await post('/api/ride', Object.assign({}, RIDE, { pickup: 'Nişantaşı', dest_label: 'Sabiha Gökçen Havalimanı', pickup_lat: 41.0522, pickup_lon: 28.9940, dest_lat: 40.8986, dest_lon: 29.3092, sched_at: at(2, 8, 0) }), Q.H);
const W = await member('Elif Kaya', 'w');
await post('/api/ride', Object.assign({}, RIDE, { pickup: 'Beşiktaş İskelesi', dest_label: 'Kadıköy Moda', pickup_lat: 41.0422, pickup_lon: 29.0067, dest_lat: 40.9840, dest_lon: 29.0270, sched_at: at(3, 19, 15) }), W.H);

const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--remote-debugging-port=9344', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist',   /* başsız ortamda harita (WebGL) boşluksuz çizilsin */
  '--user-data-dir=/tmp/cdp-shots-' + T, '--window-size=390,844', '--lang=tr-TR', 'about:blank'], { stdio: 'ignore', env: Object.assign({}, process.env, { TZ: 'Europe/Istanbul', LANG: 'tr_TR.UTF-8' }) });
for (let i = 0; i < 40; i++) { try { await fetch('http://127.0.0.1:9344/json/version'); break; } catch (e) { await sleep(500); } }
let id = 0;
async function tab(url, ls) {
  const t = await (await fetch('http://127.0.0.1:9344/json/new?about:blank', { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl); const pend = {};
  await new Promise(r => ws.onopen = r);
  const netErr = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; }
    if (m.method === 'Network.loadingFailed') netErr.push('FAIL ' + (m.params.errorText || '') + ' ' + (reqs[m.params.requestId] || ''));
    if (m.method === 'Network.requestWillBeSent') reqs[m.params.requestId] = m.params.request.url.slice(0, 90);
    if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) netErr.push(m.params.response.status + ' ' + m.params.response.url.slice(0, 90));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') netErr.push('console: ' + JSON.stringify(m.params.args.map(a => a.value || a.description)).slice(0, 200)); };
  const reqs = {};
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Browser.grantPermissions', { origin: B, permissions: ['geolocation'] });
  await send('Emulation.setGeolocationOverride', { latitude: TAKSIM.lat, longitude: TAKSIM.lon, accuracy: 10 });
  await send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Istanbul' });
  await send('Emulation.setLocaleOverride', { locale: 'tr-TR' });
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const seed = Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(JSON.stringify(v))});`).join('');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: seed });
  await send('Page.navigate', { url });
  const ev = async x => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value;
  const click = async sel => { const ok = await ev(`(function(){var e=document.querySelector(${JSON.stringify(sel)}); if(e) e.click(); return !!e;})()`); await sleep(600); return ok; };
  const clean = () => ev(`(function(){var s=document.getElementById('heroSplash'); if(s) s.remove(); document.querySelectorAll('[data-act="noteok"]').forEach(function(b){b.click();}); var t=document.getElementById('toast'); if(t) t.style.display='none'; })()`);
  const shot = async f => { await clean(); await sleep(400); const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }); fs.writeFileSync(f, Buffer.from(r.result.data, 'base64')); console.log('  ✓ ' + f); };
  await sleep(6000);   // açılış animasyonu + vektör harita
  return { ev, click, shot, clean, netErr };
}

console.log('— Yolcu');
await post('/api/ride', Object.assign({}, RIDE, { pickup: 'Sıraselviler Cd.', dest_label: 'Kadıköy Moda', dist: 8.6, dur: 26, dest_lat: 40.9840, dest_lon: 29.0270, sched_at: at(2, 19, 0) }), P.H);
const PT = await tab(B + '/', { hop_ptok: P.tok, hop_puser: P.user });
await PT.clean(); await sleep(2500); await PT.clean();
await PT.shot(OUT + '/app-passenger.png');
// Rezervasyon: varış seç, "Rezervasyon"a geç, yarın 06:30
await PT.click('[data-act="search"]');
await PT.ev(`(function(){var q=document.getElementById('q'); q.value='Ortaköy'; q.dispatchEvent(new Event('input',{bubbles:true}));})()`); await sleep(800);
await PT.click('[data-act="pick"][data-id="ortakoy"]'); await sleep(5000);   // rota ve harita karoları
await PT.click('[data-act="when"][data-id="later"]');
await PT.ev(`(function(){var d=document.getElementById('whenDay'); d.value='1'; d.dispatchEvent(new Event('change',{bubbles:true}));})()`); await sleep(300);
await PT.ev(`(function(){var t=document.getElementById('whenTime'); t.value='06:30'; t.dispatchEvent(new Event('change',{bubbles:true}));})()`); await sleep(2500);
await PT.shot(OUT + '/app-reserve.png');

console.log('— Sürücü');
const DT = await tab(B + '/sofor', { hop_dtok: D1.tok, hop_online: true, hop_sound: false });
await post('/api/ride', Object.assign({}, RIDE, { pickup: 'İstiklal Cd. No:120', dest_label: 'Kadıköy İskele', dist: 9.4, dur: 24, dest_lat: 40.9917, dest_lon: 29.0244 }), Q.H);
await sleep(5000);
await DT.shot(OUT + '/app-driver-offer.png');
const DR = await tab(B + '/sofor', { hop_dtok: D2.tok, hop_online: false });
await DR.click('[data-act="tab"][data-v="res"]'); await sleep(2000);
await DR.shot(OUT + '/app-driver-res.png');
chrome.kill();
process.exit(0);
