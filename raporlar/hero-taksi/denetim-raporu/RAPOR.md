# HeroTaksi · Teknik denetim ve düzeltme raporu (20 Aralık 2026)

Dal: `fix/denetim-selfie-cevrimici-gorsel-20261220` · Depo: `Atici69/hoptaksi`

## Özet

| Konu | Sonuç |
|---|---|
| Selfie otomatik onayı | Düzeltildi. Rutin selfie birkaç saniyede, yöneticiye düşmeden onaylanır. Yönetici yalnızca istisnaları görür. |
| Çevrimiçi / çevrimdışı | Düzeltildi. Tek dokunuşta tek istek, beklerken "Bağlanıyor…" görünür, tekrar dokunuşlar yok sayılır, 15 sn zaman aşımı. |
| Görsel denetim | 58 ekran açıldı ve ölçüldü. Okunmayan yazı sayısı 116'dan 1'e indi. |
| Açılış performansı | Sürücü uygulamasında ilk 12 saniyede harita 6 yerine 2 kez kuruluyor. Çevrimiçi olmak için 2–3 istek yerine 1 istek. |
| Testler | 53 test setinden 52'si geçiyor. Kalan 1 (uçtan uca testte tek adım) bu ortama özgü ve değişiklikten önce de aynı şekilde kalıyordu; GitHub'daki test ortamında ayrıca çalışır. |
| Gerçek cihaz | Bu ortamda gerçek Android cihaz yok. Gerçek telefonda son deneme Yakup'ta. |

## Ekran görüntüleri nasıl alındı

- Uygulamaların gerçek kodu (`index.html`, `sofor.html`) ve sunucunun birebir kopyası (`natro/`, yerel SQLite) çalıştırıldı.
  Görüntüler başsız Chromium'da, Android telefon boyutunda (390×844, mobil, dokunmatik, Android kullanıcı aracısı) alındı.
- **Bu gerçek bir Android cihaz değildir.** Android uygulaması aynı web kodunu WebView içinde açtığı için ekranlar aynıdır,
  ancak yazı tipi işleme, klavye ve kamera davranışı gerçek cihazda farklı olabilir.
- Harita karoları dış adreslerden geldiği için bu ortamda harita alanı boş (lacivert) görünür. Canlıda harita çizilir.
- Selfie ekranları Chromium'un sahte kamerasıyla alındı (yeşil desen). Bu yüzden bu ortamda yüz bulunamadı akışı görülür;
  gerçek yüzle eşleşme gerçek telefonda denenmelidir.
- Bütün hesaplar yerel test hesabıdır; canlı veritabanına, gerçek sürücülere ve yolculara dokunulmadı.
- Araç: `tests/denetim-ekranlar.mjs` (her sayfayı açar, görüntü alır, kontrast/yazı/düğme/taşma ölçer; ölçümler
  `olcum-once.json` ve `olcum-sonra.json`).

Klasörler: `surucu/` ve `yolcu/` (düzeltme sonrası), `once-sonra/` (yan yana önce/sonra), `denetim-raporu/` (bu rapor ve ölçümler).
Ekran görüntüsü alınamayan sayfa kalmadı. Yolcu "Sürücü bulunamadı" ekranı, çağrı süresinin gerçekten dolması beklenerek alındı.

## 1. Selfie otomatik onayı

**Bulunan nedenler**

1. Selfie ekranında "Selfie çek ve gönder" düğmesi baştan etkin duruyordu. Bu düğme `sendSelfie(data,null)` ile yüz verisi
   olmadan gönderiyor, sunucu da her zaman "yönetici onayı bekliyor" diyordu. Rıza kutusu işaretlenmeden düğmeye basan sürücü
   her seferinde yöneticiye düşüyordu. Canlı veritabanındaki tek selfie kaydı da bu yoldan gelmiş (yüz verisi yok, rıza yok).
2. Yüz motoru, WebGL'i olmayan ya da kapalı olan telefonlarda (bazı Android WebView'ları) "wasm" altyapısını seçip dış
   dosya indirmeye çalışıyor ve hiç açılmıyordu. Bu durumda tek yol yine yönetici onayıydı.
3. Eksik yüz referansları yalnızca yönetim panelinde *Vardiya* bölümü açılınca tamamlanıyordu.

**Yapılanlar**

- Ön kamera açılır, dairesel yüz çerçevesi ve tarama halkası görünür, adımlar (Kameraya bak · Başını çevir · Tekrar bak)
  işaretlenir, uygun kare kendiliğinden çekilir, sonuç aynı ekranda gösterilir.
- Elle gönderme düğmesi baştan gösterilmez. Yalnızca sürücü rıza vermezse ya da otomatik doğrulama iki kez tamamlanamazsa
  "Selfieyi yönetici onayına gönder" seçeneği çıkar.
- Tekrar deneme yönlendirmesi: ortam karanlık, ışık çok parlak, yüz görünmüyor, yüz uzak, yüz dairenin ortasında değil,
  baş çevirme algılanmadı, görüntü bulanık.
- Yüz motoru önce WebGL, olmazsa işlemciyle açılır (dış dosya yok). Model kamera izni beklenirken iner.
- **Sunucu:** selfie için tek kullanımlık oturum (`/api/driver/identity/session`). Otomatik onay yalnızca sunucunun verdiği,
  en az 2 sn önce açılmış, 3 dakikadan eski olmayan ve daha önce kullanılmamış oturumla verilir. Kayıttan oynatmaya ve eski
  isteklerin tekrarına karşıdır. Eşikler değiştirilmedi (onay 0,50, eşleşmedi 0,65), hiçbir güvenlik kontrolü kapatılmadı.
- Durum yanıtı yüz referansının hâlini bildirir (hazır, hazırlanıyor, fotoğrafta yüz yok, fotoğraf yok); sürücüye uygun açıklama çıkar.
- Yönetim paneli hangi bölümde açık olursa olsun eksik yüz referanslarını arka planda tamamlar.
- `faceDecision()`, `face_ref`/`face_ref_at`, `face_auto`, `validIdentity()` 7 günlük kural incelendi; mantıkları doğru,
  değiştirilmedi.

**Son durum:** Rutin selfie birkaç saniyede onaylanır. Yöneticiye yalnızca şunlar düşer: rıza yok, referans yok, canlılık
geçilmedi, fazla benzer (fotoğrafın kendisi), tekrar, belirsiz, eşleşmedi, oturum geçersiz, otomatik onay kapalı.

**Açık kalan sınır:** Yüz vektörü telefonda çıkarılır. Kurcalanmış bir uygulamanın gönderdiği sahte vektörü sunucu o anda
ayırt edemez; yönetim panelinin yeniden ölçümü bunu sonradan yakalar. Kesin çözüm, modeli sunucuda çalıştırmaktır
(Cloudflare Workers ücretli plan gerektirir). Canlılık testi basit bir baş çevirme testidir.

## 2. Çevrimiçi / çevrimdışı düğmesi

**Gerçek kaynak (koddan ve ölçümden)**

- İlk dokunuşta uygulama sırayla 2–3 istek gönderiyordu (profil bilgisi henüz gelmediyse profil, sonra kimlik durumu, sonra
  vardiya başlat). Bu sürede düğmede hiçbir değişiklik olmuyordu; sürücü tepki olmadığını görüp tekrar basıyor, her dokunuş
  ayrı bir istek zinciri başlatıyordu. Uygulama ilk açıldığında Worker'ın ilk yanıtı daha yavaş olduğundan bu en çok açılışta hissediliyordu.
- İsteklerin zaman aşımı yoktu; zayıf bağlantıda düğme belirsiz bekliyordu.
- Ekran birkaç saniyede bir (konum, profil, yoklama) baştan çiziliyor ve her çizimde harita yeniden kuruluyordu. İlk 12 saniyede
  6 kez. Bu, açılışta tutukluğa neden oluyordu. (Bu ortamda dokunuşun ekran yenilemesi yüzünden kaybolduğu yeniden üretilemedi.)
- Çevrimiçi ve çevrimdışı durumlar aynı görünüyordu (her iki durumda da sarı + lacivert). Sürücü hangi durumda olduğunu anlayamıyordu.

**Yapılanlar**

- Geçerli kimlik onayı olan sürücü için tek istek (`/api/driver/shift/start`). Selfie gerekiyorsa ancak o zaman durum sorulur.
- İşlem sürerken düğme "Bağlanıyor…" / "Kapatılıyor…" gösterir, devre dışı kalır, tekrar dokunuşlar yok sayılır.
- 15 saniyelik zaman aşımı ve anlaşılır hata mesajı.
- Aynı içerik yeniden çizilmez; harita yalnızca ekran gerçekten değişince kurulur (ölçüm: ilk 12 sn'de 6 → 2).
- Durum satırı ("Çevrimiçisin · çağrı alıyorsun" / "Çevrimdışısın · çağrı almıyorsun"), çevrimiçi yeşil, çevrimdışı koyu gri.

## 3–4. Görsel denetim: sayfalar ve bulunan sorunlar

Ölçüm her görünen yazının kendi zeminine göre kontrastını (WCAG: normal yazı 4,5, büyük yazı 3), yazı boyutunu, düğme
boyutunu ve ekran dışına taşmayı kapsar.

| Sayfa | Düşük kontrast (önce → sonra) | 12 px altı yazı | 30 px üstü yazı | 40 px altı düğme |
|---|---|---|---|---|
| surucu/01-giris | 1 → 0 | 3 | 0 | 5 |
| surucu/02-sifremi-unuttum | 1 → 0 | 3 | 0 | 5 |
| surucu/03-ana-ekran-cevrimdisi | 0 → 0 | 3 | 0 | 0 |
| surucu/03b-cevrimici-olunuyor | — → 0 | 3 | 0 | 0 |
| surucu/04-ana-ekran-cevrimici | 0 → 0 | 3 | 0 | 0 |
| surucu/05-kahraman-merkezi-menu | 1 → 0 | 3 | 0 | 0 |
| surucu/05b-kahraman-merkezi-menu-alt | 1 → 0 | 3 | 0 | 0 |
| surucu/06-rezervasyonlar | 2 → 0 | 3 | 0 | 1 |
| surucu/07-kazanclar | 0 → 0 | 12 | 0 | 1 |
| surucu/08-yolculuk-gecmisi | 0 → 0 | 3 | 0 | 1 |
| surucu/09-bildirimler | 0 → 0 | 3 | 0 | 1 |
| surucu/10-araclarim | 10 → 0 | 4 | 0 | 1 |
| surucu/11-cuzdan | 2 → 0 | 4 | 1 | 1 |
| surucu/12-kampanyalar | 0 → 0 | 3 | 0 | 1 |
| surucu/13-hesap-profil | 1 → 1 | 5 | 0 | 6 |
| surucu/13b-hesap-profil-alt | 0 → 0 | 5 | 0 | 5 |
| surucu/14-acil-durum | 2 → 0 | 3 | 0 | 0 |
| surucu/15-konum-paylasimi | 1 → 0 | 3 | 0 | 0 |
| surucu/16-hero-destek | 2 → 0 | 13 | 0 | 0 |
| surucu/17-davet | 0 → 0 | 12 | 0 | 0 |
| surucu/18-selfie-kimlik-kontrolu | 0 → 0 | 3 | 0 | 1 |
| surucu/18b-selfie-dogrulama-basladi | 0 → 0 | 3 | 0 | 1 |
| surucu/19-gelen-cagri | 1 → 0 | 8 | 1 | 0 |
| surucu/20-cagri-kabul-yolcuya-gidis | 9 → 0 | 4 | 0 | 1 |
| surucu/21-yolcunun-yanina-varildi | 9 → 0 | 4 | 0 | 1 |
| surucu/22-mesajlasma | 11 → 0 | 4 | 0 | 1 |
| surucu/23-yolculuk-devam-ediyor | 0 → 0 | 0 | 0 | 1 |
| surucu/24-yolculuk-tamamlandi-ozet | 0 → 0 | 4 | 0 | 5 |
| yolcu/01-ana-ekran-uye-girisi-yok | 0 → 0 | 3 | 0 | 0 |
| yolcu/02-giris-uyelik | 1 → 0 | 3 | 0 | 5 |
| yolcu/03-uye-ol | 1 → 0 | 3 | 0 | 5 |
| yolcu/04-sifremi-unuttum | 1 → 0 | 3 | 0 | 5 |
| yolcu/05-ana-ekran | 0 → 0 | 3 | 0 | 0 |
| yolcu/06-nereye-arama | 0 → 0 | 3 | 0 | 0 |
| yolcu/07-yolculuk-onayi-ucret | 5 → 0 | 7 | 0 | 2 |
| yolcu/07b-yolculuk-onayi-alt | 3 → 0 | 7 | 0 | 2 |
| yolcu/08-rezervasyon-zaman-secimi | 5 → 0 | 7 | 0 | 2 |
| yolcu/09-surucu-araniyor | 6 → 0 | 0 | 0 | 0 |
| yolcu/10-surucu-geliyor-bilgileri | 5 → 0 | 1 | 0 | 1 |
| yolcu/11-mesajlasma | 5 → 0 | 1 | 0 | 1 |
| yolcu/12-surucu-geldi | 1 → 0 | 1 | 0 | 1 |
| yolcu/13-yolculuk-devam-ediyor | 6 → 0 | 2 | 0 | 0 |
| yolcu/14-yolculuk-tamamlandi-odeme-puan | 5 → 0 | 1 | 0 | 0 |
| yolcu/14b-yolculuk-tamamlandi-alt | 5 → 0 | 1 | 0 | 0 |
| yolcu/15-yolculuk-gecmisi | 0 → 0 | 3 | 0 | 2 |
| yolcu/15-yolculuk-gecmisi-alt | 0 → 0 | 3 | 0 | 2 |
| yolcu/16-odeme-ve-cuzdan | 0 → 0 | 3 | 0 | 2 |
| yolcu/16-odeme-ve-cuzdan-alt | 0 → 0 | 3 | 0 | 2 |
| yolcu/17-hesap | 0 → 0 | 5 | 0 | 7 |
| yolcu/17-hesap-alt | 0 → 0 | 5 | 0 | 3 |
| yolcu/18-hero-cuzdan-yukleme | 0 → 0 | 5 | 0 | 3 |
| yolcu/19-profil-menusu | 7 → 0 | 3 | 0 | 0 |
| yolcu/20-hero-destek | 2 → 0 | 13 | 0 | 0 |
| yolcu/21-davet | 0 → 0 | 11 | 0 | 0 |
| yolcu/22-acil-durum | 1 → 0 | 3 | 0 | 0 |
| yolcu/23-surucu-bulunamadi | 3 → 0 | 0 | 1 | 0 |


**Sayfalarda görülen başlıca sorunlar (düzeltildi)**

- Sürücü · yolcuya gidiş ve yolcunun yanında: harita bütün ekranı kaplıyor, "Yolculuğu başlat" ve yolculuk bilgileri ekranın
  altında, alt menünün arkasında kalıyordu. Yolculuk sürerken harita küçüldü, alt menü gizlendi.
- Sürücü · "YOLCULUĞU BAŞLAT", "YENİ ÇAĞRI", "ONAYLI" etiketleri açık sarı zeminde açık sarı yazıydı.
- Sürücü · Rezervasyonlar: bölüm başlıkları neredeyse görünmüyordu (1,05).
- Sürücü · Araçlarım: form etiketleri (Plaka, Marka…) çok soluktu (1,73).
- Sürücü · Cüzdan: kayıtlı hesap sahibinin adı görünmüyordu (1,06).
- Sürücü · Kahraman Merkezi "Kapat", giriş ekranı "Şifremi unuttum", acil durum "Vazgeç", mesajlaşma boş durum yazıları soluktu.
- Yolcu · sürücü aranıyor, sürücü yolda, yolculuk sürüyor, yolculuk tamamlandı, sürücü bulunamadı: koyu lacivert zemin üstünde
  koyu yazılar (başlık, tahmini varış, plaka, kalan süre, ücret) okunmuyordu (1,07–1,35). Bu ekranlar onay ekranı gibi açık zemine alındı.
- Yolcu · profil menüsü üst başlığın ve alt menünün altında kalıyordu; ad soyad görünmüyordu.
- Yolcu · onay ekranı: mesafe/süre, "Değiştir", "Ücret nasıl hesaplanır?" soluk; "Taksi çağır" düğmesinde beyaz yazı yetersizdi.
- Yolcu · acil durum: "112'yi ara" düğmesi açık pembe zeminde soluktu; güçlü kırmızıya alındı.
- Her iki uygulama · Hero Destek: "Telefon hattımız çok yakında" satırı yarı saydamdı.

**Bilerek değiştirilmeyenler (ayrı karar gerektirir)**

- Alt menü etiketleri ve bazı küçük notlar 12 px'in altında (sayfa başına 3–13 yazı). Tasarım düzenini bozmamak için değiştirilmedi.
- Giriş ekranındaki dil seçimi düğmeleri ve bazı küçük ikon düğmeler 40 px'ten alçak.
- Mesajlaşmadaki hazır mesaj düğmeleri yatay kaydırılan bir satırda; ekran dışına uzanmaları bilinçli tasarım.
- Hesap ekranında bir not 4,41 kontrastla sınırın hemen altında.

## 5. Açılış ve genel performans

- Sürücü uygulaması (işlemci 4 kat yavaşlatılmış, orta seviye telefona yakın): ilk 12 sn'de ekran 6 yerine 2 kez çiziliyor,
  harita 6 yerine 2 kez kuruluyor. Her harita kurulumu Google Haritalar için ayrı bir harita yüklemesiydi (hem yavaşlık hem maliyet).
- Yolcu uygulamasında arama kutusundaki yazı korunuyor; ayrıca bir yavaşlık ölçülmedi.
- Canlı Worker yanıt sürelerini bu ortamdan ölçmek mümkün olmadı (canlı adres bu ortama kapalı).

## 6. Backend ve sunucu

- Şema kurulumu sürümle bir kez çalışıyor (14 Aralık kesintisinden sonraki düzeltme yerinde). Yeni şema sürümü:
  `sema-2026-12-20-face-session`. Değişiklik yalnızca ekleme: yeni `driver_face_sessions` tablosu ve
  `driver_identity_checks.face_session` sütunu. Veri silen ya da mevcut alanı değiştiren geçiş yok.
- `GET /api/driver/identity/status` her çağrıda veritabanına silme yazıyordu; eski kayıt temizliği zaten 5 dakikalık bakım
  turunda ve selfie gönderiminde yapıldığı için bu kaldırıldı.
- Vardiya başlatma yanıtı kimlik onayının bitiş zamanını da döner (ek istek gerekmez).
- Canlı Worker kayıtlarına bu ortamdan erişilemedi; canlıda SQLite kilitlenmesi söz konusu değil (canlı D1 kullanıyor).

## 7. Değiştirilen dosyalar

| Dosya | Değişiklik |
|---|---|
| `sofor.html` | Yeni selfie ekranı ve akışı, çevrimiçi/çevrimdışı akışı ve görünümü, çizim tekrarını önleme, istek zaman aşımı, görsel düzeltmeler |
| `index.html` | Yolculuk ekranları açık zemin, kontrast düzeltmeleri, profil menüsü katmanı, acil durum düğmesi |
| `brand/yuz/hero-yuz.js` | Altyapı seçimi (WebGL → işlemci), ışık/uzaklık/ortalama yönlendirmesi, ilerleme adımları, başarısızlık nedeni |
| `brand/hero-destek.js` | "Çok yakında" satırı okunur |
| `server/worker.js` | Selfie oturumu, referans durumu, vardiya yanıtına kimlik bilgisi, durum sorgusundan yazma kaldırıldı, şema sürümü |
| `marketing/public/admin.html` | Eksik yüz referanslarını arka planda tamamlama |
| `tests/face-auto.mjs`, `tests/driver-shifts-static.mjs` | Yeni davranış için testler |
| `tests/denetim-ekranlar.mjs` | Görsel denetim aracı |

## 8–10. Testler

Yerel test sunucusunda (CI'daki sırayla):

- 53 test setinden **52'si geçti**. Selfie oturumu için 9 yeni kontrol (toplam 59, hepsi geçti), çevrimiçi akışı ve
  çizim tekrarı için 2 yeni statik kontrol eklendi.
- **Kalan 1:** uçtan uca testteki "sistem yolculuk ölçümünü arka planda toplar" adımı. Değişiklikten önce de bu ortamda
  aynı şekilde kalıyordu (bu ortamın tarayıcısında konum öykünmesi, sayfada sürekli konum takibi açıkken yeni konum
  vermiyor). GitHub'daki test ortamında main dalında geçiyor; PR'da da orada çalışır.
- Görsel denetim aracı: iki uygulamada JavaScript hatası yok, atlanan ekran yok.

## 11. Gerçek cihaz

Bu ortamda gerçek Android cihaz yok. Gerçek telefonda denenmesi gerekenler:

1. Sürücü: uygulamayı aç, bir kez "Çevrimiçi"ye bas; "Bağlanıyor…" görünmeli ve tek dokunuşta açılmalı.
2. Selfie süresi dolmuş bir sürücüde: rızayı onayla, yüzü daireye getir, başı çevir; birkaç saniyede onay gelmeli.
3. Karanlık ortamda ve gözlükle selfie; gerekirse eşik yönetim panelinden ayarlanır.
4. Yolcu: çağrı → sürücü yolda → yolculuk → bitiş ekranlarındaki yazıların okunurluğu.

## 12. Yayına hazır mı

Kod ve testler açısından hazır. Şema değişikliği yalnızca ekleme olduğu için mevcut veriye dokunmaz. Yayın ve canlı kontrol
sonucu aşağıdadır.

## Yayın
