# Hero Taksi – İBB/TUHİM Sürücü ve Araç Uygunluk Mimarisi

**Durum:** Tasarım / uygulama öncesi  
**Hedef depo dalı:** `feature/ibb-tuhim-driver-compliance`  
**Ana dal:** `main` (bu çalışma kapsamında değiştirilmez)  
**Çalışma zamanı:** Mevcut Hero Taksi Cloudflare Worker + D1 mimarisi. Natro barındırma kapsamı bu entegrasyonun parçası değildir.

## 1. Amaç ve kapsam

Hero Taksi'de bir sürücünün yalnızca kayıtlı olması yeterli kabul edilmemelidir. Sürücünün kişisel mesleki belgesi, seçili araç ve ilgili aracın çalışma izni bakımından çalışmaya uygunluğu ayrı ayrı değerlendirilmelidir. İBB/TUHİM için resmî ve yazılı erişim/entegrasyon izni sağlanırsa durum otomatik sorgulanır. Böyle bir erişim sağlanana kadar yalnızca yönetici tarafından doğrulanan belge ve kayıtlarla kontrollü manuel süreç çalışır.

Bu belge bir entegrasyon tasarımıdır; İBB/TUHİM API erişiminin mevcut veya onaylanmış olduğu anlamına gelmez. Kamuya açık, üçüncü taraf kullanımına açık bir API sözleşmesi doğrulanmış değildir. Portal kazıma (scraping), özel/tersine mühendislikle bulunmuş uç noktalar, kullanıcı oturumu taklidi veya yetkisiz otomasyon kesinlikle kullanılmaz.

## 2. Temel alan modeli

Birbirinden bağımsız üç uygunluk boyutu tutulur:

1. **Sürücü uygunluğu:** Kimlik eşleşmesi, sürücü belgesi ve Toplu Taşıma Aracı Kullanım Belgesi / şoför kartı bilgisi.
2. **Araç uygunluğu:** Plaka, araç kaydı ve Taksi Geçici Çalışma Ruhsatnamesi / ilgili çalışma izni.
3. **Sürücü–araç çalışma ilişkisi:** İlgili sürücünün ilgili araçta çalışmasına izin verilip verilmediği.

Bir sürücünün birden fazla araçla ilişkilendirilmesi gerekiyorsa her ilişki ayrı kayıt olmalıdır. Sürücü belgesi aktif diye araç ruhsatı otomatik aktif sayılmaz; plaka/araç izni geçerli diye sürücünün kişisel belgesi geçerli sayılmaz.

## 3. Önerilen bileşen mimarisi

Mevcut tek Worker uygulamasına uyumlu, modüler servis sınırları:

- **Compliance API:** Yönetici ve sürücü uygulamalarının kullandığı kimlik doğrulamalı Worker route'ları.
- **Compliance Service:** Durum makinesi, karar kuralları ve sürücü/araç/ilişki değerlendirmesi.
- **Provider Adapter:** TUHİM/İBB entegrasyonunu soyutlayan arayüz. Resmî API sözleşmesi ve erişim bilgileri gelmeden gerçek sağlayıcı çağrısı yapmaz.
- **Manual Review Service:** Belge inceleme, yönetici kararı, gerekçe ve denetim izi.
- **Scheduler / Reconciliation:** İzin verilen sorgu sıklığında tekrar kontrol ve bekleyen kayıtların uzlaştırılması. Cloudflare Cron Trigger mevcut projede uygunsa kullanılır; değilse mevcut zamanlama yaklaşımı incelenmeden yeni altyapı eklenmez.
- **Driver Availability Gate:** Sürücünün çevrim içi olma ve yeni yolculuk kabul etme işlemlerinde sunucu tarafında zorunlu uygunluk kapısı.
- **Notification Service:** Mevcut bildirim altyapısı üzerinden Türkçe, İngilizce ve Arapça açıklamalar.
- **Admin UI:** Yönetim panelinde uygunluk merkezi, belge inceleme, sağlayıcı bağlantı durumu ve denetim geçmişi.

Örnek akış:

`Driver App / Admin UI → Worker Compliance API → Compliance Service → (Provider Adapter veya Manual Review) → D1`

Çevrim içi olma ve yolculuk kabul akışı ayrıca her zaman sunucu tarafındaki `Driver Availability Gate` üzerinden geçer. İstemci tarafındaki buton gizlemek tek başına güvenlik kontrolü değildir.

## 4. Durum makinesi

Her uygunluk nesnesi için en az şu durumlar tanımlanır:

- `not_submitted`: Bilgi/belge henüz sunulmadı.
- `pending_review`: Yönetici veya resmî sağlayıcı kontrolü bekleniyor.
- `verified`: Kaynak ve kontrol zamanı kayıtlı, olumlu doğrulama.
- `rejected`: İnceleme sonucunda kabul edilmedi; gerekçe zorunlu.
- `suspended`: Yetkili kaynak tarafından askıya alınmış veya yönetici tarafından gerekçeli olarak durdurulmuş.
- `expired`: Belge/izin süresi dolmuş.
- `revoked`: Yetkili kaynak iptal edildiğini kesin olarak bildirmiş.
- `unknown`: Sağlayıcı yanıtı alınamadı, veri çelişkili veya sonuç kesin değil.

`unknown` asla `revoked` veya `rejected` olarak yorumlanmaz. Sağlayıcı hatası, zaman aşımı, kota aşımı ve geçersiz kimlik bilgisi ayrı teknik hata kodlarıyla kaydedilir.

**Çalışma kararı:** Yeni çevrim içi olma ve yeni yolculuk kabulü için gerekli sürücü, araç ve sürücü–araç ilişkisinin tamamı geçerli olmalıdır. Kesin `revoked`, `suspended`, `expired` veya `rejected` durumunda yeni iş kabulü engellenir. `unknown` durumunda güncel doğrulama yoksa yeni sürücü oturumu/çevrim içi olma engellenir; önceden doğrulanmış kayıt için varsa sınırlı tolerans süresi yalnızca hukuk/operasyon onayıyla yapılandırılır. Tolerans süresi sonsuz veya varsayılan açık olamaz.

Uygunluk kaybı sürücüye bildirilir. Devam eden yolculuk otomatik olarak kesilmez; yolcu güvenliği ve hizmetin güvenli tamamlanması için ayrı bir yolculuk politikası uygulanır. Bu sırada sürücüye yeni yolculuk atanmaz.

## 5. D1 veri modeli – öneri

Mevcut şema, isimlendirme ve migration düzeni incelenmeden doğrudan migration yazılmamalıdır. Aşağıdaki tablolar mevcut şemaya uyarlanacak taslaklardır:

### `driver_compliance_profiles`
- `id`, `driver_id` (mevcut sürücü tablosuna FK)
- `identity_match_status`
- `professional_card_number_encrypted` (yalnızca gerçekten gerekiyorsa; mümkünse sağlayıcı referansı / maskeli son haneler)
- `professional_card_status`
- `checked_at`, `valid_until`, `source`
- `created_at`, `updated_at`

### `vehicle_compliance_records`
- `id`, `vehicle_id` veya mevcut araç kaydına FK
- `plate_normalized`
- `work_permit_reference` (hassas ise şifreli veya maskeli)
- `permit_status`, `checked_at`, `valid_until`, `source`
- `created_at`, `updated_at`

### `driver_vehicle_assignments`
- `id`, `driver_id`, `vehicle_id`
- `authorization_status`, `valid_from`, `valid_until`
- `source`, `checked_at`, `created_at`, `updated_at`

### `compliance_checks`
- `id`, `subject_type`, `subject_id`, `provider`
- `result_status`, `reason_code`, `checked_at`, `next_check_at`
- `correlation_id`, `provider_reference` (hassas veri içermemeli)
- Ham kimlik/belge verisi veya sağlayıcıdan gelen gereksiz kişisel veri burada tutulmaz.

### `compliance_reviews`
- `id`, `subject_type`, `subject_id`, `reviewer_admin_id`
- `decision`, `reason_code`, `reason_note`, `created_at`
- İnceleme kararı sonradan sessizce değiştirilmez; düzeltme yeni denetim kaydı oluşturur.

### `compliance_audit_events`
- `id`, `actor_type`, `actor_id`, `action`, `subject_type`, `subject_id`
- `old_status`, `new_status`, `reason_code`, `created_at`, `correlation_id`
- Şifre, token, tam kimlik numarası, belge görseli veya API anahtarı loglanmaz.

Tabloların tamamında uygun indeksler, foreign key/ilişki bütünlüğü ve D1 migration geri dönüş planı bulunmalıdır. Mevcut sürücü ve araç verileri kopyalanıp ikinci bir gerçeklik kaynağı yaratılmamalıdır.

## 6. API uçları – taslak sözleşme

Mevcut route biçimi ve kimlik doğrulamasıyla uyumlu hale getirilecek örnek uçlar:

- `GET /api/admin/compliance/overview`
- `GET /api/admin/compliance/drivers?status=pending_review`
- `GET /api/admin/compliance/drivers/:id`
- `POST /api/admin/compliance/reviews` — yönetici kararı + gerekçe
- `POST /api/admin/compliance/checks/:id/retry` — yetkili tekrar sorgusu
- `GET /api/driver/compliance` — sürücünün kendi durumunu görmesi
- `POST /api/driver/compliance/documents` — gerekiyorsa güvenli belge gönderimi
- İç servis: `evaluateDriverEligibility(driverId, vehicleId)`

Bunlar mevcut API ile çakışma kontrolü yapılmadan aynen eklenmeyecek; mevcut endpoint adları ve yanıt formatı korunacak.

## 7. Yetkilendirme ve gizlilik

- Sürücü yalnızca kendi uygunluk kaydını görebilir; başka sürücülerin bilgisine erişemez.
- Belge inceleme ve durum değiştirme yalnızca uygun RBAC iznine sahip yöneticiye açıktır.
- Sağlayıcı anahtarları yalnızca Cloudflare Worker Secrets / güvenli secret store içinde tutulur; kaynak koda, D1 düz metin alanına, istemci APK'sına veya loglara yazılmaz.
- Gerçek API erişimi geldiğinde anahtar rotasyonu, en az ayrıcalık, TLS, zaman aşımı, hız sınırı, tekrar deneme ve devre kesici uygulanır.
- Belge görselleri gerekiyorsa herkese açık statik klasöre konmaz; özel erişim, kısa ömürlü imzalı bağlantı, dosya türü/boyut kontrolü ve saklama-imha politikası uygulanır.
- KVKK bakımından amaçla sınırlılık, veri minimizasyonu, aydınlatma, hukuki dayanak, saklama süresi ve veri sahibi başvuruları hukuk/uyum sorumlusu tarafından onaylanır.
- Tam T.C. kimlik numarası veya kart numarası loglarda ve yönetim listelerinde gösterilmez; maskeleme uygulanır.

## 8. Sağlayıcı entegrasyon sözleşmesi

`ComplianceProvider` arayüzü en az şu işlemleri soyutlar:

- `checkDriverCredential(input)`
- `checkVehiclePermit(input)`
- `checkDriverVehicleAuthorization(input)`
- `healthCheck()`

Sağlayıcı sonucu normalize edilir: `valid`, `invalid`, `suspended`, `expired`, `not_found`, `unknown`. Kaynak yanıtı ve hata kodu güvenli biçimde eşlenir. Gerçek adapter ancak İBB/TUHİM tarafından yazılı olarak sağlanan API dokümanı, test ortamı, erişim izni, kullanım şartları ve sorgu limitleri doğrulandıktan sonra etkinleştirilir. Bu bilgiler yoksa `ManualReviewProvider` kullanılır ve otomatik entegrasyonun aktif olduğu iddia edilmez.

## 9. Sürücü deneyimi

Sürücü panelinde:
- Genel uygunluk: `Kontrol bekliyor / Uygun / İşlem gerekli`
- Hangi unsurun sorunlu olduğu: şoför kartı, araç ruhsatı veya sürücü–araç eşleşmesi
- Son kontrol zamanı ve tekrar işlem yönergesi
- Belge yenileme / yöneticiye başvuru akışı

Türkçe, İngilizce ve Arapça çeviri anahtarları tek kaynaktan yönetilir. Sürücüye teknik stack trace, sağlayıcı anahtarı veya başka kişilerin bilgisi gösterilmez.

## 10. Yönetici deneyimi

Yönetim panelinde:
- Durumlara göre sürücü/araç sayıları
- Bekleyen incelemeler ve inceleme kuyruğu
- Maskeli belge/ruhsat referansları
- Kaynak, son sorgu, geçerlilik tarihi ve sonuç gerekçesi
- Manuel onay/ret/askıya alma; her kararda zorunlu gerekçe
- Sağlayıcı bağlantı sağlığı ve son hata
- Denetim geçmişi ve dışa aktarımda kişisel veri minimizasyonu

## 11. İş kuralları ve yarış koşulları

Uygunluk kontrolü sadece çevrim içi düğmesine basıldığında değil, sunucuda:
1. sürücü çevrim içi yapılırken,
2. sürücüye çağrı atanırken,
3. sürücü çağrıyı kabul ederken,
4. rezervasyon/önceden üstlenme akışında,
5. sürücü–araç ilişkisi değişirken
yeniden değerlendirilmelidir.

Durum değişikliği ile yolculuk ataması arasında yarış koşulu oluşmaması için D1 üzerinde atomik/koşullu güncelleme veya eşdeğer transaction-safe yaklaşım kullanılmalıdır. İstemci tarafından gönderilen `isEligible=true` gibi değerlere güvenilmez.

## 12. Test ve kabul kriterleri

Otomatik testler en az şu senaryoları kapsamalı:

- Her üç uygunluk boyutu olumluysa sürücü çevrim içi olabilir.
- Şoför kartı iptal/askıda/süresi dolmuşsa çevrim içi olamaz ve yeni çağrı alamaz.
- Araç ruhsatı geçersizse sürücü başka geçerli olmayan araçla çalışamaz.
- Sürücü–araç eşleşmesi yoksa çağrı atanamaz/kabul edilemez.
- Sağlayıcı timeout/5xx/kota hatası `unknown` üretir; kesin iptal üretmez.
- Güncel doğrulama bulunmadığında yapılandırılmış politika uygulanır.
- Uygunluk kaybı yeni çağrıyı durdurur; devam eden yolculuk güvenli tamamlama politikasını izler.
- Sürücü başka sürücünün kaydını okuyamaz; yetkisiz yönetici durum değiştiremez.
- Tekrar gelen webhook/yanıt idempotent işlenir.
- Çoklu dil mesajları ve mobil/web ekranları çalışır.
- Mevcut kayıt, giriş, konum, çağrı, rezervasyon, ödeme ve yönetim testleri regresyona uğramaz.
- Migration mevcut veriyi kaybetmez; yedek ve geri dönüş adımı belgelenir.

## 13. Aşamalandırma

**Aşama 0 – Keşif:** Mevcut Worker, D1 şeması, sürücü/araç tabloları, online/call/accept/reservation route'ları, RBAC, i18n ve test yapısını incele. Kod yazmadan etki analizi çıkar.

**Aşama 1 – Güvenli temel:** Migration, durum makinesi, yönetici manuel inceleme, sürücü durum ekranı ve sunucu tarafı uygunluk kapısı.

**Aşama 2 – Sağlayıcı adaptörü:** Mock/test adapter ve hata senaryoları. Resmî API bilgisi yoksa canlı TUHİM çağrısı yapma.

**Aşama 3 – Resmî entegrasyon:** İBB/TUHİM yazılı erişim ve API sözleşmesi temin edilince gerçek adapter, secret ayarları, sandbox doğrulaması ve sınırlı pilot.

**Aşama 4 – Yayına hazırlık:** Regresyon, güvenlik, erişim kontrolü, gözlemlenebilirlik, operasyon prosedürü ve geri alma planı.

## 14. Yayın ve Cloudflare sınırları

- Geliştirme yalnızca `feature/ibb-tuhim-driver-compliance` dalında yapılır.
- `main` dalına otomatik merge veya production deploy yapılmaz.
- Cloudflare Worker/D1 mevcut proje yapılandırması üzerinden yönetilir; Natro dosya barındırma bu işin kapsamı değildir.
- Yeni production secret değerleri kod içine yazılmaz. İsimleri ve tanımlama adımları belgelenir; gerçek değerler yetkili hesap sahibi tarafından Cloudflare Secrets'a girilir.
- D1 migration önce staging/test veritabanında denenir; canlı migration ayrıca onaylanır.
- Deploy ancak PR incelemesi, testlerin geçmesi ve açık yayın onayı sonrasında yapılır.

## 15. İBB/TUHİM kurumsal erişim için hazırlanacak not

İBB Ulaşım Dairesi / TUHİM'e Hero Taksi'nin lisanslı taksi çağırma platformu olduğu belirtilerek şu konularda resmî başvuru yapılır:

1. Sürücü Toplu Taşıma Aracı Kullanım Belgesi ve araç Taksi Geçici Çalışma Ruhsatnamesi uygunluğunun üçüncü taraf platform tarafından sorgulanmasına izin verilip verilmediği.
2. Varsa API/servis dokümanı, test ortamı, kimlik doğrulama ve yetkilendirme yöntemi.
3. Hangi veri alanlarının sorgulanabileceği ve hangi hukuki/kurumsal protokolün gerektiği.
4. Sorgu sıklığı, kullanım limiti, veri saklama ve denetim şartları.
5. Durum değişikliklerinin webhook ile bildirilip bildirilmediği; yoksa izin verilen polling sıklığı.
6. Başvuru ve teknik destek için resmî muhatap.

**Kesin kural:** Resmî erişim onayı olmadan TUHİM portalına otomatik giriş, scraping veya özel uç nokta kullanımı yapılmaz.
