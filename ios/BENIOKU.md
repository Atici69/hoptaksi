# HeroTaksi iPhone uygulamaları

Bu klasör, iPhone için iki uygulamayı **tek Xcode projesi içinde iki ayrı hedef (target)** olarak içerir:

| Şema (Scheme) | Uygulama | Açtığı adres | Bundle ID |
|---|---|---|---|
| `HopTaksi` | HeroTaksi (yolcu) | `https://app.herotaksi.com.tr/` | `com.herotaksi.yolcu` |
| `HopTaksiSofor` | HeroTaksi Sürücü | `https://app.herotaksi.com.tr/sofor` | `com.herotaksi.surucu` |

İki hedef aynı ekran kodunu (`Shared/`), kendi başlangıç adresini ve kendi simgesini kullanır. Ortak kod `Shared/` altında olduğu için birinde yapılan düzeltme diğerine de yansır.

## İçinde ne var

- Tam ekran web görünümü (SwiftUI + WKWebView)
- Açılışta koyu `#0B0F14` zemin ve yükleme göstergesi
- İnternet yoksa "Bağlantı kurulamadı → Tekrar dene" ekranı
- `tel:` bağlantıları (sürücüyü arama) telefon uygulamasında açılır
- Konum izni açıklama metni (sitedeki harita için gerekli)
- 1024 px uygulama simgeleri (saydamlık yok, App Store şartı)
- Yalnızca dikey yön, koyu arayüz
- Sürüm 1.0 (derleme numarası 1)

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

- **Gerçek çağrı bildirimi (APNs):** Sürücü uygulaması arka planda çağrı sesi çalamaz; iOS'ta bunun tek yolu Apple Push Notification servisi. Sunucu tarafı ayrı bir iş (APNs anahtarı + gönderim kodu).
- **App Store vitrini:** Apple, "sadece web sitesini gösteren" uygulamaları mağazada geri çevirebilir (kılavuz 4.2). TestFlight için sorun değil.
- **iPad düzeni:** uygulamalar iPhone için ayarlandı (`TARGETED_DEVICE_FAMILY = 1`).

## Durum

Proje dosyaları ve ayarları hazır; Mac'te ilk derlemede Xcode yalnızca **Team** seçimini isteyecek. Derleme/imzalama Apple hesabı olmadan yapılamadığı için burada denenmedi.
