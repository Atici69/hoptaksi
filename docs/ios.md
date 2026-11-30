# HeroTaksi — kurulum notları

## Android: iki ayrı uygulama

| Uygulama | Dosya | Ne yapar |
|---|---|---|
| HeroTaksi (yolcu) | `hoptaksi.apk` | Yolcu tarafı; sürücü modu Hesap içinde |
| HeroTaksi Şoför | `hoptaksi-sofor.apk` | Açılınca doğrudan sürücü panelinde başlar |

İndirme:

- https://hop-yozlcr.freebuff.site/hoptaksi.apk
- https://hop-yozlcr.freebuff.site/hoptaksi-sofor.apk

İkisi birlikte kurulabilir (paket adları farklı: `com.hoptaksi.app` ve `com.hoptaksi.sofor`).

Şoför uygulaması siteyi `?sofor=1` bağlantısıyla açar; web tarafı bu bağlantıda sürücü modunu kendisi açar ve paneli hazırlar.

## iPhone (iOS)

Ayrı bir `.ipa` yok: Apple, iPhone uygulamalarının macOS + Xcode ile derlenip Apple Developer hesabıyla imzalanmasını şart koşuyor; bu proje o ortam olmadan üretildi.

Kurulum (30 saniye):

1. iPhone'da **Safari**'de https://hop-yozlcr.freebuff.site aç.
2. Alttaki **Paylaş** düğmesine bas.
3. **Ana Ekrana Ekle** → **Ekle**.

Simgeye dokununca adres çubuğu olmadan, tam ekran açılır; açılışta HeroTaksi logosu görünür.

## Notlar

- iPhone'da ses ve titreşim uyarıları Safari kuralları yüzünden ilk dokunuştan sonra devreye girer.
- Gerçek bir App Store uygulaması gerekirse Apple Developer hesabı (yıllık ücretli) ve bir Mac şart.
