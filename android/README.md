# HeroTaksi Android uygulamaları

Android tarafında iki ayrı APK projesi bulunur:

- `android/`: Yolcu uygulaması. `https://app.herotaksi.com.tr/` adresini açar.
- `android-sofor/`: Sürücü uygulaması. `https://app.herotaksi.com.tr/sofor` adresini açar ve arka plan çağrı izleme servisini içerir.

## Derleme

Her iki APK, GitHub Actions içindeki `.github/workflows/apk.yml` iş akışında JDK 17 ve Android SDK build-tools 34.0.0 ile derlenir. Yerel derleme için ilgili klasördeki `build.sh` kullanılır.

Gerekli ortam değişkenleri:

- `ANDROID_HOME`: Android SDK dizini
- `APK_KEYSTORE_PASSWORD`: imzalama anahtarı parolası

## Önemli

- Sürücü uygulamasında konum izni, GPS ve internet bağlantısı açık olmalıdır.
- Arka plan çağrı bildirimi için sürücü hesabı giriş yapmış ve çevrimiçi olmalıdır.
- Android pil tasarrufu ve bildirim izinleri arka plan davranışını etkileyebilir.
- Gerçek cihaz testi yapılmadan arka plan çağrılarının her telefonda kesintisiz çalıştığı kabul edilmemelidir.
