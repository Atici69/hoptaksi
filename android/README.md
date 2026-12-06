# HeroTaksi Android APK

Bu klasör, HeroTaksi'nin telefona kurulabilen Android sürümünü üretir.

## Ne bu?

Android tarafında küçük bir yerel kabuk (native shell): uygulama açılınca tam ekran bir WebView içinde
yayındaki HeroTaksi arayüzünü (`https://app.herotaksi.com.tr/`) yükler. Yani buton, harita, akış ve
tasarım web sürümüyle birebir aynıdır; APK sadece onu telefonda bağımsız bir uygulama gibi açar
(kendi ikonu, tam ekran, adres çubuğu yok, çevrimdışıyken uyarı ekranı).

Tamamen yerel (Kotlin/Compose, harita kütüphanesi, Room veritabanı) bir sürüm isteniyorsa iş ayrı bir
projedir; bu klasördeki kabuk hızlı ve kurulabilir bir başlangıçtır.

## Derleme

Gereksinimler: JDK 17 ve Android SDK (build-tools 36.0.0, platforms;android-36); Google Play paketi (AAB) için `BUNDLETOOL=/yol/bundletool-all.jar`.

```bash
export ANDROID_HOME=/yol/android-sdk
export JAVA_HOME=/yol/jdk-17
bash build.sh
```

Çıktı: `herotaksi.apk` (telefona elle kurulum) ve `herotaksi.aab` (Google Play). Paket adı `com.herotaksi.yolcu`, hedef API 36.

## Kurulum

APK'yı telefona indir, aç, Android'in istediği "bilinmeyen uygulamaları yükle" iznini ver.
Play Protect "bilinmeyen geliştirici" uyarısı gösterirse "Yine de yükle"yi seç.

## Notlar

- Uygulama internet ister (harita ve arayüz sunucudan gelir).
- Google Play'e yayın adım adım: `docs/google-play.md`.
