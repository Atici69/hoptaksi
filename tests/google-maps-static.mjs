// Google Maps migration: no legacy tiles or public source-controlled API key.
import { readFileSync } from 'node:fs';
import { check, summary } from './lib.mjs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const passenger = read('index.html'), driver = read('sofor.html');
const loader = read('brand/google-maps-loader.js'), adapter = read('brand/google-maps-compat.js'), mock = read('brand/google-maps-browser-mock.js'), e2e = read('tests/e2e.mjs');
const worker = read('server/worker.js'), deploy = read('.github/workflows/cloudflare.yml'), liveSmoke = read('tests/google-maps-live-smoke.mjs'), originTest = read('tests/maps-config-origin.mjs');
const previewWorker = read('test-site/worker.js');
const paxNative = read('android/java/com/herotaksi/yolcu/Main.java');
const drvNative = read('android-sofor/java/com/herotaksi/surucu/Main.java');
console.log('— Google Maps web harita geçişi');
check('Yolcu ve sürücü ekranları Google Maps loader ve adapter kullanır',
  passenger.includes('brand/google-maps-loader.js') && passenger.includes('brand/google-maps-compat.js') &&
  driver.includes('brand/google-maps-loader.js') && driver.includes('brand/google-maps-compat.js'));
check('Yolcu ve sürücü uygulamalarında Leaflet/MapLibre/OSRM dosyaları ve tile servisleri kalmaz',
  !/(leaflet@|maplibre-gl@|project-osrm|tile\.openstreetmap\.org|tiles\.openfreemap\.org)/i.test(passenger) &&
  !/(leaflet@|maplibre-gl@|project-osrm|tile\.openstreetmap\.org|tiles\.openfreemap\.org)/i.test(driver));
check('Google Maps JS API anahtarı kaynak koduna gömülmez',
  !/(AIza[0-9A-Za-z_-]{30,}|GOOGLE_MAPS_API_KEY\s*=\s*['"][^'"]{10,})/.test(passenger + driver + worker + loader + adapter));
check('Harita anahtarı same-origin yapılandırma uç noktasından ve önbelleksiz alınır',
  loader.includes("fetch('/api/maps-config'") && loader.includes("cache: 'no-store'") &&
  worker.includes("path === '/api/maps-config'") && worker.includes('parsed.origin !== url.origin') &&
  worker.includes("origin !== 'null'") && worker.includes("request.headers.get('Sec-Fetch-Site')") &&
  worker.includes('env.GOOGLE_MAPS_API_KEY'));
check('Gerçek Google Maps anahtarı olmadan yalnızca test koşusunda yerel mock yüklenir',
  loader.includes('window.__HERO_MAPS_TEST_MODE === true') && loader.includes('/brand/google-maps-browser-mock.js') &&
  e2e.includes('window.__HERO_MAPS_TEST_MODE = true') &&
  mock.includes('function LatLng(') && mock.includes('LatLng.prototype.lat = function') && mock.includes('LatLng.prototype.lng = function') &&
  mock.includes("name==='routes'") && mock.includes("window.heroGoogleMapsReady==='function'"));
check('Google Maps API yalnızca callback ile hazır olduktan sonra harita adaptörü kurulur',
  loader.includes('callback=heroGoogleMapsReady') && loader.includes('libraries=maps') &&
  adapter.includes('window.heroGoogleMapsReady = install') &&
  adapter.includes('function install()') &&
  adapter.includes("window.dispatchEvent(new Event('hero-google-ready'))") &&
  adapter.includes('if (window.google && google.maps) install()'));
check('maps-config Origin davranışı için gerçek Worker regression testi vardır',
  originTest.includes("Origin: 'null'") && originTest.includes('preview.example.test') &&
  originTest.includes("Sec-Fetch-Site': 'cross-site'") &&
  originTest.includes('MAPS_NOT_CONFIGURED'));
check('Statik önizleme maps-config isteğini üretim Worker uç noktasına proxy eder',
  previewWorker.includes("url.pathname === '/api/maps-config'") &&
  previewWorker.includes('https://app.herotaksi.com.tr/api/maps-config') &&
  previewWorker.includes("headers.set('cache-control', 'no-store')"));
check('Google Maps API yetkilendirme hatası kullanıcıya görünür ve konsola yazılır',
  loader.includes('window.gm_authFailure') && loader.includes('console.error') &&
  adapter.includes("window.addEventListener('hero-google-error'") &&
  adapter.includes("notice.className = 'maperr'") &&
  adapter.includes("notice.textContent = 'Harita yüklenemedi. ' + msg") &&
  adapter.includes("notice.setAttribute('role', 'alert')") &&
  adapter.includes('el.appendChild(notice)'));
check('Canlı Google Maps duman testi gerçek loader yolunu sınar ve anahtarı yazdırmaz',
  liveSmoke.includes('/api/maps-config') && liveSmoke.includes('window.L') &&
  liveSmoke.includes('HERO_MAPS_LIVE_URL') && liveSmoke.includes('API key value was not logged') &&
  !liveSmoke.includes('console.log(config.key)') && !liveSmoke.includes('console.error(config.key)'));
check('Yolcu rotası Google Routes Library ile hesaplanır; OSRM çağrısı kalmaz',
  passenger.includes("google.maps.importLibrary('routes')") &&
  passenger.includes('Route.computeRoutes') && passenger.includes("routingPreference:'TRAFFIC_AWARE'") && !passenger.includes('router.project-osrm.org') && !passenger.includes('DirectionsService'));
check('Google Maps adapter harita, marker, polyline ve konum takibini destekler',
  ['GoogleMap.prototype.setView','GoogleMap.prototype.fitBounds','GoogleMap.prototype.panTo',
   'GoogleMap.prototype.containerPointToLatLng','function HtmlOverlay','function GoogleLine'].every(x=>adapter.includes(x)));
check('Cloudflare yayın akışı Google Maps anahtarını zorunlu secret olarak doğrular ve Worker secret kaydeder',
  deploy.includes('GOOGLE_MAPS_API_KEY: ${{ secrets.GOOGLE_MAPS_API_KEY }}') &&
  deploy.includes('if [ -z "$GOOGLE_MAPS_API_KEY" ]') &&
  deploy.includes('for NAME in GOOGLE_MAPS_API_KEY'));
check('Android yolcu ve sürücü WebView harita hazır kontrolü Google Maps DOM öğesini tanır',
  paxNative.includes("document.querySelector('.gm-style')") &&
  drvNative.includes("document.querySelector('.gm-style')") &&
  !paxNative.includes('.leaflet-container') && !drvNative.includes('.leaflet-container') &&
  paxNative.includes("map.querySelector('canvas,img,[class*=tile]')") &&
  drvNative.includes("map.querySelector('canvas,img,[class*=tile]')") &&
  paxNative.includes("try{window.HopTaksi.mapReady();}catch(e){}") &&
  drvNative.includes("try{window.HopTaksi.mapReady();}catch(e){}") &&
  !paxNative.includes('.leaflet-container') && !drvNative.includes('.leaflet-container') &&
  !paxNative.includes('?6:0') && !drvNative.includes('?6:0'));

check('Yolcu haritası hazır olduğunda mevcut alınış ve varış noktalarını geri yükler; çizim hatalarını bildirir',
  passenger.includes('if(PICKUP && !pickupMarker) setPickup(PICKUP)') &&
  passenger.includes('if(S.dest) updateRoute()') &&
  passenger.includes("toast('Rota çizilemedi')") &&
  passenger.includes("toast('Harita işaretçisi çizilemedi')") &&
  passenger.includes('#map .maperr{'));
check('Sürücü haritası Google Maps yüklenme ve hata durumlarında koyu tema kullanır',
  driver.includes('#lmap{background:#10264B!important}') &&
  driver.includes('#lmap.nomap{background:radial-gradient(circle at 40% 30%,#10264B,#081426 70%)}') &&
  driver.includes('#lmap .maperr{') && driver.includes('.kp-goal-empty{cursor:pointer}'));
process.exit(summary() ? 1 : 0);
