# HeroTaksi Android APK

Aynı Android WebView kabuğundan iki ayrı APK üretilebilir. Paket kimlikleri farklıdır; yolcu ve sürücü uygulamaları aynı telefona birlikte kurulabilir.

## Yolcu APK

```bash
bash build.sh
```

Çıktı: `herotaksi.apk` — `https://app.herotaksi.com.tr/` adresini açar.

## Sürücü APK

```bash
APP_ROLE=driver bash build.sh
```

Çıktı: `herotaksi-driver.apk` — `https://app.herotaksi.com.tr/sofor.html` sürücü ekranını açar.

Her iki derleme için JDK 17, Android SDK (build-tools 34.0.0, platforms;android-34) ve `APK_KEYSTORE_PASSWORD` ortam değişkeni gerekir. Yolcu ve sürücü APK'ları ayrı paket kimliği ve ayrı imzalama anahtarı kullanır.

## Konum ve çağrı davranışı

- APK, web uygulamasını Android WebView içinde açar; sürücü ekranı konumu HTTPS Geolocation API ile alır.
- Android tarafında konum izni ve WebView geolocation izni gerekir.
- Çağrıların uygulama açıkken gelmesi için sürücünün giriş yapmış ve çevrimiçi olması gerekir.
- Bu WebView kabuğunda henüz gerçek bir Android foreground service / push bildirim servisi bulunmaz. Bu nedenle uygulama kapalıyken veya işletim sistemi tarafından durdurulduğunda çağrı garantisi verilmez.
- Play Store yayını için üretim imzalama anahtarı ve mağaza hazırlığı ayrıca yapılmalıdır.
