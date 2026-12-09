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
| Cloudflare dağıtımı | Son bilinen dağıtım iş akışı `ADMIN_PASSWORD` kontrolünde durmuştu; koşullu ilk kurulum düzeltmesi PR #83'te | PR testleri, başarılı canlı dağıtım ve Worker sağlık kontrolü |
| Yönetici hesabı | Parola hash'i D1'de tutuluyor; canlı D1 satırı bu incelemede okunmadı | Alıcıyla birlikte parola sıfırlama ve yeni yönetici hesabı doğrulaması |
| Sürücü GPS | Web sürücüsünde GPS hatası ve sunucu reddi bildirim düzeltmesi PR #83'te | Farklı Android cihazlarda açık/arka plan GPS testi |
| Arka plan çağrı bildirimi | Android sürücü uygulaması şu anda 5 saniyelik feed sorgulaması ve `dataSync` foreground service kullanıyor; Android 15 süre sınırı var | FCM tabanlı bildirim mimarisi ve gerçek cihaz/Android sürüm testleri |
| Iyzico | TCKN/KVKK süreci tamamlanmadan canlı iyzico işlemi güvenli biçimde açılamaz | Sağlayıcı hesabı, hukuki süreç ve başarılı gerçek test işlemi |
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
