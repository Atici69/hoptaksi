# HeroTaksi — kurulum notları

## Android: iki ayrı uygulama

| Uygulama | Dosya | Ne yapar |
|---|---|---|
| HeroTaksi (yolcu) | `herotaksi.apk` | Yolcu tarafı; sürücü modu Hesap içinde |
| HeroTaksi Sürücü | `herotaksi-surucu.apk` | Açılınca doğrudan sürücü panelinde başlar |

İndirme:

- https://app.herotaksi.com.tr/herotaksi.apk
- https://app.herotaksi.com.tr/herotaksi-surucu.apk

İkisi birlikte kurulabilir (paket adları farklı: `com.hoptaksi.app` ve `com.hoptaksi.sofor`).

Sürücü uygulaması siteyi `?sofor=1` bağlantısıyla açar; web tarafı bu bağlantıda sürücü modunu kendisi açar ve paneli hazırlar.

## iPhone (iOS)

Yolcu ve sürücü için ayrı SwiftUI uygulamaları (`HopTaksi` ve `HopTaksiSofor`) bulunur. Sürücü uygulamasında canlı selfie kamerası yalnızca `app.herotaksi.com.tr` güvenilir HTTPS kaynağından istenir; mikrofon ve diğer kaynaklardan medya izni reddedilir. iOS kamera izni sistem istemiyle kullanıcıdan alınır.

Ayrı bir `.ipa` yok: GitHub Actions iki iOS hedefini imzasız iOS Simulator derlemesiyle doğrular. Bu, App Store/TestFlight paketi değildir. Apple Developer hesabı, macOS + Xcode, dağıtım sertifikası ve provisioning profile ile imzalı arşiv/IPA hazırlanıp TestFlight veya App Store Connect'e ayrıca yüklenmelidir.

Kurulum (30 saniye):

1. iPhone'da **Safari**'de https://app.herotaksi.com.tr aç.
2. Alttaki **Paylaş** düğmesine bas.
3. **Ana Ekrana Ekle** → **Ekle**.

Simgeye dokununca adres çubuğu olmadan, tam ekran açılır; açılışta HeroTaksi logosu görünür.

## Notlar

- iPhone'da ses ve titreşim uyarıları Safari kuralları yüzünden ilk dokunuştan sonra devreye girer.
- Gerçek bir App Store uygulaması gerekirse Apple Developer hesabı (yıllık ücretli) ve bir Mac şart.
