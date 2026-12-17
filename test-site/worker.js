/* HeroTaksi · test/ayna sitesi (statik)
   public/ klasöründeki index.html, sofor.html, gizlilik.html, manifestler ve
   brand/ görselleri yayınlar. Uygulamaların /api çağrıları, yayına hazırlanırken
   https://app.herotaksi.com.tr/api adresine yönlendirilir (CORS izinli). */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/maps-config') {
      if (request.method !== 'GET') {
        return new Response(JSON.stringify({ ok: false, error: 'method not allowed' }), {
          status: 405, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
        });
      }
      // Preview Worker proxies only the public browser-map configuration endpoint.
      // The production Worker sees a server-to-server request without the preview Origin.
      const upstream = await fetch('https://app.herotaksi.com.tr/api/maps-config', {
        method: 'GET', headers: { Accept: 'application/json' }, cf: { cacheTtl: 0 }
      });
      const headers = new Headers(upstream.headers);
      headers.set('cache-control', 'no-store');
      headers.set('x-content-type-options', 'nosniff');
      return new Response(upstream.body, { status: upstream.status, headers });
    }
    return env.ASSETS.fetch(request);
  }
};
