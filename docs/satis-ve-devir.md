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
| Üretim web sitesi | `cloudflare/site.toml` içinde `SITE_MODE = "acik"` (13 Aralık 2026) | Alıcıya gösterilecek canlı sayfa ve istenen lansman modu |
| Cloudflare dağıtımı | 19 Aralık 2026'da IBAN güncellemesini içeren `5a777ed` sürümü için manuel Cloudflare dağıtım iş akışı başarılı tamamlandı (run `50494663296`). Bu, o dağıtımın başarılı olduğunu kanıtlar; alan adı/API/ödeme sağlayıcılarının uçtan uca sağlığını tek başına kanıtlamaz. | Her alan adı, API, yönetici girişi ve APK indirme adresi için canlı HTTP/işlev kontrolü; geri dönüş planı |
| Yönetici hesabı | PR #118 gerçek `/admin` panel girişini demo kapısından ayırmayı hedefliyor ancak eski taban commit'inden 59 commit geride; henüz birleştirilmedi. Canlı yönetici girişi ayrıca doğrulanmadı. | PR'ı güncel `main` üzerine güvenli biçimde yeniden hazırlama; canlı panelde giriş, oturum, parola değiştirme ve yetki kontrolü |
| Sürücü GPS | WebView konumu uygulama açıkken alır; sürücü manifestinde `ACCESS_BACKGROUND_LOCATION` ve `FOREGROUND_SERVICE_LOCATION` yok. Arka plan çağrı servisi GPS değil yalnızca çağrı feed'i izler. | Farklı Android cihazlarda izin, uygulama arka planı, ekran kapalı ve üretici pil kısıtları testi; gerekirse politika uyumlu konum servisi |
| Arka plan çağrı bildirimi | Android sürücü uygulaması `CallWatcherService` ile 5 saniyede bir `/api/driver/feed` sorguluyor; `dataSync` foreground service kullanımı Android 15'te günlük 6 saat sınırına tabi. Kaynakta FCM/Firebase Messaging entegrasyonu bulunmadı. | FCM tabanlı bildirim mimarisi, Firebase yapılandırması ve gerçek cihaz/Android sürüm testleri |
| Iyzico | 10 Aralık 2026'da TCKN alanı eklendi: profil girişi, `IDENTITY_ENCRYPTION_KEY` ile şifreli saklama, maskeli gösterim, `need_identity` kodu ve hesap silmede temizlik. Otomatik testler geçiyor. Canlı iyzico hesabıyla gerçek tahsilat, anahtarın Worker'a tanımlanması ve hukukçu onayı kanıtlanmadı. | Canlı anahtarla test tahsilatı ve iadesi; `IDENTITY_ENCRYPTION_KEY` secret doğrulaması; hukukçu onayı; gerçek cihazda uygulama akışı |
| Sipay | CI testleri sağlayıcı canlı hesabını kanıtlamaz | Canlı anahtarlar, callback doğrulaması ve test tahsilat/iade |
| E-posta/SMS | Testler canlı SMTP/SMS teslimatını kanıtlamaz | Gerçek teslimat ve hata/yeniden deneme testi |
| iOS | Kaynak kodu ve CI vardır; App Store dağıtımı kanıtı yoktur | İmzalı arşiv, Apple Developer hesabı ve mağaza durumu |
| Android imza | Geçmişte ifşa edilmiş JKS anahtarları nedeniyle anahtar uyumluluğu riski var | Play App Signing / mevcut APK imzası karşılaştırması ve imza geçiş planı |
| Git geçmişi | Çalışma ağacından kaldırılan sırlar Git geçmişinde kalmış olabilir | Eski anahtarların iptali/rotasyonu ve kontrollü geçmiş temizliği |

## 3. Satıştan önce yapılması gerekenler — güncel sıra (19 Aralık 2026)

1. **Canlı panel erişimi:** PR #118'in eski dalını doğrudan birleştirme. Gerçek `/admin` erişim düzeltmesini güncel `main` üzerine yeniden hazırla; demo alan adının ve demo API'nin kapalı kaldığını ayrıca test et.
2. **Çağrı/ödeme sonrası akış:** PR #164 eski tabandan 24 commit geride ve `main` ile ayrışmış durumda. Eski PR'ı birleştirme; yalnızca eksik davranışı güncel kodda doğrula ve gerekiyorsa yeni testle düzelt. 19 Aralık ana test iş akışındaki Chrome E2E adımı başarılıdır.
3. **Harita gerçek cihaz doğrulaması:** Statik Google Maps güvenlik/uyumluluk testleri başarılıdır; yolcu ve sürücü Android uygulamalarında gerçek cihaz, konum izni, harita yükleme, rota ve çağrı kabul akışı ayrıca doğrulanmalıdır.
4. **Arka plan çağrı bildirimi:** 5 saniyelik feed polling mevcut; FCM/Firebase Messaging entegrasyonu ve ekran kapalı/uygulama arka planda gerçek cihaz testi yapılmadan kesintisiz bildirim iddiası kullanılmamalıdır.
5. **Canlı ödeme:** Iyzico ve Sipay için gerçek sağlayıcı hesabında test tahsilatı, callback imza doğrulaması, iptal/iade ve mutabakat kanıtı oluştur.
6. **Canlı iletişim:** SMTP e-posta ve SMS teslimatını gerçek alıcı testleriyle, hata ve yeniden deneme senaryolarıyla doğrula.
7. **Android imza ve mağaza:** Yolcu/sürücü APK imzalarını mevcut dağıtım anahtarıyla karşılaştır; Play App Signing ve güncelleme uyumluluğunu doğrula. iOS kaynak/CI çıktısını imzalı IPA veya mağaza yayını gibi sunma.
8. **Güvenlik ve veri:** D1 yedeği, şema envanteri, erişim listesi, sır rotasyonu ve Git geçmişi taraması yap. Kullanıcı verisini hukuki dayanak ve kontrollü aktarım olmadan devretme.
9. **Hukuk ve mali kayıt:** KVKK, gizlilik, kullanım koşulları, mesafeli sözleşme, iptal/iade, şirket bilgileri, vergi ve ödeme sağlayıcı sözleşmelerini uzman kontrolünden geçir.
10. **Devir paketi:** Test raporu, mimari şema, yayın/geri dönüş talimatı, D1 yedek prosedürü, hesap ve alan adı sahiplik listesi, bilinen sınırlamalar ve imzalı devir tutanağını hazırla.

**Son doğrulanan otomasyon:** PR #196 (IBAN) `main` dalına alındı; test run `50494066245` ve Cloudflare dağıtım run `50494663296` başarılıdır. Bu kayıtlar gerçek cihaz ve canlı ödeme sağlayıcı testlerinin yerine geçmez.

## 4. Gizli bilgi ve veri aktarımı

- Parolalar, API anahtarları, özel anahtarlar, JKS dosyaları ve Base64 imza içerikleri kaynak depoda veya bu belgede bulunmamalıdır.
- Alıcıya mevcut sahibin kişisel GitHub/Cloudflare/Apple/Google hesabı verilmemelidir. Mümkünse alıcıya ait hesaplara sahiplik aktarımı veya kontrollü organizasyon devri yapılmalıdır.
- Canlı kullanıcı verileri, yolculuk geçmişi, telefon, e-posta, konum ve ödeme bilgileri satış dosyasına gelişigüzel eklenmemelidir. Veri aktarımı için hukuki dayanak, aydınlatma, güvenlik ve saklama/silme planı gerekir.
- Ödeme sağlayıcı hesapları ve sözleşmeleri otomatik olarak devredilebilir kabul edilmemelidir; sağlayıcının onayı ve yeni işletme/KYC süreci gerekebilir.

## 5. Alıcıya açıkça bildirilecek sınırlar

- Otomatik testlerin başarılı olması, gerçek telefonlarda ve canlı sağlayıcı hesaplarında bütün akışların çalıştığını tek başına kanıtlamaz.
- Demo ortamı yoktur (13 Aralık 2026'da kaldırıldı).
- Arka plan çağrı takibi, FCM mimarisi ve Android 15 uyumluluğu kanıtlanmadan "kesintisiz arka plan çağrısı" olarak pazarlanmamalıdır.
- Canlı iyzico, Sipay, SMS, e-posta, Apple App Store ve Google Play durumları yalnızca ilgili hesap/işlem kanıtıyla tamamlandı sayılır.
