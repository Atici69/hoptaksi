// Headless Chrome + DevTools protokolü ile yolcu ve sürücü uygulamasında tam yolculuk
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { post, admin, JPEG } from './lib.mjs';
const B = process.env.B || 'http://127.0.0.1:3911';
const chromeErr = [];
const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=9333', '--user-data-dir=/tmp/cdp-prof', '--window-size=390,844', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
chrome.stderr.on('data', d => chromeErr.push(String(d)));
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Chrome/DevTools hazır olana kadar bekle; süreç erken çıkarsa nedenini logla
let chromeReady = false;
for (let i = 0; i < 60; i++) {
  if (chrome.exitCode !== null) { console.error('Chrome erken kapandı, çıkış kodu: ' + chrome.exitCode); console.error(chromeErr.join('')); break; }
  try { const r = await fetch('http://127.0.0.1:9333/json/version', { signal: AbortSignal.timeout(3000) }); if (r.ok) { chromeReady = true; break; } } catch (e) { await sleep(500); }
}
if (!chromeReady) {
  console.error('Chrome DevTools 30 saniye içinde hazır olmadı. stderr:'); console.error(chromeErr.join(''));
  try { chrome.kill(); } catch (e) {}
  process.exit(1);
}
let id = 0;
async function tab(url, geo = true) {
  let t = null;
  for (let _try = 0; _try < 3; _try++) {
    try {
      const r = await fetch('http://127.0.0.1:9333/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT', signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      t = await r.json();
      if (t && t.webSocketDebuggerUrl) break;
    } catch (e) { console.error('Sekme oluşturma denemesi ' + (_try + 1) + ' başarısız: ' + e.message); await sleep(1000); }
  }
  if (!t || !t.webSocketDebuggerUrl) throw new Error('Chrome sekmesi oluşturulamadı');
  const ws = new WebSocket(t.webSocketDebuggerUrl); const pend = {}; const logs = [];
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome WebSocket açılışı zaman aşımı')), 15000);
    ws.onopen = () => { clearTimeout(timer); resolve(); };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('Chrome WebSocket bağlantı hatası')); };
  });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; }
    if (m.method === 'Runtime.exceptionThrown') logs.push('HATA: ' + m.params.exceptionDetails.exception?.description?.split('\n')[0]); };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id;
    const timer = setTimeout(() => { delete pend[i]; reject(new Error('Chrome CDP zaman aşımı: ' + method)); }, 15000);
    pend[i] = m => {
      clearTimeout(timer);
      if (m.error) reject(new Error('Chrome CDP hatası (' + method + '): ' + JSON.stringify(m.error)));
      else resolve(m);
    };
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  await send('Runtime.enable'); await send('Page.enable');
  // uygulama Türkçe sınanır (dil seçeneği ayrıca: tests/i18n.mjs)
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "try {\n  window.__HERO_MAPS_TEST_MODE = true;\n  localStorage.setItem('hero_lang', 'tr');\n  var __heroFetch = window.fetch.bind(window);\n  window.fetch = function(input, init) {\n    var url = typeof input === 'string' ? input : (input && input.url) || '';\n    var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();\n    var body = init && init.body;\n    if (method === 'POST' && /\\/api\\/ride\\/accept(?:\\?|$)/.test(url)) {\n      try { window.__e2eAcceptedRideId = JSON.parse(body || '{}').id || ''; } catch (e) {}\n    }\n    var pending = __heroFetch(input, init);\n    if (method === 'POST' && /\\/api\\/ride(?:\\?|$)/.test(url)) {\n      pending.then(function(response) {\n        response.clone().json().then(function(data) {\n          if (data && data.ok && data.id) window.__e2eRideId = data.id;\n        }).catch(function() {});\n      }).catch(function() {});\n    }\n    if (method === 'GET' && /\\/api\\/ride\\?id=/.test(url)) {\n      pending.then(function(response) {\n        response.clone().json().then(function(data) {\n          window.__e2eLastRidePoll = { http: response.status, data: data };\n        }).catch(function() {});\n      }).catch(function() {});\n    }\n    return pending;\n  };\n} catch (e) {}" });
  if (geo) {
    await send('Browser.grantPermissions', { origin: B, permissions: ['geolocation'] });
    await send('Emulation.setGeolocationOverride', { latitude: 41.0369, longitude: 28.9855, accuracy: 10 });
  } else {
    await send('Browser.resetPermissions');
    await send('Emulation.setGeolocationOverride', {});   // konum yok
    // Önceki test sekmelerinden kalan son konum/pickup bilgisi bu senaryoya taşınmasın.
    await send('Storage.clearDataForOrigin', { origin: B, storageTypes: 'all' });
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url }); await sleep(2500);
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };
  const click = async (sel) => { const ok = await ev(`(function(){var e=document.querySelector(${JSON.stringify(sel)}); if(!e) return false; e.click(); return true;})()`); if (!ok) throw new Error('bulunamadı: ' + sel); await sleep(400); };
  const text = () => ev('document.body.innerText');
  const shot = async (f) => {
    try {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      (await import('node:fs')).writeFileSync(f, Buffer.from(r.result.data, 'base64'));
    } catch (e) {
      // Ekran görüntüsü yardımcı çıktıdır; yakalama zaman aşımı yolculuk testini düşürmemeli.
      console.warn('Ekran görüntüsü atlandı: ' + e.message);
    }
  };
  return { ev, click, text, shot, logs, send };
}
// Varış seçimi: arama kutusuna yazıp listeden İstanbul Havalimanı'nı seç (ana sayfadaki kısayollar kaldırıldı)
const pickIst = async (T) => {
  await T.click('[data-act="search"]'); await sleep(400);
  await T.ev(`(function(){var q=document.getElementById('q'); q.value='İstanbul Havalimanı'; q.dispatchEvent(new Event('input',{bubbles:true}));})()`); await sleep(600);
  await T.click('[data-act="pick"][data-id="ist"]');
};
const steps = []; const ok = (n, c, info = '') => { steps.push([n, !!c]); console.log((c ? '  ✓ ' : '  ✗ ') + n + (c ? '' : '  → ' + info)); };
// Önceki entegrasyon senaryolarının bıraktığı açık çağrılar yeni sürücüye teklif edilmemeli.
// E2E kendi çağrı-eşleşme akışını sınar; bu nedenle yalnızca yerel CI SQLite veritabanındaki
// bekleyen test çağrılarını kapatıp senaryoyu temiz bir kuyrukla başlatır.
if (process.env.DB_PATH) {
  const db = new DatabaseSync(process.env.DB_PATH);
  db.prepare("UPDATE rides SET status = 'cancelled', updated = ? WHERE status = 'searching'").run(Date.now());
  db.close();
} else {
  throw new Error('E2E izolasyonu için DB_PATH tanımlı olmalı.');
}
try {
  const A = await admin();
  const d = await post('/api/admin/drivers', { name: 'Deneme Sürücü', email: 'e2e@test.com', phone: '05320000099', password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 EE 299', brand: 'Fiat', model: 'Egea', color: 'Sarı', class: 'standart' }, A);
  await post('/api/admin/driver/update', { id: d.id, fields: { nav: 'yandex' } }, A);
  await post('/api/admin/driver/photo', { id: d.id, data: JPEG }, A);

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
  await pickIst(N); await sleep(500);
  await N.ev(`document.getElementById('meName')||0`);
  console.log('— Yolcu uygulaması');
  const P = await tab(B + '/');
  // Taban harita: OpenFreeMap Positron (vektör) çizildi mi, yoksa yedek OSM karolarına mı düştü? (bilgi amaçlı, testi düşürmez)
  await sleep(4000);
  console.log('  ℹ harita: ' + await P.ev(`(function(){var c=document.getElementById('map'); return c && c.querySelector('.gm-style') ? 'Google Maps DOM hazır' : 'Google Maps DOM yok'; })()`));
  await sleep(1500);
  const it = await P.text();
  ok('telefon konumu alınır', !it.includes('Konum alınıyor') && !it.includes('Alınış noktasını seç'), it.slice(0, 160));
  if (await P.ev('!!window.L')) {
    await P.click('[data-act="setpickup"]');
    ok('alınış noktası için "Haritadan seç" seçeneği var', !!(await P.ev(`!!document.querySelector('[data-act="mappick"]')`)));
    await P.click('[data-act="mappick"]'); await sleep(1500);
    ok('haritadan seçim ekranı açılır', (await P.text()).includes('Alınış noktası burası'));
    await P.shot('/tmp/e2e-0-haritadan-sec.png');
    const beforePick = await P.ev(`JSON.stringify({phase:window.S&&S.phase,at:window.S&&S.pickAt,hasMap:!!window.L,center:(window.__heroMapDebugCenter||null)})`);
    await P.click('[data-act="pickok"]'); await sleep(800);
    const afterPick = await P.ev(`JSON.stringify({phase:window.S&&S.phase,at:window.S&&S.pickAt,search:!!document.querySelector('[data-act="search"]'),picker:!!document.querySelector('[data-act="pickok"]'),mapError:window.__heroMapsError||null,body:document.body.innerText.slice(0,500),pickButton:document.querySelector('[data-act="pickok"]')&&document.querySelector('[data-act="pickok"]').outerHTML})`); console.log('  ℹ haritadan seçim tanısı: '+afterPick+' · JS: '+P.logs.join(' | '));
    ok('haritadan seçilen nokta alınış noktası olur', !(await P.text()).includes('Alınış noktasını seç') && !!(await P.ev(`!!document.querySelector('[data-act="search"]')`)), 'önce='+beforePick+' sonra='+afterPick);
  } else console.log('  (harita kütüphanesi yüklenemedi; haritadan seçim adımı atlandı)');
  await pickIst(P).catch(async e => { console.log((await P.text()).slice(0, 300)); throw e; }); await sleep(800);
  ok('üye girişi yokken çağrı engellenir, üyelik formu açılır', (await (async () => { await P.click('[data-act="order"]'); return !!(await P.ev(`!!document.getElementById('regEmail')`)); })()));
  ok('SMS ile giriş "yakında" olarak kapalı görünür', (await P.text()).includes('SMS kodu ile giriş · yakında'));
  ok('üyelik formu ad soyad ve telefon istemez', !(await P.ev(`!!(document.getElementById('regName')||document.getElementById('regPhone'))`)));
  await P.ev(`document.getElementById('regEmail').value='ayse@test.com'; document.getElementById('regPw').value='ayse12345';`);
  await P.click('[data-act="register"]'); await sleep(300);
  ok('KVKK metni okunmadan üyelik tamamlanamaz', (await P.text()).includes('KVKK'));
  await P.click('[data-act="kvkk-open"]'); await sleep(500);
  await P.ev(`document.getElementById('kvkkScroll').scrollTop=document.getElementById('kvkkScroll').scrollHeight`); await sleep(250);
  ok('KVKK metni sonuna kadar kaydırılınca okudum düğmesi açılır', !(await P.ev(`document.getElementById('kvkkDone').disabled`)));
  await P.click('[data-act="kvkk-done"]');
  await P.ev(`document.getElementById('regKvkk').checked=true; document.getElementById('regTerms').checked=true`);
  await P.shot('/tmp/e2e-1b-yolcu-uyelik.png');
  await P.click('[data-act="register"]'); await sleep(1000);
  ok('üye olunca onay ekranına geri dönülür', !!(await P.ev(`!!document.querySelector('[data-act="order"]')`)), (await P.text()).slice(0, 200));
  const conf = await P.text();
  ok('onay ekranında tarife ve tahmini ücret görünür', conf.includes('Tahmini ücret') && /₺/.test(conf) && (await P.ev(`(document.querySelector('details.kp-how')||{}).textContent||''`)).includes('Açılış'));
  await P.shot('/tmp/e2e-2-yolcu-onay.png');
  // Ödeme yöntemi çağrı verilirken seçilir; sürücü kabul ettikten sonra değiştirilemez (ödeme kilidi)
  for (let i = 0; i < 3 && !(await P.ev(`/nakit/i.test((document.querySelector('[data-act="pay"]')||{}).textContent||'')`)); i++) { await P.click('[data-act="pay"]'); await sleep(200); }
  ok('çağrıdan önce ödeme yöntemi nakit seçilir', !!(await P.ev(`/nakit/i.test((document.querySelector('[data-act="pay"]')||{}).textContent||'')`)));
  await P.click('[data-act="order"]'); await sleep(1500);
  ok('çağrı sunucuya düşer', /aranıyor|SÜRÜCÜ ARANIYOR/i.test(await P.text()), (await P.text()).slice(0, 200));
  await P.shot('/tmp/e2e-3-yolcu-araniyor.png');

  console.log('— Eşleşme ve yolculuk');
  // Sürücü beslemesi birden fazla açık çağrı döndürebilir. İlk görünen çağrı
  // yolcunun az önce oluşturduğu çağrı olmayabilir; yalnızca aynı ID'yi kabul et.
  const passengerRequestedRideId = await P.ev('String(window.__e2eRideId || "")');
  let targetRideVisible = false;
  for (let i = 0; i < 100; i++) {
    const currentDriverRideId = await D.ev('String(S.ride && S.ride.id || "")');
    const acceptEnabled = await D.ev("!!document.querySelector('[data-act=\"accept\"]:not(:disabled)')");
    if (passengerRequestedRideId && currentDriverRideId === passengerRequestedRideId && acceptEnabled) {
      targetRideVisible = true;
      break;
    }
    await sleep(250);
  }
  ok('sürücüye yolcunun oluşturduğu aynı çağrı gelir', targetRideVisible,
    'yolcu=' + passengerRequestedRideId + ' sürücü-ekranı=' + await D.ev('String(S.ride && S.ride.id || "")'));
  ok('çağrıda yolcuya uzaklık görünür', targetRideVisible && (await D.text()).includes('Yolcuya uzaklığın'));
  if (targetRideVisible) {
    await D.click('[data-act="accept"]'); await sleep(1500);
  }
  const driverAcceptedRideId = await D.ev('String(window.__e2eAcceptedRideId || "")');
  ok('sürücü yolcunun açtığı aynı çağrıyı kabul eder', !!passengerRequestedRideId && passengerRequestedRideId === driverAcceptedRideId,
    'yolcu=' + passengerRequestedRideId + ' sürücü=' + driverAcceptedRideId);
  ok('sürücü çağrıyı kabul eder', ['accepted', 'arriving', 'arrived'].includes(await D.ev('S.ride && S.ride.status')), await D.ev('S.ride && S.ride.status')); // binme noktasındaysa hemen "geldi" olur
  await D.shot('/tmp/e2e-4-surucu-yolculuk.png');
  ok('yol tarifi seçilen navigasyonla (Yandex)', (await D.text()).includes('Yandex Navigasyon'));
  await sleep(3000);
  // Yolcu uygulaması gizli sekmede seyrek sorar; ekrana gelince hemen yeniler (gerçek kullanımdaki gibi öne getirilir)
  // Sekmeyi gerçek görünür duruma getir; uygulamanın kendi visibilitychange/poll akışını kullan.
  await P.send('Emulation.setPageVisibilityState', { visibilityState: 'visible' }).catch(() => {});
  await P.send('Page.bringToFront');
  let pt = '';
  let passengerMatched = false;
  for (let i = 0; i < 15; i++) {
    await sleep(1000);
    pt = await P.text();
    if (pt.includes('34 EE 299') && pt.includes('Deneme Sürücü')) { passengerMatched = true; break; }
  }
  ok('yolcu sürücüyü ve plakayı görür', passengerMatched, pt.slice(0, 300));
  ok('yolcu sürücünün fotoğrafını görür', await P.ev(`(function(){var i=document.querySelector('.dava img'); return !!(i && i.complete && i.naturalWidth > 0);})()`), await P.ev(`(document.querySelector('.dava')||{}).outerHTML`));
  console.log('  ℹ yolcu API yoklama tanısı: ' + String(await P.ev(`JSON.stringify(window.__e2eLastRidePoll || null)`)));
  console.log('  ℹ yolculuk kimlikleri: ' + JSON.stringify({ passengerRequestedRideId, driverAcceptedRideId }));
  const live = await (await fetch(B + '/api/admin/driver?id=' + d.id, { headers: A, signal: AbortSignal.timeout(15000) })).json();
  ok('sürücünün canlı konumu sunucuya ve yolcuya gider', live.driver.last_lat != null && Math.abs(live.driver.last_lat - 41.0369) < 0.01, JSON.stringify([live.driver.last_lat, live.driver.last_lon]));
  console.log('— Mesajlaşma');
  await D.send('Page.bringToFront'); await sleep(500);
  await D.click('[data-act="msg"]'); await sleep(800);
  ok('sürücü mesaj penceresini açar', await D.ev(`!!document.querySelector('#chatOv.on')`));
  await D.ev(`[...document.querySelectorAll('#chatOv [data-chat="quick"]')].find(b => b.textContent.includes('Geldim')).click()`); await sleep(1200);
  ok('sürücü hazır mesaj gönderir', (await D.ev(`document.getElementById('chatList').innerText`)).includes('Geldim, bekliyorum'));
  await D.shot('/tmp/e2e-5a-surucu-mesaj.png');
  await D.click('[data-chat="close"]');
  await P.send('Page.bringToFront'); await sleep(4000);
  ok('yolcuya okunmamış mesaj rozeti gelir', (await P.ev(`(document.querySelector('[data-act="msg"] .cbadge')||{}).textContent`)) === '1', await P.ev(`document.body.innerText.slice(0,300)`));
  await P.click('[data-act="msg"]'); await sleep(1200);
  ok('yolcu sürücünün mesajını görür', (await P.ev(`document.getElementById('chatList').innerText`)).includes('Geldim, bekliyorum'));
  await P.ev(`document.getElementById('chatIn').value='Kapının önündeyim, mavi montluyum'; document.getElementById('chatForm').requestSubmit();`); await sleep(1200);
  ok('yolcu yazıp gönderir', (await P.ev(`document.getElementById('chatList').innerText`)).includes('mavi montluyum'));
  await P.shot('/tmp/e2e-5b-yolcu-mesaj.png');
  await P.click('[data-chat="close"]');
  await sleep(300);
  ok('mesaj okununca rozet kalkar', !(await P.ev(`!!document.querySelector('[data-act="msg"] .cbadge')`)), await P.ev(`[...document.querySelectorAll('[data-act="msg"]')].map(b=>b.outerHTML).join(' | ') + ' · ov=' + !!document.querySelector('#chatOv.on')`));
  await D.send('Page.bringToFront'); await sleep(4000);
  console.log('  ℹ sürücü mesaj sonrası tanı: ' + await D.ev(`JSON.stringify({status:S.ride&&S.ride.status,rideId:!!(S.ride&&S.ride.id),tab:S.tab,view:document.body.innerText.slice(0,260),msgButtons:[...document.querySelectorAll('[data-act="msg"]')].length,chatOpen:!!document.querySelector('#chatOv.on')})`));
  await D.click('[data-act="msg"]'); await sleep(1200);
  ok('sürücü yolcunun cevabını görür', (await D.ev(`document.getElementById('chatList').innerText`)).includes('mavi montluyum'));
  await D.click('[data-chat="close"]');
  // Sürücünün GPS'i binme noktasına ulaştığında sunucu durumu "arrived" yapar.
  // E2E'de gerçek GPS hareketini, yolcunun seçtiği alınış koordinatına bir konum
  // güncellemesi göndererek deterministik biçimde simüle et.
  const pickupPoint = await P.ev(`(function(){var r=window.__e2eLastRidePoll&&window.__e2eLastRidePoll.data&&window.__e2eLastRidePoll.data.ride;if(r&&Number.isFinite(Number(r.pickup_lat))&&Number.isFinite(Number(r.pickup_lon))&&r.pickup_lat!==null&&r.pickup_lon!==null)return JSON.stringify({lat:Number(r.pickup_lat),lon:Number(r.pickup_lon)});var p=PICKUP||{};var lat=typeof p.lat==='function'?p.lat():p.lat;var lon=typeof p.lon==='function'?p.lon():(typeof p.lng==='function'?p.lng():(p.lon!=null?p.lon:p.lng));return JSON.stringify({lat:Number(lat),lon:Number(lon)});})()`);
  const driverToken = await D.ev('String(DTOKEN || "")');
  const arrival = await fetch(B + '/api/driver/location', {
    method:'POST',
    headers:{'content-type':'application/json','x-driver-token':driverToken},
    body:pickupPoint && JSON.stringify({...JSON.parse(pickupPoint),acc:10})
  }).then(async r=>({status:r.status,body:await r.json()}));
  // Sunucu konumu kaydedip durumu "arrived" yapar; sürücü arayüzü bunu kendi
  // periyodik yoklamasında alır. HTTP yanıtından hemen sonra eski istemci durumunu
  // okumak yarış koşulu oluşturmasın: arayüzün sunucu durumunu almasını bekle.
  let driverArrivalStatus = '';
  for (let i = 0; i < 30; i++) {
    driverArrivalStatus = await D.ev('String(S.ride && S.ride.status || "")');
    if (driverArrivalStatus === 'arrived') break;
    await sleep(500);
  }
  ok('sürücü konumu binme noktasına ulaşınca sunucu varışı kaydeder',
    arrival.status===200 && arrival.body.ok && driverArrivalStatus==='arrived',
    JSON.stringify({pickupPoint,response:arrival,driverStatus:driverArrivalStatus}));
  await P.send('Page.bringToFront'); await sleep(500);
  await P.shot('/tmp/e2e-5-yolcu-surucu-yolda.png');
  ok('yolcu ekranında yolculuğu başlat düğmesi yok', !(await P.ev(`!!document.querySelector('[data-act="start"]')`)));
  ok('yolcuya başlatma yetkisinin sürücüde olduğu açıklanır', (await P.text()).includes('sürücün yolculuğu başlatacak'));
  const passengerToken = await P.ev('String(window.__e2ePassengerToken || "")');
  const passengerRideId = await P.ev('String(window.__e2eRideId || "")');
  const passengerStartAttempt = await fetch(B + '/api/ride/start', {
    method:'POST',
    headers:{'content-type':'application/json','x-passenger-token':passengerToken},
    body:JSON.stringify({id:passengerRideId})
  }).then(async r=>({status:r.status,body:await r.json()}));
  ok('sunucu yolcunun yolculuğu başlatma isteğini reddeder',
    passengerStartAttempt.status===403 && passengerStartAttempt.body.error==='Yolculuğu yalnızca sürücü başlatabilir'
      && (await D.ev('S.ride && S.ride.status'))==='arrived',
    JSON.stringify(passengerStartAttempt));
  ok('kabulden sonra tek adım: "Yolculuğu başlat"', (await D.ev(`document.querySelector('[data-act="next"]').textContent`)).includes('Yolculuğu başlat'));
  await D.click('[data-act="next"]'); await sleep(1500);
  ok('sürücü yolculuğu başlatır', (await D.ev('S.ride && S.ride.status')) === 'riding');
  ok('aktif yolculukta tek ana işlem taksimetre tutarıyla bitirme', (await D.ev(`document.querySelectorAll('[data-act="next"]').length===1 && document.querySelector('[data-act="next"]').textContent`)).includes('Bitir · tutarı gönder'));
  ok('sade aktif yolculuk ekranında yalnızca taksimetre girişi ve otomatik geçiş bilgisi görünür', await D.ev(`!!document.querySelector('#meterIn') && !document.querySelector('#hgsIn') && !document.querySelector('#tripLive') && !!document.querySelector('#tollLive')`));
  ok('navigasyon küçük harita köşesinde', await D.ev(`!!document.querySelector('.map-nav[data-act="navgo"]')`));
  await P.send('Page.bringToFront'); await sleep(2500);
  const tripScreen = await P.text();
  ok('yolcu ekranı yolculuk sürüyor gösterir', tripScreen.includes('Yolculuğun devam ediyor') && await P.ev(`document.body.classList.contains('riding')`), tripScreen.slice(0, 240));
  ok('yolculuk sırasında sürücü adı ve plakası görünür', (await P.text()).includes('Deneme Sürücü') && (await P.text()).includes('34 EE 299'));
  // Araç yol alıyor; Chrome'un geolocation override'ı bazı headless sürümlerde
  // watchPosition callback'ini yeniden tetiklemeyebiliyor. Gerçek uygulamanın GPS
  // callback'i olan onFix'i örnek koordinatlarla çağır; böylece LAST/sendLoc ve
  // kimlik doğrulamalı /driver/location isteği aynen uygulama akışından geçer.
  await D.send('Page.bringToFront');
  let locationSamplesSent = 0;
  // startTrip sunucu tarafında sürücünün son kaydedilmiş konumunu kullanır.
  // Varış testi bu konumu doğrudan pickupPoint'e güncellediği için Chrome'daki
  // LAST eski kalabilir; hareket simülasyonu aynı sunucu başlangıcından başlamalı.
  const tripOrigin = pickupPoint ? JSON.parse(pickupPoint) : null;
  if (!tripOrigin || !Number.isFinite(tripOrigin.lat) || !Number.isFinite(tripOrigin.lon)) {
    throw new Error('E2E: yolculuk başlangıcı için geçerli alınış GPS koordinatı yok');
  }
  for (let i = 1; i <= 3; i++) {
    const beforeSent = Number(await D.ev('Number(lastSent || 0)')) || 0;
    const lat = tripOrigin.lat + i * 0.00008, lon = tripOrigin.lon + i * 0.00008;
    const triggered = await D.ev(`(function(){
      if (typeof onFix !== 'function') return false;
      onFix({coords:{latitude:${lat},longitude:${lon},accuracy:10}});
      return true;
    })()`);
    let delivered = false;
    if (triggered) {
      for (let j = 0; j < 24; j++) {
        await sleep(250);
        const sentAt = Number(await D.ev('Number(lastSent || 0)')) || 0;
        if (sentAt > beforeSent) { delivered = true; break; }
      }
    }
    if (delivered) locationSamplesSent++;
    // sendLoc, yolculuk sırasında konumları en az 4 sn arayla gönderir.
    if (i < 3) await sleep(4500);
  }
  let trip = 'null';
  // Konum POST'ları tamamlandıktan sonra sürücü ekranının periyodik API yoklaması
  // ölçüm özetini alana kadar bekle; istemcinin eski S.ride nesnesini okumayalım.
  for (let i = 0; i < 24; i++) {
    trip = await D.ev('JSON.stringify(S.ride && S.ride.trip || null)');
    if (trip && trip !== 'null') break;
    await sleep(500);
  }
  ok('sistem yolculuk ölçümünü arka planda toplar',
    locationSamplesSent === 3 && !!trip && trip !== 'null',
    JSON.stringify({locationSamplesSent,trip}));
  const measuredFare = Math.round(Number(await D.ev('S.ride && S.ride.trip && S.ride.trip.fare || 0')));
  const enteredFare = Math.max(measuredFare, Math.round(Number(await D.ev('meterRange(S.ride).lo || 0'))));
  const fareEntry = await D.ev(`(function(){var i=document.querySelector('#meterIn');if(!i)return false;i.value=String(${enteredFare});i.dispatchEvent(new Event('input',{bubbles:true}));var h=document.querySelector('#hgsIn');if(h){h.value='0';h.dispatchEvent(new Event('input',{bubbles:true}));}return S.meter===i.value && !document.querySelector('[data-act="next"]').disabled;})()`);
  ok('GPS ölçümü tamamlandıktan sonra geçerli taksimetre tutarı girilince bitiş açılır', enteredFare > 0 && fareEntry, JSON.stringify({enteredFare,fareEntry,ride:await D.ev('JSON.stringify({min:S.ride.meterMin,max:S.ride.meterMax,trip:S.ride.trip})') }));
  await D.click('[data-act="next"]'); await sleep(1800);
  ok('sürücü girdiği taksimetre tutarıyla yolculuğu bitirir', !!(await D.ev('S.summary')), JSON.stringify(await D.ev('S.summary')));
  await P.send('Page.bringToFront'); await sleep(3000);
  ok('yolcu tutarı görür', (await P.text()).includes('Taksimetre tutarı'));
  await P.shot('/tmp/e2e-6-yolcu-odeme.png');
  await P.click('[data-act="tip"][data-v="50"]'); await P.click('[data-act="star"][data-v="5"]');
  await P.click('[data-act="paym"][data-v="nakit"]');
  await P.click('[data-act="finish"]'); await sleep(1500);
  await sleep(3000);
  ok('sürücü ödeme onayını görür', (await D.text()).includes('onaylandı'));
  await D.shot('/tmp/e2e-7-surucu-ozet.png');

  // Ödeme onayından sonra özet ekranı açıkken sürücü yeni normal çağrıyı otomatik almalı.
  await P.ev(`window.__afterPaidResult='pending'; var pk=(typeof PICKUP!=='undefined'&&PICKUP)||{label:'Gümüşsuyu',lat:41.0369,lon:28.9855}; var dst=S.dest||{name:'İstanbul Havalimanı',lat:41.2753,lon:28.7519}; api('/ride',{method:'POST',body:{pickup:pk.label||'Gümüşsuyu',dest_label:dst.name||'İstanbul Havalimanı',vehicle:S.vehicle||'standart',fare:S.fare||100,dist:S.dist||5,dur:S.dur||15,client:(S.me&&S.me.name)||'Ayşe',client_phone:(S.me&&S.me.phone)||'05320000000',pickup_lat:pk.lat||41.0369,pickup_lon:pk.lon||28.9855,dest_lat:dst.lat||41.2753,dest_lon:dst.lon||28.7519,stops:[],pay:'nakit'}}).then(function(r){window.__afterPaidResult=JSON.stringify({ok:r&&r.ok,id:r&&r.id,error:r&&r.error,status:r&&r.__status})}).catch(function(e){window.__afterPaidResult='EX:'+String(e)}); 'started'`);
  await sleep(1000);
  const afterPaidText = await P.ev('window.__afterPaidResult || "missing"');
  let afterPaid = {};
  try { afterPaid = JSON.parse(afterPaidText); } catch(e) {}
  const afterPaidId = afterPaid.ok ? String(afterPaid.id||'') : '';
  ok('ödeme sonrası deneme çağrısı oluşturulur', !!afterPaidId, String(afterPaidText));
  await sleep(6000);
  ok('ödeme sonrası özet ekranı açıkken yeni normal çağrı otomatik sürücüye gelir',
    !!afterPaidId && (await D.ev('S.ride && S.ride.id')) === afterPaidId,
    await D.ev('JSON.stringify({ride:S.ride&&S.ride.id,summary:!!S.summary,online:S.online})'));
  if(afterPaidId) await P.ev(`api('/ride/cancel',{method:'POST',body:{id:${JSON.stringify(afterPaidId)}}})`);
  await sleep(1200);

  console.log('— Sonrası');
  await P.click('[data-act="tab"][data-tab="trips"]');
  ok('yolculuk geçmişe düşer', (await P.text()).includes('İstanbul Havalimanı'));
  await P.click('[data-act="lost"]');
  await P.ev(`document.getElementById('lostDesc').value='Siyah şemsiye arka koltukta';`);
  await P.click('[data-act="lostsend"]'); await sleep(1200);
  const det = await (await fetch(B + '/api/admin/driver?id=' + d.id, { headers: A })).json();
  ok('kayıp eşya bildirimi yöneticiye ve sürücüye bağlanır', det.lost.length === 1 && det.lost[0].contact.includes('ayse@test.com'));
  ok('yönetici yolculuğu, bahşişi ve puanı görür', det.trips[0].status === 'done' && det.trips[0].tip === 50 && det.trips[0].stars === 5);
  await D.click('[data-act="tab"][data-v="earn"]'); await sleep(1500);
  ok('sürücü kazanç ekranında komisyon oranını görür', /Komisyon sabit %8/.test(await D.text()));
  await D.shot('/tmp/e2e-8-surucu-kazanc.png');
  console.log('— Hesap');
  await P.click('[data-act="tab"][data-tab="acc"]');
  ok('hesap ekranında üyelik bilgileri görünür', (await P.text()).includes('ayse@test.com'));
  await P.shot('/tmp/e2e-9-yolcu-hesap.png');
  await P.click('[data-act="logout"]');
  await P.click('[data-act="authmode"][data-v="forgot"]');
  await P.ev(`document.getElementById('fgEmail').value='ayse@test.com'`);
  await P.click('[data-act="forgot"]'); await sleep(1000);
  ok('şifremi unuttum bağlantı gönderir', (await P.text()).includes('şifre yenileme bağlantısı gönderildi'));
  await P.shot('/tmp/e2e-10-yolcu-sifremi-unuttum.png');
  const fs = await import('node:fs');
  const out = process.env.OUTBOX || '/tmp/outbox.jsonl';
  const link = fs.existsSync(out) ? (fs.readFileSync(out, 'utf8').match(/\/sifre-yenile\?t=[0-9a-f]{64}/g) || []).pop() : null;
  if (link) {
    const R = await tab(B + link);
    ok('yenileme sayfası açılır', (await R.text()).includes('Yeni şifre belirle'));
    await R.ev(`document.getElementById('pw1').value='yeniayse99'; document.getElementById('pw2').value='yeniayse99';`);
    await R.click('#btn'); await sleep(1000);
    ok('yeni şifre kaydedilir', (await R.text()).includes('Şifren değişti'));
    await R.shot('/tmp/e2e-11-sifre-yenile.png');
    await P.click('[data-act="authmode"][data-v="login"]');
    await P.ev(`document.getElementById('lgEmail').value='ayse@test.com'; document.getElementById('lgPw').value='yeniayse99';`);
    await P.click('[data-act="login"]'); await sleep(1000);
    ok('yeni şifreyle giriş yapılır', (await P.text()).includes('Çıkış yap'));
    P.logs.push(...R.logs);
  } else ok('yenileme e-postası (MAIL_OUTBOX) bulundu', false, out);
  const D2 = await tab(B + '/sofor?cikis');
  await D2.ev(`needLogin()`); await sleep(400);
  await D2.click('#gateForgot');
  await D2.ev(`document.getElementById('forgotEmail').value='e2e@test.com'`);
  await D2.click('#forgotBtn'); await sleep(1000);
  ok('sürücü girişinde şifremi unuttum çalışır', (await D2.text()).includes('şifre yenileme bağlantısı gönderildi'));
  await D2.shot('/tmp/e2e-12-surucu-sifremi-unuttum.png');
  const errs = [...P.logs, ...D.logs].filter(l => !/leaflet|L is not defined|Failed to fetch/i.test(l));
  ok('sayfalarda JavaScript hatası yok', !errs.length, errs.join(' | '));
} catch (e) { console.log('  ✗ Test durdu: ' + e.message); steps.push(['durdu', false]); }
chrome.kill();
const f = steps.filter(s => !s[1]).length; console.log(`\n${steps.length - f} geçti, ${f} kaldı`); process.exit(f ? 1 : 0);
