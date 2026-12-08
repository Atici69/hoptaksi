# HeroTaksi — Android ve iOS yayın durumu

## Android: iki ayrı uygulama

| Uygulama | Dosya | Açıklama |
|---|---|---|
| HeroTaksi (yolcu) | `herotaksi.apk` | Yolcu uygulaması |
| HeroTaksi Sürücü | `herotaksi-surucu.apk` | Sürücü uygulaması |

İndirme adresleri:
- https://app.herotaksi.com.tr/herotaksi.apk
- https://app.herotaksi.com.tr/herotaksi-surucu.apk

Android imzalama anahtarları mevcut uygulamaların güncellenebilmesi için korunmalıdır. Keystore değişikliği, mevcut kurulu uygulamaların normal güncelleme almasını engelleyebilir.

## iPhone (iOS): yerel uygulama kaynak kodu mevcut

iOS klasöründe tek Xcode projesi içinde iki ayrı uygulama hedefi bulunur:

| Şema | Uygulama | Bundle ID |
|---|---|---|
| `HopTaksi` | HeroTaksi yolcu | `com.herotaksi.yolcu` |
| `HopTaksiSofor` | HeroTaksi sürücü | `com.herotaksi.surucu` |

Uygulamalar SwiftUI + WKWebView tabanlıdır. Ortak yerel köprü; konum, bildirim/ses ve web uygulaması bağlantılarını sağlar. Ayrıntılı geliştirme ve Mac kurulum notları: `ios/BENIOKU.md`.

### Derleme ve yayın arasındaki fark

- GitHub Actions, iki iOS hedefini macOS üzerinde iOS Simulator için imzasız derlemeyi dener.
- Bu işlem, uygulamaların kaynak kodunun derlenebildiğini kontrol eder.
- İmzalı `.ipa`, TestFlight yüklemesi veya App Store yayını bu CI kontrolüyle kanıtlanmış sayılmaz.
- Gerçek cihaz dağıtımı için Apple Developer hesabı, uygun imzalama sertifikaları/provisioning profilleri ve macOS/Xcode yayın süreci gerekir.

**Mevcut durum:** Kaynak kodu ve iki Xcode hedefi depoda mevcut. İmzalı IPA veya App Store/TestFlight yayını doğrulanmış değildir.