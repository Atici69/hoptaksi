# Google Play'e yayın rehberi (HeroTaksi + HeroTaksi Sürücü)

İki ayrı uygulama yayınlanır:

| Uygulama | Paket adı (kalıcı, değişmez) | Yüklenecek dosya |
| --- | --- | --- |
| HeroTaksi (yolcu) | `com.herotaksi.yolcu` | `herotaksi.aab` |
| HeroTaksi Sürücü | `com.herotaksi.surucu` | `herotaksi-surucu.aab` |

Kodda hazır olanlar: hedef API 36 (Android 16 · Play'in Ağustos 2026'dan beri yeni uygulamalar için istediği seviye),
Android 15+ kenardan kenara ekran uyumu, ön plan hizmeti süre sınırı (6 saat) uyumu, **AAB** (App Bundle) çıktısı,
uygulama içinden **hesap silme** ve web'den silme sayfası (`https://app.herotaksi.com.tr/hesap-sil.html`).

> Paket adları `com.hoptaksi.*` iken telefona elle kurulmuş eski APK'lar yeni sürümle **güncellenmez**: bir kez silinip
> Play'den (ya da yeni APK'dan) yeniden kurulmalı. Uygulama verisi sunucuda olduğu için hesap ve geçmiş kaybolmaz.

## 1. Geliştirici hesabı

1. https://play.google.com/console → Google hesabınla gir → **25 USD** tek seferlik ücret.
2. Hesap türü:
   - **Kişisel:** kimlik doğrulaması. İlk uygulamayı yayına almadan önce **en az 12 test kullanıcısıyla 14 gün aralıksız kapalı test**
     zorunlu (bkz. 6. adım).
   - **Kuruluş (şirket):** D-U-N-S numarası ister (ücretsiz, birkaç hafta sürebilir); 12 kişi / 14 gün şartı yok.
3. İletişim e-postası, telefon ve (kuruluşsa) şirket adresi doğrulanır.

## 2. Uygulamayı oluştur

Play Console › **Uygulama oluştur** (iki kez, yolcu ve sürücü için):
- Ad: `HeroTaksi` / `HeroTaksi Sürücü` · Varsayılan dil: Türkçe · Uygulama · Ücretsiz.

## 3. İmza (Play Uygulama İmzalama)

- Play, uygulamayı kendi anahtarıyla imzalar. Bizim yüklediğimiz AAB **yükleme anahtarı** ile imzalı gelir:
  GitHub gizli değişkenlerindeki `APK_KEYSTORE_YOLCU_B64` / `APK_KEYSTORE_SURUCU_B64` (bkz. `docs/apk-imza.md`).
- İlk AAB yüklenince Play bu anahtarı yükleme anahtarı olarak kaydeder. `.jks` dosyalarını güvenli bir yerde yedekle;
  kaybolursa Play Console'dan yükleme anahtarı sıfırlama istenebilir (birkaç gün sürer).

## 4. AAB'yi al

GitHub › **Actions › APK derle (yolcu + şoför) › Run workflow**. Bitince çalıştırmanın sayfasında
**herotaksi-google-play-aab** dosyasını indir: içinde `herotaksi.aab` ve `herotaksi-surucu.aab`.
Her yeni sürümde `android*/AndroidManifest.xml` içindeki `versionCode` bir artırılmalı (şu an 10, sürüm adı 3.0).

## 5. Uygulama içeriği (Play Console › Politika › Uygulama içeriği)

| Bölüm | Cevap |
| --- | --- |
| Gizlilik politikası | `https://app.herotaksi.com.tr/gizlilik.html` |
| Reklamlar | Uygulamada reklam **yok** |
| Uygulama erişimi | "Bazı işlevler kısıtlı" → inceleme için test hesabı ver: yolcu e-posta + şifre; sürücü için yönetim panelinden açılmış test sürücüsü e-posta + şifre. Not: "Taksi çağrısı için yakında sürücü olmalı; test sürücü hesabıyla ikinci telefondan çevrimiçi olunabilir." |
| İçerik derecelendirmesi | Anketi doldur: kategori "Diğer / Yardımcı programlar"; şiddet, kumar vb. hepsi **hayır**; kullanıcılar arası iletişim **evet** (yolcu ↔ sürücü mesajlaşma); konum paylaşımı **evet** |
| Hedef kitle | **18 yaş ve üstü** (çocuklara yönelik değil) |
| Haber uygulaması | Hayır |
| Devlet uygulaması | Hayır |
| Finansal özellikler | Uygulama içi ödeme ve önceden yüklenen bakiye (Hero Cüzdan) var; ödemeler lisanslı ödeme kuruluşu (iyzico / Sipay) üzerinden alınır; kredi, yatırım, kripto **yok** |
| Sağlık | Hayır |
| Ön plan hizmeti izinleri | Tür: **Veri eşitleme (dataSync)**. Yolcu: "Yolculuk sürerken sürücünün geldiği ve yolculuğun bittiği bildirimi için sunucuyu yoklar; yolculuk bitince durur." Sürücü: "Sürücü çevrimiçiyken yeni taksi çağrılarını bildirim olarak almak için sunucuyu yoklar; sürücü molaya geçince durur." Kısa ekran videosu istenir (bildirimi gösteren 20–30 sn'lik kayıt) |
| Konum izni | Yalnız uygulama açıkken konum (`ACCESS_FINE/COARSE_LOCATION`); **arka planda konum yok**, ayrıca beyan gerekmez |
| Hesap silme | Uygulama içi: yolcu Hesap › Hesabımı sil; sürücü Profil › Hesabımı sil. Web: `https://app.herotaksi.com.tr/hesap-sil.html` |

### Veri güvenliği formu

Genel: Veriler aktarımda şifrelenir (**evet**, HTTPS) · Kullanıcı silme isteyebilir (**evet**) · Üçüncü taraflarla **paylaşılmaz**
(ödeme kuruluşu ve sürücü, hizmetin kendisi için veri işler; Google'ın tanımında "paylaşım" sayılmaz).

| Veri türü | Toplanıyor | Amaç | Zorunlu mu |
| --- | --- | --- | --- |
| Kesin ve yaklaşık konum | Evet | Uygulama işlevi (alınış noktası, sürücü eşleştirme, yolculuk ölçümü) | Yolcu: isteğe bağlı (haritadan seçilebilir) · Sürücü: zorunlu |
| Ad | Evet | Hesap yönetimi, uygulama işlevi | İsteğe bağlı (yolcu) · zorunlu (sürücü) |
| E-posta adresi | Evet | Hesap yönetimi, şifre yenileme, iletişim | Zorunlu |
| Telefon numarası | Evet | Uygulama işlevi (sürücü–yolcu iletişimi) | İsteğe bağlı (yolcu) · zorunlu (sürücü) |
| Satın alma geçmişi | Evet | Uygulama işlevi (yolculuk ödemeleri, cüzdan) | Zorunlu |
| Uygulama içi mesajlar | Evet | Uygulama işlevi (yolcu–sürücü mesajlaşma) | İsteğe bağlı |
| Fotoğraflar (yalnız sürücü) | Evet | Hesap yönetimi (sürücü fotoğrafı yolcuya gösterilir) | Zorunlu (sürücü) |
| Cihaz veya diğer kimlikler | Evet | Analiz (açılış sayacı, rastgele kimlik) | Zorunlu |
| Kart bilgisi | **Hayır** | Kart, ödeme kuruluşunun sayfasında girilir; HeroTaksi görmez | — |

## 6. Mağaza girişi (Play Console › Büyüme › Mağaza girişi)

**Yolcu · kısa açıklama (≤80):** `Sarı taksiyi saniyeler içinde çağır, sürücünü canlı izle. Resmi tarife.`

**Yolcu · tam açıklama:**
```
HeroTaksi ile İstanbul'da ve Türkiye'nin her yerinde sarı taksiyi birkaç dokunuşla çağır.

• Saniyeler içinde çağrı: alınış noktanı ve gideceğin yeri seç, yakındaki sürücüler çağrını görsün.
• Canlı takip: sürücünün adı, fotoğrafı ve plakası; taksi haritada yaklaşırken izle.
• Resmi tarife: ücret İBB taksimetre tarifesine göre; tahmini tutarı baştan gör.
• Ara durak, rezervasyon (30 dakika – 7 gün sonrası), sürücüyle uygulama içi mesajlaşma.
• Ödeme: nakit, kredi kartı ya da Hero Cüzdan. Cüzdana bakiye yükle, hediye bakiye ve indirimli yolculuk kazan.
• İlk yolculuğuna %20 indirim (en fazla 100 ₺).
• Güvenlik: yolculuğunu yakınlarınla paylaş, acil durumda 112'yi tek dokunuşla ara.

Şehrin kahramanı her yerde!
```

**Sürücü · kısa açıklama:** `HeroTaksi sürücü uygulaması: çağrı al, yolculuğu yönet, kazancını izle.`

**Sürücü · tam açıklama:**
```
HeroTaksi Sürücü, HeroTaksi'ye kayıtlı taksi sürücüleri içindir (hesabı HeroTaksi açar; başvuru: herotaksi.com.tr/surucu-ol).

• Yakındaki çağrıları anında gör, kabul et, navigasyonu tek dokunuşla aç.
• Kabul et → Yolculuk başlat → Bitir: sade akış; taksimetre tutarını yolculuk sonunda gir.
• Rezervasyonları önceden üstlen.
• Kazanç ekranı: günlük ve haftalık kazanç, kartla / Hero Cüzdan ile ödenen yolculuklar, sıradaki ödeme ve hakedişlerin.
• İlk 10 yolculuk komisyonsuz, sonra sabit %8; bahşişten komisyon alınmaz.
• Uygulama kapalıyken de çağrılar bildirim olarak gelir.
```

Grafikler:
- Uygulama simgesi 512×512: `brand/icon-512.png` (sürücü: `brand/sofor-512.png`)
- Öne çıkan grafik 1024×500 (zorunlu): sarı zemin, logo ve "Şehrin kahramanı her yerde!"
- Telefon ekran görüntüsü en az 2 (önerilen 4–8), 9:16: `tests/shots.mjs` tanıtım ekranlarını üretir; uygulamadan da alınabilir.
- Kategori: **Harita ve Navigasyon** (yolcu) · **Harita ve Navigasyon** ya da **İş** (sürücü). İletişim e-postası ve web sitesi: `https://herotaksi.com.tr`.

## 7. Test ve yayın

1. **Dahili test** (isteğe bağlı, inceleme beklemez): AAB'yi yükle, kendi telefonunda dene.
2. **Kapalı test** (kişisel hesapta zorunlu): Test ve yayın › Kapalı test › yeni kanal › AAB'yi yükle › test kullanıcıları
   (Google Grubu ya da e-posta listesi) → katılma bağlantısını paylaş. **En az 12 kişi 14 gün aralıksız** katılı kalmalı;
   biri ayrılırsa süre baştan başlar, bu yüzden 15–20 kişiyle başla. Test süresince arada bir güncelleme yüklemek ve
   geri bildirim toplamak üretim başvurusunda işe yarar.
3. 14 gün dolunca Kontrol paneli › **Üretime erişim başvurusu**: test, uygulama ve yayın hazırlığıyla ilgili soruları yanıtla.
4. Onaydan sonra Üretim › yeni sürüm › aynı AAB (ya da yenisi) › ülke: Türkiye › incelemeye gönder (genelde 1–7 gün).

## Sık ret nedenleri ve önlemleri

- **Test hesabı çalışmıyor:** inceleme hesabının şifresi değişmesin, hesap pasife alınmasın.
- **Ön plan hizmeti videosu eksik:** bildirim çubuğunda "Yolculuğun izleniyor" / "Çağrılar arka planda izleniyor" görünen kısa kayıt yükle.
- **Hesap silme bağlantısı açılmıyor:** `hesap-sil.html` herkese açık olmalı (giriş istemez) — öyle.
- **Gizlilik politikasında şirket bilgileri eksik:** `gizlilik.html`'deki sarı `[… EKLENECEK]` alanlarını doldur.
- **WebView uygulaması "düşük değerli" sayılması:** uygulama kendi işlevini (çağrı, takip, ödeme, bildirim) sunduğu için sorun olmaz;
  mağaza açıklaması ve ekran görüntüleri bunu net göstermeli.
