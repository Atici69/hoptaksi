/* HeroTaksi Google Maps loader. The browser key is supplied at runtime by the same-origin Worker endpoint. */
(function () {
  'use strict';
  var started = false;
  function fail(message) {
    window.__heroMapsError = String(message || 'Google Haritalar yüklenemedi.');
    console.error('[HeroTaksi Maps]', window.__heroMapsError);
    window.dispatchEvent(new CustomEvent('hero-google-error', { detail: window.__heroMapsError }));
  }
  window.gm_authFailure = function () {
    fail('Google Haritalar yetkilendirme hatası. API anahtarı, alan adı kısıtı, faturalandırma ve Maps JavaScript API ayarlarını kontrol edin.');
  };
  function start() {
    if (started) return;
    started = true;
    if (window.__HERO_MAPS_TEST_MODE === true) {
      var mock = document.createElement('script');
      mock.src = '/brand/google-maps-browser-mock.js';
      mock.onerror = function () { fail('Google Maps test mock yüklenemedi.'); };
      document.head.appendChild(mock);
      return;
    }
    fetch('/api/maps-config', { credentials: 'same-origin', cache: 'no-store', headers: { 'Accept': 'application/json' } })
      .then(function (r) { if (!r.ok) throw new Error('Harita yapılandırması alınamadı (' + r.status + ')'); return r.json(); })
      .then(function (cfg) {
        if (!cfg || !cfg.ok || !cfg.key) throw new Error('Google Maps API anahtarı sunucuda tanımlı değil.');
        var s = document.createElement('script');
        s.async = true; s.defer = true;
        s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(cfg.key) + '&v=weekly&loading=async&libraries=maps&callback=heroGoogleMapsReady';
        s.onerror = function () { fail('Google Haritalar API yüklenemedi. API anahtarını, faturalandırmayı ve API izinlerini kontrol edin.'); };
        document.head.appendChild(s);
      })
      .catch(function (e) { fail(e && e.message); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();