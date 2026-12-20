// HeroTaksi görsel denetim: sürücü ve yolcu uygulamasının bütün ekranlarını gerçek uygulama koduyla açar,
// her ekranın görüntüsünü alır ve okunabilirlik ölçümü yapar (kontrast, yazı boyutu, düğme boyutu, taşma).
// Yerel test sunucusu gerekir (tests/BENIOKU.md). Canlı sunucuya dokunmaz; bütün hesaplar test hesabıdır.
//   OUT=raporlar/hero-taksi/sonra node tests/denetim-ekranlar.mjs
// Çıktı: OUT/surucu/*.png, OUT/yolcu/*.png, OUT/olcum.json
// Not: Bu ortam gerçek bir Android cihaz değildir. Aynı web kodu, Android telefon boyutunda (390×844, mobil) başsız
// Chromium'da çalıştırılır. Harita karoları dış adreslerden geldiği için bu ortamda harita alanı boş görünebilir.
process.env.TZ = 'Europe/Istanbul';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { post, admin } from './lib.mjs';
const B = process.env.B || 'http://127.0.0.1:3911';
const OUT = process.env.OUT || '/tmp/denetim';
const AVATAR = process.env.AVATAR_B64 ? fs.readFileSync(process.env.AVATAR_B64, 'utf8').trim() : null;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const T = Date.now();
const TAKSIM = { lat: 41.0369, lon: 28.9855 };
fs.mkdirSync(path.join(OUT, 'surucu'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'yolcu'), { recursive: true });
const MEASURE = {};
const SKIPPED = [];

// ---------- test verisi ----------
const A = await admin();
const demail = 'denetim' + T + '@test.com';
const dr = await post('/api/admin/drivers', { name: 'Ahmet Kahraman', email: demail, phone: '05325550101', password: 'sifre1234' }, A);
await post('/api/admin/vehicle', { driver_id: dr.id, plate: '34 HRO 77', brand: 'Fiat', model: 'Egea', color: 'Sarı', class: 'standart' }, A);
await post('/api/admin/driver/photo', { id: dr.id, data: 'data:image/jpeg;base64,' + (AVATAR || (await import('./lib.mjs')).JPEG) }, A);
const dtok = (await post('/api/driver/login', { email: demail, password: 'sifre1234' })).token;
const DH = { 'x-driver-token': dtok };
await post('/api/driver/location', { lat: TAKSIM.lat + 0.002, lon: TAKSIM.lon - 0.002 }, DH);
const pemail = 'denetimyolcu' + T + '@test.com';
const preg = await post('/api/p/register', { name: 'Ayşe Yılmaz', email: pemail, password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1' });
const PH = { 'x-passenger-token': preg.token };
// Sürücü akışındaki çağrı ayrı bir test yolcusundan gelir (yolcu ekranları temiz başlasın)
const preg2 = await post('/api/p/register', { name: 'Can Demir', email: 'denetimyolcu2' + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1' });
const PH2 = { 'x-passenger-token': preg2.token };
const RIDE = { pickup: 'Taksim Meydanı', dest_label: 'Kadıköy Moda', vehicle: 'standart', fare: 620, dist: 8.6, dur: 26,
  pickup_lat: TAKSIM.lat, pickup_lon: TAKSIM.lon, dest_lat: 40.9840, dest_lon: 29.0270, pay: 'nakit' };

// ---------- tarayıcı ----------
const PORT = 9355;
const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--remote-debugging-port=' + PORT,
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  '--user-data-dir=/tmp/cdp-denetim-' + T, '--disk-cache-dir=/tmp/cdp-denetim-cache-' + T, '--window-size=390,844', '--lang=tr-TR', 'about:blank'],
  { stdio: 'ignore', env: Object.assign({}, process.env, { TZ: 'Europe/Istanbul', LANG: 'tr_TR.UTF-8' }) });
for (let i = 0; i < 60; i++) { try { await fetch('http://127.0.0.1:' + PORT + '/json/version'); break; } catch (e) { await sleep(500); } }
let mid = 0;
// Ekrandaki her yazı ve düğme için okunabilirlik ölçümü (tarayıcıda çalışır)
const AUDIT_JS = `(function(){
  function rgb(s){var m=String(s).match(/rgba?\\(([^)]+)\\)/);if(!m)return null;var p=m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number);return {r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1};}
  function lum(c){function f(v){v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);}return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b);}
  function mix(top,bot){var a=top.a;return {r:top.r*a+bot.r*(1-a),g:top.g*a+bot.g*(1-a),b:top.b*a+bot.b*(1-a),a:1};}
  function bgOf(el){var layers=[];var e=el;var img=false;
    while(e&&e.nodeType===1){var cs=getComputedStyle(e);var c=rgb(cs.backgroundColor);if(cs.backgroundImage&&cs.backgroundImage!=='none')img=true;
      if(c&&c.a>0){layers.push(c);if(c.a>=1)break;}e=e.parentElement;}
    var base={r:255,g:255,b:255,a:1};for(var i=layers.length-1;i>=0;i--)base=mix(layers[i],base);return {c:base,img:img};}
  function vis(el){var r=el.getBoundingClientRect();if(r.width<1||r.height<1)return false;var cs=getComputedStyle(el);
    if(cs.visibility==='hidden'||cs.display==='none'||Number(cs.opacity)===0)return false;
    var e=el;while(e&&e.nodeType===1){var s=getComputedStyle(e);if(Number(s.opacity)===0||s.visibility==='hidden'||s.display==='none')return false;e=e.parentElement;}
    return r.bottom>0&&r.top<innerHeight*3&&r.right>0&&r.left<innerWidth;}
  var W=innerWidth,out={texts:[],buttons:[],overflow:[]};
  var all=document.querySelectorAll('body *');
  for(var i=0;i<all.length;i++){var el=all[i];if(/^(SCRIPT|STYLE|NOSCRIPT|SVG|PATH|svg|path)$/.test(el.tagName))continue;
    var own='';for(var j=0;j<el.childNodes.length;j++){var n=el.childNodes[j];if(n.nodeType===3)own+=n.textContent;}
    own=own.replace(/\\s+/g,' ').trim();
    if(own.length>=2&&vis(el)){var cs=getComputedStyle(el);var fg=rgb(cs.color);var bg=bgOf(el);
      var op=1,e2=el;while(e2&&e2.nodeType===1){op*=Number(getComputedStyle(e2).opacity)||1;e2=e2.parentElement;}
      if(fg){var f=fg.a<1?mix(fg,bg.c):fg;if(op<1)f=mix({r:f.r,g:f.g,b:f.b,a:op},bg.c);var L1=lum(f),L2=lum(bg.c);var cr=(Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05);
        var fs=parseFloat(cs.fontSize),fw=parseInt(cs.fontWeight,10)||400;var large=fs>=24||(fs>=18.66&&fw>=700);
        out.texts.push({t:own.slice(0,60),fs:fs,fw:fw,cr:Math.round(cr*100)/100,need:large?3:4.5,img:bg.img,tag:el.tagName.toLowerCase(),cls:String(el.className||'').slice(0,40)});}}
    var tag=el.tagName;var isBtn=tag==='BUTTON'||(tag==='A'&&el.getAttribute('href'))||el.getAttribute('role')==='button'||(tag==='INPUT'&&/^(checkbox|radio|submit|button)$/.test(el.type));
    if(isBtn&&vis(el)){var r=el.getBoundingClientRect();out.buttons.push({t:(el.innerText||el.getAttribute('aria-label')||el.value||'').replace(/\\s+/g,' ').trim().slice(0,40),w:Math.round(r.width),h:Math.round(r.height),fs:parseFloat(getComputedStyle(el).fontSize),disabled:!!el.disabled});}
    if(vis(el)){var rr=el.getBoundingClientRect();if(rr.right>W+2&&rr.left<W&&getComputedStyle(el).position!=='fixed'&&rr.width<W*3){out.overflow.push({tag:el.tagName.toLowerCase(),cls:String(el.className||'').slice(0,40),right:Math.round(rr.right),t:(el.innerText||'').slice(0,40)});}}
  }
  out.docW=document.documentElement.scrollWidth;out.W=W;
  return JSON.stringify(out);
})()`;
async function tab(url, ls, geo = true) {
  const t = await (await fetch('http://127.0.0.1:' + PORT + '/json/new?about:blank', { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl); const pend = {}; const errs = [];
  await new Promise(r => ws.onopen = r);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; }
    if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description?.split('\n')[0]);
    if (m.method === 'Page.javascriptDialogOpening') { send('Page.handleJavaScriptDialog', { accept: false }); errs.push('dialog: ' + m.params.message.slice(0, 80)); } };
  const send = (method, params = {}) => new Promise(r => { const i = ++mid; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable');
  if (geo) {
    await send('Browser.grantPermissions', { origin: B, permissions: ['geolocation', 'videoCapture'] });
    await send('Emulation.setGeolocationOverride', { latitude: TAKSIM.lat, longitude: TAKSIM.lon, accuracy: 10 });
  }
  await send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Istanbul' });
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 HeroTaksiDenetim' });
  // Bu başsız tarayıcıda konum öykünmesi, sayfada sürekli konum takibi açıkken yeni istekleri yanıtsız bırakıyor;
// bu yüzden yalnızca bu denetim aracında sabit test konumu veren basit bir konum katmanı kullanılır.
const GEO_SHIM = "(function(){var C={latitude:41.0369,longitude:28.9855,accuracy:8,speed:0,heading:null,altitude:null,altitudeAccuracy:null};function P(){return {coords:Object.assign({},C),timestamp:Date.now()};}var W={},n=0;var g={getCurrentPosition:function(ok){setTimeout(function(){ok(P());},120);},watchPosition:function(ok){var i=++n;W[i]=setInterval(function(){ok(P());},1000);setTimeout(function(){ok(P());},100);return i;},clearWatch:function(i){clearInterval(W[i]);delete W[i];}};try{Object.defineProperty(navigator,'geolocation',{configurable:true,get:function(){return g;}});}catch(e){}window.__denetimGeo=C;})();";
  const seed = (geo ? GEO_SHIM : '') + "window.__HERO_MAPS_TEST_MODE=true;localStorage.setItem('hero_lang','tr');" + "(function(){var f=window.fetch.bind(window);window.fetch=function(i,o){var u=typeof i==='string'?i:(i&&i.url)||'';var m=String((o&&o.method)||'GET').toUpperCase();var p=f(i,o);if(m==='POST'&&/\\/api\\/ride(?:\\?|$)/.test(u)){p.then(function(r){r.clone().json().then(function(d){if(d&&d.ok&&d.id)window.__denetimRideId=d.id;}).catch(function(){});}).catch(function(){});}return p;};})();" + Object.entries(ls || {}).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(JSON.stringify(v))});`).join('');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: seed });
  await send('Page.navigate', { url });
  const ev = async x => { const m = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
    if (m.result && m.result.exceptionDetails) errs.push('değerlendirme: ' + String(m.result.exceptionDetails.exception?.description || m.result.exceptionDetails.text).split('\n')[0] + ' ← ' + x.slice(0, 60));
    if (m.error) errs.push('CDP: ' + JSON.stringify(m.error).slice(0, 120));
    return m.result?.result?.value; };
  const click = async (sel, wait = 700) => { const ok = await ev(`(function(){var e=document.querySelector(${JSON.stringify(sel)}); if(e) e.click(); return !!e;})()`); await sleep(wait); return ok; };
  const clean = () => ev(`(function(){var s=document.getElementById('heroSplash'); if(s) s.remove(); document.querySelectorAll('.toast').forEach(function(t){t.remove();}); var t=document.getElementById('toast'); if(t) t.classList.remove('show'); })()`);
  const shot = async (app, name, opts = {}) => {
    await clean(); await sleep(opts.wait || 1300); await clean();
    const r = await send('Page.captureScreenshot', { format: 'png' });
    const f = path.join(OUT, app, name + '.png');
    fs.writeFileSync(f, Buffer.from(r.result.data, 'base64'));
    try { MEASURE[app + '/' + name] = JSON.parse(await ev(AUDIT_JS)); } catch (e) { MEASURE[app + '/' + name] = { error: String(e) }; }
    console.log('  ✓ ' + app + '/' + name);
  };
  await sleep(4500);
  return { ev, click, shot, clean, errs, send, close: () => { try { ws.close(); } catch (e) {} } };
}

// ================= SÜRÜCÜ =================
console.log('— Sürücü uygulaması');
{
  const G = await tab(B + '/sofor', {});
  await G.shot('surucu', '01-giris');
  if (await G.click('#gateForgot')) await G.shot('surucu', '02-sifremi-unuttum');
  else SKIPPED.push('surucu/02-sifremi-unuttum: bağlantı bulunamadı');
  G.close();
}
const D = await tab(B + '/sofor', { hop_dtok: dtok });
console.log('  sürücü oturumu: ' + (dtok ? 'var' : 'YOK') + ' · sayfada: ' + await D.ev(`(DTOKEN||'').slice(0,12) + ' · kapı açık: ' + !!(document.getElementById('gate')&&document.getElementById('gate').classList.contains('on'))`));
// Yerel test sunucusu (TRIP_TEST) sürücüye her zaman deneme vardiyası verdiği için çevrimdışı görünüm elle kurulur
await D.ev(`S.online=false; render();`); await sleep(300);
await D.shot('surucu', '03-ana-ekran-cevrimdisi');
await D.ev(`SHIFT_BUSY='on'; render();`); await sleep(200);
await D.shot('surucu', '03b-cevrimici-olunuyor', { wait: 300 });
await D.ev(`SHIFT_BUSY=''; render();`);
await D.ev(`(function(){var b=document.querySelector('[data-act="online"][data-v="online"]')||document.querySelector('[data-act="online"]'); if(b) b.click();})()`); await sleep(2500);
await D.shot('surucu', '04-ana-ekran-cevrimici');
await D.click('[data-act="merkez"]', 900);
await D.shot('surucu', '05-kahraman-merkezi-menu');
await D.ev(`(function(){var m=document.getElementById('merkez'); if(m){m.scrollTop=m.scrollHeight;}})()`); await sleep(300);
await D.shot('surucu', '05b-kahraman-merkezi-menu-alt');
await D.ev(`merkezOpen(false)`); await sleep(300);
for (const [tabId, name] of [['res', '06-rezervasyonlar'], ['earn', '07-kazanclar'], ['hist', '08-yolculuk-gecmisi'], ['notes', '09-bildirimler'],
  ['vehicles', '10-araclarim'], ['wallet', '11-cuzdan'], ['campaigns', '12-kampanyalar'], ['acc', '13-hesap-profil']]) {
  const ok = await D.ev(`(function(){ if(typeof S==='undefined') return false; S.tab=${JSON.stringify(tabId)};
    try{ if(${JSON.stringify(tabId)}==='notes'&&window.loadDriverNotes) loadDriverNotes(); if(${JSON.stringify(tabId)}==='wallet'&&window.loadWallet) loadWallet(); if(${JSON.stringify(tabId)}==='vehicles'&&window.loadVehicles) loadVehicles(); }catch(e){}
    render(); return true; })()`);
  await sleep(1500); await D.ev('render()'); await sleep(300);
  if (ok) await D.shot('surucu', name); else SKIPPED.push('surucu/' + name);
  if (tabId === 'acc') {
    await D.ev(`window.scrollTo(0, document.body.scrollHeight); var v=document.getElementById('view'); if(v) v.scrollTop=v.scrollHeight;`); await sleep(400);
    await D.shot('surucu', '13b-hesap-profil-alt');
    await D.ev('window.scrollTo(0,0)');
  }
}
await D.ev(`S.tab='req'; render();`); await sleep(400);
// Sayfalar ve açılır pencereler
for (const [act, name] of [['sos', '14-acil-durum'], ['share', '15-konum-paylasimi'], ['destek', '16-hero-destek'], ['davet', '17-davet']]) {
  await D.ev(`(function(){var b=document.createElement('button'); b.setAttribute('data-act',${JSON.stringify(act)}); b.style.display='none'; document.body.appendChild(b); b.click(); b.remove();})()`);
  await sleep(1500);
  await D.shot('surucu', name);
  await D.ev(`(function(){ try{kpSheetClose();}catch(e){} document.querySelectorAll('.hd-back,.hd-close,[data-act="sheetx"],.hdv-close,[data-close]').forEach(function(b){try{b.click();}catch(e){}}); var o=document.querySelectorAll('#heroDestek,#heroDavet,.hd-wrap,.hdv-wrap'); o.forEach(function(x){x.remove();}); })()`);
  await sleep(500);
}
// Selfie (canlı kimlik kontrolü) ekranı: sahte kamera görüntüsüyle
await D.ev(`beginSelfieCapture({auto:true,consent:false})`); await sleep(3500);
await D.shot('surucu', '18-selfie-kimlik-kontrolu');
await D.ev(`(function(){var c=document.getElementById('heroFaceConsent')||document.querySelector('[data-face-consent]'); if(c&&c.type==='checkbox'){c.checked=true;c.dispatchEvent(new Event('change'));} else if(c){c.click();}})()`); await sleep(3500);
await D.shot('surucu', '18b-selfie-dogrulama-basladi');
await D.ev(`closeSelfieCapture()`); await sleep(300);
// Çağrı → kabul → varış → yolculuk → bitiş
await D.ev(`S.online=true; store.set('online',true); render(); startPoll();`);
const R1 = await post('/api/ride', RIDE, PH2);
let got = false;
for (let i = 0; i < 40; i++) { if (await D.ev(`!!(S.ride && S.ride.id===${JSON.stringify(R1.id)})`)) { got = true; break; } await sleep(500); }
await sleep(800);
if (got) {
  await D.shot('surucu', '19-gelen-cagri');
  await D.ev(`acceptRide()`); await sleep(2500);
  await D.shot('surucu', '20-cagri-kabul-yolcuya-gidis');
  await D.ev(`(function(){ if(S.ride && S.ride.status!=='arrived'){ S.ride.status='arrived'; render(); } })()`);
  await post('/api/driver/location', { lat: TAKSIM.lat, lon: TAKSIM.lon }, DH);
  await sleep(1500);
  await D.shot('surucu', '21-yolcunun-yanina-varildi');
  await D.ev(`(function(){var b=document.querySelector('[data-act="msg"],[data-act="chat"]'); if(b) b.click();})()`); await sleep(1200);
  await D.shot('surucu', '22-mesajlasma');
  await D.ev(`(function(){ try{ chatClose && chatClose(); }catch(e){} document.querySelectorAll('.chat-x,[data-act="chatx"],[data-act="chatclose"]').forEach(function(b){b.click();}); })()`); await sleep(400);
  await D.ev(`advance()`); await sleep(2500);
  await D.shot('surucu', '23-yolculuk-devam-ediyor');
  await D.ev(`advance()`); await sleep(3500);
  await D.shot('surucu', '24-yolculuk-tamamlandi-ozet');
} else SKIPPED.push('surucu/19-24: çağrı sürücü ekranına düşmedi');
console.log('  JS hataları (sürücü): ' + (D.errs.join(' | ') || 'yok'));
const driverErrs = D.errs.slice();
D.close();

// ================= YOLCU =================
console.log('— Yolcu uygulaması');
{
  const N = await tab(B + '/', {});
  await N.shot('yolcu', '01-ana-ekran-uye-girisi-yok');
  await N.click('#tabbar [data-tab="acc"]', 900);
  await N.shot('yolcu', '02-giris-uyelik');
  await N.ev(`(function(){var b=document.querySelector('[data-act="authmode"]'); if(b) b.click();})()`); await sleep(600);
  await N.shot('yolcu', '03-uye-ol');
  await N.ev(`(function(){var b=document.querySelector('[data-act="forgot"]'); if(b) b.click();})()`); await sleep(600);
  await N.shot('yolcu', '04-sifremi-unuttum');
  N.close();
}
const P = await tab(B + '/', { hop_ptok: preg.token, hop_puser: preg.passenger });
await P.shot('yolcu', '05-ana-ekran');
await P.click('[data-act="search"]', 900);
await P.ev(`(function(){var q=document.getElementById('q'); if(q){q.value='Kadıköy'; q.dispatchEvent(new Event('input',{bubbles:true}));}})()`); await sleep(1200);
await P.shot('yolcu', '06-nereye-arama');
await P.ev(`(function(){var q=document.getElementById('q'); if(q){q.value='İstanbul Havalimanı'; q.dispatchEvent(new Event('input',{bubbles:true}));}})()`); await sleep(900);
await P.click('[data-act="pick"][data-id="ist"]', 1500);
if (!(await P.ev(`!!document.querySelector('[data-act="order"]')`))) await P.click('[data-act="pick"]', 1500);
await P.shot('yolcu', '07-yolculuk-onayi-ucret');
await P.ev(`window.scrollTo(0,document.body.scrollHeight); var s=document.getElementById('sheet'); if(s) s.scrollTop=s.scrollHeight;`); await sleep(400);
await P.shot('yolcu', '07b-yolculuk-onayi-alt');
await P.ev(`(function(){var b=document.querySelector('[data-act="when"]'); if(b) b.click();})()`); await sleep(800);
await P.shot('yolcu', '08-rezervasyon-zaman-secimi');
await P.ev(`(function(){var b=document.querySelector('[data-act="when"]'); if(b) b.click(); var s=document.getElementById('sheet'); if(s) s.scrollTop=0;})()`); await sleep(600);
for (let i = 0; i < 3 && !(await P.ev(`/nakit/i.test((document.querySelector('[data-act="pay"]')||{}).textContent||'')`)); i++) { await P.click('[data-act="pay"]', 250); }
await P.click('[data-act="order"]', 1200);
const prid = await P.ev(`String(window.__denetimRideId||'')`);
await P.shot('yolcu', '09-surucu-araniyor', { wait: 900 });
console.log('  yolcu çağrısı: ' + (prid || 'YOK'));
if (prid) {
  const acc = await post('/api/ride/accept', { id: prid }, DH);
  await sleep(4000);
  await P.shot('yolcu', '10-surucu-geliyor-bilgileri');
  await P.ev(`(function(){var b=document.querySelector('[data-act="msg"]'); if(b) b.click();})()`); await sleep(1200);
  await P.shot('yolcu', '11-mesajlasma');
  await P.ev(`(function(){ document.querySelectorAll('.chat-x,[data-act="chatx"],[data-act="chatclose"]').forEach(function(b){b.click();}); try{ if(window.chatClose) chatClose(); }catch(e){} })()`); await sleep(400);
  await post('/api/ride/status', { id: prid, status: 'arrived' }, DH);
  await sleep(4000);
  await P.shot('yolcu', '12-surucu-geldi');
  await post('/api/ride/status', { id: prid, status: 'riding' }, DH);
  await sleep(4000);
  await P.shot('yolcu', '13-yolculuk-devam-ediyor');
  await post('/api/ride/status', { id: prid, status: 'done', lat: 41.2619, lon: 28.7414 }, DH);
  await sleep(4500);
  await P.shot('yolcu', '14-yolculuk-tamamlandi-odeme-puan');
  await P.ev(`window.scrollTo(0,document.body.scrollHeight); var s=document.getElementById('sheet'); if(s) s.scrollTop=s.scrollHeight;`); await sleep(400);
  await P.shot('yolcu', '14b-yolculuk-tamamlandi-alt');
  if (!acc.ok) SKIPPED.push('yolcu/10-14: sürücü kabulü: ' + JSON.stringify(acc).slice(0, 120));
} else SKIPPED.push('yolcu/09-14: çağrı oluşturulamadı');
// Nakit ödeme + puan: yolculuğu kapat
await P.click('[data-act="paym"][data-v="nakit"], [data-act="paym"]', 600);
await P.click('[data-act="star"][data-v="5"], [data-act="star"]', 400);
await P.click('[data-act="finish"], [data-act="gopay"]', 1500);
for (const [tabId, name] of [['trips', '15-yolculuk-gecmisi'], ['pay', '16-odeme-ve-cuzdan'], ['acc', '17-hesap']]) {
  await P.click('#tabbar [data-tab="' + tabId + '"]', 1800);
  await P.shot('yolcu', name);
  await P.ev(`window.scrollTo(0,document.body.scrollHeight); var s=document.getElementById('sheet'); if(s) s.scrollTop=s.scrollHeight;`); await sleep(400);
  await P.shot('yolcu', name + '-alt');
}
await P.click('#tabbar [data-tab="pay"]', 1200); await P.click('[data-act="topopen"]', 1200);
await P.shot('yolcu', '18-hero-cuzdan-yukleme');
await P.click('#tabbar [data-tab="home"]', 900);
for (const [act, name] of [['merkez', '19-profil-menusu'], ['destek', '20-hero-destek'], ['davet', '21-davet'], ['sos', '22-acil-durum']]) {
  await P.ev(`(function(){var b=document.createElement('button'); b.setAttribute('data-act',${JSON.stringify(act)}); b.style.display='none'; document.body.appendChild(b); b.click(); b.remove();})()`);
  await sleep(1500);
  await P.shot('yolcu', name);
  await P.ev(`(function(){ try{ if(window.kpSheetClose) kpSheetClose(); if(window.merkezOpen) merkezOpen(false); }catch(e){} document.querySelectorAll('.hd-back,.hd-close,[data-act="sheetx"],.hdv-close,[data-close]').forEach(function(b){try{b.click();}catch(e){}}); document.querySelectorAll('#heroDestek,#heroDavet,.hd-wrap,.hdv-wrap').forEach(function(x){x.remove();}); })()`);
  await sleep(500);
}
// Sürücü bulunamadı: sürücü çevrimdışıyken çağrı süresi (en çok 1 dk 20 sn) dolar
await post('/api/driver/shift/end', { reason: 'driver' }, DH);
await post('/api/driver/offline', {}, DH).catch(() => {});
await P.click('#tabbar [data-tab="home"]', 900);
await P.click('[data-act="search"]', 900);
await P.ev(`(function(){var q=document.getElementById('q'); if(q){q.value='İstanbul Havalimanı'; q.dispatchEvent(new Event('input',{bubbles:true}));}})()`); await sleep(900);
await P.click('[data-act="pick"][data-id="ist"]', 1500);
await P.click('[data-act="order"]', 1500);
for (let i = 0; i < 70; i++) { if (await P.ev(`/bulunamad/i.test(document.body.innerText)`)) break; await sleep(1500); }
await P.shot('yolcu', '23-surucu-bulunamadi');
console.log('  JS hataları (yolcu): ' + (P.errs.join(' | ') || 'yok'));
const paxErrs = P.errs.slice();
P.close();
try { chrome.kill(); } catch (e) {}
fs.writeFileSync(path.join(OUT, 'olcum.json'), JSON.stringify({ when: new Date().toISOString(), ortam: 'Başsız Chromium, 390×844 mobil (Android kullanıcı aracısı), yerel test sunucusu', measure: MEASURE, skipped: SKIPPED, jsErrors: { surucu: driverErrs, yolcu: paxErrs } }, null, 1));
console.log('Atlanan: ' + (SKIPPED.join(' · ') || 'yok'));
process.exit(0);
