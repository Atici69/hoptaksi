# HeroTaksi — Güvenlik düzeltmeleri ve canlıya geçiş kapısı

Bu belge `fix/full-audit-2026-12-09` dalındaki güvenlik düzeltmelerini ve canlıya geçmeden önce yapılması gereken işlemleri açıklar.

## Bu dalda yapılan güvenlik düzeltmeleri

- Cloudflare dağıtımı yalnızca aynı depodaki `main` dalının başarılı testinden sonra çalışır.
- PR doğrulamalarında APK'lar imzasız üretilir; üretim imza anahtarları PR işlerine aktarılmaz.
- Android imzalama anahtarları kaynak ağacından çıkarılmıştır. Git geçmişindeki eski kopyalar otomatik silinmiş sayılmaz.
- Demo/kapı parolalarının sabit değerleri kaynak dosyalardan kaldırılmış, Worker ve Actions Secret'larına taşınmıştır.
- Üretimde sabit/fabrika yönetici parolası kullanılmaz. D1'de yönetici hash'i varsa mevcut parola D1 üzerinden yönetilir; `ADMIN_PASSWORD` yalnızca boş/yeni veritabanında ilk yönetici kurulumu için (en az 16 karakter) gerekir.
- Android sürücü oturum anahtarı Android Keystore ile; iOS oturum anahtarı Keychain ile saklanır.
- Yolcu ve sürücü oturum belirteçleriyle yolculuk sorgulama yetkilendirilir.
- `GET /api/ride?id=...` yalnızca yolculuğun sahibi yolcuya veya atanmış sürücüye yanıt verir.
- Sürücü fotoğrafı artık yalnızca yetkili yolculuk sorgusundan üretilen iki dakikalık imzalı URL ile açılır. Yolculuk ID'sini bilmek tek başına fotoğraf erişimi sağlamaz.
- Android yolcu arka plan izleyicisi oturum tokenını Android Keystore/AES-GCM ile saklar ve `x-passenger-token` başlığıyla gönderir; iOS arka plan isteği yolcu/sürücü rolüne göre doğru token başlığını kullanır.
- Android/iOS yerel JavaScript köprüleri yalnızca tam `https://app.herotaksi.com.tr` origininde açılır; ödeme sağlayıcısı sayfalarında yerel köprüler kapalıdır.
- Yolculuk ve fotoğraf güvenlik kontrolleri statik regresyon testlerine eklendi.
- Site giriş kapısı parolası büyük/küçük harfe duyarlıdır; eski demo parolası kaynak kod yorumlarından da kaldırılmıştır.
- Site, uygulama, API, APK indirme ve sürücü fotoğrafı yanıtlarına temel güvenlik başlıkları (HSTS, nosniff, frame koruması ve uygun Referrer-Policy) eklendi.
- Yolcu veya sürücü hesabı silindiğinde ilgili yolculuk mesajları ve çeviri kopyaları da silinir; muhasebe için gerekli yolculuk/hakediş kayıtları korunur.
- Kayıtlı iyzico kartı, hesap silme veya kart kaldırma sırasında önce ödeme kuruluşundan silinmesi doğrulanır; sağlayıcı onaylamazsa yerel kart kaydı sessizce temizlenip işlem başarılı gösterilmez.
- iyzico ve Sipay yolculuk ödeme callback'lerinde ödeme, kampanya hakkı ve önceki iptal borçları tek D1 transaction içinde kesinleştirilir; tekrar callback kampanya hakkını ikinci kez düşürmez.

## GitHub Actions Secrets — canlı dağıtım için zorunlu

GitHub deposunda **Settings → Secrets and variables → Actions → New repository secret** yoluyla aşağıdaki sırlar tanımlanmalıdır. Secret değerleri GitHub bağlantısından okunamaz; varlıkları ve doğruluğu kullanıcı tarafından GitHub arayüzünde kontrol edilmelidir. Mevcut D1 yönetici hesabı olan kurulumda `ADMIN_PASSWORD` her dağıtım için zorunlu değildir.

| Secret | Amaç |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare Worker ve D1 dağıtımı |
| `ADMIN_EMAIL` | Yönetici kurtarma e-posta adresi |
| `ADMIN_PASSWORD` | Yalnızca boş/yeni D1 kurulumu için ilk yönetici parolası; en az 16 karakter |
| `GATE_HASH` | Ana site/demo giriş kapısının PBKDF2 özeti |
| `DEMO_ADMIN_HASH` | Demo yönetici parolasının PBKDF2 özeti |
| `DEMO_USER_HASH` | Demo yolcu/sürücü parolasının PBKDF2 özeti |
| `MAIL_FROM` | E-posta gönderici adı/adresi (isteğe bağlı) |
| `RESEND_API_KEY` | Resend e-posta sağlayıcısı (SMTP yerine kullanılacaksa) |
| `NETGSM_USER`, `NETGSM_PASS`, `NETGSM_HEADER` | Netgsm SMS gönderimi (SMS kullanılacaksa) |
| `SIPAY_APP_ID`, `SIPAY_APP_SECRET`, `SIPAY_MERCHANT_KEY` | Sipay kart ödemeleri |
| `SIPAY_BASE_URL` | Sipay API uç adresi (isteğe bağlı; varsayılan uygulama değeri kullanılır) |
| `APK_KEYSTORE_PASSWORD` | Yeni Android imzalama anahtarlarının parolası |
| `APK_KEYSTORE_YOLCU_B64` | Yolcu uygulamasının yeni JKS dosyasının tek satır Base64 içeriği |
| `APK_KEYSTORE_SURUCU_B64` | Sürücü uygulamasının yeni JKS dosyasının tek satır Base64 içeriği |

Iyzico anahtarları `pay_config` tablosuna yönetim panelinden girilebilir. Worker ortam değişkeni olarak kullanılacaksa `IYZICO_API_KEY`, `IYZICO_SECRET_KEY` ve isteğe bağlı `IYZICO_BASE_URL` ayrıca Worker Secret olarak tanımlanmalıdır; mevcut dağıtım iş akışı bu üç değişkeni otomatik aktarmıyor.

Demo hash'leri `pbkdf2$100000$...` biçiminde olmalıdır. Hash'ler kaynak dosyaya, issue'ya, log'a veya sohbete yazılmamalıdır.

Hash üretmek için yerel Windows/Node terminalinde depoyu açıp `node tools/hash-password.mjs` komutunu çalıştır. Parolayı ekrana gir; araç yalnızca PBKDF2 hash'ini gösterir. `GATE_HASH`, `DEMO_ADMIN_HASH` ve `DEMO_USER_HASH` için komutu ayrı ayrı üç kez çalıştır; her biri için farklı güçlü parola kullan. Hash çıktısını ilgili GitHub Actions Secret alanına yapıştır. Parolanın kendisini komut satırına, dosyaya veya sohbete yazma. APK imza anahtarı Secret'ları için ayrıntı: [apk-imza.md](apk-imza.md).

## Çok önemli: Android imza anahtarları

Eski JKS dosyaları herkese açık Git geçmişinde bulunduğu için ele geçirilmiş kabul edilmelidir. Yeni anahtara geçmeden önce şu durum doğrulanmalıdır:

1. Yolcu ve sürücü APK'ları başka kullanıcılara dağıtıldı mı?
2. Google Play Console'da uygulama yayımlandı mı ve Play App Signing etkin mi?
3. Mevcut kullanıcıların uygulama güncellemesini alabilmesi için hangi imza anahtarı gerekiyor?

Yeni anahtar, mevcut kurulu uygulamanın imzasıyla eşleşmezse doğrudan güncelleme kurulamayabilir. Bu nedenle eski anahtarları yeniden kullanmayın; fakat dağıtım/Play durumu doğrulanmadan üretim imzasını değiştirmeyin. İmza sırrı eksikse üretim APK iş akışı güvenli biçimde başarısız olur; imzasız PR APK'sı üretim APK'sı yerine kullanılmamalıdır.

## Git geçmişi temizliği

Kaynak ağacından silme, daha önce commit edilmiş JKS veya eski demo erişim bilgilerinin Git geçmişindeki kopyalarını silmez. Bu dalda geçmiş yeniden yazılmamıştır. Geçmiş temizliği için bütün ekip/CI klonlarının durumu koordine edilmeli, yeni anahtarlar oluşturulmalı ve kontrollü force-push planlanmalıdır. Bu işlem tamamlanana kadar geçmişteki sırlar ifşa olmuş kabul edilir.

## Test ve dağıtım sınırları

- PR doğrulama derlemesi imzasız APK üretir; gerçek imza doğrulaması değildir.
- GitHub Actions Secret değerleri, Cloudflare Dashboard Worker Secret'ları, canlı D1 verisi ve Natro ortam değişkenleri bu incelemede okunmamıştır.
- CI testlerinin geçmesi gerçek telefon, GPS, SMS/e-posta sağlayıcısı, Sipay/iyzico hesabı veya canlı ödeme işleminin çalıştığını kanıtlamaz.
- Canlı D1 veritabanı, gerçek kullanıcı kayıtları ve canlı ödeme hesapları bu dalda değiştirilmemiştir.
- Bu dalın CI sonuçları başarılı olmadan ve gerekli Secret'lar doğrulanmadan `main` dalına birleştirme veya canlı dağıtım yapılmamalıdır.

## Önerilen yayın sırası

1. Bu dalın tüm GitHub Actions testlerini ve iki Android imzasız doğrulama derlemesini kontrol edin.
2. Gerekli GitHub Actions Secret'larını GitHub arayüzünde tanımlayın.
3. APK imza/Play App Signing durumunu netleştirin ve anahtar geçişini buna göre planlayın.
4. Cloudflare dağıtımını yalnızca testler başarılı olduktan sonra yapın.
5. Gerçek cihazlarda yolcu girişi, sürücü girişi, çağrı oluşturma, sürücüye düşme, kabul, GPS, yolculuğu bitirme, ödeme ve hesap silme senaryolarını test edin.


## iyzico canlıya geçiş notu

- iyzico isteğinde sahte GSM numarası kullanılmaz. Yolcunun profilinde geçerli cep telefonu yoksa iyzico kart ödemesi başlatılmaz; kullanıcıdan profilini tamamlaması istenir.
- iyzico `buyer.identityNumber` alanı Türkiye'de gerçek TCKN gerektirir. Gizlilik politikası 10 Aralık 2026'da TCKN toplanmasını kapsayacak şekilde güncellendi (TR/EN/AR) ve aynı gün kod eklendi. Geçerli TCKN yoksa canlı iyzico isteği `need_identity` koduyla reddedilir; örnek TCKN yalnızca otomatik test kancasında kullanılır.
- Gerçek IP adresi bulunamadığında örnek IP gönderilmez; opsiyonel IP alanı boş bırakılır.

## T.C. kimlik numarası (TCKN): metin ve kod durumu

- **10 Aralık 2026:** `gizlilik.html` (Türkçe, İngilizce, Arapça) TCKN toplanmasını kapsayacak şekilde güncellendi.
- Metin şu davranışı anlatır: numara yalnızca iyzico ile kart ödemesinde istenir; nakit ve Hero Cüzdan ödemelerinde istenmez; yolcu isterse sonraki ödemeler için şifreli saklanır; sürücüyle paylaşılmaz; uygulamada maskeli gösterilir; hesap silinince silinir.
- **Kod 10 Aralık 2026'da eklendi:** `passengers` tablosunda `identity_enc`, `identity_iv`, `identity_mask`, `identity_saved_at`; profil ucunda kaydetme, değiştirme ve kaldırma; `withIdentity()` ile `iyzBuyer()` bağlantısı; `erasePassenger()` temizliği. Test: `tests/identity.mjs`.
- **Dağıtım:** `IDENTITY_ENCRYPTION_KEY` GitHub Actions Secret olarak zorunludur; 32 baytlık Base64 anahtarı güvenli bir parola kasasında saklanmalı ve aynı değer Worker secret'ına aktarılmalıdır. İş akışı anahtar yoksa dağıtımı durdurur; otomatik anahtar üretmez veya var olan anahtarı sessizce değiştirmez. Natro kurulumu kullanılırsa aynı sabit değer ortam değişkeni olarak tanımlanmalıdır. Anahtar yoksa TCKN kaydetme `503` ile güvenli biçimde kapalı kalır.
- Kod eklenirken uyulacak kurallar:
  - TCKN yalnızca kart ödemesi seçildiğinde istenir; nakit ve cüzdan akışında istenmez.
  - Ayrı bir Worker secret'ı (`IDENTITY_ENCRYPTION_KEY`) ile AES-GCM şifrelenir; selfie anahtarı kullanılmaz.
  - `publicPassenger()` ve tüm istemci yanıtlarında tam numara dönmez; yalnızca maskeli değer döner.
  - Numara günlüklere, hata mesajlarına ve URL'lere yazılmaz.
  - Yönetim panelinde de yalnızca maskeli değer gösterilir; yönetici API'si tam numarayı açmaz. Tam numara sunucuda yalnızca iyzico isteği hazırlanırken çözülür.
  - `erasePassenger()` hesap silmede TCKN alanlarını temizler; yasal saklama gereken kayıtlar numara olmadan tutulur.
  - Biçim kontrolü (`validTckn`) kimlik doğrulaması değildir; gerçek doğrulama için iyzico fraud kontrolleri veya NVI hizmeti ayrıca değerlendirilir.
- **Hukuki kontrol:** Aydınlatma metni, hukuki dayanak (m.5/2-c sözleşmenin ifası, m.5/2-ç hukuki yükümlülük), saklama süresi ve silme akışı yayına girmeden önce hukukçu tarafından onaylanmalıdır. Açık rıza ana dayanak yapılmamalıdır.
