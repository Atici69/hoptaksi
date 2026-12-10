# Hero Taksi — Android / iOS özellik eşitliği

Bu belge, Android APK'ları ile iOS uygulamalarının kaynak kodu ve çalışma zamanı davranışı için denetim kaydıdır. iOS hedefleri aynı Xcode projesinde iki ayrı uygulamadır; ortak SwiftUI/WKWebView kabuğu ve ortak web uygulaması kullanılır.

## Platform mimarisi

| Katman | Android | iOS |
|---|---|---|
| Yolcu paketi | `android/` — `com.herotaksi.yolcu` | `ios/Yolcu/` — `com.herotaksi.yolcu` |
| Sürücü paketi | `android-sofor/` — `com.herotaksi.surucu` | `ios/Sofor/` — `com.herotaksi.surucu` |
| Ekranlar / iş kuralları | `https://app.herotaksi.com.tr/` ve `/sofor` WebView | Aynı web uçları WKWebView |
| Yerel köprü | `HopNative`, `HeroLoc`, `HopTaksi` | Aynı JavaScript arayüzleri |
| Oturum sırrı | Android SecurePrefs | iOS Keychain |
| Derleme | Android SDK / APK-AAB | Xcode / iOS Simulator .app |

## Özellik denetimi

| Özellik | Yolcu iOS | Sürücü iOS | Kod denetimi |
|---|---:|---:|---|
| Aynı web ekranları ve hesap/API | Var | Var | Aynı canlı web uygulamasına bağlanır |
| TR / EN / AR | Var | Var | Uygulama yerel metinleri ve web arayüzü |
| Konum izni ve geolocation köprüsü | Var | Var | CoreLocation + navigator.geolocation köprüsü |
| Sürücü arka plan konumu | Uygulanmaz | Koşullu | Always izni ve location background mode gerekir |
| Kamera ile sürücü fotoğrafı | Uygulanmaz | İzin köprüsü eklendi | Güvenilir HTTPS ana çerçeveyle sınırlı |
| Fotoğraf / belge dosyası seçimi | WebKit dosya seçicisi | WebKit dosya seçicisi | Sürücü başvurusundaki JPG/PNG/PDF alanları kontrol testine eklendi; gerçek cihazda ayrıca doğrulanmalı |
| Yerel bildirim | Yolculuk durumunda yerel bildirim | Yeni çağrıda yerel bildirim | APNs cihaz tokenı oturumla eşlenir; APNs yapılandırılınca sürücü çağrısı sunucudan gönderilir |
| Uygulama tamamen kapalıyken bildirim | APNs kodu eklendi | APNs kodu eklendi | Sürücüye yeni çağrı; yolcuya kabul/varış/başlangıç/bitiş/iptal durumu; gerçek cihazda teslim testi bekliyor |
| Ödeme yönlendirmeleri | Web akışı | Web akışı | 3-D Secure ve sağlayıcı dönüşleri gerçek cihazda test edilmeli |
| Ses / titreşim | Yerel ses ve titreşim | Yerel ses ve titreşim | iOS sessiz mod / odak ayarları davranışı ayrıca test edilmeli |
| Arka planda yolculuk durumu | Sınırlı süre | Uygulama davranışına bağlı | iOS arka plan çalışma süresi garanti etmez |

## APNs entegrasyonu ve kurulum gereksinimleri

Ayrıntılı Apple Developer / Cloudflare secret kurulum adımları: [`docs/apns-kurulum.md`](../docs/apns-kurulum.md).\n\n- Her iki iOS hedefi APNs cihaz kaydı alır; tokenlar doğrulanmış yolcu/sürücü oturumuna bağlanır. Oturum kapatılırken ilgili kayıt kaldırılır.\n- Worker, anlık yolculuk oluşturulduğunda aktif vardiyadaki ve araç sınıfı eşleşen iOS sürücülerine APNs uyarısı yollar. Gönderim `ctx.waitUntil` ile API yanıtından ayrılır.\n- Eski/geçersiz APNs tokenları 410 / `BadDeviceToken` yanıtında temizlenir. APNs anahtarı kaynak kodunda tutulmaz.\n- Cloudflare Worker Secrets/Variables: `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY` (Apple `.p8` PEM içeriği, Secret), `APNS_ENV` (`sandbox` veya `production`).\n- Apple Developer portalında `com.herotaksi.yolcu` ve `com.herotaksi.surucu` App ID'lerinde Push Notifications capability açılmalı; iki uygulama için uygun provisioning profile oluşturulmalı.\n- Yolcuya kabul, varış, yolculuk başlangıcı/bitişi ve iptal durumları için Türkçe/İngilizce/Arapça APNs mesajları eklendi. Android FCM uzak pushu henüz tamamlanmadı; Android mevcut foreground service/polling yaklaşımını kullanır.\n\n## Bu pakette yapılan düzeltmeler

1. Sürücü çevrimiçi olmayı seçtiğinde iOS önce When-In-Use, ardından Always konum yetkisi akışını ister.
2. Sürücü arka plan konum izleyicisi yalnızca `authorizedAlways` durumunda etkinleşir. Böylece When-In-Use izni varmış gibi arka plan garantisi verilmez.
3. Sürücü WKWebView kamerası için iOS medya izni uygulandı. Yalnızca sürücü hedefi, güvenilir HTTPS ana çerçevesi ve kamera isteği kabul edilir.
4. Sürücü Info.plist ve Türkçe/İngilizce/Arapça yerelleştirilmiş izin açıklamalarına kamera kullanım metni eklendi.
5. Statik test, sürücü selfie kamerası (`getUserMedia`) ile ehliyet/ruhsat belge yükleme alanlarının web tarafında bulunduğunu da doğrular.
6. Android/iOS paket uçları, bundle kimlikleri, kritik izinler, yerel köprü ve CI paketleri için statik eşitlik testi eklendi.
7. Her iki iOS hedefi macOS üzerinde ayrı ayrı derlenir; simülatör `.app` paketleri CI artefaktı olarak saklanır.

## Bilinen yayın öncesi engeller / sınırlar

- iOS simülatör derlemesi gerçek iPhone IPA'sı değildir. IPA imzalama, provisioning profile ve App Store Connect yüklemesi için Apple Developer hesabı, sertifika ve imza profili gerekir.
- iOS sürücü çağrısı ve yolcu yolculuk durumu APNs kodu eklendi; gerçek cihazda APNs anahtarı/entitlement ile uçtan uca doğrulanmadan teslimat tamamlandı sayılamaz. Android'deki mevcut CallWatcherService polling/foreground service yaklaşımıdır; force-stop durumunda uzaktan push garantisi vermez. Android FCM uzak push ayrıca gerekir.
- iOS arka plan zamanlayıcıları Android foreground service gibi sürekli çalıştırılamaz. Konum background mode yalnız Apple'ın izin verdiği koşullarda çalışır; düzenli HTTP polling garanti değildir.
- Dosya seçimi, kamera, konum, bildirim, ödeme 3-D Secure dönüşleri ve Arapça RTL düzeni gerçek iPhone üzerinde test edilmeden "cihazda doğrulandı" sayılamaz.
- Apple App Review, yalnız web sitesini gösteren uygulamaları minimum işlevsellik (Guideline 4.2) gerekçesiyle reddedebilir. Yerel değer ve native akışlar / mağaza incelemesi ayrıca değerlendirilmelidir.

## Kabul ölçütleri

- [ ] Yolcu ve sürücü iOS şemaları ayrı ayrı Xcode simülatöründe başarılı derlenir.
- [ ] Statik eşitlik testi geçer.
- [ ] iPhone'da izin akışları, kamera/dosya seçici ve harita doğrulanır.
- [ ] Yolcu çağrı → sürücü kabul → yolculuk → ödeme akışı iki platformda test edilir.
- [ ] APNs secrets ve Apple Push Notifications capability yapılandırılır; sürücü uygulaması sonlandırılmışken gerçek iPhone'da çağrı push testi yapılır.\n- [ ] Android FCM uzak pushu tamamlanır ve uygulama zorla durdurulmuşken ayrıca test edilir.
- [ ] İmzalı IPA'lar TestFlight'a yüklenir ve Apple inceleme gereksinimleri karşılanır.

**Durum:** Kaynak kodu ve simülatör CI paketi hazırlanıyor. Gerçek cihaz, push sunucusu ve imzalı App Store paketi henüz doğrulanmış değildir.
