/* HeroTaksi · dil seçeneği (Türkçe · English · العربية)
 *
 * Uygulama Türkçe yazılır; bu dosya ekrandaki Türkçe metinleri seçilen dile çevirir.
 * Türkçe seçiliyken hiçbir şey yapmaz, sayfa olduğu gibi kalır.
 *
 * Dil seçimi: ?lang=en|ar|tr adres parametresi > daha önce seçilen dil (localStorage "hero_lang")
 *             > cihaz dili (Türkçe değilse: Arapça cihazda العربية, diğerlerinde English).
 * Sözlükler: brand/i18n-en.js, brand/i18n-ar.js (anahtar = Türkçe metin).
 * Sayfada <div data-hero-lang></div> (ya da data-hero-lang="compact") olan yere dil seçici çizilir.
 * Çevrilmemesi gereken alanlara translate="no" ya da class="notranslate" ver.
 */
(function () {
  'use strict';
  var LANGS = { tr: 'Türkçe', en: 'English', ar: 'العربية' };
  var KEY = 'hero_lang';
  var me = document.currentScript;
  var base = me && me.src ? me.src.replace(/[^\/]*$/, '') : '/brand/';

  function stored() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
  function store(l) { try { localStorage.setItem(KEY, l); } catch (e) {} }
  function detect() {
    var q = (location.search.match(/[?&]lang=(tr|en|ar)\b/) || [])[1];
    if (q) { store(q); return q; }
    var s = stored();
    if (LANGS[s]) return s;
    var n = ((navigator.languages && navigator.languages[0]) || navigator.language || 'tr').toLowerCase();
    if (n.indexOf('tr') === 0) return 'tr';
    if (n.indexOf('ar') === 0) return 'ar';
    return 'en';
  }

  var lang = detect();
  try { if (window.HopNative && window.HopNative.setLang) window.HopNative.setLang(lang); } catch (e) {}

  /* ---- yolcu oturum anahtarı: arka plan yolculuk izleyicisi /api/ride'a bu anahtarla bağlanır ----
   * Yalnız yolcu sayfasında çalışır; sürücü sayfası kendi anahtarını ayrıca iletir. */
  function syncAppToken() {
    try {
      if (!window.HopNative || !window.HopNative.setToken) return;
      if (location.pathname !== '/' && !/(^|\/)index\.html$/.test(location.pathname)) return;
      var v = '';
      try { v = JSON.parse(localStorage.getItem('hop_ptok') || '""') || ''; } catch (e) {}
      if (v === syncAppToken.last) return;
      syncAppToken.last = v;
      window.HopNative.setToken(String(v));
    } catch (e) {}
  }
  syncAppToken();
  setInterval(syncAppToken, 2000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) syncAppToken(); });
  var api = window.HeroI18n = {
    lang: lang,
    langs: LANGS,
    t: function (s) { return s; },
    set: function (l) {
      if (!LANGS[l] || l === lang) return;
      store(l);
      var u = location.href.replace(/([?&])lang=(tr|en|ar)&?/, '$1').replace(/[?&]$/, '');
      location.replace(u);
    }
  };

  /* ---- dil seçici: her dilde aynı görünür, çevrilmez ---- */
  var CSS = '.hero-lang{display:flex;gap:6px;justify-content:center;flex-wrap:wrap;margin:10px 0}'
    + '.hero-lang button{font:inherit;font-size:13px;font-weight:800;padding:7px 12px;border-radius:999px;border:1.5px solid rgba(127,127,127,.35);background:transparent;color:inherit;cursor:pointer;min-height:36px}'
    + '.hero-lang button[aria-pressed=true]{background:#FFCF33;border-color:#FFCF33;color:#1F1B2E}'
    + '.hero-lang.compact{margin:0;flex-wrap:nowrap;align-items:center}.hero-lang select{font:inherit;font-size:13px;font-weight:800;padding:6px 8px;border-radius:999px;border:1.5px solid rgba(127,127,127,.35);background:transparent;color:inherit;max-width:120px;min-height:36px;cursor:pointer}.hero-lang option{color:#1F1B2E}'
    + '[dir=rtl] .brand,[dir=rtl] .logo,[dir=rtl] .wordmark{direction:ltr;unicode-bidi:isolate}'
    + '[dir=rtl] .leaflet-container,[dir=rtl] .maplibregl-map{direction:ltr}'
    + '[dir=rtl] input[type=tel],[dir=rtl] input[type=email],[dir=rtl] input[inputmode=numeric]{direction:ltr;text-align:right}'
    + '[dir=rtl] th,[dir=rtl] td{text-align:right}[dir=rtl] ul{padding-left:0;padding-right:20px}';
  function addCss() {
    if (document.getElementById('hero-lang-css')) return;
    var st = document.createElement('style'); st.id = 'hero-lang-css'; st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }
  function fillPickers(root) {
    var els = (root || document).querySelectorAll ? (root || document).querySelectorAll('[data-hero-lang]:not([data-hl-done])') : [];
    for (var i = 0; i < els.length; i++) {
      var el = els[i], compact = el.getAttribute('data-hero-lang') === 'compact';
      el.setAttribute('data-hl-done', '1'); el.setAttribute('translate', 'no');
      el.className = (el.className ? el.className + ' ' : '') + 'hero-lang notranslate' + (compact ? ' compact' : '');
      el.setAttribute('role', 'group'); el.setAttribute('aria-label', 'Dil · Language · اللغة');
      var h = '';
      if (compact) {
        h = '<select data-hl-sel aria-label="Dil · Language · اللغة">';
        for (var c in LANGS) h += '<option value="' + c + '"' + (c === lang ? ' selected' : '') + '>' + c.toUpperCase() + ' · ' + LANGS[c] + '</option>';
        h += '</select>';
      } else for (var k in LANGS) h += '<button type="button" data-hl="' + k + '" lang="' + k + '" aria-pressed="' + (k === lang) + '">' + LANGS[k] + '</button>';
      el.innerHTML = h;
    }
  }
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.hasAttribute && t.hasAttribute('data-hl-sel')) api.set(t.value);
  }, true);
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-hl]') : null;
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    api.set(b.getAttribute('data-hl'));
  }, true);

  function onReady(fn) { if (document.readyState !== 'loading') fn(); else document.addEventListener('DOMContentLoaded', fn); }

  if (lang === 'tr') {
    onReady(function () {
      addCss(); fillPickers();
      new MutationObserver(function () { fillPickers(); }).observe(document.body, { childList: true, subtree: true });
    });
    return;
  }

  /* ---- sözlük: ayrıştırıcıyı bekletmeden önce yüklenir ---- */
  document.documentElement.lang = lang;
  if (lang === 'ar') document.documentElement.dir = 'rtl';
  if (!(window.HERO_I18N && window.HERO_I18N[lang])) {
    document.write('<script src="' + base + 'i18n-' + lang + '.js?v=1"><\/script>');
  }

  var D = null, RX = null, PAT = [], memo = new Map();
  function dict() {
    if (D) return D;
    D = (window.HERO_I18N && window.HERO_I18N[lang]) || {};
    ((window.HERO_I18N_RX && window.HERO_I18N_RX[lang]) || []).forEach(function (p) {
      try { PAT.push([new RegExp(p[0], 'g'), p[1]]); } catch (e) {}
    });
    var keys = Object.keys(D).filter(function (k) { return k.length >= 4 || /^(Ocak|Mart|Mayıs|Ekim|Kasım|Pazar|Cuma|dk|sn)$/.test(k); });
    keys.sort(function (a, b) { return b.length - a.length; });
    var esc = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); };
    try {
      var L = '\\p{L}\\p{N}';
      var parts = keys.map(function (k) {
        return (/^[\p{L}\p{N}]/u.test(k) ? '(?<![' + L + '])' : '') + esc(k) + (/[\p{L}\p{N}]$/u.test(k) ? '(?![' + L + '])' : '');
      });
      RX = new RegExp(parts.join('|'), 'gu');
    } catch (e) { RX = null; }
    return D;
  }
  function tr(s) {
    if (!s || !/[A-Za-zÇĞİÖŞÜçğıöşü]|%\d/.test(s)) return s;
    var hit = memo.get(s);
    if (hit !== undefined) return hit;
    var d = dict(), t = s.trim(), out = s;
    var flat = t.replace(/\s+/g, ' ');
    if (Object.prototype.hasOwnProperty.call(d, flat)) out = s.replace(t, d[flat]);
    else {
      var r = t;
      for (var i = 0; i < PAT.length; i++) r = r.replace(PAT[i][0], PAT[i][1]);
      if (RX) r = r.replace(RX, function (m) { return Object.prototype.hasOwnProperty.call(d, m) ? d[m] : m; });
      r = r.replace(/(^|[^\w%])%(\d+(?:[.,]\d+)?)/g, '$1$2%');
      if (r !== t) out = s.replace(t, r);
    }
    if (memo.size > 5000) memo.clear();
    memo.set(s, out);
    return out;
  }
  api.t = tr;

  var SKIP = /^(SCRIPT|STYLE|TEXTAREA|CODE|PRE|NOSCRIPT|svg|path)$/;
  var ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
  function skipEl(el) {
    for (var p = el; p && p.nodeType === 1; p = p.parentNode) {
      if (SKIP.test(p.tagName) || p.isContentEditable) return true;
      if (p.getAttribute('translate') === 'no' || (p.classList && (p.classList.contains('notranslate') || p.classList.contains('leaflet-control-attribution')))) return true;
    }
    return false;
  }
  function doText(n) {
    var p = n.parentNode;
    if (!p || p.nodeType !== 1 || skipEl(p)) return;
    var v = n.nodeValue, o = tr(v);
    if (o !== v) n.nodeValue = o;
  }
  function doAttrs(el) {
    if (skipEl(el.tagName === 'TEXTAREA' || el.tagName === 'svg' ? el.parentNode : el)) return;
    for (var i = 0; i < ATTRS.length; i++) {
      var a = el.getAttribute(ATTRS[i]);
      if (a) { var o = tr(a); if (o !== a) el.setAttribute(ATTRS[i], o); }
    }
    if (el.tagName === 'INPUT' && /^(button|submit)$/i.test(el.type) && el.value) { var v = tr(el.value); if (v !== el.value) el.value = v; }
    if (el.tagName === 'META' && /^(description|og:title|og:description|twitter:title|twitter:description)$/.test(el.getAttribute('name') || el.getAttribute('property') || '')) {
      var c = el.getAttribute('content'); if (c) el.setAttribute('content', tr(c));
    }
  }
  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) { doText(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) { if (SKIP.test(root.tagName)) return; doAttrs(root); }
    var w = document.createTreeWalker(root, 5, null), n;
    while ((n = w.nextNode())) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
  }

  /* alert / confirm / prompt iletileri de çevrilir */
  ['alert', 'confirm', 'prompt'].forEach(function (f) {
    var orig = window[f];
    if (typeof orig !== 'function') return;
    window[f] = function (msg) { var a = [].slice.call(arguments); a[0] = tr(String(msg == null ? '' : msg)); return orig.apply(window, a); };
  });

  /* uzun metinli sayfalar (gizlilik, koşullar…): sayfadaki <template data-hero-doc-lang> çevirisi tümüyle yerleştirilir */
  function swapDocs() {
    var docs = document.querySelectorAll('[data-hero-doc]');
    for (var i = 0; i < docs.length; i++) {
      var tpl = docs[i].parentNode.querySelector('template[data-hero-doc-lang="' + lang + '"]');
      if (!tpl) continue;
      docs[i].innerHTML = tpl.innerHTML;
      docs[i].setAttribute('lang', lang);
      docs[i].setAttribute('translate', 'no');
    }
  }
  /* SVG içindeki yazılar normalde atlanır; data-hero-t olanlar çevrilir */
  function svgTexts() {
    var els = document.querySelectorAll('[data-hero-t]');
    for (var i = 0; i < els.length; i++) { var v = els[i].textContent, o = tr(v); if (o !== v) els[i].textContent = o; }
  }

  /* uygulama ekran görüntüleri: seçilen dildeki kopyası (x.png → x-en.png) */
  function langImgs() {
    var els = document.querySelectorAll('img[data-hero-img]');
    for (var i = 0; i < els.length; i++) {
      var s = els[i].getAttribute('src') || '';
      if (!/-(en|ar)\.png$/.test(s)) els[i].setAttribute('src', s.replace(/\.png$/, '-' + lang + '.png'));
    }
  }

  onReady(function () {
    dict(); addCss(); swapDocs(); svgTexts(); langImgs();
    document.title = tr(document.title);
    walk(document.head); walk(document.body); fillPickers();
    var busy = false;
    new MutationObserver(function (ms) {
      if (busy) return; busy = true;
      try {
        for (var i = 0; i < ms.length; i++) {
          var m = ms[i];
          if (m.type === 'characterData') doText(m.target);
          else if (m.type === 'attributes') doAttrs(m.target);
          else for (var j = 0; j < m.addedNodes.length; j++) walk(m.addedNodes[j]);
        }
        fillPickers();
      } finally { busy = false; }
    }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    var tt = document.querySelector('title');
    if (tt) new MutationObserver(function () { var o = tr(document.title); if (o !== document.title) document.title = o; }).observe(tt, { childList: true, characterData: true, subtree: true });
  });
})();
