# HeroTaksi Android APK

Bu klasör, HeroTaksi'nin telefona kurulabilen Android sürümünü üretir.

## Ne bu?

Android tarafında küçük bir yerel kabuk (native shell): uygulama açılınca tam ekran bir WebView içinde
yayındaki HeroTaksi arayüzünü (`https://hop-yozlcr.freebuff.site/`) yükler. Yani buton, harita, akış ve
tasarım web sürümüyle birebir aynıdır; APK sadece onu telefonda bağımsız bir uygulama gibi açar
(kendi ikonu, tam ekran, adres çubuğu yok, çevrimdışıyken uyarı ekranı).

Tamamen yerel (Kotlin/Compose, harita kütüphanesi, Room veritabanı) bir sürüm isteniyorsa iş ayrı bir
projedir; bu klasördeki kabuk hızlı ve kurulabilir bir başlangıçtır.

## Derleme

Gereksinimler: JDK 17 ve Android SDK (build-tools 34.0.0, platforms;android-34).

```bash
export ANDROID_HOME=/yol/android-sdk
export JAVA_HOME=/yol/jdk-17
bash build.sh
```

Çıktı: `hoptaksi.apk` (imzalı, debug benzeri kendi anahtarıyla).

## Kurulum

APK'yı telefona indir, aç, Android'in istediği "bilinmeyen uygulamaları yükle" iznini ver.
Play Protect "bilinmeyen geliştirici" uyarısı gösterirse "Yine de yükle"yi seç.

## Notlar

- Uygulama internet ister (harita ve arayüz sunucudan gelir).
- İçinde gerçek ödeme, gerçek çağrı ve gerçek konum paylaşımı yok; hepsi simülasyon.
- Play Store'a yüklemek için ayrı bir geliştirici hesabı ve imzalama anahtarı gerekir.
