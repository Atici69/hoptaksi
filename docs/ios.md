# HeroTaksi — kurulum notları

## Android: iki ayrı uygulama

| Uygulama | Dosya | Ne yapar |
|---|---|---|
| HeroTaksi (yolcu) | `herotaksi.apk` | Yolcu tarafı; sürücü modu Hesap içinde |
| HeroTaksi Sürücü | `herotaksi-surucu.apk` | Açılınca doğrudan sürücü panelinde başlar |

İndirme:

- https://app.herotaksi.com.tr/herotaksi.apk
- https://app.herotaksi.com.tr/herotaksi-surucu.apk

İkisi birlikte kurulabilir (paket adları farklı: yolcu `com.herotaksi.yolcu`, sürücü `com.herotaksi.surucu`).

Sürücü uygulaması siteyi `?sofor=1` bağlantısıyla açar; web tarafı bu bağlantıda sürücü modunu kendisi açar ve paneli hazırlar.

## iPhone (iOS)

Depoda yolcu (`HopTaksi`) ve sürücü (`HopTaksiSofor`) için ayrı SwiftUI + WKWebView Xcode hedefleri bulunur. `.github/workflows/ios.yml` iki hedefi macOS/Xcode üzerinde imzasız simülatör derlemesiyle doğrular. Bu CI çıktısı **IPA değildir** ve App Store/TestFlight dağıtımına hazır imzalı paket anlamına gelmez.

Gerçek cihaz ve TestFlight dağıtımı için Apple Developer üyeliği, her iki Bundle ID için Push Notifications capability, provisioning/signing ayarları, APNs anahtarları ve App Store Connect kurulumu gerekir. İmzalı IPA ancak bu dış ayarlar tamamlanıp ayrı bir imzalı dağıtım iş akışı çalıştırıldığında üretilebilir. Simülatör derlemesinin başarılı olması bu gerekliliklerin tamamlandığını kanıtlamaz.

Web uygulamasını iPhone'da hemen kullanmak için geçici PWA kurulumu (30 saniye):

1. iPhone'da **Safari**'de https://app.herotaksi.com.tr aç.
2. Alttaki **Paylaş** düğmesine bas.
3. **Ana Ekrana Ekle** → **Ekle**.

Simgeye dokununca adres çubuğu olmadan, tam ekran açılır; açılışta HeroTaksi logosu görünür.

## Notlar

- iPhone'da ses ve titreşim uyarıları Safari kuralları yüzünden ilk dokunuştan sonra devreye girer.
- Native iOS uygulamasının gerçek cihaz/TestFlight kabulü henüz ayrıca yapılmalıdır; simülatör derlemesi tek başına yayın onayı değildir.
