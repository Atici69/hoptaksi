/* HeroTaksi · uygulama kabuğu önbelleği (yolcu + sürücü) */
var CACHE = 'hop-v20';
var SHELL = [
  './',
  './index.html',
  './sofor',
  './kampanyalar.html',
  './brand/i18n.js?v=5',
  './brand/i18n-en.js?v=5',
  './brand/i18n-ar.js?v=5',
  './brand/icon-192.png',
  './brand/icon-512.png',
  './brand/sofor-192.png',
  './brand/hero-zil.mp3'
];

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return Promise.all(SHELL.map(function (u) {
        return c.add(u).catch(function () {});
      }));
    })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  var url;
  try { url = new URL(e.request.url); } catch (err) { return; }
  // harita karoları, yazı tipleri gibi dış istekleri doğrudan bırak
  if (url.origin !== location.origin) return;
  // API her zaman ağdan gider, önbellekten yanıt verilmez
  if (url.pathname.indexOf('/api/') === 0) return;

  e.respondWith(
    fetch(e.request).catch(function () {
      return caches.match(e.request).then(function (r) {
        if (r) return r;
        var fallback = url.pathname.indexOf('/sofor') === 0 ? './sofor'
          : url.pathname.indexOf('/kampanyalar') === 0 ? './kampanyalar.html'
          : './index.html';
        return caches.match(fallback);
      });
    })
  );
});
