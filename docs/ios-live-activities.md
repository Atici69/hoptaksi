# Hero Taksi — iOS Live Activities

Bu özellik yolcu ve sürücü iOS uygulamalarında ActivityKit kullanır.

## Görünüm ve destek
- iOS 16.1 veya üzeri gerekir.
- Live Activities destekleyen iPhone'larda kilit ekranında gösterilir.
- Dynamic Island yalnız Dynamic Island donanımına sahip iPhone modellerinde görünür; diğer uyumlu iPhone'larda kilit ekranı sunumu kullanılır.
- Kullanıcı iPhone Ayarlarındaki Live Activities iznini kapattıysa uygulama etkinlik başlatamaz.
- WidgetKit uzantıları yolcu ve sürücü uygulamalarına ayrı ayrı gömülür.

## Akış
- Yolcu uygulaması mevcut `HopNative.watchRide(rideId)` köprüsüyle etkinliği başlatır.
- Sürücü uygulaması aktif yolculuk kimliği ve durumu değiştiğinde aynı köprüyü çağırır.
- Kabul, sürücünün varışı, yolculuğun başlaması ve tamamlanması/iptali durumları etkinliğin başlık ve detaylarını günceller.
- Yolculuk kapandığında etkinlik sona erdirilir.
- TR/EN/AR başlıkları native uygulama diline göre üretilir; rota detayı web uygulamasından gelir.

## Uzak güncelleme (ActivityKit push)
- ActivityKit push tokenı `pushTokenUpdates` üzerinden alınır ve oturumla doğrulanmış `/api/device/live-activity-token` uç noktasına gönderilir.
- Worker, tokenı yolculuk + kullanıcı + rol + bundle kimliğiyle eşler; yalnızca yolculuğun gerçek yolcusu veya atanmış sürücüsü kayıt yapabilir.
- Yolculuk kabul/varış/başlangıç/bitiş/iptal durumlarında Worker, Apple'ın `liveactivity` push türüyle kilit ekranı ve Dynamic Island içeriğini uzaktan günceller.
- Bitmiş veya geçersiz token kayıtları temizlenir.
- Uzak güncellemeler için mevcut APNs yapılandırması gerekir: `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY` ve uygulamanın imza ortamıyla eşleşen `APNS_ENV`.
- Worker şeması `live_activity_devices` adlı yalnızca eklemeli bir tablo oluşturur. Bu migration henüz canlı veritabanında çalıştırılmadı.

## CI / cihaz kabulü
- `HopTaksi` ve `HopTaksiSofor` şemaları kendi widget uzantılarıyla birlikte macOS/Xcode üzerinde derlenmelidir.
- iOS Simulator derlemesi Dynamic Island donanımını veya gerçek APNs teslimatını doğrulamaz.
- Gerçek iPhone'da iOS 16.1+, Live Activities izni, kilit ekranı, Dynamic Island, uygulama arka plan/askıya alma ve yolculuk sonlandırma senaryoları denenmelidir.
- İmzalı IPA/TestFlight için Apple Developer imzalama ve provisioning gerekir.

Canlı Worker veya veritabanı bu PR kapsamında değiştirilmez; yeni bir veritabanı migration'ı çalıştırılmaz.
