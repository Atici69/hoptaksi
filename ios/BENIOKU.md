# HeroTaksi iPhone uygulamaları

Bu klasör, iPhone için iki uygulamayı **tek Xcode projesi içinde iki ayrı hedef (target)** olarak içerir:

| Şema (Scheme) | Uygulama | Açtığı adres | Bundle ID |
|---|---|---|---|
| `HopTaksi` | HeroTaksi (yolcu) | `https://app.herotaksi.com.tr/` | `com.herotaksi.yolcu` |
| `HopTaksiSofor` | HeroTaksi Sürücü | `https://app.herotaksi.com.tr/sofor` | `com.herotaksi.surucu` |

İki hedef aynı ekran kodunu (`Shared/`), kendi başlangıç adresini ve kendi simgesini kullanır. Ortak kod `Shared/` altında olduğu için birinde yapılan düzeltme diğerine de yansır.

## İçinde ne var (sürüm 1.1)

- Tam ekran uygulama (SwiftUI + WKWebView), kahraman temasıyla krem açılış ekranı ve bağlantı hatası ekranı
- **Yerel köprü** (`Shared/NativeBridge.swift`): Android uygulamasıyla aynı `window.HopNative`, `window.HeroLoc`, `window.HopTaksi` arayüzü
  - Konum uygulamanın kendi izniyle alınır (site için ayrıca izin sorulmaz); izin durumu sayfaya bildirilir, gerekirse Ayarlar açılır
  - Çağrı sesi ve titreşim (sessiz modda da çalar), sesi kapatma
  - Dil: Türkçe, English, العربية; uygulama adı, izin metinleri, açılış ve bildirim metinleri seçilen dilde
- **Sürücü uygulaması arka planda:** çevrimiçiyken uygulama kapatılmadan arka plana alınırsa konum sunucuya gönderilmeye devam eder,
  yeni çağrı gelince bildirim + zil çalar (Android'deki arka plan çağrı izleyicisi gibi). Ekranın üstünde mavi konum göstergesi görünür.
- **Yolcu uygulaması:** arka plana alınınca kısa süre yolculuk durumu izlenir ("Sürücün yolda", "Taksin geldi" bildirimi)
- `alert` / `confirm` / `prompt` pencereleri, `tel:`, harita ve navigasyon bağlantıları, ödeme (iyzico / Sipay 3D Secure) sayfaları
- Sitenin dışındaki bağlantılar Safari'de açılır
- 1024 px uygulama simgeleri, yalnızca dikey yön, açık arayüz

## Mac'te ilk açılış (10 dakika)

1. `HopTaksi.xcodeproj` dosyasına çift tıkla.
2. Üst ortadaki şema seçiciden **HopTaksi** veya **HopTaksiSofor** seç.
3. Proje ayarlarında **Signing & Capabilities** sekmesine gel:
   - **Team:** kendi Apple takımını seç (hesap onaylanınca görünür)
   - **Bundle Identifier:** Apple Developer'da oluşturduğun kimlikle birebir aynı olmalı.
     Farklıysa buradaki kutuya yaz; iki hedef için ayrı ayrı yapılır.
4. iPhone'u USB ile bağla, üstte cihazı seç, **▶ Run**.
5. Uygulama açılıp siteyi gösteriyorsa hazır.

## TestFlight'a yükleme

1. Cihaz yerine **Any iOS Device (arm64)** seç.
2. **Product → Archive**.
3. Archive bitince **Distribute App → App Store Connect → Upload**.
4. Aynı adımı diğer şema için tekrar et (iki ayrı uygulama, iki ayrı yükleme).

## Adres değiştirmek istersen

- Yolcu: `Yolcu/YolcuApp.swift` içindeki tek satır (`startURL`)
- Sürücü: `Sofor/SoforApp.swift` içindeki tek satır (`startURL`)

## Şu an olmayanlar

- **Uygulama tamamen kapatılınca çağrı bildirimi (APNs):** Arka planda çalışan sürücü uygulaması çağrıları alır; ancak uygulama
  telefonda kaydırılıp tamamen kapatılırsa iOS'ta tek yol Apple Push Notification servisidir (APNs anahtarı + sunucu gönderim kodu).
- **App Store vitrini:** Apple, "sadece web sitesini gösteren" uygulamaları mağazada geri çevirebilir (kılavuz 4.2). TestFlight için sorun değil.
- **iPad düzeni:** uygulamalar iPhone için ayarlandı (`TARGETED_DEVICE_FAMILY = 1`).

## Durum

Proje her değişiklikte GitHub Actions'ta (macOS) iki uygulama için imzasız derlenir (`.github/workflows/ios.yml`).
Mac'te ilk açılışta Xcode yalnızca **Team** seçimini ister. App Store / TestFlight için Apple Developer Program üyeliği gerekir.
