/* HeroTaksi · kendi yüz motorumuz (dış servis yok)
 *
 * - Model: face-api (MIT) + modelleri, bu klasörde; hiçbir CDN'e ya da dış servise bağlanmaz.
 * - Sürücü uygulamasında: canlılık testi (baş çevirme) + selfieden 128 sayılık yüz vektörü.
 * - Yönetim panelinde: kayıtlı profil fotoğrafından referans vektör ve sonradan denetim ölçümü.
 * - Karar sunucuda verilir (server/worker.js › faceDecision); bu dosya yalnızca ölçer.
 */
(function (root) {
  'use strict';
  var BASE = (function () {
    try { var s = document.currentScript && document.currentScript.src; if (s) return s.replace(/[^/]*$/, ''); } catch (e) {}
    return '/brand/yuz/';
  })();
  var loading = null;

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      if (root.faceapi) return resolve();
      var s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('Yüz motoru yüklenemedi')); };
      document.head.appendChild(s);
    });
  }

  // Model ilk kullanımda bir kez indirilir (~7 MB), sonra tarayıcı önbelleğinden gelir
  function load() {
    if (loading) return loading;
    loading = loadScript(BASE + 'face-api.js').then(function () {
      var f = root.faceapi;
      // Hesaplama altyapısı modeller yüklenmeden önce seçilir. WebGL'i olmayan ya da kapalı olan telefonlarda
      // (bazı Android WebView'ları) kütüphane 'wasm' altyapısını seçip dışarıdan dosya indirmeye çalışıyor ve yüz
      // motoru hiç açılmıyordu. Dış dosya gerektirmeyen sırayla denenir: önce WebGL (hızlı), olmazsa işlemci (cpu).
      function pick(list) {
        if (!list.length) return Promise.reject(new Error('Yüz motoru bu cihazda başlatılamadı'));
        var b = list[0];
        return Promise.resolve().then(function () { return f.tf.setBackend(b); })
          .then(function (ok) { return ok ? f.tf.ready().then(function () { if (f.tf.getBackend() !== b) throw new Error(b); }) : Promise.reject(new Error(b)); })
          .catch(function () { return pick(list.slice(1)); });
      }
      return (f.tf && f.tf.setBackend ? pick(['webgl', 'cpu']) : Promise.resolve()).then(function () {
        return Promise.all([
          f.nets.tinyFaceDetector.loadFromUri(BASE),
          f.nets.faceLandmark68Net.loadFromUri(BASE),
          f.nets.faceRecognitionNet.loadFromUri(BASE)
        ]);
      });
    }).catch(function (e) { loading = null; throw e; });
    return loading;
  }

  function opts(size) { return new root.faceapi.TinyFaceDetectorOptions({ inputSize: size || 224, scoreThreshold: 0.5 }); }

  // Baş dönüş oranı: burun ucunun çene hattı ortasına göre kayması (düz bir fotoğraf eğilerek taklit edilemez)
  function yawOf(lm) {
    var p = lm.positions, l = p[0], r = p[16], n = p[30];
    var w = r.x - l.x;
    if (!(Math.abs(w) > 1)) return 0;
    return (n.x - (l.x + r.x) / 2) / w;
  }

  function largest(list) {
    var best = null;
    for (var i = 0; i < list.length; i++) {
      var b = list[i].detection.box;
      if (!best || b.width * b.height > best.detection.box.width * best.detection.box.height) best = list[i];
    }
    return best;
  }

  // Ana yüzün en az %40'ı büyüklüğündeki yüzler "kadrajda başka biri var" sayılır; küçük yanlış algılamalar yok sayılır
  function significant(list) {
    var top = largest(list); if (!top) return [];
    var a = top.detection.box.width * top.detection.box.height;
    return list.filter(function (x) { return x === top || x.detection.box.width * x.detection.box.height >= a * 0.4; });
  }

  // Görüntüden tek yüzün vektörü. Dönüş: { descriptor:[128], faces:n, box } ya da null (yüz yok)
  function describe(input) {
    return load().then(function () {
      var f = root.faceapi;
      return f.detectAllFaces(input, opts(416)).withFaceLandmarks().withFaceDescriptors();
    }).then(function (list) {
      if (!list || !list.length) return null;
      var one = largest(list);
      return { descriptor: Array.prototype.slice.call(one.descriptor), faces: significant(list).length, box: one.detection.box, yaw: yawOf(one.landmarks) };
    });
  }

  function imageFromSrc(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('Fotoğraf açılamadı')); };
      img.src = src;
    });
  }

  function distance(a, b) {
    var s = 0;
    for (var i = 0; i < a.length; i++) { var d = a[i] - b[i]; s += d * d; }
    return Math.sqrt(s);
  }

  /* Canlılık testi + selfie.
   *   video   : açık kamera <video>
   *   canvas  : çekilen karenin yazılacağı <canvas>
   *   onStep  : function(metin) — ekrandaki yönlendirme
   * Dönüş (Promise): { live:true|false, descriptor:[128]|null, reason }
   *   live=false olsa da canvas'ta son düz bakış karesi olur; selfie yine yönetici incelemesine gidebilir.
   */
  function liveness(video, canvas, onStep, o) {
    o = o || {};
    var timeoutMs = o.timeoutMs || 30000, stopped = false;
    var t0 = Date.now(), lastFace = 0, step = 0, frontal = 0, turned = 0, side = 0, lostGaps = 0;
    // Neden başarısız olduğunu sürücüye anlatabilmek için sayaçlar
    var seen = 0, darkHits = 0, brightHits = 0, smallHits = 0, offHits = 0, lastLight = 0, lastSaid = '';
    function say(m) { if (m === lastSaid) return; lastSaid = m; try { onStep && onStep(m); } catch (e) {} }
    function progress() { try { o.onProgress && o.onProgress(step); } catch (e) {} }
    // Işık ölçümü: kareyi 24×24'e küçültüp ortalama parlaklığa bakar (yüz yoksa da çalışır)
    var lc = null;
    function light() {
      try {
        lc = lc || document.createElement('canvas'); lc.width = 24; lc.height = 24;
        var x = lc.getContext('2d', { willReadFrequently: true }); x.drawImage(video, 0, 0, 24, 24);
        var d = x.getImageData(0, 0, 24, 24).data, s2 = 0;
        for (var i = 0; i < d.length; i += 4) s2 += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        return s2 / (d.length / 4);
      } catch (e) { return 128; }
    }
    function reasonOf() {
      if (darkHits > 4) return 'karanlik';
      if (brightHits > 4) return 'parlak';
      if (!seen) return 'yuz_yok';
      if (smallHits > seen / 2) return 'uzak';
      if (step === 1) return 'donus_yok';
      return 'zaman_asimi';
    }
    function grab() {
      var w = video.videoWidth, h = video.videoHeight, sc = Math.min(1, 720 / Math.max(w, h));
      canvas.width = Math.max(1, Math.round(w * sc)); canvas.height = Math.max(1, Math.round(h * sc));
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    }
    var settle = null;
    var api = {
      cancel: function () { stopped = true; if (settle) settle({ live: false, descriptor: null, reason: 'iptal' }); },
      done: null
    };
    api.done = load().then(function () {
      var f = root.faceapi;
      say('Yüzünü dairenin içine getir ve kameraya bak.'); progress();
      return new Promise(function (resolve) {
        var settled = false;
        function finish(res) { stopped = true; if (!settled) { settled = true; resolve(res); } }
        settle = finish;
        if (stopped) return finish({ live: false, descriptor: null, reason: 'iptal' });
        function tick() {
          if (stopped) return;
          if (Date.now() - t0 > timeoutMs) {
            grab();
            return finish({ live: false, descriptor: null, reason: reasonOf() });
          }
          if (video.readyState < 2 || !video.videoWidth) return setTimeout(tick, 150);
          if (Date.now() - lastLight > 900) {
            lastLight = Date.now();
            var lv = light();
            if (lv < 42) { darkHits++; say('Ortam çok karanlık. Işığa dön ya da aydınlık bir yere geç.'); }
            else if (lv > 232) { brightHits++; say('Işık çok parlak. Güneşi ya da lambayı arkana alma.'); }
          }
          f.detectAllFaces(video, opts(224)).withFaceLandmarks().then(function (list) {
            if (stopped) return;
            var now = Date.now();
            if (!list || !list.length) {
              if (lastFace && now - lastFace > 1500) { lostGaps++; if (step > 0) { step = 0; frontal = 0; turned = 0; progress(); say('Yüzün görünmüyor. Baştan başlayalım: kameraya bak.'); } }
              else if (!lastFace && now - t0 > 2500) say('Yüzünü dairenin içine getir.');
              return setTimeout(tick, 120);
            }
            var sig = significant(list);
            if (sig.length > 1) { say('Kadrajda yalnızca sen olmalısın.'); return setTimeout(tick, 200); }
            lastFace = now; seen++;
            var one = sig[0], box = one.detection.box;
            if (box.width < video.videoWidth * 0.18) { smallHits++; say('Telefonu biraz yaklaştır.'); return setTimeout(tick, 120); }
            // Yüz dairenin ortasında olmalı (kenarlarda baş çevirme ölçümü güvenilmez)
            var cx = (box.x + box.width / 2) / video.videoWidth, cy = (box.y + box.height / 2) / video.videoHeight;
            if (Math.abs(cx - 0.5) > 0.22 || Math.abs(cy - 0.5) > 0.25) { offHits++; say('Yüzünü dairenin ortasına getir.'); return setTimeout(tick, 120); }
            var y = yawOf(one.landmarks), ay = Math.abs(y);
            if (step === 0) {
              frontal = ay < 0.07 ? frontal + 1 : 0;
              if (frontal >= 3) { step = 1; turned = 0; progress(); say('Şimdi başını yavaşça sağa ya da sola çevir.'); }
              else if (frontal === 0 && step === 0) say('Kameraya düz bak.');
            } else if (step === 1) {
              turned = ay > 0.16 ? turned + 1 : 0;
              if (turned >= 2) { side = y > 0 ? 1 : -1; step = 2; frontal = 0; progress(); say('Güzel. Şimdi tekrar kameraya bak.'); }
            } else if (step === 2) {
              frontal = ay < 0.07 ? frontal + 1 : 0;
              if (frontal >= 2) {
                grab();
                step = 3; progress();
                say('Doğrulanıyor…');
                return describe(canvas).then(function (r) {
                  if (!r) { step = 0; frontal = 0; progress(); say('Görüntü bulanık. Telefonu sabit tut ve tekrar kameraya bak.'); return setTimeout(tick, 150); }
                  if (r.faces > 1) { step = 0; frontal = 0; progress(); say('Kadrajda yalnızca sen olmalısın.'); return setTimeout(tick, 200); }
                  finish({ live: true, descriptor: r.descriptor, reason: '', side: side, gaps: lostGaps });
                });
              }
            }
            setTimeout(tick, 100);
          }).catch(function () { setTimeout(tick, 300); });
        }
        tick();
      });
    });
    return api;
  }

  function backend() { try { return root.faceapi && root.faceapi.tf.getBackend(); } catch (e) { return ''; } }
  root.HeroYuz = { backend: backend, load: load, describe: describe, imageFromSrc: imageFromSrc, distance: distance, liveness: liveness, yawOf: yawOf };
})(window);
