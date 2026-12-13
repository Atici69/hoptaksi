/* HeroTaksi · uygulama içi sesli arama (WhatsApp tarzı, internet üzerinden)
 *
 * Yolcu ↔ sürücü, telefon numarası paylaşılmadan internet üzerinden konuşur (WebRTC).
 * Sunucu yalnız aramayı eşleştirir (/api/call*): teklif / cevap bırakılır, ses doğrudan iki telefon arasında akar
 * ve hiçbir yerde kaydedilmez.
 *
 * Kullanım (yolcu ve sürücü sayfası):
 *   HeroCall.init({ side:'p'|'d', api:fn, toast:fn, t:fn, rid:fn → yolculuk id ya da null, peer:fn → {name, photo, sub} })
 *   HeroCall.tick(ride)   // yolculuk her yoklandığında: karşı taraf arıyorsa gelen arama ekranı açılır
 *   HeroCall.start()      // 📞 butonu
 */
(function () {
  'use strict';
  var C = {}, S = { call: null, seen: {} };
  var RING_POLL = 1000, TALK_POLL = 2500;

  function t(s) { return C.t ? C.t(s) : s; }
  function toast(s) { if (C.toast) C.toast(t(s)); }
  function api(p, o) { return C.api(p, o); }
  function qs(rid) { return 'id=' + encodeURIComponent(rid) + '&as=' + C.side; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function supported() { return !!(window.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia); }

  /* ---------- görünüm ---------- */
  var ICON = {
    phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 10.8a15.2 15.2 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z" fill="currentColor"/></svg>',
    mic: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11z" fill="currentColor"/></svg>',
    micOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 11h-2a5 5 0 0 1-.6 2.4l1.5 1.5A7 7 0 0 0 19 11zM15 11V5a3 3 0 0 0-5.9-.8L15 10.1zM4.3 3 3 4.3l6 6V11a3 3 0 0 0 4.4 2.6l1.6 1.6A5 5 0 0 1 7 11H5a7 7 0 0 0 6 6.9V21h2v-3.1a7 7 0 0 0 3.4-1.4l3.3 3.3 1.3-1.3z" fill="currentColor"/></svg>'
  };
  var CSS = '#heroCall{position:fixed;inset:0;z-index:99999;display:none;flex-direction:column;align-items:center;justify-content:space-between;'
    + 'padding:calc(56px + env(safe-area-inset-top)) 24px calc(44px + env(safe-area-inset-bottom));color:#fff;'
    + 'background:radial-gradient(120% 80% at 50% 0%,#3a3355 0%,#1F1B2E 55%,#141120 100%);font-family:inherit;text-align:center}'
    + '#heroCall.on{display:flex}#heroCall .hc-top{display:flex;flex-direction:column;align-items:center;gap:10px}'
    + '#heroCall .hc-brand{font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#FFCF33;opacity:.9;display:flex;align-items:center;gap:6px}'
    + '#heroCall .hc-brand svg{width:13px;height:13px}'
    + '#heroCall .hc-ava{width:118px;height:118px;border-radius:50%;margin-top:22px;background:#FFCF33;color:#1F1B2E;display:flex;align-items:center;justify-content:center;'
    + 'font-size:40px;font-weight:900;overflow:hidden;box-shadow:0 0 0 8px rgba(255,207,51,.12),0 0 0 18px rgba(255,207,51,.06)}'
    + '#heroCall.ring .hc-ava{animation:hcPulse 1.6s ease-out infinite}'
    + '@keyframes hcPulse{0%{box-shadow:0 0 0 0 rgba(255,207,51,.45)}100%{box-shadow:0 0 0 34px rgba(255,207,51,0)}}'
    + '#heroCall .hc-ava img{width:100%;height:100%;object-fit:cover}'
    + '#heroCall .hc-name{font-size:26px;font-weight:800;margin-top:14px}#heroCall .hc-sub{font-size:15px;opacity:.7}'
    + '#heroCall .hc-st{font-size:16px;margin-top:6px;opacity:.9;min-height:22px;font-variant-numeric:tabular-nums}'
    + '#heroCall .hc-btns{display:flex;gap:44px;align-items:flex-start;justify-content:center}'
    + '#heroCall .hc-b{display:flex;flex-direction:column;align-items:center;gap:8px;font-size:13px;opacity:.95;background:none;border:0;color:inherit;font-family:inherit;cursor:pointer;padding:0}'
    + '#heroCall .hc-b i{width:68px;height:68px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,.14)}'
    + '#heroCall .hc-b svg{width:30px;height:30px}'
    + '#heroCall .hc-b.red i{background:#E5484D}#heroCall .hc-b.red svg{transform:rotate(135deg)}'
    + '#heroCall .hc-b.green i{background:#30A46C}#heroCall.ring .hc-b.green i{animation:hcShake 1.2s ease-in-out infinite}'
    + '#heroCall .hc-b.on i{background:#fff;color:#1F1B2E}#heroCall .hc-b[hidden]{display:none}'
    + '@keyframes hcShake{0%,60%,100%{transform:rotate(0)}10%,30%,50%{transform:rotate(-12deg)}20%,40%{transform:rotate(12deg)}}'
    + '#heroCall .hc-note{font-size:12px;opacity:.55;max-width:300px;line-height:1.45}';

  function el() {
    var o = document.getElementById('heroCall');
    if (o) return o;
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    o = document.createElement('div'); o.id = 'heroCall'; o.setAttribute('role', 'dialog'); o.setAttribute('translate', 'no');
    o.innerHTML = '<div class="hc-top"><div class="hc-brand">' + ICON.phone + '<span>' + esc(t('Hero sesli arama')) + '</span></div>'
      + '<div class="hc-ava"></div><div class="hc-name"></div><div class="hc-sub"></div><div class="hc-st" aria-live="polite"></div></div>'
      + '<div class="hc-note">' + esc(t('İnternet üzerinden ücretsiz arama · numaran karşı tarafa görünmez')) + '</div>'
      + '<div class="hc-btns">'
      + '<button type="button" class="hc-b" data-hc="mute"><i>' + ICON.mic + '</i><span>' + esc(t('Sessize al')) + '</span></button>'
      + '<button type="button" class="hc-b red" data-hc="end"><i>' + ICON.phone + '</i><span>' + esc(t('Kapat')) + '</span></button>'
      + '<button type="button" class="hc-b green" data-hc="ok"><i>' + ICON.phone + '</i><span>' + esc(t('Cevapla')) + '</span></button>'
      + '</div><audio id="heroCallAudio" autoplay playsinline></audio>';
    document.body.appendChild(o);
    o.addEventListener('click', function (e) {
      var b = e.target.closest('[data-hc]'); if (!b) return;
      var a = b.getAttribute('data-hc');
      if (a === 'end') hangup();
      else if (a === 'ok') accept();
      else if (a === 'mute') mute();
    });
    return o;
  }
  function paint(mode, status) {
    var o = el(), p = (C.peer && C.peer()) || {};
    var ava = o.querySelector('.hc-ava'), nm = p.name || (C.side === 'p' ? t('Sürücün') : t('Yolcun'));
    ava.innerHTML = p.photo ? '<img alt="" src="' + esc(p.photo) + '" onerror="this.remove()">' : esc(String(nm).trim().charAt(0).toUpperCase() || '?');
    o.querySelector('.hc-name').textContent = nm;
    o.querySelector('.hc-sub').textContent = p.sub || '';
    o.classList.toggle('ring', mode === 'in' || mode === 'out');
    o.querySelector('[data-hc="ok"]').hidden = mode !== 'in';
    o.querySelector('[data-hc="mute"]').hidden = mode === 'in';
    o.querySelector('[data-hc="end"] span').textContent = mode === 'in' ? t('Reddet') : t('Kapat');
    if (status != null) setStatus(status);
    o.classList.add('on');
  }
  function setStatus(s) { var o = document.getElementById('heroCall'); if (o) o.querySelector('.hc-st').textContent = t(s); }

  /* ---------- tonlar (ses dosyası gerekmez) ---------- */
  var tone = { ctx: null, timer: 0, vib: 0 };
  function beep(freqs, ms) {
    try {
      var ctx = tone.ctx || (tone.ctx = new (window.AudioContext || window.webkitAudioContext)());
      if (ctx.state === 'suspended') ctx.resume();
      var g = ctx.createGain(); g.gain.value = 0.0001; g.connect(ctx.destination);
      var now = ctx.currentTime;
      g.gain.exponentialRampToValueAtTime(0.18, now + 0.03);
      g.gain.setValueAtTime(0.18, now + ms / 1000 - 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, now + ms / 1000);
      freqs.forEach(function (f) { var os = ctx.createOscillator(); os.frequency.value = f; os.connect(g); os.start(now); os.stop(now + ms / 1000 + 0.02); });
    } catch (e) { /* ses açılamazsa yalnız titreşim */ }
  }
  function ringback() { stopTone(); beep([425], 1000); tone.timer = setInterval(function () { beep([425], 1000); }, 4000); }          // arayan: "çalıyor" sesi
  function ringtone() {                                                                                                         // aranan: zil + titreşim
    stopTone();
    var go = function () { beep([660, 880], 350); setTimeout(function () { beep([660, 880], 350); }, 500); try { if (navigator.vibrate) navigator.vibrate([400, 200, 400]); } catch (e) {} };
    go(); tone.timer = setInterval(go, 2200);
  }
  function stopTone() { clearInterval(tone.timer); tone.timer = 0; try { if (navigator.vibrate) navigator.vibrate(0); } catch (e) {} }

  /* ---------- WebRTC ---------- */
  function mic() {
    return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false })
      .catch(function () { throw new Error(t('Arama için mikrofon izni gerekli')); });
  }
  function iceServers(rid) {
    return api('/call/ice?' + qs(rid)).then(function (r) { return (r && r.ok && r.iceServers) || [{ urls: 'stun:stun.l.google.com:19302' }]; },
      function () { return [{ urls: 'stun:stun.l.google.com:19302' }]; });
  }
  function gathered(pc) {
    return new Promise(function (res) {
      if (pc.iceGatheringState === 'complete') return res();
      var to = setTimeout(res, 3000);
      pc.addEventListener('icegatheringstatechange', function () { if (pc.iceGatheringState === 'complete') { clearTimeout(to); res(); } });
    });
  }
  function makePc(servers, stream) {
    var pc = new RTCPeerConnection({ iceServers: servers });
    stream.getTracks().forEach(function (tr) { pc.addTrack(tr, stream); });
    pc.ontrack = function (e) {
      var a = document.getElementById('heroCallAudio');
      if (a) { a.srcObject = e.streams[0]; var p = a.play(); if (p && p.catch) p.catch(function () {}); }
    };
    pc.onconnectionstatechange = function () {
      var c = S.call; if (!c || c.pc !== pc) return;
      var s = pc.connectionState;
      if (s === 'connected') { c.lost = 0; if (!c.talkAt) { c.talkAt = Date.now(); stopTone(); clock(); } else clock(); }
      else if (s === 'disconnected') setStatus('Bağlantı zayıf…');
      else if (s === 'failed') { end('fail', 'Bağlantı kurulamadı'); }
    };
    return pc;
  }
  function clock() {
    var c = S.call; if (!c) return;
    clearInterval(c.clock);
    var draw = function () { var s = Math.floor((Date.now() - c.talkAt) / 1000); setStatus(('0' + Math.floor(s / 60)).slice(-2) + ':' + ('0' + s % 60).slice(-2)); };
    draw(); c.clock = setInterval(draw, 1000);
  }

  /* ---------- akış ---------- */
  function start() {
    if (S.call) { el().classList.add('on'); return; }
    var rid = C.rid && C.rid();
    if (!rid) { toast('Arama, yolcu araca binene kadar açık'); return; }
    if (!supported()) { toast('Bu cihaz uygulama içi aramayı desteklemiyor'); return; }
    var c = S.call = { rid: rid, dir: 'out', id: null };
    paint('out', 'Bağlanıyor…');
    mic().then(function (stream) {
      c.stream = stream;
      if (S.call !== c) throw 0;
      return iceServers(rid);
    }).then(function (servers) {
      c.pc = makePc(servers, c.stream);
      return c.pc.createOffer({ offerToReceiveAudio: true });
    }).then(function (offer) { return c.pc.setLocalDescription(offer); })
      .then(function () { return gathered(c.pc); })
      .then(function () {
        if (S.call !== c) throw 0;
        return api('/call/start', { method: 'POST', body: { id: rid, as: C.side, sdp: c.pc.localDescription.sdp } });
      }).then(function (r) {
        if (S.call !== c) throw 0;
        if (!r || !r.ok) throw new Error((r && r.error) || 'Arama başlatılamadı');
        c.id = r.call.id;
        setStatus('Çalıyor…'); ringback();
        poll(RING_POLL);
      }).catch(function (e) { if (e && S.call === c) finish(e.message || 'Arama başlatılamadı'); });
  }
  function incoming(rid, call) {
    if (S.call || S.seen[call.id]) return;
    S.seen[call.id] = 1;
    S.call = { rid: rid, dir: 'in', id: call.id };
    paint('in', C.side === 'p' ? 'Sürücün arıyor…' : 'Yolcun arıyor…');
    ringtone();
    poll(RING_POLL);
  }
  function accept() {
    var c = S.call; if (!c || c.dir !== 'in' || c.accepting) return;
    if (!supported()) { end('fail', 'Bu cihaz uygulama içi aramayı desteklemiyor'); return; }
    c.accepting = true; stopTone();
    paint('talk', 'Bağlanıyor…');
    var offer;
    mic().then(function (stream) {
      c.stream = stream;
      return api('/call?' + qs(c.rid) + '&call=' + encodeURIComponent(c.id));
    }).then(function (r) {
      if (!r || !r.ok || !r.call || r.call.status !== 'ringing' || !r.call.offer) throw new Error('Arama sona erdi');
      offer = r.call.offer;
      return iceServers(c.rid);
    }).then(function (servers) {
      c.pc = makePc(servers, c.stream);
      return c.pc.setRemoteDescription({ type: 'offer', sdp: offer });
    }).then(function () { return c.pc.createAnswer(); })
      .then(function (ans) { return c.pc.setLocalDescription(ans); })
      .then(function () { return gathered(c.pc); })
      .then(function () {
        if (S.call !== c) throw 0;
        return api('/call/answer', { method: 'POST', body: { id: c.rid, as: C.side, call: c.id, sdp: c.pc.localDescription.sdp } });
      }).then(function (r) {
        if (!r || !r.ok) throw new Error((r && r.error) || 'Arama bağlanamadı');
        c.answered = true;
        poll(TALK_POLL);
      }).catch(function (e) {
        if (S.call !== c) return;
        api('/call/end', { method: 'POST', body: { id: c.rid, as: C.side, call: c.id, reason: 'fail' } }).catch(function () {});
        finish((e && e.message) || 'Arama bağlanamadı');
      });
  }
  function poll(ms) {
    var c = S.call; if (!c) return;
    clearInterval(c.poll);
    c.poll = setInterval(function () {
      if (S.call !== c || !c.id || c.busy) return;
      c.busy = true;
      api('/call?' + qs(c.rid) + '&call=' + encodeURIComponent(c.id)).then(function (r) {
        c.busy = false;
        if (S.call !== c || !r || !r.ok || !r.call) return;
        var st = r.call.status;
        if (st === 'active' && c.dir === 'out' && r.call.answer && !c.answered) {
          c.answered = true; stopTone(); setStatus('Bağlanıyor…');
          c.pc.setRemoteDescription({ type: 'answer', sdp: r.call.answer }).catch(function () { end('fail', 'Bağlantı kurulamadı'); });
          poll(TALK_POLL);
        } else if (st === 'ended' || st === 'failed') finish('Arama sona erdi');
        else if (st === 'declined') finish(c.dir === 'out' ? 'Arama reddedildi' : 'Arama sona erdi');
        else if (st === 'missed') finish(c.dir === 'out' ? 'Cevap yok' : 'Cevapsız arama');
      }, function () { c.busy = false; });
    }, ms);
  }
  function hangup() {
    var c = S.call; if (!c) return;
    if (!c.id) { finish(''); return; }              // henüz karşıya ulaşmadı
    end(c.dir === 'in' && !c.answered ? 'decline' : 'hangup', c.dir === 'in' && !c.answered ? '' : 'Arama sona erdi');
  }
  function end(reason, msg) {
    var c = S.call; if (!c) return;
    if (c.id) api('/call/end', { method: 'POST', body: { id: c.rid, as: C.side, call: c.id, reason: reason } }).catch(function () {});
    finish(msg);
  }
  function mute() {
    var c = S.call; if (!c || !c.stream) return;
    c.muted = !c.muted;
    c.stream.getAudioTracks().forEach(function (tr) { tr.enabled = !c.muted; });
    var b = document.querySelector('#heroCall [data-hc="mute"]');
    if (b) { b.classList.toggle('on', c.muted); b.querySelector('i').innerHTML = c.muted ? ICON.micOff : ICON.mic; }
  }
  function finish(msg) {
    var c = S.call; if (!c) return;
    S.call = null;
    if (c.id) S.seen[c.id] = 1;
    stopTone(); clearInterval(c.poll); clearInterval(c.clock);
    try { if (c.pc) c.pc.close(); } catch (e) {}
    try { if (c.stream) c.stream.getTracks().forEach(function (tr) { tr.stop(); }); } catch (e) {}
    var a = document.getElementById('heroCallAudio'); if (a) a.srcObject = null;
    var o = document.getElementById('heroCall');
    if (!o) return;
    var mb = o.querySelector('[data-hc="mute"]'); if (mb) { mb.classList.remove('on'); mb.querySelector('i').innerHTML = ICON.mic; }
    o.classList.remove('ring');
    if (msg) { setStatus(msg); o.querySelector('[data-hc="ok"]').hidden = true; setTimeout(function () { if (!S.call) o.classList.remove('on'); }, 1400); }
    else o.classList.remove('on');
  }

  /* yolculuk her yoklandığında: karşı taraf arıyorsa gelen arama ekranı */
  function tick(ride) {
    if (!ride || !ride.id || !ride.call) return;
    var c = ride.call;
    if (c.status === 'ringing' && c.from && c.from !== C.side) incoming(ride.id, c);
    else if (S.call && S.call.id === c.id && S.call.dir === 'in' && !S.call.answered && c.status !== 'ringing') finish(c.status === 'missed' ? 'Cevapsız arama' : 'Arama sona erdi');
  }

  window.HeroCall = {
    init: function (o) { C = o || {}; },
    start: start,
    tick: tick,
    hangup: hangup,
    busy: function () { return !!S.call; },
    supported: supported,
    icon: ICON.phone
  };
})();
