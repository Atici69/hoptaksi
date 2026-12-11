# Sürücü vardiyası ve kimlik doğrulama

## Kapsam
- Bir plaka için en fazla iki aktif sürücü-araç kaydı.
- Aynı plakada aynı anda yalnızca bir açık vardiya.
- Sürücü her vardiya başlangıcında yeni canlı selfie gönderir; yönetici profil fotoğrafı ile karşılaştırarak manuel onay/ret verir. Onay 30 dakika geçerlidir ve tek bir vardiya açılışında tüketilir.
- Onay olmadan vardiya açılamaz; vardiya olmadan yeni çağrı ve rezervasyon kabul edilemez.
- Açık yolculuk varsa sürücü konum göndermeye ve yolculuğu bitirmeye devam edebilir; vardiya kapatma açık yolculuk bitmeden reddedilir. Beş dakikalık Cron, süre aşımında açık yolculuk yoksa uygulama kapalı olsa bile vardiyayı otomatik kapatır.
- Günlük vardiya süresi varsayılan 600 dakika (10 saat), uyarı 480 dakika (8 saat), vardiyalar arası dinlenme varsayılan 480 dakika (8 saat). Bunlar ürün ayarıdır; yasal çalışma süresi beyanı değildir.
- Sürücü uygulaması çevrimiçi durumunu artık yalnızca yerelde tutmaz; vardiya başlatma/bitirme Worker API'sine kaydedilir.

## Kimlik selfie saklama
- Selfie, Worker içinde AES-256-GCM ile şifrelenir.
- Şifreleme anahtarı `SELFIE_ENCRYPTION_KEY` adıyla Cloudflare Worker secret olarak tutulur; kaynak koda veya D1'e yazılmaz.
- GitHub Actions dağıtımında aynı adlı Actions Secret varsa app Worker'a aktarılır. Actions Secret yoksa dağıtım iş akışı mevcut Worker secretını korur; ilk kurulumda bir kez rastgele anahtar üretip Worker secret olarak kaydeder.
- Anahtar 32 rastgele baytın Base64 kodudur. Üretmek için güvenilir bir bilgisayarda:
  ```bash
  openssl rand -base64 32
  ```
- İstersen bu değeri GitHub → Settings → Secrets and variables → Actions → New repository secret yolundan `SELFIE_ENCRYPTION_KEY` adıyla ekleyebilirsin. Aksi hâlde dağıtım iş akışı anahtarı ilk kez otomatik üretir. Değeri sohbete veya depoya koyma.
- Anahtar yoksa selfie yükleme `503` ile güvenli biçimde kapalı kalır; sistem düz metin selfie saklamaz.
- Selfie kayıtları günlük Cloudflare zamanlayıcısında 7 günü doldurduğunda silinir; ayrıca kimlik kontrolü/inceleme isteklerinde süresi dolan kayıtlar da temizlenir.
- Admin API selfie'yi yalnız yönetici tokenı ile açar. İnceleme tamamlandığında admin panelinden onay veya ret verilir.

## Önemli sınırlar ve yayına çıkış koşulları
1. Bu sürüm otomatik yüz eşleştirme veya canlılık (liveness) algoritması iddia etmez. Sürücü kamerasından alınan canlı selfie, yönetici tarafından hesap profil fotoğrafıyla manuel karşılaştırılır.
2. Biyometrik veri ve fotoğraf işleme KVKK kapsamında ayrıca hukukçu ve veri sorumlusu tarafından değerlendirilmelidir. Aydınlatma metni, işleme şartı, saklama-imha politikası, erişim yetkisi ve itiraz süreci doğrulanmadan üretimde açılmamalıdır.
3. 10 saat / 8 saat dinlenme varsayılanları ürün başlangıç ayarıdır. Sürücülerin hukuki çalışma ilişkisi ve uygulanacak mevzuat doğrulanmadan bu değerler hukuki sınır olarak sunulmamalıdır. Yönetici panelinden ayarlanabilir.
4. Yeni Worker ve Android sürücüsü dağıtımı gereklidir. Eski APK, yeni selfie kamerası akışını içermez.
5. Bu özellik için mevcut çalışan yolculuk/ödeme akışları değiştirilmemiştir; yalnızca çağrı kabulü, rezervasyon üstlenme, konum ve çevrimiçi vardiya geçidi eklenmiştir.

## Uç noktalar
- Sürücü: `GET /api/driver/identity/status`
- Sürücü: `POST /api/driver/identity/selfie`
- Sürücü: `POST /api/driver/shift/start`
- Sürücü: `POST /api/driver/shift/end`
- Yönetici: `GET /api/admin/driver/identity-checks`
- Yönetici: `GET /api/admin/driver/identity-check?id=...`
- Yönetici: `POST /api/admin/driver/identity-review`
- Yönetici: `GET/POST /api/admin/driver-shift-config`
- Yönetici: `GET /api/admin/driver-shifts`

## Veri modeli
- `driver_shifts`: sürücü, araç, plaka, başlangıç/bitiş ve vardiya durumu.
- `driver_identity_checks`: selfie'nin şifreli içeriği, IV, inceleme durumu ve yönetici kararı.


## HERO TRUST challenge köprüsü (hazırlık, kapalı)
- HeroTaksi Worker içinde `POST /api/driver/identity/hero-trust/challenge` uç noktası hazırlanmıştır.
- Uç nokta yalnızca oturumu doğrulanmış sürücü için çalışır; sürücü kimliği, Worker içinde `HERO_TRUST_SUBJECT_SECRET` ile HMAC türetilmiş opak referansa dönüştürülür. Ham sürücü ID'si HERO TRUST'a gönderilmez.
- Sunucu bağlantısı yalnızca Worker ortam değişkenleriyle yapılandırılır: `HERO_TRUST_ENABLED`, `HERO_TRUST_API_URL`, `HERO_TRUST_API_KEY`, `HERO_TRUST_SUBJECT_SECRET`. Gizli anahtarlar Worker Secret olarak tutulmalı; APK, tarayıcı kodu, GitHub deposu veya istemci yanıtına konmamalıdır.
- Varsayılan durumda `HERO_TRUST_ENABLED` ayarlı değildir; uç nokta kapalıdır. Bu aşamada sürücü uygulamasının mevcut selfie gönderme ve yönetici incelemesi akışı değiştirilmemiştir.
- Köprü yalnızca kısa ömürlü challenge üretir. Fotoğraf/selfie yüklemez, medya URL'si veya yükleme izni üretmez, yüz karşılaştırması/liveness sonucu vermez ve sürücüyü otomatik onaylamaz.
- Gerçek HERO TRUST API dağıtımı, tenant anahtarı ve Cloudflare kurulumu tamamlanmadan etkinleştirilmemelidir. Mevcut manuel yönetici incelemesi geri dönüş yolu olarak kalır.
