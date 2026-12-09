# HeroTaksi — sürücü başvurusu ve doğrulanmış yolcu kampanyası

Bu belge, 9 Aralık 2026 tarihinde ürün sahibiyle netleştirilen kapsamı kaydeder. Bu belge tek başına özelliğin uygulandığı veya canlıya alındığı anlamına gelmez.

## 1. Sürücü başvurusu

### Zorunlu
- Sürücü profil fotoğrafı.
- Ehliyet.
- Taksi şoför kartı: kart görseli/PDF yükleme **veya** kart numarası girme seçeneklerinden biri.
- Araçla başvuran sürücü için araç ruhsatı.
- Araçla başvuran sürücü için İBB Taksi Çalışma Ruhsatı; karekodun belge üzerinde okunaklı olması gerekir. Dosyanın yüklenmesi QR doğrulaması yapıldığı anlamına gelmez.

### İsteğe bağlı
- Adli sicil belgesi.
- SRC.
- Psikoteknik.
- Trafik sigortası (mevcut başvuru deneyimindeki isteğe bağlı statü korunur).

Her isteğe bağlı belge alanında açıkça “İsteğe bağlı — yüklemeden devam edebilirsin” ifadesi ve “Şimdilik atla” davranışı bulunmalıdır. Boş bırakılan isteğe bağlı belge başvuruyu engellememeli; yönetici ekranında “İsteğe bağlı — yüklenmedi” olarak görünmelidir.

Araç durumu “Şu an aracım yok” ise araç ruhsatı ve İBB Taksi Çalışma Ruhsatı yükleme zorunluluğu uygulanmamalıdır. Araç durumu “Kendi taksim var” veya “Plaka sahibine çalışıyorum” ise iki belge ayrı ayrı istenmelidir. Bu iş kuralı, yasal gereklilik iddiası olarak sunulmamalı; işletme/yetkili kurum kontrolüyle teyit edilmelidir.

Başvuru ekranı belge adımlarını sıralı ve anlaşılır biçimde yönlendirmeli; dosya türleri JPEG/JPG, PNG, WEBP ve PDF olarak mevcut sunucu boyut sınırlarına uygun sunulmalıdır. Profil fotoğrafı ayrı bir görsel alanı olarak kalmalıdır.

Sunucu tarafı doğrulama zorunlulukları ekranla aynı olmalıdır. Şoför kartı alternatifi sunucuda da kontrol edilmeli; yalnızca istemci tarafı kontrol yeterli sayılmamalıdır. Yönetici başvuru ayrıntısında kart numarası ve her belgenin ayrı durumunu görebilmelidir.

## 2. Doğrulanmış yolcu kampanyası

### Ürün sahibi tarafından seçilen kampanya taslağı
- İndirim oranı: **%15**.
- Yolculuk başına azami indirim: **30 TL**.
- Yolcu başına kullanım: **5 tamamlanmış uygun yolculuk**.
- Toplam kampanya bütçesi: **100.000 TL**.
- İndirim formülü: `min(uygun yolculuk ücretinin %15'i, 30 TL)`.
- İptal edilen yolculuk kullanım hakkı tüketmemelidir.
- Bütçe, eşzamanlı ödemelerde atomik/işlemsel olarak korunmalı; 100.000 TL aşılmamalıdır.
- İndirim sürücü kazancından habersiz kesilmemeli; kampanya maliyetini Hero Taksi/önceden tanımlı kampanya bütçesi karşılamalıdır.
- Kullanım ve bütçe hareketleri denetlenebilir işlem kayıtlarına yazılmalıdır.

### Doğrulama ve güvenlik şartı
- Telefon SMS doğrulaması, telefon numarasının kontrolüdür; tek başına kimlik doğrulaması değildir.
- Canlılık kontrolü (başını sağa/sola çevirme) canlı bir kişinin kamera karşısında olduğunu değerlendirebilir; tek başına kişinin kimliğini kanıtlamaz.
- Kimlik fotoğrafı ile yüz eşleştirme ayrı ve daha hassas bir biyometrik işlemdir.
- Herhangi bir biyometrik sağlayıcı, sözleşme, veri akışı, saklama/silme süresi, aydınlatma ve KVKK hukuki değerlendirmesi netleşmeden biyometrik doğrulama üretimde etkinleştirilmemelidir.
- `verified_passenger` benzeri bir işaret yalnızca güvenilir sağlayıcıdan sunucu tarafında doğrulanmış başarılı sonuçla verilebilir; istemci isteği, checkbox veya fotoğraf yüklemesi bu statüyü veremez.
- Kampanya; doğrulama durumu, uygun ödeme türleri, ilk yolculuk indirimi ve mevcut cüzdan/perk kampanyalarıyla çakışma kuralları test edilmeden etkinleştirilmemelidir.

## 3. Test ve yayın kapıları

- Sürücü başvurusu: her zorunlu belgenin eksik olduğu senaryolar; üç isteğe bağlı belgenin tamamı boş; şoför kartı yalnız numarayla; şoför kartı yalnız dosyayla; ikisi de yok; araçsız başvuru; araçlı başvuruda ruhsat veya İBB belgesi eksik; yanlış MIME/boyut; başvuru tekrar gönderimi.
- Yönetici paneli: yüklenen/yüklenmeyen isteğe bağlı belgeler, kart numarası, İBB belgesi ve başvuru onayı görünürlüğü.
- Yolcu kampanyası: %15 hesaplama, 30 TL üst sınır, 5 hak, iptal/iade, eşzamanlı istek, 100.000 TL bütçe sınırı, mükerrer kullanım ve mevcut kampanyalarla çakışma.
- Otomatik testler geçmeden, gerçek cihaz/sağlayıcı testleri yapılmadan veya gerekli gizli dağıtım değişkenleri eksikken üretim yayını yapılmış sayılmaz.
- Demo veritabanı, demo hesapları, canlı ödeme ayarları, `SITE_MODE` ve mevcut Android imza anahtarları bu çalışma sırasında değiştirilmemelidir.

## 4. Mevcut teknik engel

9 Aralık 2026 tarihli son bilinen Cloudflare dağıtım denemesi, `GATE_HASH` Actions Secret eksikliği ve iki Worker'da mevcut sır bulunamaması nedeniyle ilk kontrol adımında durmuştu. Bu sır güvenli biçimde evdeki bilgisayardan ayarlanmadan Cloudflare yayını tamamlanamaz. Parola veya hash sohbet mesajına yazılmamalıdır.
