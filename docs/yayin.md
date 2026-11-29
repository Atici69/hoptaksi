# Yayın yapılandırması

Site, statik dosyalar (`public/`) ve bir Cloudflare Workers betiğinden (`worker.js`) oluşuyor.
`worker.js` hem `/api/*` uçlarını çalıştırır hem de statik dosyaları servis eder; veri D1 veritabanındaki
`rides` tablosunda tutulur (şema ilk istekte kendiliğinden oluşur).

Deploy manifesti (`site/deploy.json`):

```json
{
  "entrypoint": "index.js",
  "compatibilityDate": "2026-11-29",
  "modules": [{ "name": "index.js", "type": "esm", "path": "./worker.js" }],
  "assetsDirectory": "./public"
}
```

Yayındaki adresler:

- Uygulama: https://hop-yozlcr.freebuff.site
- APK: https://hop-yozlcr.freebuff.site/hoptaksi.apk

Not: depoda kökteki `index.html` yayındaki uygulamayla birebir aynıdır (52.290 bayt).
Yayın paketindeki `public/index.html` bu dosyanın kopyasıdır.
