/* HeroTaksi · APK indirme kapısı

   Amaç: satış sürecinde uygulama dosyalarının herkese açık indirilmesini durdurmak.
   Bu dosya ayrı bir Worker değildir; app.toml ve demo-app.toml içinde `main` olarak
   gösterilir ve gerçek sunucuyu (server/worker.js) sarar. Kod tabanına dokunmaz.

   Kural: yol ".apk" ile bitiyorsa ve APK_ACIK değeri "1" değilse istek sunucuya
   hiç gitmez. Böylece /herotaksi.apk, /hoptaksi.apk, /hoptaksi-sofor.apk ve
   doğrudan /dl/herotaksi.apk gibi adreslerin hepsi kapalı olur.

   Açmak için (ör. gerçek bir alıcıya dosya vermek): ilgili toml içinde
   APK_ACIK = "1" yap ve yayınla. İş bitince tekrar "0" yap.
*/

import worker from './worker.js';

function apkKapali(request) {
  // İndirme yöneticileri ve uygulama içi güncelleme istekleri de kapalıdır: kapı herkese kapalı.
  return new Response(
    '<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<meta name="robots" content="noindex,nofollow">' +
      '<title>HeroTaksi · İndirme kapalı</title>' +
      '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0B0F14;color:#fff;' +
      'font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:24px;text-align:center}' +
      'h1{font-size:20px;margin:0 0 8px}p{margin:0;color:#9fb0c4;max-width:32ch}</style></head>' +
      '<body><main><h1>Uygulama indirmeleri geçici olarak kapalı</h1>' +
      '<p>HeroTaksi uygulaması şu anda indirilemiyor. Lütfen daha sonra tekrar deneyin.</p></main></body></html>',
    {
      status: 410,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-robots-tag': 'noindex, nofollow',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'x-frame-options': 'DENY',
        'strict-transport-security': 'max-age=31536000',
        // İndirme yöneticilerinin yarım kalan isteği yeniden denemesini engelle
        'accept-ranges': 'none',
        'content-disposition': 'inline',
        'x-apk-gate': 'kapali'
      }
    }
  );
}

export default {
  async fetch(request, env, ctx) {
    if (String(env.DEMO || '') === '1') {
      return new Response('HeroTaksi demo API kapatildi.', {
        status: 410,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff' }
      });
    }
    let path = '';
    try { path = new URL(request.url).pathname; } catch (e) { path = ''; }
    if (/\.apk$/i.test(path) && String(env.APK_ACIK || '') !== '1') return apkKapali(request);
    return worker.fetch(request, env, ctx);
  },

  // Zamanlayıcı (cron) görevleri aynen gerçek sunucuya devredilir.
  async scheduled(event, env, ctx) {
    if (String(env.DEMO || '') === '1') return undefined;
    if (typeof worker.scheduled === 'function') return worker.scheduled(event, env, ctx);
    return undefined;
  }
};
