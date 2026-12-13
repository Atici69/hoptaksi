/* HeroTaksi · Davet kampanyası ekranı (sürücü + yolcu uygulaması)
 *
 * Her sürücü ve yolcunun kendine ait, değişmeyen davet kodu (ör. AHMET-7K2) ve linki (herotaksi.com.tr/d/KOD) vardır.
 *   Sürücü: Görev 1 — sürücü getir (5 kartlı yolculuk, 30 gün): davet edene 250 ₺, yeni sürücüye 100 ₺ (hakedişe)
 *           Görev 2 — yolcu getir: yeni yolcunun 1. ve 2. kartlı yolculuğunda 50 + 50 ₺ (hakedişe), yolcuya da 50 + 50 ₺
 *   Yolcu:  arkadaşını getir: yeni yolcunun 1. ve 2. kartlı yolculuğunda iki tarafa 50 + 50 ₺ Hero Cüzdan hediyesi
 * Tutarlar ve kurallar sunucudan gelir (/api/driver/ref, /api/p/ref).
 *
 *   HeroDavet.init({ side:'p'|'d', api, toast, t, loggedIn:fn, onLogin:fn, onChange:fn })
 *   HeroDavet.open()   HeroDavet.close()   HeroDavet.isOpen()
 */
(function () {
  'use strict';
  var C = {}, D = { data: null, busy: false, rules: false };

  function t(s) { return C.t ? C.t(s) : s; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function sp(s) { return '<span>' + esc(s) + '</span>'; }
  function no(s) { return '<span translate="no">' + esc(s) + '</span>'; }
  function toast(s) { if (C.toast) C.toast(t(s)); }
  function tl(n) { return Number(n || 0).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + ' ₺'; }
  function day(ms) { var d = new Date(ms); return ('0' + d.getDate()).slice(-2) + '.' + ('0' + (d.getMonth() + 1)).slice(-2) + '.' + d.getFullYear(); }

  var SV = function (d) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; };
  var IC = {
    back: '<path d="M15 5l-7 7 7 7"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    share: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
    qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>',
    car: '<path d="M5 16V11l2-5h10l2 5v5"/><path d="M3 16h18v3H3z"/><circle cx="7.5" cy="16.5" r="1.5"/><circle cx="16.5" cy="16.5" r="1.5"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 5-6 8-6s6.5 2 8 6"/>',
    flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>'
  };

  var INK = '#1F1B2E', Y = '#FFCF33';
  var CSS = '#heroDavet{position:fixed;inset:0;z-index:99989;display:none;flex-direction:column;background:#FBF8F2;color:' + INK + ';font-family:inherit}'
    + '#heroDavet.on{display:flex}#heroDavet *{box-sizing:border-box}'
    + '#heroDavet .hv-top{display:flex;align-items:center;gap:10px;padding:calc(12px + env(safe-area-inset-top)) 14px 12px;background:' + INK + ';color:#fff}'
    + '#heroDavet .hv-top b{flex:1;font-size:18px}'
    + '#heroDavet .hv-ib{width:40px;height:40px;border-radius:50%;border:0;background:rgba(255,255,255,.12);color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer}'
    + '#heroDavet .hv-ib svg{width:22px;height:22px}'
    + '#heroDavet .hv-body{flex:1;overflow:auto;padding:0 0 calc(28px + env(safe-area-inset-bottom))}'
    + '#heroDavet .hv-hero{background:' + INK + ';color:#fff;padding:6px 18px 74px;position:relative;overflow:hidden}'
    + '#heroDavet .hv-hero:after{content:"";position:absolute;left:-10%;right:-10%;bottom:-40px;height:80px;background:#FBF8F2;border-radius:50% 50% 0 0}'
    + '#heroDavet .hv-hero h2{margin:6px 0 6px;font-size:26px;line-height:1.1;font-weight:900}'
    + '#heroDavet .hv-hero h2 em{font-style:normal;color:' + Y + '}'
    + '#heroDavet .hv-hero p{margin:0;font-size:14px;line-height:1.45;opacity:.78;max-width:330px}'
    + '#heroDavet .hv-wrap{padding:0 16px;margin-top:-58px;position:relative;z-index:1}'
    /* kod bileti */
    + '#heroDavet .hv-tk{background:' + Y + ';border-radius:22px;position:relative;box-shadow:0 14px 30px rgba(31,27,46,.18)}'
    + '#heroDavet .hv-tk:before,#heroDavet .hv-tk:after{content:"";position:absolute;top:96px;width:22px;height:22px;border-radius:50%;background:#FBF8F2}'
    + '#heroDavet .hv-tk:before{left:-11px}#heroDavet .hv-tk:after{right:-11px}'
    + '#heroDavet .hv-tk-a{padding:16px 18px 18px;border-bottom:2px dashed rgba(31,27,46,.25)}'
    + '#heroDavet .hv-tk-a small{display:block;font-size:11.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;opacity:.7}'
    + '#heroDavet .hv-code{display:flex;align-items:center;gap:10px;margin-top:6px}'
    + '#heroDavet .hv-code b{flex:1;font-size:30px;font-weight:900;letter-spacing:.06em;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}'
    + '#heroDavet .hv-mini{width:42px;height:42px;border-radius:14px;border:0;background:' + INK + ';color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer}'
    + '#heroDavet .hv-mini svg{width:20px;height:20px}'
    + '#heroDavet .hv-tk-b{padding:14px 18px 16px;display:flex;flex-direction:column;gap:8px}'
    + '#heroDavet .hv-link{font-size:12.5px;font-weight:700;opacity:.75;word-break:break-all}'
    + '#heroDavet .hv-btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;border:0;border-radius:16px;padding:13px 14px;font:inherit;font-weight:900;font-size:15px;cursor:pointer;background:' + INK + ';color:#fff}'
    + '#heroDavet .hv-btn svg{width:20px;height:20px}#heroDavet .hv-btn.lt{background:#fff;color:' + INK + '}'
    + '#heroDavet .hv-row{display:flex;gap:8px}#heroDavet .hv-row .hv-btn{flex:1;font-size:14px;padding:13px 8px;white-space:nowrap}'
    + '#heroDavet .hv-qr{background:#fff;border-radius:16px;padding:12px;display:flex;flex-direction:column;align-items:center;gap:6px}'
    + '#heroDavet .hv-qr svg{width:180px;height:180px}#heroDavet .hv-qr small{font-size:12px;font-weight:700;opacity:.7;text-align:center}'
    /* görevler */
    + '#heroDavet h3{font-size:12.5px;font-weight:900;letter-spacing:.07em;text-transform:uppercase;color:#6E6880;margin:22px 4px 10px}'
    + '#heroDavet .hv-ms{display:flex;gap:0;background:#fff;border:1px solid #ECE6DA;border-radius:20px;margin-bottom:10px;overflow:hidden}'
    + '#heroDavet .hv-ms-l{flex:1;padding:14px}'
    + '#heroDavet .hv-ms-l small{display:block;font-size:11px;font-weight:900;letter-spacing:.08em;text-transform:uppercase;color:#9A6A00}'
    + '#heroDavet .hv-ms-l b{display:block;font-size:16px;margin:3px 0 4px}#heroDavet .hv-ms-l p{margin:0;font-size:12.5px;line-height:1.4;color:#5E5870}'
    + '#heroDavet .hv-ms-r{width:96px;flex:none;background:' + INK + ';color:' + Y + ';display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:8px;border-left:2px dashed #FBF8F2}'
    + '#heroDavet .hv-ms-r b{font-size:24px;font-weight:900;line-height:1}#heroDavet .hv-ms-r small{color:#fff;opacity:.7;font-size:11px;font-weight:700;margin-top:4px}'
    /* özet */
    + '#heroDavet .hv-sum{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}'
    + '#heroDavet .hv-sum div{background:#fff;border:1px solid #ECE6DA;border-radius:16px;padding:10px;text-align:center}'
    + '#heroDavet .hv-sum b{display:block;font-size:18px;font-weight:900}#heroDavet .hv-sum small{font-size:11px;color:#6E6880;font-weight:700}'
    /* ekip */
    + '#heroDavet .hv-mem{background:#fff;border:1px solid #ECE6DA;border-radius:18px;padding:12px 14px;margin-bottom:8px}'
    + '#heroDavet .hv-mh{display:flex;align-items:center;gap:10px}'
    + '#heroDavet .hv-av{width:38px;height:38px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;background:#FFF3C4;color:#7A5B00}'
    + '#heroDavet .hv-av svg{width:20px;height:20px}#heroDavet .hv-av.d{background:' + INK + ';color:' + Y + '}'
    + '#heroDavet .hv-mh div{flex:1;min-width:0}#heroDavet .hv-mh b{font-size:15px}#heroDavet .hv-mh small{display:block;font-size:12px;color:#6E6880}'
    + '#heroDavet .hv-st{font-size:11px;font-weight:900;padding:4px 9px;border-radius:999px;white-space:nowrap;background:#FFF3C4;color:#7A5B00}'
    + '#heroDavet .hv-st.ok{background:#DDF3E4;color:#1D6B40}#heroDavet .hv-st.x{background:#EEE;color:#666}'
    + '#heroDavet .hv-road{display:flex;align-items:center;margin:12px 4px 2px}'
    + '#heroDavet .hv-road i{flex:1;height:4px;background:#ECE6DA}#heroDavet .hv-road i.on{background:' + INK + '}'
    + '#heroDavet .hv-road span{width:24px;height:24px;border-radius:50%;flex:none;border:3px solid #ECE6DA;background:#fff;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:900;color:#B5AEC0}'
    + '#heroDavet .hv-road span.on{border-color:' + INK + ';background:' + Y + ';color:' + INK + '}'
    + '#heroDavet .hv-road span.end{width:30px;height:30px}#heroDavet .hv-road span.end svg{width:16px;height:16px}'
    + '#heroDavet .hv-empty{background:#fff;border:1px dashed #D9D1C2;border-radius:18px;padding:18px;text-align:center;color:#6E6880;font-size:13.5px;line-height:1.45}'
    /* kod gir, kurallar */
    + '#heroDavet .hv-card{background:#fff;border:1px solid #ECE6DA;border-radius:20px;padding:14px}'
    + '#heroDavet .hv-card p{margin:0 0 10px;font-size:13px;color:#5E5870;line-height:1.45}'
    + '#heroDavet .hv-in{display:flex;gap:8px}#heroDavet .hv-in input{flex:1;min-width:0;border:1.5px solid #D9D1C2;border-radius:14px;padding:12px;font:inherit;font-weight:800;text-transform:uppercase;letter-spacing:.05em;background:#FBF8F2;color:inherit}'
    + '#heroDavet .hv-in .hv-btn{width:auto;padding:12px 16px}'
    + '#heroDavet .hv-mine{background:' + INK + ';color:#fff;border-radius:20px;padding:14px}'
    + '#heroDavet .hv-mine small{display:block;opacity:.7;font-size:12px}#heroDavet .hv-mine b{font-size:15px}'
    + '#heroDavet .hv-mine .hv-road span{background:' + INK + ';border-color:#4A4458}#heroDavet .hv-mine .hv-road i{background:#4A4458}'
    + '#heroDavet .hv-mine .hv-road span.on{background:' + Y + ';border-color:' + Y + '}#heroDavet .hv-mine .hv-road i.on{background:' + Y + '}'
    + '#heroDavet .hv-rl{margin:0;padding:0 0 0 18px;font-size:13px;line-height:1.5;color:#3E3850}#heroDavet .hv-rl li{margin-bottom:6px}'
    + '#heroDavet .hv-tg{display:flex;align-items:center;gap:8px;width:100%;border:0;background:none;font:inherit;font-weight:800;color:#5E5870;padding:6px 4px;cursor:pointer}'
    + '#heroDavet .hv-tg svg{width:18px;height:18px}'
    + '#heroDavet .hv-load{padding:60px 20px;text-align:center;color:#6E6880}';

  function addCss() {
    if (document.getElementById('heroDavetCss')) return;
    var s = document.createElement('style'); s.id = 'heroDavetCss'; s.textContent = CSS; document.head.appendChild(s);
  }
  function root() {
    var r = document.getElementById('heroDavet');
    if (!r) {
      addCss();
      r = document.createElement('div'); r.id = 'heroDavet'; r.setAttribute('role', 'dialog'); r.setAttribute('aria-modal', 'true');
      document.body.appendChild(r);
      r.addEventListener('click', onClick);
    }
    return r;
  }
  function road(n, goal, end) {
    var h = '';
    for (var i = 1; i <= goal; i++) {
      if (i > 1) h += '<i class="' + (i <= n ? 'on' : '') + '"></i>';
      var last = i === goal;
      h += '<span class="' + (i <= n ? 'on' : '') + (last ? ' end' : '') + '">' + (last ? SV(IC.flag) : i) + '</span>';
    }
    return '<div class="hv-road" aria-label="' + esc(n + ' / ' + goal) + '">' + h + '</div>';
  }
  var STL = { bekliyor: ['Yolda', ''], tamam: ['Tamamlandı', 'ok'], suresi_doldu: ['Süresi doldu', 'x'], iptal: ['İptal', 'x'] };

  function html() {
    var d = D.data, side = C.side;
    var head = '<div class="hv-top"><button class="hv-ib" data-hv="close" aria-label="' + esc(t('Geri')) + '">' + SV(IC.back) + '</button><b>' + esc(t(side === 'd' ? 'Kahraman ekibin' : 'Arkadaşını gezdir')) + '</b></div>';
    if (!d) return head + '<div class="hv-body"><div class="hv-load">' + sp(D.err || 'Yükleniyor…') + '</div></div>';
    var R = d.rules, b = '';
    b += '<div class="hv-hero">'
      + (side === 'd'
        ? '<h2>' + sp('Ekibini kur,') + ' <em>' + sp('birlikte kazanın') + '</em></h2><p>' + sp('Sürücü ya da yolcu davet et. Davet ettiğin kişi kartla yolculuk yaptıkça ikiniz de kazanırsınız.') + '</p>'
        : '<h2>' + sp('Arkadaşını getir,') + ' <em>' + sp('ikiniz de kazanın') + '</em></h2><p>' + sp('Arkadaşın Hero\'ya kodunla üye olsun. İlk iki kartlı yolculuğunda ikinize de Hero Cüzdan hediyesi.') + '</p>')
      + '</div><div class="hv-wrap">';
    // bilet
    b += '<div class="hv-tk"><div class="hv-tk-a"><small>' + sp(side === 'd' ? 'Kahraman biletin · davet kodun' : 'Davet kodun') + '</small>'
      + '<div class="hv-code"><b translate="no">' + esc(d.code) + '</b><button class="hv-mini" data-hv="copy" aria-label="' + esc(t('Kodu kopyala')) + '">' + SV(IC.copy) + '</button></div></div>'
      + '<div class="hv-tk-b"><div class="hv-link" translate="no">' + esc(d.link.replace(/^https:\/\//, '')) + '</div>'
      + (side === 'd'
        ? '<div class="hv-row"><button class="hv-btn" data-hv="share" data-k="d">' + SV(IC.car) + sp('Sürücü davet et') + '</button><button class="hv-btn" data-hv="share" data-k="p">' + SV(IC.user) + sp('Yolcu davet et') + '</button></div>'
        : '<button class="hv-btn" data-hv="share" data-k="p">' + SV(IC.share) + sp('Davet linkini paylaş') + '</button>')
      + '<button class="hv-btn lt" data-hv="qr">' + SV(IC.qr) + sp(D.qr ? 'QR kodu gizle' : 'QR kodu göster') + '</button>'
      + (D.qr ? '<div class="hv-qr" id="hvQr"><div class="hv-qrc">' + (D.qrSvg || sp('QR hazırlanıyor…')) + '</div><small>' + sp('Arkadaşın telefon kamerasıyla okutsun') + '</small></div>' : '')
      + '</div></div>';
    // görevler
    b += '<h3>' + sp(side === 'd' ? 'Görevlerin' : 'Nasıl kazanırsın') + '</h3>';
    if (side === 'd') {
      b += '<div class="hv-ms"><div class="hv-ms-l"><small>' + sp('Görev 1 · Sürücü getir') + '</small><b>' + sp('Yeni sürücü') + ' ' + no(R.driver.rides) + ' ' + sp('kartlı yolculuk yapsın') + '</b>'
        + '<p>' + sp('Farklı yolcularla, ilk yolculuğundan sonraki') + ' ' + no(R.driver.days) + ' ' + sp('gün içinde. Ona da') + ' ' + no(tl(R.driver.invitee)) + ' ' + sp('hoş geldin ödülü.') + '</p></div>'
        + '<div class="hv-ms-r"><b translate="no">' + esc(tl(R.driver.inviter)) + '</b><small>' + sp('hakedişine') + '</small></div></div>';
      b += '<div class="hv-ms"><div class="hv-ms-l"><small>' + sp('Görev 2 · Yolcu getir') + '</small><b>' + sp('Yeni yolcu kartla yolculuk yapsın') + '</b>'
        + '<p>' + sp('İlk iki kartlı yolculuğunun her birinde') + ' ' + no(tl(R.passenger.step)) + '. ' + sp('Senin aracınla yaptığı yolculuklar sayılmaz.') + '</p></div>'
        + '<div class="hv-ms-r"><b translate="no">' + esc(R.passenger.step + '+' + R.passenger.step) + '</b><small>₺ · ' + sp('hakedişine') + '</small></div></div>';
    } else {
      b += '<div class="hv-ms"><div class="hv-ms-l"><small>' + sp('1. kartlı yolculuk') + '</small><b>' + sp('Arkadaşın ilk yolculuğunu kartla ödesin') + '</b><p>' + sp('Sana ve arkadaşına Hero Cüzdan hediyesi.') + '</p></div>'
        + '<div class="hv-ms-r"><b translate="no">' + esc(tl(R.passenger.step)) + '</b><small>' + sp('ikinize de') + '</small></div></div>';
      b += '<div class="hv-ms"><div class="hv-ms-l"><small>' + sp('2. kartlı yolculuk') + '</small><b>' + sp('İkinci yolculukta bir hediye daha') + '</b><p>' + sp('Toplamda ikinize de') + ' ' + no(tl(R.passenger.total)) + '.</p></div>'
        + '<div class="hv-ms-r"><b translate="no">' + esc(tl(R.passenger.step)) + '</b><small>' + sp('ikinize de') + '</small></div></div>';
    }
    // özet
    b += '<div class="hv-sum"><div><b translate="no">' + esc(tl(d.earned)) + '</b><small>' + sp('kazandığın') + '</small></div>'
      + (side === 'd' ? '<div><b translate="no">' + d.month.drivers + '/' + R.caps.drivers + '</b><small>' + sp('bu ay sürücü') + '</small></div>' : '')
      + '<div><b translate="no">' + d.month.passengers + '/' + R.caps.passengers + '</b><small>' + sp('bu ay yolcu') + '</small></div>'
      + (side === 'd' ? '' : '<div><b translate="no">' + d.invited.length + '</b><small>' + sp('toplam davet') + '</small></div>') + '</div>';
    // ekip
    b += '<h3>' + sp(side === 'd' ? 'Ekibin' : 'Davet ettiklerin') + '</h3>';
    if (!d.invited.length) b += '<div class="hv-empty">' + sp('Henüz kimse kodunla katılmadı. Kodunu paylaş; katılanlar ve ilerlemeleri burada görünür.') + '</div>';
    d.invited.forEach(function (x) {
      var st = STL[x.status] || [x.status, ''];
      var sub = x.kind === 'surucu' ? 'Sürücü' : 'Yolcu';
      b += '<div class="hv-mem"><div class="hv-mh"><span class="hv-av' + (x.kind === 'surucu' ? ' d' : '') + '">' + SV(x.kind === 'surucu' ? IC.car : IC.user) + '</span>'
        + '<div><b translate="no">' + esc(x.name) + '</b><small>' + sp(sub) + ' · ' + no(x.progress + '/' + x.goal) + ' ' + sp('kartlı yolculuk') + (x.earned ? ' · +' + no(tl(x.earned)) : '')
        + (x.status === 'bekliyor' && x.until ? ' · ' + sp('son gün') + ' ' + no(day(x.until)) : '') + '</small></div>'
        + '<span class="hv-st ' + st[1] + '">' + sp(st[0]) + '</span></div>' + road(x.progress, x.goal) + '</div>';
    });
    // davet kodum var / benim davetim
    if (d.mine) {
      var ms = STL[d.mine.status] || [d.mine.status, ''];
      b += '<h3>' + sp('Senin davetin') + '</h3><div class="hv-mine"><small>' + sp(d.mine.kind === 'surucu' ? 'Hoş geldin görevi' : 'Hoş geldin hediyesi') + ' · ' + sp(ms[0]) + '</small>'
        + '<b>' + no(d.mine.progress + '/' + d.mine.goal) + ' ' + sp('kartlı yolculuk') + '</b>'
        + (d.mine.until && d.mine.status === 'bekliyor' ? ' <small>' + sp('son gün') + ' ' + no(day(d.mine.until)) + '</small>' : '')
        + road(d.mine.progress, d.mine.goal) + '</div>';
    } else if (d.canApply) {
      b += '<h3>' + sp('Davet kodun var mı?') + '</h3><div class="hv-card"><p>' + sp(side === 'd'
        ? 'Seni bir Hero sürücüsü davet ettiyse kodunu ilk yolculuğundan önce gir.'
        : 'Seni bir arkadaşın davet ettiyse kodunu ilk yolculuğundan önce gir.') + '</p>'
        + '<div class="hv-in"><input id="hvCode" maxlength="14" autocomplete="off" autocapitalize="characters" placeholder="' + esc(t('Davet kodu')) + '"><button class="hv-btn" data-hv="apply">' + sp('Kullan') + '</button></div></div>';
    }
    // kurallar
    b += '<h3>' + sp('Koşullar') + '</h3><div class="hv-card"><ul class="hv-rl">'
      + '<li>' + sp('Kodun sana özeldir ve hiç değişmez.') + '</li>'
      + '<li>' + sp('Yalnızca kredi kartıyla ödenen yolculuklar sayılır; nakit ve Hero Cüzdan ödemeleri sayılmaz.') + '</li>'
      + '<li>' + sp('Sürücü davetinde') + ' ' + no(R.driver.rides) + ' ' + sp('kartlı yolculuk farklı yolcularla ve ilk sayılan yolculuktan sonraki') + ' ' + no(R.driver.days) + ' ' + sp('gün içinde tamamlanmalı.') + '</li>'
      + '<li>' + sp('Yolcu davetinde hediye, üyelikten sonraki') + ' ' + no(R.passenger.days) + ' ' + sp('gün içindeki ilk iki kartlı yolculukta verilir.') + '</li>'
      + '<li>' + sp('Davet eden sürücünün kendi aracıyla yapılan yolculuklar sayılmaz. Kendi kodunu kullanamazsın.') + '</li>'
      + '<li>' + sp('Yeni sürücü kimlik ve selfie doğrulamasından geçmiş olmalı.') + '</li>'
      + '<li>' + sp('Davet kodu üyelikten sonraki') + ' ' + no(R.applyDays) + ' ' + sp('gün içinde ve ilk yolculuktan önce girilir.') + '</li>'
      + '<li>' + sp('Ayda en fazla') + ' ' + no(R.caps.drivers) + ' ' + sp('sürücü ve') + ' ' + no(R.caps.passengers) + ' ' + sp('yolcu davet edebilirsin.') + '</li>'
      + '<li>' + sp('Sürücü ödülleri hakedişe eklenir; yolcu hediyeleri Hero Cüzdan\'a hediye bakiye olarak yüklenir, nakde çevrilmez.') + '</li>'
      + '<li>' + sp('Kötüye kullanımda HeroTaksi ödülü iptal edebilir.') + '</li>'
      + '</ul></div>';
    b += '</div>';
    return head + '<div class="hv-body">' + b + '</div>';
  }
  function render() { var r = root(); var sc = r.querySelector('.hv-body'); var top = sc ? sc.scrollTop : 0; r.innerHTML = html(); sc = r.querySelector('.hv-body'); if (sc) sc.scrollTop = top; }
  function load() {
    D.err = '';
    return C.api(C.side === 'd' ? '/driver/ref' : '/p/ref').then(function (j) {
      if (j && j.ok) { D.data = j.ref; } else { D.err = (j && j.error) || 'Davet bilgisi alınamadı'; }
      if (isOpen()) render();
    }, function () { D.err = 'Bağlantı yok. Biraz sonra tekrar dene.'; if (isOpen()) render(); });
  }
  function shareText(k) {
    var d = D.data, R = d.rules;
    if (k === 'd') return t('Hero sürücü ekibime katıl! Davet kodum:') + ' ' + d.code + '. ' + t('Başvur, ilk') + ' ' + R.driver.rides + ' ' + t('kartlı yolculuğunda') + ' ' + tl(R.driver.invitee) + ' ' + t('hoş geldin ödülü kazan:') + ' ' + d.link;
    return t('Hero ile taksi çağır! Davet kodum:') + ' ' + d.code + '. ' + t('İlk iki kartlı yolculuğunda toplam') + ' ' + tl(R.passenger.total) + ' ' + t('Hero Cüzdan hediyesi:') + ' ' + d.link;
  }
  function copy(text, msg) {
    var done = function () { toast(msg); };
    try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(done, fallback); return; } } catch (e) {}
    fallback();
    function fallback() {
      var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('Kopyalanamadı'); }
      document.body.removeChild(ta);
    }
  }
  function loadQr() {
    if (D.qrSvg) return;
    var make = function () {
      try { var q = window.qrcode(0, 'M'); q.addData(D.data.link); q.make(); D.qrSvg = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }); }
      catch (e) { D.qrSvg = '<span>' + esc(t('QR kodu oluşturulamadı')) + '</span>'; }
      if (isOpen()) render();
    };
    if (window.qrcode) return make();
    var s = document.createElement('script'); s.src = 'https://unpkg.com/qrcode-generator@1.4.4/qrcode.js'; s.async = true;
    s.onload = make; s.onerror = function () { D.qrSvg = '<span>' + esc(t('QR kodu için internet bağlantısı gerekli')) + '</span>'; if (isOpen()) render(); };
    document.head.appendChild(s);
  }
  function onClick(e) {
    var b = e.target.closest && e.target.closest('[data-hv]'); if (!b) return;
    var a = b.getAttribute('data-hv');
    if (a === 'close') return close();
    if (!D.data) return;
    if (a === 'copy') return copy(D.data.code, 'Davet kodun kopyalandı');
    if (a === 'share') {
      var txt = shareText(b.getAttribute('data-k'));
      if (navigator.share) { navigator.share({ title: 'Hero', text: txt }).catch(function () {}); }
      else { try { window.open('https://wa.me/?text=' + encodeURIComponent(txt), '_blank'); } catch (er) { copy(txt, 'Davet mesajı kopyalandı'); } }
      return;
    }
    if (a === 'qr') { D.qr = !D.qr; if (D.qr) loadQr(); return render(); }
    if (a === 'apply') {
      var inp = document.getElementById('hvCode'), code = inp ? inp.value.trim() : '';
      if (code.length < 4) { toast('Davet kodunu yaz'); return; }
      if (D.busy) return; D.busy = true;
      C.api(C.side === 'd' ? '/driver/ref/apply' : '/p/ref/apply', { method: 'POST', body: { code: code } }).then(function (j) {
        D.busy = false;
        if (j && j.ok) { D.data = j.ref; toast('Davet kodu kaydedildi'); render(); }
        else toast((j && j.error) || 'Davet kodu kaydedilemedi');
      }, function () { D.busy = false; toast('Bağlantı yok'); });
    }
  }
  function isOpen() { var r = document.getElementById('heroDavet'); return !!(r && r.classList.contains('on')); }
  function open() {
    if (C.loggedIn && !C.loggedIn()) { if (C.onLogin) C.onLogin(); toast('Davet kodun için önce üye ol ya da giriş yap'); return; }
    var r = root(); r.classList.add('on'); render(); load();
    if (C.onChange) C.onChange();
  }
  function close() { var r = document.getElementById('heroDavet'); if (r) r.classList.remove('on'); D.qr = false; if (C.onChange) C.onChange(); }
  window.HeroDavet = {
    init: function (cfg) { C = cfg || {}; },
    open: open, close: close, isOpen: isOpen, refresh: load,
    rules: function () { return D.data && D.data.rules; }
  };
})();
