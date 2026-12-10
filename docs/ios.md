# HeroTaksi iOS — derleme ve yayın hazırlığı

## Uygulamalar

Depoda iki ayrı yerel SwiftUI / WKWebView uygulaması bulunur:

| Uygulama | Xcode şeması | Bundle ID | Başlangıç adresi |
|---|---|---|---|
| Yolcu | `HopTaksi` | `com.herotaksi.yolcu` | `https://app.herotaksi.com.tr/` |
| Sürücü | `HopTaksiSofor` | `com.herotaksi.surucu` | `https://app.herotaksi.com.tr/sofor` |

Minimum hedef iOS 15.0'dır. Kaynaklar `ios/Shared`, `ios/Yolcu` ve `ios/Sofor` altındadır. Her iki uygulama aynı canlı web/API hizmetini kullanır; bu nedenle web tarafındaki değişiklikler iOS ekranlarını da etkileyebilir.

## CI derleme kontrolü

`.github/workflows/ios.yml`, `ios/**` değiştiğinde macOS 15 üzerinde iki Xcode şemasını ayrı ayrı iOS Simulator için imzasız derler. Ayrıca Info.plist ve üç dildeki InfoPlist.strings dosyalarını `plutil -lint` ile doğrular.

Bu CI kontrolü:
- Swift kaynaklarının derlenmesini ve proje yapılandırmasını doğrular.
- Gerçek iPhone GPS, kamera, bildirim, ödeme veya arka plan davranışını doğrulamaz.
- İmzalı IPA üretmez ve TestFlight'a yükleme yapmaz.

## Yerel izinler

- Yolcu: kullanım sırasında konum, kamera ve fotoğraf arşivi açıklamaları.
- Sürücü: kullanım sırasında / her zaman konum, kamera ve fotoğraf arşivi açıklamaları.
- Kamera izni WKWebView üzerinden yalnızca HeroTaksi'nin doğrulanmış HTTPS origin'inden istenir; sistem izin penceresi kullanıcıya gösterilir.
- İzin açıklamaları Türkçe, İngilizce ve Arapça yerelleştirilmiştir.

Sürücü uygulamasının arka planda konum kullanımı iOS'un konum servisleri ve kullanıcı iznine bağlıdır. Kullanıcı konum iznini reddederse, uygulamayı zorla kapatırsa veya iOS arka plan çalışmasını kısıtlarsa kesintisiz takip garanti edilemez.

## Yayın öncesi açık zorunlu işler

1. **APNs uzaktan bildirimleri:** Mevcut Swift köprüsündeki bildirimler yerel bildirim / uygulama içi yoklama davranışıdır. APNs cihaz kaydı, sunucu tarafı push token saklama, APNs gönderim servisi ve gerçek cihaz testi tamamlanmadan sürücüye arka planda çağrı teslimi garanti edilmemelidir.
2. **Arka plan çağrı teslimi:** iOS zamanlayıcıları Android'deki sürekli servis gibi çalışmaz. Beş saniyelik yoklama işletim sistemi tarafından garanti edilmez. Üretim için APNs tabanlı çağrı bildirimi ve açılışta sunucu durumunu yeniden eşitleme gerekir.
3. **Gerçek cihaz testleri:** Yolcu ve sürücü ayrı iPhone cihazlarında GPS izni (kullanım sırasında / her zaman), uygulama arka planı, ekran kilidi, kamera selfie, fotoğraf/belge seçimi, oturum süresi, çağrı kabul, yolculuk durumları, ödeme yönlendirmesi ve bildirimler test edilmelidir.
4. **Apple imzalama:** Bundle ID'ler Apple Developer hesabında kaydedilmeli; Apple Distribution sertifikası, provisioning profile ve gerekli capability ayarları oluşturulmalıdır. APNs için Apple Push Notifications capability ve APNs anahtarı gerekir.
5. **App Store Connect:** Uygulama kayıtları, gizlilik beyanları, destek/gizlilik URL'leri, ekran görüntüleri, yaş derecelendirmesi, hesap silme akışı ve uygulama inceleme notları tamamlanmalıdır.
6. **TestFlight:** İmzalı arşivler yüklenip önce dahili test grubunda doğrulanmalı; dış test ve App Store gönderimi ancak gerçek cihaz testlerinden sonra yapılmalıdır.

## Derleme komutları (Mac)

```sh
xcodebuild -version
plutil -lint ios/Yolcu/Info.plist ios/Sofor/Info.plist ios/*/*.lproj/InfoPlist.strings

xcodebuild -project ios/HopTaksi.xcodeproj -scheme HopTaksi \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -configuration Debug CODE_SIGNING_ALLOWED=NO build

xcodebuild -project ios/HopTaksi.xcodeproj -scheme HopTaksiSofor \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -configuration Debug CODE_SIGNING_ALLOWED=NO build
```

## iPhone'da geçici web kurulumu

Yerel iOS uygulaması TestFlight'a çıkana kadar Safari'de `https://app.herotaksi.com.tr` açılıp Paylaş → Ana Ekrana Ekle ile web uygulaması kurulabilir. Bu yöntem TestFlight veya App Store uygulamasının yerine geçmez.
