// Headless Chrome + DevTools protokolü ile yolcu ve sürücü uygulamasında tam yolculuk
import { spawn } from 'node:child_process';
import { post, admin } from './lib.mjs';
const B = process.env.B || 'http://127.0.0.1:3911';
const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=9333', '--user-data-dir=/tmp/cdp-prof', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 40; i++) { try { await fetch('http://127.0.0.1:9333/json/version'); break; } catch (e) { await sleep(500); } }
let id = 0;
async function tab(url, geo = true) {
  const t = await (await fetch('http://127.0.0.1:9333/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl); const pend = {}; const logs = [];
  await new Promise(r => ws.onopen = r);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; }
    if (m.method === 'Runtime.exceptionThrown') logs.push('HATA: ' + m.params.exceptionDetails.exception?.description?.split('\n')[0]); };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  if (geo) {
    await send('Browser.grantPermissions', { origin: B, permissions: ['geolocation'] });
    await send('Emulation.setGeolocationOverride', { latitude: 41.0369, longitude: 28.9855, accuracy: 10 });
  } else {
    await send('Browser.resetPermissions');
    await send('Emulation.setGeolocationOverride', {});   // konum yok
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url }); await sleep(2500);
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };
  const click = async (sel) => { const ok = await ev(`(function(){var e=document.querySelector(${JSON.stringify(sel)}); if(!e) return false; e.click(); return true;})()`); if (!ok) throw new Error('bulunamadı: ' + sel); await sleep(400); };
  const text = () => ev('document.body.innerText');
  const shot = async (f) => { const r = await send('Page.captureScreenshot', { format: 'png' }); (await import('node:fs')).writeFileSync(f, Buffer.from(r.result.data, 'base64')); };
  return { ev, click, text, shot, logs, send };
}
const steps = []; const ok = (n, c, info = '') => { steps.push([n, !!c]); console.log((c ? '  ✓ ' : '  ✗ ') + n + (c ? '' : '  → ' + info)); };
try {
  const A = await admin();
  const d = await post('/api/admin/drivers', { name: 'Deneme Sürücü', email: 'e2e@test.com', phone: '05320000099', password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 EE 299', brand: 'Fiat', model: 'Egea', color: 'Sarı', class: 'standart' }, A);
  await post('/api/admin/driver/update', { id: d.id, fields: { nav: 'yandex' } }, A);

  console.log('— Sürücü uygulaması');
  const D = await tab(B + '/sofor');
  ok('giriş ekranı açılır', (await D.text()).includes('Sürücü girişi'));
  await D.ev(`document.getElementById('gateEmail').value='e2e@test.com'; document.getElementById('gatePw').value='sifre1234';`);
  await D.click('#gateBtn'); await sleep(2000);
  const dt = await D.text();
  ok('e-posta ve şifreyle giriş yapılır', !dt.includes('Yöneticinin seni kaydettiği') || !(await D.ev(`document.getElementById('gate').classList.contains('on')`)));
  ok('sürücü adı ve plakası yöneticiden gelir', (await D.ev(`ME.name + '|' + ME.plate`)) === 'Deneme Sürücü|34 EE 299', await D.ev(`ME.name + '|' + ME.plate`));
  await D.shot('/tmp/e2e-1-surucu.png');

  console.log('— Konum izni yokken');
  const N = await tab(B + '/', false);
  await sleep(3500);
  const nt = await N.text();
  ok('konum yokken sahte konum gösterilmez', !nt.includes('Konumun') && !nt.includes('Gümüşsuyu'), nt.slice(0, 200));
  ok('konum yokken yardım ve "Haritadan seç" gösterilir', /Haritadan seç/.test(nt) && /konum/i.test(nt), nt.slice(0, 300));
  await N.shot('/tmp/e2e-0-konum-yok.png');
  await N.click('[data-act="quick"][data-id="ist"]'); await sleep(500);
  await N.ev(`document.getElementById('meName')||0`);
  console.log('— Yolcu uygulaması');
  const P = await tab(B + '/');
  await sleep(1500);
  const it = await P.text();
  ok('telefon konumu alınır', !it.includes('Konum alınıyor') && !it.includes('Alınış noktasını seç'), it.slice(0, 160));
  if (await P.ev('!!window.L')) {
    await P.click('[data-act="setpickup"]');
    ok('alınış noktası için "Haritadan seç" seçeneği var', !!(await P.ev(`!!document.querySelector('[data-act="mappick"]')`)));
    await P.click('[data-act="mappick"]'); await sleep(1500);
    ok('haritadan seçim ekranı açılır', (await P.text()).includes('Alınış noktası burası'));
    await P.shot('/tmp/e2e-0-haritadan-sec.png');
    await P.click('[data-act="pickok"]'); await sleep(800);
    ok('haritadan seçilen nokta alınış noktası olur', !(await P.text()).includes('Alınış noktasını seç') && !!(await P.ev(`!!document.querySelector('[data-act="search"]')`)));
  } else console.log('  (harita kütüphanesi yüklenemedi; haritadan seçim adımı atlandı)');
  await P.click('[data-act="quick"][data-id="ist"]').catch(async e => { console.log((await P.text()).slice(0, 300)); throw e; }); await sleep(800);
  ok('ad/telefon yokken çağrı engellenir', (await (async () => { await P.click('[data-act="order"]'); return !!(await P.ev(`!!document.getElementById('meName')`)); })()));
  await P.ev(`document.getElementById('meName').value='Ayşe Yılmaz'; document.getElementById('mePhone').value='0555 123 45 67';`);
  await P.click('[data-act="saveme"]'); await sleep(600);
  ok('bilgiler kaydedilince onay ekranına geri dönülür', !!(await P.ev(`!!document.querySelector('[data-act="order"]')`)), (await P.text()).slice(0, 200));
  const conf = await P.text();
  ok('onay ekranında tarife ve tahmini ücret görünür', conf.includes('Açılış') && /₺/.test(conf));
  await P.shot('/tmp/e2e-2-yolcu-onay.png');
  await P.click('[data-act="order"]'); await sleep(1500);
  ok('çağrı sunucuya düşer', /aranıyor|SÜRÜCÜ ARANIYOR/i.test(await P.text()), (await P.text()).slice(0, 200));
  await P.shot('/tmp/e2e-3-yolcu-araniyor.png');

  console.log('— Eşleşme ve yolculuk');
  await sleep(3500);
  ok('sürücüye çağrı gelir', (await D.text()).includes('Kabul et'));
  ok('çağrıda yolcuya uzaklık görünür', (await D.text()).includes('Yolcuya uzaklığın'));
  await D.shot('/tmp/e2e-4-surucu-cagri.png');
  await D.click('[data-act="accept"]'); await sleep(1500);
  ok('sürücü çağrıyı kabul eder', (await D.ev('S.ride && S.ride.status')) === 'accepted');
  ok('yol tarifi seçilen navigasyonla (Yandex)', (await D.text()).includes('Yandex Navigasyon'));
  await sleep(3000);
  const pt = await P.text();
  ok('yolcu sürücüyü ve plakayı görür', pt.includes('34 EE 299') && pt.includes('Deneme Sürücü'), pt.slice(0, 200));
  const live = await (await fetch(B + '/api/admin/driver?id=' + d.id, { headers: A })).json();
  ok('sürücünün canlı konumu sunucuya ve yolcuya gider', live.driver.last_lat != null && Math.abs(live.driver.last_lat - 41.0369) < 0.01, JSON.stringify([live.driver.last_lat, live.driver.last_lon]));
  await P.shot('/tmp/e2e-5-yolcu-surucu-yolda.png');
  for (const want of ['arriving', 'arrived', 'riding']) { await D.click('[data-act="next"]'); await sleep(1200); }
  ok('sürücü yolculuğu başlatır', (await D.ev('S.ride && S.ride.status')) === 'riding');
  await sleep(2500);
  ok('yolcu ekranı yolculuk sürüyor gösterir', (await P.text()).includes('YOLCULUK SÜRÜYOR'));
  const est = await D.ev('S.ride.est');
  await D.ev(`(function(){var i=document.getElementById('meterIn'); i.value='${est}'; i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await D.click('[data-act="next"]'); await sleep(1500);
  ok('sürücü taksimetre tutarını girip bitirir', !!(await D.ev('S.summary')));
  await sleep(3000);
  ok('yolcu tutarı görür', (await P.text()).includes('Taksimetre tutarı'));
  await P.shot('/tmp/e2e-6-yolcu-odeme.png');
  await P.click('[data-act="tip"][data-v="20"]'); await P.click('[data-act="star"][data-v="5"]'); await P.click('[data-act="paym"][data-v="nakit"]');
  await P.click('[data-act="finish"]'); await sleep(1500);
  await sleep(3000);
  ok('sürücü ödeme onayını görür', (await D.text()).includes('onaylandı'));
  await D.shot('/tmp/e2e-7-surucu-ozet.png');

  console.log('— Sonrası');
  await P.click('[data-act="tab"][data-tab="trips"]');
  ok('yolculuk geçmişe düşer', (await P.text()).includes('İstanbul Havalimanı'));
  await P.click('[data-act="lost"]');
  await P.ev(`document.getElementById('lostDesc').value='Siyah şemsiye arka koltukta';`);
  await P.click('[data-act="lostsend"]'); await sleep(1200);
  const det = await (await fetch(B + '/api/admin/driver?id=' + d.id, { headers: A })).json();
  ok('kayıp eşya bildirimi yöneticiye ve sürücüye bağlanır', det.lost.length === 1 && det.lost[0].contact.includes('555'));
  ok('yönetici yolculuğu, bahşişi ve puanı görür', det.trips[0].status === 'done' && det.trips[0].tip === 20 && det.trips[0].stars === 5);
  await D.click('[data-act="tab"][data-v="earn"]'); await sleep(1500);
  ok('sürücü kazanç ekranında komisyonsuz hakkını görür', (await D.text()).includes('49 hakkın kaldı'));
  await D.shot('/tmp/e2e-8-surucu-kazanc.png');
  const errs = [...P.logs, ...D.logs].filter(l => !/leaflet|L is not defined|Failed to fetch/i.test(l));
  ok('sayfalarda JavaScript hatası yok', !errs.length, errs.join(' | '));
} catch (e) { console.log('  ✗ Test durdu: ' + e.message); steps.push(['durdu', false]); }
chrome.kill();
const f = steps.filter(s => !s[1]).length; console.log(`\n${steps.length - f} geçti, ${f} kaldı`); process.exit(f ? 1 : 0);
