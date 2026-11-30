/* HeroTaksi · test/ayna sitesi (statik)
   public/ klasöründeki index.html, sofor.html, gizlilik.html, manifestler ve
   brand/ görselleri yayınlar. Uygulamaların /api çağrıları, yayına hazırlanırken
   https://hop-yozlcr.freebuff.site/api adresine yönlendirilir (CORS izinli). */
export default {
  async fetch(request, env) {
    return env.ASSETS.fetch(request);
  }
};
