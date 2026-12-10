# HeroTaksi — satış ve devir kontrol listesi

Bu belge teknik durum tespiti (due diligence) ve devir hazırlığı içindir. "Tamam" olarak işaretlenmeyen hiçbir madde tamamlanmış kabul edilmemelidir. Gizli anahtar, parola, müşteri verisi veya kişisel veri bu belgeye yazılmaz.

## 1. Ürün kapsamı

- Web sitesi ve tanıtım sayfaları
- Yolcu web uygulaması / PWA
- Sürücü web uygulaması
- Android yolcu uygulaması
- Android sürücü uygulaması
- iOS kaynak kodu (App Store'da yayımlanmış uygulama olduğu anlamına gelmez)
- Yönetim paneli
- Cloudflare Worker API ve D1 veritabanı
- GitHub kaynak kodu ve CI/CD iş akışları

## 2. Devir öncesi teknik engeller

| Alan | Mevcut denetim notu | Devirden önce kanıt |
|---|---|---|
| Üretim web sitesi | `cloudflare/site.toml` içinde `SITE_MODE = "yakinda"` | Alıcıya gösterilecek canlı sayfa ve istenen lansman modu |
| Cloudflare dağıtımı | 9 Aralık 2026 denetiminde `CLOUDFLARE_API_TOKEN` doğrulandı; dağıtım `GATE_HASH` Actions Secret eksikliği ve app/site Worker'da mevcut sır bulunamaması nedeniyle ilk kontrol adımında durdu. Demo hash'leri yoksa iş akışı tümden durmaz ancak demo sunucusu/alan adı dağıtımını atlar. | Üç parola özetinin güvenli tanımlanması, başarılı dağıtım ve dört alan adı için sağlık kontrolü |
| Yönetici hesabı | Parola hash'i D1'de tutuluyor; canlı D1 satırı bu incelemede okunmadı | Alıcıyla birlikte parola sıfırlama ve yeni yönetici hesabı doğrulaması |
| Sürücü GPS | WebView konumu uygulama açıkken alır; sürücü manifestinde `ACCESS_BACKGROUND_LOCATION` ve `FOREGROUND_SERVICE_LOCATION` yok. Arka plan çağrı servisi GPS değil yalnızca çağrı feed'i izler. | Farklı Android cihazlarda izin, uygulama arka planı, ekran kapalı ve üretici pil kısıtları testi; gerekirse politika uyumlu konum servisi |
| Arka plan çağrı bildirimi | Android sürücü uygulaması `CallWatcherService` ile 5 saniyede bir `/api/driver/feed` sorguluyor; `dataSync` foreground service kullanımı Android 15'te günlük 6 saat sınırına tabi. Kaynakta FCM/Firebase Messaging entegrasyonu bulunmadı. | FCM tabanlı bildirim mimarisi, Firebase yapılandırması ve gerçek cihaz/Android sürüm testleri |
| Iyzico | 10 Aralık 2026'da TCKN alanı eklendi: profil girişi, `IDENTITY_ENCRYPTION_KEY` ile şifreli saklama, maskeli gösterim, `need_identity` kodu ve hesap silmede temizlik. Otomatik testler geçiyor. Canlı iyzico hesabıyla gerçek tahsilat, anahtarın Worker'a tanımlanması ve hukukçu onayı kanıtlanmadı. | Canlı anahtarla test tahsilatı ve iadesi; `IDENTITY_ENCRYPTION_KEY` secret doğrulaması; hukukçu onayı; gerçek cihazda uygulama akışı |
| Sipay | CI testleri sağlayıcı canlı hesabını kanıtlamaz | Canlı anahtarlar, callback doğrulaması ve test tahsilat/iade |
| E-posta/SMS | Testler canlı SMTP/SMS teslimatını kanıtlamaz | Gerçek teslimat ve hata/yeniden deneme testi |
| iOS | Kaynak kodu ve CI vardır; App Store dağıtımı kanıtı yoktur | İmzalı arşiv, Apple Developer hesabı ve mağaza durumu |
| Android imza | Geçmişte ifşa edilmiş JKS anahtarları nedeniyle anahtar uyumluluğu riski var | Play App Signing / mevcut APK imzası karşılaştırması ve imza geçiş planı |
| Git geçmişi | Çalışma ağacından kaldırılan sırlar Git geçmişinde kalmış olabilir | Eski anahtarların iptali/rotasyonu ve kontrollü geçmiş temizliği |

## 3. Satıştan önce yapılması gerekenler

1. GitHub Actions testlerinin tamamının başarılı olduğunu doğrula.
2. PR #83'ü yalnızca tüm testler yeşil ve değişiklikler incelendikten sonra ana dala al.
3. Cloudflare üretim dağıtımını yap ve ana alan adı, uygulama alan adı, API, yönetici paneli ve APK indirme bağlantılarını kontrol et.
4. D1 yedeği al; şema, yönetici hesabı, ödeme ayarları ve cron/trigger yapılandırmasını envantere ekle. Müşteri verisini alıcıya hukuki dayanak ve uygun veri aktarım süreci olmadan verme.
5. Eski Git geçmişindeki ifşa olmuş sırları döndür; Cloudflare, GitHub, ödeme, e-posta ve SMS sağlayıcı erişimlerini alıcıya özel yeni kimlik bilgileriyle devret.
6. Android uygulamalarının mevcut imzasını ve dağıtım geçmişini doğrula. Yeni anahtarla imzalanmış APK'nın mevcut kurulumların üzerine güncellenebildiğini kanıtlamadan anahtar değiştirme.
7. Yolcu çağrısı → sürücüye düşme → kabul → GPS → yolculuk bitirme → tahsilat → iptal/iade senaryolarını gerçek cihaz ve canlı sağlayıcılarla test et.
8. Alan adı, DNS, Cloudflare hesabı, GitHub deposu, Apple/Google geliştirici hesapları, ödeme sağlayıcıları, e-posta/SMS hizmetleri ve lisans/üçüncü taraf bağımlılıkların sahiplik ve devredilebilirlik durumunu yazılı hale getir.
9. KVKK, gizlilik, kullanım koşulları, mesafeli sözleşme, iptal/iade ve şirket bilgilerinin güncelliğini hukuk/mali müşavir kontrolünden geçir.
10. Alıcıya test raporu, mimari şema, kurulum/geri dönüş talimatı, yedek ve erişim devir tutanağı ver.

## 4. Gizli bilgi ve veri aktarımı

- Parolalar, API anahtarları, özel anahtarlar, JKS dosyaları ve Base64 imza içerikleri kaynak depoda veya bu belgede bulunmamalıdır.
- Alıcıya mevcut sahibin kişisel GitHub/Cloudflare/Apple/Google hesabı verilmemelidir. Mümkünse alıcıya ait hesaplara sahiplik aktarımı veya kontrollü organizasyon devri yapılmalıdır.
- Canlı kullanıcı verileri, yolculuk geçmişi, telefon, e-posta, konum ve ödeme bilgileri satış dosyasına gelişigüzel eklenmemelidir. Veri aktarımı için hukuki dayanak, aydınlatma, güvenlik ve saklama/silme planı gerekir.
- Ödeme sağlayıcı hesapları ve sözleşmeleri otomatik olarak devredilebilir kabul edilmemelidir; sağlayıcının onayı ve yeni işletme/KYC süreci gerekebilir.

## 5. Alıcıya açıkça bildirilecek sınırlar

- Otomatik testlerin başarılı olması, gerçek telefonlarda ve canlı sağlayıcı hesaplarında bütün akışların çalıştığını tek başına kanıtlamaz.
- Demo ortamı, canlı üretim ortamı değildir.
- `SITE_MODE = "yakinda"` iken ana alan adı tam lansman sitesi olarak sunulmaz.
- Arka plan çağrı takibi, FCM mimarisi ve Android 15 uyumluluğu kanıtlanmadan "kesintisiz arka plan çağrısı" olarak pazarlanmamalıdır.
- Canlı iyzico, Sipay, SMS, e-posta, Apple App Store ve Google Play durumları yalnızca ilgili hesap/işlem kanıtıyla tamamlandı sayılır.
