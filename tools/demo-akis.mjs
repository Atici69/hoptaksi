// demo.herotaksi.com.tr › "Canlı akış": yolcu ve sürücü uygulamasının adım adım gerçek ekran görüntüleri.
// Yerel test sunucusu (TRIP_TEST=1, ADMIN_PASSWORD=testpass123), tanıtım sitesi için statik sunucu (SITE) ve internet (harita) gerekir.
// GitHub Actions'ta "Demo akış ekranları" iş akışı çalıştırır. Çıktı: marketing/demo/akis/*.jpg + akis.json (adım listesi)
process.env.TZ = 'Europe/Istanbul';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { post, get, admin } from '../tests/lib.mjs';
const B = process.env.B || 'http://127.0.0.1:3911';
const SITE = process.env.SITE || 'http://127.0.0.1:8090';
const OUT = process.env.OUT || 'marketing/demo/akis';
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const T = Date.now();
const TAKSIM = { lat: 41.0369, lon: 28.9855 };
const ORTAKOY = { lat: 41.0474, lon: 29.0269 };
const steps = { yolcu: [], surucu: [] };

// ---- veriler ----
const A = await admin();
const demail = 'ahmet@herotaksi.com.tr';
const D = await post('/api/admin/drivers', { name: 'Ahmet Kahraman', email: demail, phone: '05550000077', password: 'sifre1234' }, A);
await post('/api/admin/vehicle', { driver_id: D.id, plate: '34 HRO 77', brand: 'Fiat', model: 'Egea', color: 'Sarı', class: 'standart' }, A);
const DTOK = (await post('/api/driver/login', { email: demail, password: 'sifre1234' })).token;
const DH = { 'x-driver-token': DTOK };
await post('/api/driver/location', { lat: TAKSIM.lat + 0.004, lon: TAKSIM.lon - 0.003 }, DH);
const P = await post('/api/p/register', { name: 'Ayşe Yılmaz', email: 'ayse@herotaksi.com.tr', password: 'yolcu1234', kvkk: true });
const PH = { 'x-passenger-token': P.token };

// ---- tarayıcı ----
const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--remote-debugging-port=9345', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist',
  '--user-data-dir=/tmp/cdp-akis-' + T, '--window-size=390,844', '--lang=tr-TR', 'about:blank'], { stdio: 'ignore', env: Object.assign({}, process.env, { TZ: 'Europe/Istanbul', LANG: 'tr_TR.UTF-8' }) });
for (let i = 0; i < 40; i++) { try { await fetch('http://127.0.0.1:9345/json/version'); break; } catch (e) { await sleep(500); } }
let id = 0;
async function tab(url, ls, pos) {
  const t = await (await fetch('http://127.0.0.1:9345/json/new?about:blank', { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl); const pend = {};
  await new Promise(r => ws.onopen = r);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; }
    // onay pencereleri ("Yolculuğu bitirmek istiyor musun?" vb.) evet ile geçilir
    if (m.method === 'Page.javascriptDialogOpening') { console.log('  ? ' + (m.params.message || '').slice(0, 80)); ws.send(JSON.stringify({ id: ++id, method: 'Page.handleJavaScriptDialog', params: { accept: true } })); } };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable');
  for (const o of [B, SITE]) await send('Browser.grantPermissions', { origin: o, permissions: ['geolocation'] });
  const geo = (p) => send('Emulation.setGeolocationOverride', { latitude: p.lat, longitude: p.lon, accuracy: 8 });
  await geo(pos || TAKSIM);
  await send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Istanbul' });
  await send('Emulation.setLocaleOverride', { locale: 'tr-TR' });
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const seed = Object.entries(ls || {}).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(JSON.stringify(v))});`).join('');
  if (seed) await send('Page.addScriptToEvaluateOnNewDocument', { source: seed });
  await send('Page.navigate', { url });
  const ev = async x => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value;
  const click = async sel => { const ok = await ev(`(function(){var e=document.querySelector(${JSON.stringify(sel)}); if(e) e.click(); return !!e;})()`); if (!ok) console.log('  ! bulunamadı: ' + sel); await sleep(700); return ok; };
  const clean = () => ev(`(function(){var s=document.getElementById('heroSplash'); if(s) s.remove(); document.querySelectorAll('[data-act="noteok"]').forEach(function(b){b.click();}); var t=document.getElementById('toast'); if(t) t.style.display='none'; })()`);
  const shot = async (side, name, title, text) => {
    await clean(); await sleep(500);
    const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 78 });
    const f = side + '-' + String(steps[side].length + 1).padStart(2, '0') + '-' + name + '.jpg';
    fs.writeFileSync(OUT + '/' + f, Buffer.from(r.result.data, 'base64'));
    steps[side].push({ img: f, title, text });
    console.log('  ✓ ' + f);
  };
  await sleep(6000);   // açılış animasyonu + vektör harita
  return { ev, click, shot, clean, geo, send };
}
const activeRide = async () => ((await get('/api/p/ride', PH)).ride) || null;

console.log('— Sürücü: giriş, başvuru, profil');
const AP = await tab(SITE + '/surucu-ol.html', {});
await AP.ev('window.scrollTo(0, 0)');
await AP.shot('surucu', 'basvuru', 'Üye ol (başvuru)', 'Ehliyet, şoför kartı, araç ve plaka bilgileriyle başvurulur; belgeler yüklenir, onaylanınca hesap açılır.');
const DL = await tab(B + '/sofor', {});
await DL.shot('surucu', 'giris', 'Giriş', 'Onaylanan sürücü e-posta ve şifresiyle giriş yapar.');
// sürücü fotoğrafı (çizim avatar)
const AV = await tab('data:text/html,' + encodeURIComponent(`<body style="margin:0;background:#FFD21F"><svg width="390" height="390" viewBox="0 0 200 200"><rect width="200" height="200" fill="#FFD21F"/><circle cx="100" cy="86" r="42" fill="#F2C9A0"/><path d="M58 80 C58 36 142 36 142 80 Z" fill="#0B0F14"/><rect x="58" y="70" width="84" height="12" fill="#FFD21F"/><path d="M56 82 Q100 92 148 80 L150 88 Q100 102 54 90 Z" fill="#0B0F14"/><ellipse cx="84" cy="92" rx="6" ry="4" fill="#fff"/><ellipse cx="116" cy="92" rx="6" ry="4" fill="#fff"/><path d="M86 110 Q100 120 114 110" stroke="#0B0F14" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M30 200 Q36 140 100 134 Q164 140 170 200 Z" fill="#26364a"/><path d="M88 136 L100 156 L112 136 Z" fill="#fff"/></svg></body>`), {});
const av = await AV.send('Page.captureScreenshot', { format: 'jpeg', quality: 85, clip: { x: 0, y: 0, width: 390, height: 390, scale: 0.6 } });
const ph = await post('/api/admin/driver/photo', { id: D.id, data: av.result.data }, A);
console.log('  fotoğraf: ' + (ph.ok ? 'yüklendi' : JSON.stringify(ph)));

const DT = await tab(B + '/sofor', { hop_dtok: DTOK, hop_online: false, hop_sound: false }, { lat: TAKSIM.lat + 0.004, lon: TAKSIM.lon - 0.003 });
await DT.click('[data-act="tab"][data-v="acc"]'); await sleep(1500);
await DT.shot('surucu', 'profil', 'Profil tamam', 'Plaka, araç, fotoğraf ve ödeme bilgileri hesapta görünür; sürücü bunları kendisi günceller.');
await DT.click('[data-act="tab"][data-v="req"]'); await sleep(1200);
await DT.shot('surucu', 'cevrimdisi', 'Çevrim dışı', 'Hazır olduğunda tek dokunuşla çevrim içi olur.');
await DT.click('[data-act="online"]'); await sleep(2500);
await DT.shot('surucu', 'cevrimici', 'Çevrim içi', 'Artık yakındaki çağrılar sürücüye düşer.');

console.log('— Yolcu: giriş, ana ekran, rota, çağrı');
const PL = await tab(B + '/', {});
await PL.click('[data-act="tab"][data-tab="acc"]'); await sleep(800);
await PL.click('[data-act="authmode"][data-v="register"]'); await sleep(800);
await PL.ev(`(function(){var e=document.getElementById('regEmail'); if(e) e.value='ayse@ornek.com';})()`);
await PL.shot('yolcu', 'giris', 'Üye ol', 'Yolcu yalnızca e-posta ve şifreyle saniyeler içinde üye olur.');
const PT = await tab(B + '/', { hop_ptok: P.token, hop_puser: P.passenger });
await PT.clean(); await sleep(2500); await PT.clean();
await PT.shot('yolcu', 'ana', 'Ana ekran', 'Konum otomatik bulunur; "Nereye?" ile başlanır.');
await PT.click('[data-act="search"]');
await PT.ev(`(function(){var q=document.getElementById('q'); q.value='Ortaköy'; q.dispatchEvent(new Event('input',{bubbles:true}));})()`); await sleep(900);
await PT.click('[data-act="pick"][data-id="ortakoy"]'); await sleep(5500);
await PT.shot('yolcu', 'rota', 'Rota ve fiyat', 'Rota haritada çizilir, İBB tarifesine göre fiyat aralığı gösterilir.');
await PT.click('[data-act="order"]'); await sleep(3000);
await PT.shot('yolcu', 'araniyor', 'Taksi çağrıldı', 'Çağrı en yakın uygun sürücüye iletilir.');

console.log('— Eşleşme');
await sleep(4500);
await DT.shot('surucu', 'cagri', 'Çağrı geldi', 'Nereden nereye, mesafe ve tahmini ücret görünür; sürücü kabul eder ya da geçer.');
await DT.click('[data-act="accept"]'); await sleep(3000);
await DT.shot('surucu', 'kabul', 'Yolcuya gidiyor', 'Navigasyonla yolcuya gidilir; yolcuyla uygulama içinden yazışılabilir.');
await sleep(2500);
await PT.shot('yolcu', 'surucu-geliyor', 'Sürücü geliyor', 'Sürücünün adı, fotoğrafı, plakası ve konumu canlı görünür.');

let ride = await activeRide();
console.log('  yolculuk: ' + (ride ? ride.id + ' · ' + ride.status : 'yok'));
// sürücü binme noktasına gelir
for (const k of [0.6, 0.3, 0]) { const p = { lat: TAKSIM.lat + 0.004 * k, lon: TAKSIM.lon - 0.003 * k }; await DT.geo(p); await post('/api/driver/location', p, DH); await sleep(1500); }
if (ride && ride.status !== 'arrived') await post('/api/ride/status', { id: ride.id, status: 'arrived' }, DH);
await sleep(3500);
await PT.shot('yolcu', 'geldi', 'Sürücü geldi', 'Yolcuya bildirim gider; plakayı kontrol edip biner.');

console.log('— Yolculuk');
await DT.click('[data-act="next"]'); await sleep(3000);
await DT.shot('surucu', 'yolculuk', 'Yolculuk başladı', 'Sistem mesafeyi ve bekleme süresini kendisi ölçer.');
for (let i = 1; i <= 6; i++) {
  const k = i / 10, p = { lat: TAKSIM.lat + (ORTAKOY.lat - TAKSIM.lat) * k, lon: TAKSIM.lon + (ORTAKOY.lon - TAKSIM.lon) * k };
  await DT.geo(p); await post('/api/driver/location', p, DH); await sleep(1200);
}
await sleep(2500);
await PT.shot('yolcu', 'yolculuk', 'Yolculukta', 'Taksi haritada canlı ilerler; varış süresi güncellenir.');
await PT.click('[data-act="endreq"]'); await sleep(2500);
await PT.shot('yolcu', 'inecegim', '"Burada ineceğim"', 'Yolcu dilerse yolculuğu bitirme isteği gönderir.');
for (let i = 7; i <= 10; i++) {
  const k = i / 10, p = { lat: TAKSIM.lat + (ORTAKOY.lat - TAKSIM.lat) * k, lon: TAKSIM.lon + (ORTAKOY.lon - TAKSIM.lon) * k };
  await DT.geo(p); await post('/api/driver/location', p, DH); await sleep(1000);
}
await sleep(2500);
ride = await activeRide();
const fare = ride ? Math.max(230, Math.round(ride.fare || 0)) : 400;
await DT.ev(`(function(){var m=document.getElementById('meterIn'); if(!m) return false; m.value='${fare}'; m.dispatchEvent(new Event('input',{bubbles:true})); return true;})()`); await sleep(800);
await DT.shot('surucu', 'taksimetre', 'Taksimetre tutarı', 'Varışta taksimetredeki tutar yazılır; sistem ölçtüğü yolla karşılaştırır.');
const nexts = await DT.ev(`document.querySelectorAll('[data-act="next"]').length`);
await DT.ev(`(function(){var b=document.querySelectorAll('[data-act="next"]'); b[b.length-1].scrollIntoView(); b[b.length-1].click();})()`); await sleep(9000);
let st = await activeRide();
console.log('  bitir düğmesi: ' + nexts + ' · durum: ' + (st ? st.status : 'yok') + ' · uyarı: ' + await DT.ev(`(function(){var w=document.getElementById('meterWarn'); var t=document.getElementById('toast'); return (w?w.textContent:'')+' | '+(t?t.textContent:'');})()`));
if (st && st.status !== 'done') {
  const r = await post('/api/ride/status', { id: st.id, status: 'done', fare, lat: ORTAKOY.lat, lon: ORTAKOY.lon }, DH);
  console.log('  API ile bitir: ' + JSON.stringify(r).slice(0, 200));
  await sleep(4000);
}
await DT.ev('window.scrollTo(0,0)');
await DT.shot('surucu', 'bitti', 'Yolculuk bitti', 'Ödeme yöntemi ve kazanç özeti görünür.');

console.log('— Ödeme ve puan');
await sleep(2500);
await PT.shot('yolcu', 'odeme', 'Ödeme', 'Nakit, kart ya da Hero Cüzdan; istenirse bahşiş eklenir.');
await PT.click('[data-act="star"][data-v="5"]'); await sleep(900);
await PT.shot('yolcu', 'puan', '5 yıldız', 'Yolcu sürücüyü puanlar.');
await PT.click('[data-act="finish"]'); await sleep(3500);
await PT.shot('yolcu', 'tamam', 'Tamamlandı', 'Ödeme onaylandı; yolculuk geçmişte görünür, yolcu yeni çağrıya hazır.');
await sleep(6000);
await DT.click('[data-act="paxstar"][data-v="5"]'); await sleep(2500);
await DT.shot('surucu', 'puan', 'Karşılıklı puan', 'Yolcunun verdiği puan sürücüye yansır; sürücü de yolcuyu puanlar.');
await DT.click('[data-act="cont"]'); await sleep(1500);
await DT.click('[data-act="tab"][data-v="earn"]'); await sleep(3000);
await DT.ev('window.scrollTo(0,0)');
await DT.shot('surucu', 'seviye', 'Kahraman seviyesi', 'Yolculuk ve puanla Acemi Kahraman\'dan Efsane Kahraman\'a yükselir.');

fs.writeFileSync(OUT + '/akis.json', JSON.stringify(steps, null, 1));
console.log('Bitti: yolcu ' + steps.yolcu.length + ', sürücü ' + steps.surucu.length + ' adım');
chrome.kill();
process.exit(0);
