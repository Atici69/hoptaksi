# Hero Taksi — APNs kurulum notu

Bu entegrasyon iOS yolcu ve sürücü uygulamalarına uzaktan bildirim göndermek için Apple Push Notification service kullanır. APNs anahtarı uygulama deposuna veya GitHub Secrets'a yazılmaz; Cloudflare Worker Secret olarak saklanır.

## 1. Apple Developer tarafı

1. Apple Developer hesabında **Certificates, Identifiers & Profiles → Identifiers** bölümünü aç.
2. `com.herotaksi.yolcu` ve `com.herotaksi.surucu` App ID'lerinin ikisinde de **Push Notifications** yeteneğini etkinleştir.
3. **Keys** bölümünden yeni bir APNs Auth Key oluştur ve Apple Push Notifications hizmetini etkinleştir.
4. `.p8` anahtarını güvenli yerde sakla. Apple bu dosyayı yeniden indirmeye izin vermeyebilir.
5. Key ID ve Team ID değerlerini not et. İki App ID için provisioning profillerini yenile.

## 2. Cloudflare Worker Secrets

Cloudflare Dashboard'da ilgili Hero Taksi Worker'ının **Settings → Variables and Secrets** bölümünde şu üç değeri **Secret** olarak ekle:

- `APNS_KEY_ID` — Apple APNs Key ID
- `APNS_TEAM_ID` — Apple Developer Team ID
- `APNS_PRIVATE_KEY` — `.p8` dosyasının tam PEM içeriği (`BEGIN PRIVATE KEY` / `END PRIVATE KEY` satırları dahil)

Ayrıca `APNS_ENV` adlı normal Worker variable ekle:
- Geliştirme imzası ve sandbox cihaz tokenı için `sandbox`
- App Store / TestFlight production tokenı için `production`

Önemli: sandbox tokenına production, production tokenına sandbox adresiyle istek atılırsa APNs bildirimi reddeder. Ortam değeri uygulamanın imzalama profiliyle eşleşmelidir.

## 3. Uygulama davranışı

- Yolcu ve sürücü uygulaması APNs tokenını alır; oturum açılınca tokenı kendi bundle ID'si ve doğrulanmış kullanıcı oturumuyla Worker'a kaydeder.
- Sürücü çağrı bildirimi yalnız aktif vardiyası olan, etkin aracı bulunan ve çağrının araç sınıfıyla eşleşen sürücülere gönderilir.
- Yolcuya sürücü kabulü, varış, yolculuk başlangıcı/bitişi, iptal ve sürücü bulunamaması bildirimleri gönderilir. Mesaj dili yolcunun/sürücünün dil tercihine göre TR/EN/AR seçilir.
- Geçersiz APNs cihaz kayıtları APNs 410 yanıtında temizlenir.
- Oturum kapatılırken ilgili cihaz-token kaydı silinir.

## 4. Gerçek cihaz kabul testi

Simülatör APNs teslimatını gerçek iPhone gibi doğrulayamaz. Gerçek iPhone üzerinde her iki uygulama için şu testler yapılmalıdır:

1. Bildirim izni verilir ve oturum açılır.
2. Worker `push_devices` tablosunda doğru rol, bundle ID ve kullanıcıyla token kaydı oluştuğu doğrulanır.
3. Sürücü uygulaması kapatılır; aktif vardiyadaki sürücüye yeni çağrı açılır ve bildirim geldiği doğrulanır.
4. Yolcu uygulaması kapatılır; sürücü kabul/varış/başlangıç/bitiş/iptal adımları yapar ve durum bildirimi geldiği doğrulanır.
5. Bildirim izni reddedilmişken uygulama içi akışın bozulmadığı doğrulanır.

Bu gerçek cihaz testi ve Apple imzalı IPA/TestFlight yayını, Apple Developer hesabı ve APNs secrets kurulmadan tamamlanmış sayılamaz.

## 5. Kapsam dışında kalanlar

Android uygulamaları mevcut foreground service/polling yaklaşımını kullanmaya devam eder. Android FCM uzak pushu bu iOS APNs değişikliğine dahil değildir ve ayrı Firebase proje/uygulama entegrasyonu gerektirir.