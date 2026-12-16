// Google Maps migration: no legacy tiles or public source-controlled API key.
import { readFileSync } from 'node:fs';
import { check, summary } from './lib.mjs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const passenger = read('index.html'), driver = read('sofor.html');
const loader = read('brand/google-maps-loader.js'), adapter = read('brand/google-maps-compat.js'), mock = read('brand/google-maps-browser-mock.js'), e2e = read('tests/e2e.mjs');
const worker = read('server/worker.js'), deploy = read('.github/workflows/cloudflare.yml');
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
  worker.includes('env.GOOGLE_MAPS_API_KEY'));
check('Gerçek Google Maps anahtarı olmadan yalnızca test koşusunda yerel mock yüklenir',
  loader.includes('window.__HERO_MAPS_TEST_MODE === true') && loader.includes('/brand/google-maps-browser-mock.js') &&
  e2e.includes('window.__HERO_MAPS_TEST_MODE=true') && mock.includes('importLibrary:'));
check('Google Maps API yalnızca callback ile hazır olduktan sonra harita adaptörü kurulur',
  loader.includes('callback=heroGoogleMapsReady') && adapter.includes('window.heroGoogleMapsReady = install') &&
  adapter.includes("window.dispatchEvent(new Event('hero-google-ready'))"));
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
  !paxNative.includes('.leaflet-container') && !drvNative.includes('.leaflet-container'));
process.exit(summary() ? 1 : 0);
