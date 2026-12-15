# Hero Taksi — Kuyruk Çağrı Modülü

## Durum
Bu belge, `feature/queued-rides-module` geliştirme dalındaki modülün teknik sözleşmesi ve kabul testlerini tanımlar. Bu belge tek başına özelliğin canlıda çalıştığı anlamına gelmez. Canlıya açılmadan önce sunucu, yolcu arayüzü, sürücü arayüzü ve gerçek cihaz testleri tamamlanmalıdır.

## Ürün davranışı
- Sürücünün aynı anda yalnızca bir aktif yolculuğu ve en fazla bir bekleyen kuyruk yolculuğu olabilir.
- Kuyruk çağrısı, mevcut yolculuk sona yaklaşınca sürücüye gösterilir. Başlangıç eşiği sabit yüzdeye bağlanmaz; kalan tahmini süre, konum, rota ve yeni çağrının sürücüye getireceği bekleme birlikte değerlendirilir. Yönetici ayarıyla eşik değiştirilebilir.
- Sürücü kuyruk çağrısını kabul ettiğinde mevcut yolculuğun durumu, navigasyonu, taksimetre akışı ve ödeme adımları değişmez.
- İkinci yolcuya açıkça “Sürücünüz başka bir yolculuğu tamamlıyor; ardından size gelecek” bilgisi verilir. ETA, ilk yolculuğun kalan süresi + ikinci alış noktasına tahmini sürüş süresidir.
- İlk yolculuk yalnızca mevcut sürücünün normal `done` akışıyla, pozitif ve doğrulanmış taksimetre tutarı girilerek tamamlanır. Kuyruk yolculuğu bundan önce aktif hale getirilemez.
- İlk yolculuk `done` olduktan sonra sürücüye kuyruk yolculuğu için alış noktasına yönlendirme açılır. Yolcu durumu ve ETA güncellenir.
- Sürücü çevrimdışı olursa, vardiyası biterse, araç değişirse, ilk yolculuk iptal/başarısız olursa veya ETA güvenli sınırı aşarsa kuyruk işi iptal edilir ya da yeniden eşleştirme akışına alınır; yolcuya sessizce bekletilmez.
- İkinci çağrı reddedilirse mevcut yolculuğa hiçbir etkisi olmaz.
- Sürücü hareket halindeyken dikkat dağıtıcı etkileşim zorunlu tutulmaz. Bildirimler güvenli, düşük dikkat gerektiren biçimde tasarlanır.

## Mevcut kodla uyum
- `server/worker.js` içindeki `driverActiveRide()` sürücünün aktif yolculuğunu tekil olarak buluyor.
- `/api/driver/feed`, aktif yolculuk varsa açık çağrıları göstermiyor.
- `/api/ride/accept`, aktif yolculuk varsa yeni çağrıyı `409` ile reddediyor.
- Yolcu web uygulaması `index.html`, sürücü web uygulaması `sofor.html` içindedir. Android/iOS kabukları bu web ekranlarını kullandığından ortak web davranışı mobil platformlarda da paylaşılır.
- Yolcuya ait yolculuk sorgusu `GET /api/ride?id=...` kimlik doğrulamasıyla korunur; kuyruk bilgisi de aynı sahiplik sınırına uymalıdır.

## Önerilen veri modeli
Ayrı `ride_queue` tablosu:
- `id` (primary key), `driver_id`, `ride_id`, `current_ride_id`
- `status`: `offered | accepted | approaching | activated | cancelled | expired`
- `created`, `updated`, `eta_seconds`, `eta_updated`, `cancel_reason`
- `UNIQUE(driver_id, status)` tek başına uygun değildir; aktif durumlar için atomik kontrol/transaction veya tekil aktif-slot tasarımı gerekir.
- Aynı çağrının iki sürücü tarafından kabul edilmesini önlemek için kabul işlemi koşullu UPDATE/transaction ile yapılmalıdır.
- Yolcuya ait kuyruk kaydı, ride_id ve passenger_id sahiplik kontrolleriyle sunulmalıdır.

## Sunucu API sözleşmesi
1. Sürücü kuyruk çağrısı listesi: yalnızca aktif yolculuğu olan, vardiyası açık ve aracı uygun sürücüye tek kayıt gösterir.
2. Kuyruk kabul: sürücü kimliği, aktif yolculuk kimliği, hedef çağrının hâlâ müsait olması, araç sınıfı ve tek-slot koşulu sunucuda tekrar doğrulanır.
3. Kuyruk durumu: yalnızca çağrının sahibi yolcu veya atanmış sürücü görebilir.
4. ETA yenileme: sürücü konumu ve rota tahminiyle güncellenir; istemcinin gönderdiği süre güvenilir kabul edilmez.
5. İlk yolculuğu tamamlama: mevcut `/api/ride/status` `done` akışı ve taksimetre kontrolü korunur. Tamamlanma sonrasında kuyruk kaydı atomik biçimde `activated` olur.
6. İptal/timeout: aktif sürücü, yolcu, vardiya ve çağrı yaşam döngüsü olaylarında açık kuyruk kaydı temizlenir veya kontrollü yeniden eşleştirme yapılır.

API isimleri uygulama başlamadan önce mevcut endpoint adları ve test düzeniyle uyumlu biçimde kesinleştirilecektir.

## Arayüz gereksinimleri
### Sürücü
- Mevcut yolculuk ekranını kapatmadan ayrı, görsel olarak ikincil “Sıradaki yolculuk” kartı.
- Alış adresi, tahmini bekleme/mesafe, araç sınıfı ve kabul/ret.
- Mevcut yolculuk ekranı ve taksimetre tutarı girişinin önceliği değişmez.
- İlk yolculuk kapatıldıktan sonra sıradaki yolculuk otomatik aktif ekrana alınır.

### Yolcu
- Sürücü eşleştiğinde kuyruk durumunu açıkça belirt.
- “Sürücünüz şu anda başka bir yolcuyu indiriyor. Ardından doğrudan size gelecek.”
- ETA tek bir değer gibi kesin sunulmaz; tahmini aralık ve son güncelleme zamanı gösterilir.
- Gecikme, iptal veya yeniden eşleştirme durumları bildirilir.
- Sürücünün mevcut yolcusuna ait kişisel bilgi, ad, telefon veya yolculuk ayrıntısı paylaşılmaz. Yalnızca gerekli tahmini varış bilgisi gösterilir.

### Tanıtım sitesi
- Mevcut tasarım dili ve responsive düzen korunur.
- Özellik, sürücünün boş beklemesini azaltan ve yolcuyu tahmini varış konusunda bilgilendiren bir özellik olarak anlatılır.
- İşlev canlıya alınmadan “kullanıma açıldı” veya “kesin ETA” iddiası kullanılmaz.

## Kabul ve regresyon testleri
- Aktif yolculuk yokken mevcut çağrı kabulü eskisi gibi çalışır.
- Aktif yolculuk varken sıradan yeni çağrı kabulü engellenir; yalnız kuyruk endpoint'i tek bir çağrıya izin verir.
- Aynı sürücünün ikinci kuyruk çağrısı reddedilir.
- Aynı kuyruk çağrısı iki sürücü tarafından eşzamanlı kabul edilemez.
- Kuyruk kabulü mevcut yolculuğun status, taksimetre, navigasyon, ödeme ve mesajlaşmasını değiştirmez.
- İlk yolculuk pozitif taksimetre tutarı olmadan tamamlanamaz; tamamlanmadan kuyruk aktive edilemez.
- İlk yolculuk tamamlanınca kuyruk işi bir kez ve yalnızca bir kez aktive olur.
- Uygulama kapanıp açıldığında sürücü ve yolcu doğru kuyruk durumunu geri alır.
- İlk yolculuk iptal, sürücü vardiyası kapanması, sürücü çevrimdışı olması, yolcu iptali, zaman aşımı ve ağ kesintisi senaryoları test edilir.
- Yolcu A, yolcu B'nin sürücüsünün önceki yolcusuna ait kişisel veya konum geçmişi ayrıntılarını göremez.
- Android yolcu/sürücü, iOS yolcu/sürücü ve web yolcu/sürücü gerçek cihaz testleri yapılır.
- Mevcut ödeme, taksimetre, iptal/no-show, çağrı, vardiya, bildirim ve konum testleri regresyon olarak tekrar çalıştırılır.

## Yayın kapısı
Bu modül; backend ve istemci kodu tamamlanmadan, testler geçmeden, gerçek Android/iOS cihazlarında bildirim/konum/ETA akışı doğrulanmadan ve Cloudflare D1 migration planı onaylanmadan `main` dalına birleştirilmemeli ve canlıya alınmamalıdır.


## Kod incelemesinde doğrulanan kritik noktalar (15 Aralık 2026)

İlk kaynak incelemesinde aşağıdaki gerçek uygulama davranışları doğrulandı; geliştirme bu davranışları korumalıdır:

- Şema server/worker.js içindeki ensureFull() tarafından oluşturulup genişletiliyor; repoda ayrı bir migrations/ klasörü görünmüyor. Bu nedenle yeni tablo/indeks eklemesi mevcut şema başlatma düzeniyle uyumlu ve tekrar çalıştırılabilir olmalıdır.
- driverActiveRide() yalnız accepted, arriving, arrived, riding durumlarını aktif sayıyor ve 3 saatten eski aktif kayıtları cancelled yapıyor. Kuyruk yolculuğunu bu sorguya erken dahil etmek, sürücünün iki yolculuğunun da aktif sayılmasına ve yanlış kapatma/çakışmaya yol açabilir.
- /api/driver/feed aktif yolculukta rides: [] döndürüyor. Kuyruk çağrısı normal açık çağrı listesine karıştırılmamalı; ayrı, dar kapsamlı bir queued alanı olmalı.
- /api/ride/accept önce aktif yolculuk kontrolü yapıyor, sonra status='searching' koşullu UPDATE ile çağrıyı alıyor. Normal kabul davranışı değiştirilmemeli; kuyruk kabulü kendi atomik koşullu işlemi olmalı.
- /api/ride/status içindeki done akışı sürücünün taksimetre tutarını, ölçülen alt/üst sınırları, HGS/geçiş ücretlerini hesaplıyor; ardından yolculuğu done yapıp yolcu bildirimi gönderiyor. Kuyruk aktivasyonu bu doğrulamalardan önce veya done yazımı kesinleşmeden çalışmamalı.
- done güncellemesi mevcut kodda WHERE id = ? ile yapılıyor. Kuyruk aktivasyonu eklenirken tamamlanma yarışını ve tekrar gelen HTTP isteğini güvenli yönetmek için tamamlanma güncellemesinin koşullu hale getirilmesi ve değişen satır sayısının kontrol edilmesi değerlendirilmelidir; mevcut ödeme/ücret yan etkileri ayrıca regresyon testine alınmalıdır.
- publicRide() geniş bir yolculuk veri görünümü üretir. Kuyruk kartı için bu nesneyi doğrudan ikinci yolcuya döndürmek yerine, yalnızca gerekli alanları içeren ayrı bir DTO kullanılmalıdır. Önceki yolcuya ait telefon, ad, ödeme, mesaj, rota geçmişi veya diğer alanlar sızmamalıdır.

### Uygulama sıralaması / güvenlik kilidi
1. Önce DB tek-slot modelini ve durum makinesini testlerle sabitle.
2. Ardından sadece sürücü API'si ve sahiplik/atomiklik testlerini ekle.
3. done sonrası tek seferlik aktivasyon ve tekrar istek testlerini ekle.
4. Yolcu/sürücü arayüzlerini dar DTO üzerinden bağla.
5. Android/iOS WebView, arka plan ve bildirim davranışlarını cihazlarda doğrula.
6. Mevcut çağrı, taksimetre, ödeme ve vardiya regresyonlarının tamamı geçmeden birleştirme/yayın yapma.

Bu inceleme bir kod değişikliği veya canlı yayın değildir; yalnızca uygulama noktalarını ve riskleri kaynak koduyla eşleştiren teknik ek nottur.


## Geliştirme kaydı

- `server/worker.js` içinde `ride_queue` tablosu eklendi. Mevcut `rides` tablosunun durum alanı ve mevcut çağrı/taksimetre akışı bu adımda değiştirilmedi.
- `idx_ride_queue_driver_active`: sürücü başına `accepted` / `approaching` durumlarında tek bekleyen kuyruk kaydı.
- `idx_ride_queue_ride_active`: aynı çağrının aynı anda iki sürücüye kuyruk olarak atanmasını engeller.
- `idx_ride_queue_current`: mevcut yolculuğa bağlı kuyruk kayıtlarının bulunmasını hızlandırır.
- `tests/queued-rides-schema.mjs` bu tablo ve benzersiz kısıtları SQLite üzerinde doğrular; `.github/workflows/test.yml` içine ayrı CI adımı olarak eklendi.

**Henüz uygulanmayanlar:** kuyruk çağrısı sunucu endpoint'leri, normal dağıtım ile çakışma engeli, `done` sonrası atomik aktivasyon, yolcu/sürücü ekranları, ETA üretimi ve cihaz testleri. Bu aşama yalnızca veri tabanı temelidir; özellik çalışır durumda değildir.


## İkinci kaynak incelemesi: kabul eşiği ve entegrasyon sınırları (15 Aralık 2026)

### Sürücünün ikinci çağrıyı kabul etme eşiği
- Kuyruk kabulü, yalnızca mevcut yolculuk `riding` durumundayken açılmalıdır. `accepted`, `arriving` veya `arrived` aşamalarında sürücü henüz yolcuyu taşımadığı için kuyruk kabulü sunulmamalıdır.
- Mevcut ölçüm altyapısı `trip_km`, `trip_pts` ve yolculuk başında belirlenen `dist` alanlarını tutuyor. İlk sürümde kabul eşiği sunucu tarafında en az %80 ölçülen mesafe ilerlemesi (`trip_pts > 0`, `dist > 0`, `trip_km / dist >= 0.80`) olarak doğrulanmalıdır. Bu oran bir navigasyon kesinliği iddiası değildir; mevcut uygulamanın ölçtüğü mesafeye dayalı bir uygunluk kapısıdır. İleride %90 eşiği ayarlanabilir yapılandırma olarak değerlendirilebilir.
- Sürücü ekranındaki buton veya istemci tarafından gönderilen yüzde tek başına güvenilir değildir; koşul her zaman Worker tarafından tekrar hesaplanmalıdır.

### Kaynak kodunda doğrulanan entegrasyon noktaları
- `/api/driver/feed`, aktif yolculuk varken yalnızca `active` döndürüyor. Kuyruk teklifi bu yanıtın ayrı ve dar kapsamlı `queued_offer` alanında sunulmalı; normal `rides` listesine eklenmemelidir.
- `/api/ride/accept` mevcut aktif yolculuğu olan sürücüyü reddediyor. Bu koruma aynen kalmalı; kuyruk için ayrı endpoint ve ayrı sahiplik/ilerleme kontrolleri kullanılmalı.
- Yolcu `/api/ride?id=...` ile iki saniyede bir yolculuğu kontrol ediyor. Kuyruk durumunun yolcuya iletilmesi bu yetki kontrolünün arkasında, yalnızca ilgili yolculuğun sahibi için yapılmalı.
- Sürücü `sofor.html` içinde aktif yolculukta `syncRide()` çağrısına geçiyor ve normal çağrı ekranını kapatıyor. Kuyruk kartı mevcut taksimetre ekranının ikincil bir bölümü olmalı; aktif yolculuk ekranının yerini almamalı.
- Yolcu `index.html` içinde `applyRide()` yalnızca bilinen durumları işler. Yeni `queued` durumu, açıkça ayrı bir “Sürücü mevcut yolculuğunu tamamlıyor” görünümüne bağlanmadan API'de etkinleştirilmemelidir.

### Durum geçişi ve yayın öncesi korumalar
- Bekleyen yolculuk, normal çağrı dağıtımından çıkarılmalı; kuyruk kabul edildiği anda `searching` durumunda bırakılmamalıdır. Aksi hâlde başka sürücülerin normal feed'ine düşebilir.
- Kuyruk kabulü mevcut yolculuğun `rides.status`, taksimetre ölçümü, konum akışı ve ödeme kayıtlarına dokunmamalıdır.
- İlk yolculukta ücret doğrulaması başarısızsa hiçbir kuyruk aktivasyonu yapılmamalıdır. Başarılı `done` geçişi koşullu ve tek seferlik olmalı; ardından kuyruk kaydı ve sıradaki yolculuk tek seferlik aktive edilmelidir.
- Yolcu iptali, sürücü vardiyasının bitmesi, sürücünün çevrimdışı olması, zaman aşımı ve önceki yolculuğun olağan dışı kapanması kuyruk kaydını da tutarlı biçimde sonlandırmalıdır.
- ETA için henüz güvenilir bir rota/traffic ETA sağlayıcısı doğrulanmadı. İlk sürümde kesin dakika gösterilmemeli; kaynak bulunana kadar “Mevcut yolculuk tamamlanınca sıranız başlayacak” ifadesi kullanılmalıdır.

Bu ek, mevcut kaynak kodu incelemesinden çıkarılmış uygulama sözleşmesidir; henüz kuyruk kabul endpoint'i veya istemci ekranı eklemez.

## Uygulama durumu (15 Aralık 2026 — geliştirme dalı)

İlk çalışan backend ve ortak web arayüzü entegrasyonu eklendi:
- Sürücü feed'i, yalnızca mevcut `riding` yolculuğunda gerçek ölçüm noktaları mevcut ve ölçülen mesafe oranı en az %80 ise ayrı kuyruk teklifi döndürür.
- Kuyruk kabulü ayrı `/api/ride/queue/accept` endpoint'inde sunucu tarafında doğrulanır. Tek-slot indeksleri, `INSERT OR IGNORE` ve normal çağrı kabulindeki `NOT EXISTS` koruması birlikte kullanılır.
- Kuyruğa ayrılmış çağrı normal sürücü feed'inden ve normal kabulden çıkarılır.
- Yolcuya yalnızca kendi çağrısının `queued` durumu döner; mevcut yolcunun bilgileri aktarılmaz. Yolcu bekleme ekranında çağrıyı iptal edebilir.
- Sürücü aktif yolculuk ekranında taksimetreyi kapatmayan ayrı kuyruk kartı görür ve kabul edebilir.
- Mevcut yolculuk ücret doğrulaması ve koşullu `done` kaydı başarılı olduktan sonra kuyruk devri denenir. Devir helper'ı tekrar gelen `done` isteğinde de güvenli biçimde yeniden çalıştırılabilir; vardiya ve araç sınıfı yeniden doğrulanır.
- Yolcu iptali, eski/takılı aktif yolculuk ve devir anında vardiya/araç uygun olmaması durumlarında kuyruk kaydı serbest bırakılır.
- `tests/queued-rides-flow-static.mjs` ve şema testi CI'a eklendi.

### Henüz yayın onayı olmayan doğrulamalar
- Son kod SHA'sı için CI'ın yeniden çalıştırılması ve tüm adımların geçmesi.
- Cloudflare D1 üzerinde gerçek veritabanı entegrasyon testi ve eşzamanlı kabul testi.
- Android/iOS gerçek cihazlarda WebView, arka plan, bağlantı kaybı ve bildirim testleri.
- Güvenilir rota/traffic ETA sağlayıcısı bağlı olmadığından dakika cinsinden ETA gösterilmez.

Bu dal hâlâ taslaktır; `main` dalına birleştirme ve canlı yayın yapılmamıştır.
### Son güvenlik iyileştirmeleri
- Sürücü kabul ettiği kuyruk çağrısını mevcut yolculuğu sürerken güvenle serbest bırakabilir. Aynı çağrı aynı sürücüye aynı mevcut yolculuk boyunca yeniden teklif edilmez; diğer sürücüler için normal dağıtıma döner.
- Kuyruk devri SQL güncellemesi, kuyruk rezervasyonunun hâlâ aktif olduğunu aynı anda tekrar doğrular. Böylece sürücü iptali/zaman aşımı ile ilk yolculuk bitişi yarışırsa iptal edilmiş çağrı yanlışlıkla aktive edilmez.
- Üç saatlik kuyruk bekleme süresi hem sürücü/yolcu durum sorgularında hem de Cloudflare scheduled bakımında temizlenir; uygulamalar kapalıyken de rezervasyon sonsuza kadar kilitli kalmaz.
- Kuyruk teklifleri mevcut normal çağrı dağıtımındaki yakınlık yarıçapı ve sürücü seviye önceliğini kullanır; alış noktasına kuş uçuşu uzaklık sürücü kartında gösterilir. Bu değer ETA değildir.
- Tekrarlanan veya eşzamanlı `done` isteklerinde mevcut yolculuk ikinci kez ücretlendirilmez; tamamlanmış yolculukta kuyruk aktivasyonu güvenle yeniden denenebilir.