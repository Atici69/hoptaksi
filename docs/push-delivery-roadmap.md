# Arka plan çağrı teslimatı — Android ve iOS

## Mevcut durum (kod incelemesi)

### Android sürücü
- `CallWatcherService`, `/api/driver/feed` uç noktasını yaklaşık 5 saniyede bir sorgular.
- Servis `dataSync` foreground service olarak tanımlıdır.
- Android 15 ve üzeri sürümlerde `dataSync` foreground service için uygulama başına 24 saatlik pencerede toplam 6 saat çalışma sınırı vardır. `onTimeout` geldiğinde mevcut kod servisi durdurur ve kullanıcıya uygulamayı açmasını söyler.
- Bu nedenle mevcut yöntem sürücünün gün boyu kesintisiz çağrı alacağını garanti etmez.
- Bu PR'de çağrı kimlikleri son 200 kayıt için kalıcı saklanır; bildirim izni/kanalı kapalıysa çağrı tüketilmiş sayılmaz; geçersiz token sorgulamayı durdurur.

### iOS sürücü
- Uygulama arka plana geçtiğinde Core Location background updates ve 5 saniyelik yerel sorgulama döngüsü kullanılır.
- Yeni çağrılar APNs uzak bildirimiyle değil, uygulama çalışabildiği sürece API sorgulaması ve yerel bildirimle gösterilir.
- Çağrı tekilleştirmesi UserDefaults'ta son 200 kayıtla korunur; bildirim isteği başarısızsa çağrı yeniden denenebilir; 401 yanıtında oturum ve arka plan takibi durur.
- iOS arka plan çalışma süresi işletim sistemi, konum izni, kullanıcı ayarları ve uygulama durumuna bağlıdır. Süresiz çalışma garantisi yoktur.

### Yolcu uygulamaları
- Yolcu tarafındaki arka plan izleme yalnızca devam eden yolculuğun durumunu kısa süreli kontrol eder.
- Yolcu için arka plan sorgulaması kalıcı çağrı dinleme mekanizması değildir; uygulama kapatılırsa veya sistem askıya alırsa anlık bildirim garantisi vermez.

### Kod tabanındaki kesin sınır
- `/api/device/push-token` uç noktası sürücü/yolcu oturumunu doğrular, yalnızca `com.herotaksi.surucu` veya `com.herotaksi.yolcu` paket kimliğini kabul eder ve tokenı `ios` platformu olarak kaydeder.
- Token biçimi APNs'in hex cihaz tokenı biçimine göre doğrulanır. Bu endpoint Android FCM registration tokenı kabul eden bir endpoint değildir.
- `notifyDriversOfNewRide` yalnızca `platform = 'ios'` cihazlarını sorgular ve APNs ile gönderim yapar. Android sürücü için FCM göndericisi veya token kayıt akışı mevcut değildir.
- Sonuç: Android'de mevcut polling, push bildirimiyle desteklenmiyor. Arka plan çağrı teslimatında temel üretim engeli budur.

## Üretim için gerekli mimari

Sürücü çağrılarını güvenilir biçimde teslim etmek için polling tek başına yeterli değildir. Önerilen üretim mimarisi:

1. Yeni çağrı oluşturulup sürücü havuzuna açıldığında sunucu bir push olayı üretir.
2. Sürücü uygulaması FCM/APNs cihaz belirtecini kimliği doğrulanmış API üzerinden kaydeder. Her cihaz için ayrı kayıt, son görülme zamanı ve token yenileme desteği gerekir.
3. Sunucu yalnızca çağrı kimliği ve olay türünü içeren, hassas yolcu verisi taşımayan bir bildirim gönderir.
4. Uygulama bildirime dokunulduğunda veya push alındığında kimliği doğrulanmış `/api/driver/feed` üzerinden çağrıyı yeniden çeker; push içeriği tek başına yetki sayılmaz.
5. Token iptali, sürücü çevrimdışı olma, vardiya bitişi, çağrı süresinin dolması, cihazdan çıkış ve hesap silme durumlarında cihaz kaydı iptal edilir.
6. Ön planda mevcut feed sorgulaması yedek mekanizma olarak kalır; arka planda sık polling varsayılan teslimat yöntemi olmaz.

## Harici kurulum gereksinimleri

- Firebase projesi ve Firebase Cloud Messaging etkinleştirilmiş olmalı.
- Android sürücü paketi `com.herotaksi.surucu` için Firebase uygulaması tanımlanmalı. Firebase yapılandırma dosyaları ve servis hesabı anahtarı kaynak koda/sohbete eklenmemeli.
- Sunucu tarafında FCM HTTP v1 için servis hesabı JSON'u güvenli Cloudflare Worker Secret olarak saklanmalı; anahtarın erişimi en az yetkiyle sınırlandırılmalı ve rotasyon planı olmalı.
- iOS için Apple Developer üyeliği, APNs Auth Key (.p8), Key ID, Team ID, uygulama Push Notifications capability ve provisioning profilleri gerekir. APNs anahtarı repoya eklenmemeli.
- iOS uygulamasında remote notification kaydı, cihaz tokenı kaydı/yenileme, bildirim yetkisi ve bildirim açılış yönlendirmesi tamamlanmalı.
- Bu harici hesaplar ve gizli anahtarlar olmadan gerçek push teslimatı uçtan uca test edilemez.

## Kabul testleri

- Uygulama ön planda, arka planda, ekran kilitliyken ve işletim sistemi süreci yeniden başlattıktan sonra test.
- Bildirim izni reddedilmiş, kanal kapalı, pil tasarrufu açık, internet geçici kesilmiş ve token yenilenmiş durumları.
- Bir çağrı bir cihaza yalnızca bir kez bildirilir; iptal edilmiş/başka sürücüye atanmış çağrı açılmaz.
- Bildirime dokununca yalnızca sunucunun güncel ve yetkilendirilmiş feed yanıtı kullanılır.
- Android 15+ cihazlarda 6 saat sınırı ve iOS gerçek cihazda arka plan davranışı ayrı test edilir.

**Yayın kararı:** Bu belge ve mevcut polling düzeltmeleri FCM/APNs entegrasyonunun yerine geçmez. Uygulama markete veya sürücülere kesintisiz arka plan çağrı garantisi verilerek sunulmadan önce push mimarisi ve gerçek cihaz kabul testleri tamamlanmalıdır.
