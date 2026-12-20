/* HeroTaksi · Hero Destek (yolcu + sürücü destek merkezi)
 *
 * Tek ekranda: destek hattını ara (telefon / WhatsApp / e-posta), konu seçip mesaj yaz, taleplerini ve
 * Hero Destek'in yanıtlarını gör. Konular, telefon numarası ve çalışma saatleri sunucudan gelir
 * (/api/support/info); numara yönetim panelinden değiştirilir, 0850 hattı alınınca orada güncellenir.
 *
 *   HeroDestek.init({ side:'p'|'d', api, toast, t, loggedIn:fn, lastRide:fn → {id, label}|null, onLogin:fn, onChange:fn, onUnread:fn(n) })
 *   HeroDestek.open([konu])   HeroDestek.close()   HeroDestek.isOpen()   HeroDestek.refresh()
 */
(function () {
  'use strict';
  var C = {}, D = { info: null, tickets: [], unread: 0, view: 'home', topic: '', ticket: null, msgs: [], busy: false, poll: 0, withRide: true };

  function t(s) { return C.t ? C.t(s) : s; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function te(s) { return esc(t(s)); }
  function toast(s) { if (C.toast) C.toast(t(s)); }
  function api(p, o) { return C.api(p, o); }
  function as() { return 'as=' + C.side; }
  function digits(s) { return String(s || '').replace(/[^\d+]/g, ''); }
  function when(ms) {
    var d = new Date(ms), n = new Date(), hm = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    return d.toDateString() === n.toDateString() ? hm : ('0' + d.getDate()).slice(-2) + '.' + ('0' + (d.getMonth() + 1)).slice(-2) + ' ' + hm;
  }
  var ST = { acik: ['Yanıt bekleniyor', 'st-o'], yanitlandi: ['Yanıtlandı', 'st-y'], kapandi: ['Kapandı', 'st-k'] };

  var SV = function (d) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; };
  var IC = {
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    wa: '<path d="M4 20l1.3-3.9A8 8 0 1 1 8 19z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 1a4 4 0 0 1-2-2l1-1-1-2z"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    send: '<path d="M4 12l16-8-6 16-2.5-6.5z"/>'
  };

  var CSS = '#heroDestek{position:fixed;inset:0;z-index:99990;display:none;flex-direction:column;background:#FBF8F2;color:#1F1B2E;font-family:inherit}'
    + '#heroDestek.on{display:flex}#heroDestek *{box-sizing:border-box}'
    + '#heroDestek .hd-top{display:flex;align-items:center;gap:10px;padding:calc(12px + env(safe-area-inset-top)) 14px 12px;background:#1F1B2E;color:#fff}'
    + '#heroDestek .hd-top b{flex:1;font-size:18px}#heroDestek .hd-top small{display:block;font-size:12px;font-weight:600;opacity:.7}'
    + '#heroDestek .hd-ib{width:40px;height:40px;border-radius:50%;border:0;background:rgba(255,255,255,.12);color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer}'
    + '#heroDestek .hd-ib svg{width:22px;height:22px}'
    + '#heroDestek .hd-body{flex:1;overflow:auto;padding:16px 16px calc(24px + env(safe-area-inset-bottom))}'
    + '#heroDestek h3{font-size:13px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:#6E6880;margin:20px 4px 8px}'
    + '#heroDestek .hd-line{background:#1F1B2E;color:#fff;border-radius:22px;padding:16px;display:flex;flex-direction:column;gap:10px}'
    + '#heroDestek .hd-line p{margin:0;font-size:13px;opacity:.75;line-height:1.45}'
    + '#heroDestek .hd-call{display:flex;align-items:center;gap:12px;text-decoration:none;color:#1F1B2E;background:#FFCF33;border-radius:16px;padding:12px 14px;font-weight:800}'
    + '#heroDestek .hd-call svg{width:24px;height:24px}#heroDestek .hd-call span{flex:1}#heroDestek .hd-call small{display:block;font-weight:600;font-size:12px;opacity:.75}'
    + '#heroDestek .hd-call.alt{background:rgba(255,255,255,.1);color:#fff}#heroDestek .hd-call.off{background:#ECE8DF;color:#3B372F;pointer-events:none}#heroDestek .hd-call.off small{opacity:1;color:#5A554B}'
    + '#heroDestek .hd-row2{display:flex;gap:8px}#heroDestek .hd-row2 .hd-call{flex:1;padding:10px 12px}'
    + '#heroDestek .hd-topics{display:grid;grid-template-columns:1fr 1fr;gap:8px}'
    + '#heroDestek .hd-tp{text-align:left;border:1px solid #ECE6DA;background:#fff;border-radius:18px;padding:12px;font:inherit;color:inherit;cursor:pointer;display:flex;flex-direction:column;gap:4px;min-height:92px}'
    + '#heroDestek .hd-tp i{font-style:normal;font-size:22px}#heroDestek .hd-tp b{font-size:14px;line-height:1.25}#heroDestek .hd-tp small{font-size:11.5px;color:#6E6880;line-height:1.3}'
    + '#heroDestek .hd-tp.urg{border-color:#F3B3B5;background:#FFF4F4}'
    + '#heroDestek .hd-tk{display:flex;gap:10px;align-items:center;width:100%;text-align:left;border:1px solid #ECE6DA;background:#fff;border-radius:16px;padding:12px;margin-bottom:8px;font:inherit;color:inherit;cursor:pointer}'
    + '#heroDestek .hd-tk div{flex:1;min-width:0}#heroDestek .hd-tk b{font-size:14px}#heroDestek .hd-tk small{display:block;color:#6E6880;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    + '#heroDestek .hd-dot{width:10px;height:10px;border-radius:50%;background:#E5484D;flex:none}'
    + '#heroDestek .st{font-size:11px;font-weight:800;padding:3px 8px;border-radius:999px;white-space:nowrap}'
    + '#heroDestek .st-o{background:#FFF3C4;color:#7A5B00}#heroDestek .st-y{background:#DDF3E4;color:#1D6B40}#heroDestek .st-k{background:#EEE;color:#666}'
    + '#heroDestek .hd-card{background:#fff;border:1px solid #ECE6DA;border-radius:20px;padding:14px}'
    + '#heroDestek textarea{width:100%;min-height:140px;border:1px solid #ECE6DA;border-radius:16px;padding:12px;font:inherit;font-size:15px;resize:vertical;background:#fff;color:inherit}'
    + '#heroDestek .hd-chk{display:flex;gap:8px;align-items:center;font-size:14px;margin:10px 2px}'
    + '#heroDestek .hd-btn{width:100%;border:0;border-radius:18px;padding:15px;font:inherit;font-weight:800;font-size:16px;background:#1F1B2E;color:#fff;cursor:pointer;margin-top:10px}'
    + '#heroDestek .hd-btn:disabled{opacity:.5}'
    + '#heroDestek .hd-sos{display:flex;gap:10px;align-items:center;background:#E5484D;color:#fff;border-radius:16px;padding:12px 14px;margin-bottom:12px;text-decoration:none;font-weight:700;font-size:14px;line-height:1.35}'
    + '#heroDestek .hd-sos b{font-size:20px;background:#fff;color:#E5484D;border-radius:12px;padding:6px 8px}'
    + '#heroDestek .hd-msgs{display:flex;flex-direction:column;gap:8px}'
    + '#heroDestek .hd-m{max-width:84%;padding:10px 12px;border-radius:18px;font-size:14.5px;line-height:1.45;white-space:pre-wrap;word-wrap:break-word}'
    + '#heroDestek .hd-m small{display:block;font-size:11px;opacity:.6;margin-top:4px}'
    + '#heroDestek .hd-m.u{align-self:flex-end;background:#FFCF33;border-bottom-right-radius:6px}'
    + '#heroDestek .hd-m.a{align-self:flex-start;background:#fff;border:1px solid #ECE6DA;border-bottom-left-radius:6px}'
    + '#heroDestek .hd-m.a i{display:block;font-style:normal;font-weight:800;font-size:12px;margin-bottom:2px}'
    + '#heroDestek .hd-form{display:flex;gap:8px;padding:10px 12px calc(10px + env(safe-area-inset-bottom));background:#fff;border-top:1px solid #ECE6DA}'
    + '#heroDestek .hd-form textarea{min-height:46px;height:46px;border-radius:23px;padding:12px 16px}'
    + '#heroDestek .hd-form button{width:46px;height:46px;flex:none;border-radius:50%;border:0;background:#1F1B2E;color:#FFCF33;display:flex;align-items:center;justify-content:center}'
    + '#heroDestek .hd-form button svg{width:22px;height:22px}'
    + '#heroDestek .hd-note{font-size:12.5px;color:#6E6880;text-align:center;margin:12px 8px;line-height:1.45}'
    + '#heroDestek .hd-empty{color:#6E6880;font-size:14px;text-align:center;padding:12px}';

  function root() {
    var o = document.getElementById('heroDestek');
    if (o) return o;
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    o = document.createElement('div'); o.id = 'heroDestek'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('translate', 'no');
    document.body.appendChild(o);
    o.addEventListener('click', onClick);
    o.addEventListener('submit', function (e) { e.preventDefault(); if (e.target.id === 'hdNew') send(); else reply(); });
    return o;
  }
  function top(title, sub, back) {
    return '<div class="hd-top">' + (back ? '<button class="hd-ib" data-hd="back" aria-label="' + te('Geri') + '">' + SV(IC.back) + '</button>' : '')
      + '<b>' + title + (sub ? '<small>' + sub + '</small>' : '') + '</b>'
      + '<button class="hd-ib" data-hd="close" aria-label="' + te('Kapat') + '">' + SV(IC.x) + '</button></div>';
  }
  function topicOf(k) { var l = (D.info && D.info.topics) || []; for (var i = 0; i < l.length; i++) if (l[i].key === k) return l[i]; return null; }

  function homeHtml() {
    var line = (D.info && D.info.line) || {}, ph = digits(line.phone), wa = digits(line.whatsapp);
    var h = top(te('Hero Destek'), te(C.side === 'd' ? 'Sürücü destek hattı' : 'Yolcu destek hattı'), false) + '<div class="hd-body">';
    h += '<div class="hd-line"><p>' + te('Bize ulaş: hemen ara ya da aşağıdan konunu seçip yaz. Yazdıklarına buradan yanıt veririz.') + '</p>';
    h += ph ? '<a class="hd-call" href="tel:' + esc(ph) + '">' + SV(IC.phone) + '<span>' + te('Destek hattını ara') + '<small translate="no">' + esc(line.phone) + (line.hours ? ' · ' + esc(t(line.hours)) : '') + '</small></span></a>'
            : '<div class="hd-call off">' + SV(IC.phone) + '<span>' + te('Telefon hattımız çok yakında') + '<small>' + te('Şimdilik mesaj yaz, hemen dönelim') + '</small></span></div>';
    h += '<div class="hd-row2">'
      + (wa ? '<a class="hd-call alt" href="https://wa.me/' + esc(wa.replace(/^\+/, '')) + '" target="_blank" rel="noopener">' + SV(IC.wa) + '<span>WhatsApp</span></a>' : '')
      + (line.email ? '<a class="hd-call alt" href="mailto:' + esc(line.email) + '">' + SV(IC.mail) + '<span>' + te('E-posta') + '<small translate="no">' + esc(line.email) + '</small></span></a>' : '')
      + '</div></div>';
    if (D.tickets.length) {
      h += '<h3>' + te('Taleplerim') + '</h3>' + D.tickets.slice(0, 20).map(function (k) {
        var s = ST[k.status] || ST.acik;
        return '<button class="hd-tk" data-hd="tk" data-id="' + esc(k.id) + '">' + (k.unread ? '<span class="hd-dot" aria-label="' + te('Yeni yanıt') + '"></span>' : '')
          + '<div><b>' + te(k.topic_label) + '</b><small>' + esc(k.last_body) + '</small><small>' + esc(when(k.last_at)) + ' · #' + esc(k.code) + '</small></div>'
          + '<span class="st ' + s[1] + '">' + te(s[0]) + '</span></button>';
      }).join('');
    }
    h += '<h3>' + te('Konu seç ve yaz') + '</h3><div class="hd-topics">' + ((D.info && D.info.topics) || []).map(function (x) {
      return '<button class="hd-tp' + (x.key === 'guvenlik' ? ' urg' : '') + '" data-hd="topic" data-k="' + esc(x.key) + '"><i>' + x.icon + '</i><b>' + te(x.label) + '</b><small>' + te(x.hint) + '</small></button>';
    }).join('') + '</div>';
    h += '<div class="hd-note">' + te('Acil bir tehlike varsa önce 112\'yi ara.') + '</div></div>';
    return h;
  }
  function newHtml() {
    var tp = topicOf(D.topic) || { label: '', icon: '' }, r = C.lastRide && C.lastRide();
    var h = top(te('Yeni talep'), esc(tp.icon) + ' ' + te(tp.label), true) + '<div class="hd-body">';
    if (D.topic === 'guvenlik') h += '<a class="hd-sos" href="tel:112"><b>112</b><span>' + te('Şu an tehlikedeysen önce 112\'yi ara. Bu talep öncelikli olarak incelenir.') + '</span></a>';
    if (!C.loggedIn || !C.loggedIn()) {
      return h + '<div class="hd-card"><p style="margin:0 0 4px">' + te('Mesaj yazabilmek için giriş yapman gerekiyor. Hemen konuşmak istersen destek hattını arayabilirsin.') + '</p>'
        + '<button class="hd-btn" data-hd="login">' + te('Giriş yap') + '</button></div></div>';
    }
    h += '<form id="hdNew"><textarea id="hdText" maxlength="1500" placeholder="' + te('Ne oldu? Kısaca anlat: tarih, saat, tutar gibi bilgiler hızlı çözmemize yardım eder.') + '"></textarea>';
    if (r && r.id) h += '<label class="hd-chk"><input type="checkbox" id="hdRide"' + (D.withRide ? ' checked' : '') + '> <span>' + te('Son yolculuğumla ilgili') + '</span> <small style="color:#6E6880" translate="no">' + esc(r.label || '') + '</small></label>';
    h += '<button class="hd-btn" type="submit"' + (D.busy ? ' disabled' : '') + '>' + te('Gönder') + '</button></form>'
      + '<div class="hd-note">' + te('Yanıtımız bu ekrana ve bildirimlerine gelir.') + '</div></div>';
    return h;
  }
  function threadHtml() {
    var k = D.ticket || {}, s = ST[k.status] || ST.acik;
    var h = top(te(k.topic_label || 'Talep'), '#' + esc(k.code || '') + ' · ' + te(s[0]), true) + '<div class="hd-body"><div class="hd-msgs">';
    h += D.msgs.map(function (m) {
      return '<div class="hd-m ' + (m.sender === 'a' ? 'a' : 'u') + '" dir="auto">' + (m.sender === 'a' ? '<i>' + te('Hero Destek') + '</i>' : '') + esc(m.body) + '<small>' + esc(when(m.created)) + '</small></div>';
    }).join('');
    if (k.status === 'acik' && !D.msgs.some(function (m) { return m.sender === 'a'; })) h += '<div class="hd-note">' + te('Talebin bize ulaştı. En kısa sürede yanıt vereceğiz.') + '</div>';
    if (k.status === 'kapandi') h += '<div class="hd-note">' + te('Bu talep kapandı. Yazarsan yeniden açılır.') + '</div>';
    h += '</div></div><form class="hd-form" id="hdReply"><textarea id="hdReplyText" maxlength="1500" placeholder="' + te('Mesaj yaz…') + '"></textarea>'
      + '<button type="submit" aria-label="' + te('Gönder') + '">' + SV(IC.send) + '</button></form>';
    return h;
  }
  function paint() {
    var o = root();
    o.innerHTML = D.view === 'new' ? newHtml() : D.view === 'thread' ? threadHtml() : homeHtml();
    if (D.view === 'thread') { var b = o.querySelector('.hd-body'); if (b) b.scrollTop = b.scrollHeight; }
  }

  function loadInfo() {
    return api('/support/info?' + as()).then(function (r) { if (r && r.ok) D.info = r; }, function () {});
  }
  function loadTickets() {
    if (!C.loggedIn || !C.loggedIn()) { D.tickets = []; setUnread(0); return Promise.resolve(); }
    return api('/support/tickets?' + as()).then(function (r) {
      if (r && r.ok) { D.tickets = r.tickets || []; setUnread(r.unread || 0); }
    }, function () {});
  }
  function setUnread(n) { if (n !== D.unread) { D.unread = n; if (C.onUnread) C.onUnread(n); } }
  function openTicket(id) {
    D.view = 'thread'; D.ticket = null; D.msgs = [];
    for (var i = 0; i < D.tickets.length; i++) if (D.tickets[i].id === id) D.ticket = D.tickets[i];
    paint();
    loadThread(id);
    clearInterval(D.poll);
    D.poll = setInterval(function () { if (isOpen() && D.view === 'thread' && D.ticket) loadThread(D.ticket.id, true); }, 15000);
  }
  function loadThread(id, quiet) {
    return api('/support/ticket?' + as() + '&id=' + encodeURIComponent(id)).then(function (r) {
      if (!r || !r.ok || D.view !== 'thread') return;
      var changed = !quiet || r.msgs.length !== D.msgs.length || (D.ticket && D.ticket.status !== r.ticket.status);
      D.ticket = r.ticket; D.msgs = r.msgs || [];
      D.tickets = D.tickets.map(function (k) { return k.id === id ? r.ticket : k; });
      setUnread(D.tickets.reduce(function (a, k) { return a + (k.unread || 0); }, 0));
      if (changed) { var keep = document.getElementById('hdReplyText'), v = keep ? keep.value : ''; paint(); if (v) document.getElementById('hdReplyText').value = v; }
    }, function () {});
  }
  function send() {
    var ta = document.getElementById('hdText'); if (!ta || D.busy) return;
    var text = ta.value.trim(); if (text.length < 5) { toast('Sorununu birkaç kelimeyle yaz'); return; }
    var r = C.lastRide && C.lastRide(), rb = document.getElementById('hdRide');
    D.busy = true;
    api('/support/ticket', { method: 'POST', body: { as: C.side, topic: D.topic, body: text, ride_id: rb && rb.checked && r ? r.id : '' } }).then(function (x) {
      D.busy = false;
      if (!x || !x.ok) { toast((x && x.error) || 'Gönderilemedi'); return; }
      toast('Talebin alındı');
      D.tickets.unshift(x.ticket);
      openTicket(x.ticket.id);
    }, function () { D.busy = false; toast('Gönderilemedi'); });
  }
  function reply() {
    var ta = document.getElementById('hdReplyText'); if (!ta || D.busy || !D.ticket) return;
    var text = ta.value.trim(); if (!text) return;
    D.busy = true;
    api('/support/msg', { method: 'POST', body: { as: C.side, id: D.ticket.id, body: text } }).then(function (x) {
      D.busy = false;
      if (!x || !x.ok) { toast((x && x.error) || 'Gönderilemedi'); return; }
      D.msgs.push(x.msg); D.ticket.status = x.status; D.ticket.last_body = text; D.ticket.last_at = x.msg.created;
      paint();
    }, function () { D.busy = false; toast('Gönderilemedi'); });
  }
  function onClick(e) {
    var b = e.target.closest('[data-hd]'); if (!b) return;
    var a = b.getAttribute('data-hd');
    if (a === 'close') close();
    else if (a === 'back') { clearInterval(D.poll); D.view = 'home'; paint(); loadTickets().then(function () { if (D.view === 'home') paint(); }); }
    else if (a === 'topic') { D.topic = b.getAttribute('data-k'); D.view = 'new'; paint(); var ta = document.getElementById('hdText'); if (ta) ta.focus(); }
    else if (a === 'tk') openTicket(b.getAttribute('data-id'));
    else if (a === 'login') { close(); if (C.onLogin) C.onLogin(); }
  }

  function isOpen() { var o = document.getElementById('heroDestek'); return !!(o && o.classList.contains('on')); }
  function open(topic) {
    var o = root();
    D.view = topic ? 'new' : 'home'; D.topic = topic || '';
    o.classList.add('on');
    paint();
    Promise.all([loadInfo(), loadTickets()]).then(function () { if (isOpen() && D.view !== 'thread') paint(); });
    if (C.onChange) C.onChange(true);
  }
  function close() {
    clearInterval(D.poll);
    var o = document.getElementById('heroDestek'); if (o) { o.classList.remove('on'); o.innerHTML = ''; }
    if (C.onChange) C.onChange(false);
  }

  window.HeroDestek = {
    init: function (o) { C = o || {}; },
    open: open, close: close, isOpen: isOpen,
    refresh: loadTickets,
    unread: function () { return D.unread; }
  };
})();
