# HeroTaksi

Türkçe taksi uygulaması: yolcu tarafı, sürücü tarafı ve ikisini birbirine bağlayan bir sunucu.

## Yayın

- **Uygulama:** https://app.herotaksi.com.tr
- **Android APK:** https://app.herotaksi.com.tr/herotaksi.apk

**Canlı site yapılandırması (11 Aralık 2026):** `cloudflare/site.toml` içinde `SITE_MODE = "acik"`; ana alan adı tam siteyi sunar. Demo alan adı ve demo yönetim paneli kapalıdır (`DEMO_BACKEND_ENABLED = "0"`). Uygulama web ekranları `app.herotaksi.com.tr` üzerinde; ayrı indirme sayfası yoktur, APK'lar `app.herotaksi.com.tr/dl/herotaksi.apk` ve `/dl/herotaksi-surucu.apk` adreslerinden iner. APK indirme kapısı `cloudflare/app.toml` içindeki `APK_ACIK` değişkeniyle yönetilir. Dağıtım öncesi gerçek Worker ayarları ve gizli değişkenler GitHub Actions üzerinden doğrulanmalıdır.

## Satış ve devir hazırlığı

Teknik durum tespiti, açık riskler ve hesap/veri devri kontrol listesi: [docs/satis-ve-devir.md](docs/satis-ve-devir.md). Bu liste, gerçek cihaz ve canlı sağlayıcı testleri yapılmadan sistemin üretime hazır olduğunu iddia etmez.

## Depo yapısı

| Yol | İçerik |
| --- | --- |
| `index.html` | Uygulamanın tamamı (HTML + CSS + JS, tek dosya) — yayındaki sürümle birebir aynı |
| `server/worker.js` | Sunucu: statik dosya servisi + yolcu/sürücü eşleştirme API'si (D1) |
| `android/` | APK kaynak kodu (Java + manifest + derleme betiği) |
| `brand/` | Logo, ikonlar, açılış ekranı görseli |
| `sifre-yenile.html` | E-postadaki bağlantının açtığı şifre yenileme sayfası (yolcu · sürücü · yönetici) |
| `docs/` | İki taraflı akış, üyelik ve yayın notları |
| `manifest.webmanifest`, `sw.js` | Ana ekrana ekleme / çevrimdışı kabuk |

## İki taraflı akış (kısa)

Yolcu çağrı oluşturur → çalışma kodu görünür → sürücü panelinde çağrı belirir → sürücü kabul eder →
durum adımları (`arriving → arrived → riding → done`) iki cihazda anında yansır → yolcu bahşiş + yıldız
verir, ödeme sunucuya işlenir. Ayrıntı: `docs/iki-tarafli-akis.md`.

**Rezervasyon (ileri tarihli yolculuk):** yolcu en az 30 dk, en çok 7 gün sonrası için rezervasyon yapar (en fazla 3 bekleyen).
Sürücüler bekleyenleri "Rezerv." sekmesinde görüp önceden üstlenir. Saatinden 20 dk önce yolculuk üstlenen sürücüye açılır;
üstlenen yoksa (ya da sürücü saatine 5 dk kala hâlâ başka yolculuktaysa) normal çağrı gibi yakındaki sürücülere düşer ve saatinden
15 dk sonrasına kadar yenilenir. Rezervasyon ücreti (varsayılan 30 ₺) taksimetreye eklenir; sürücü atandıktan sonra saatine
60 dk'dan az kala yolcu iptali ücretli (varsayılan 90 ₺). Tutarlar ve açma/kapama: yönetim paneli › İptal ücreti. Test: `tests/reserve.mjs`.

## Sınırlar

Yolcular e-posta + şifreyle üye olur; sürücü, yolcu ve yönetici "Şifremi unuttum" ile e-postadan şifre yeniler
(ayrıntı: `docs/uyelik.md`). SMS ile giriş hazır ama kapalı. E-postalar panelden girilen posta kutusundan (Natro Kurumsal E-posta, SMTP) gider: `docs/eposta.md`. Ödeme nakit, uygulamadan kredi kartıyla (iyzico ya da Sipay) ya da uygulama bakiyesinden; iyzico anahtarları yönetim panelinden girilir (ayrıntı: `docs/odeme.md`).

## Güvenlik ve hesap notları

- **Yönetici şifresi** PBKDF2 ile saklanır. Hiç şifre belirlenmemiş kurulumda fabrika şifresiyle girilirse panel açılmaz; önce yeni şifre (en az 10 karakter) belirlenir.
- **Hatalı giriş kilidi ve hız sınırları** veritabanında (D1 `rate_hits`) tutulur: aynı adresten 8, aynı hesaba 20 hatalı denemede 10 dakika kilit.
- **Yasal sayfalar:** `kullanim-kosullari.html`, `mesafeli-sozlesme.html`, `iptal-iade.html`, `gizlilik.html`. Şirket bilgileri (şahıs işletmesi: unvan, adres, vergi dairesi/no, telefon) dört sayfada ve İngilizce/Arapça çevirilerinde yazılı.
- **Sürücü ödemeleri (hakediş):** Yönetim › *Sürücü ödemeleri*. Dönem (varsayılan günlük 03:00–03:00, ertesi gün ödeme, cuma–pazar pazartesi; haftalık / iki haftalık / aylık da seçilebilir) kapanınca her sürücüye
  taslak hakediş kesilir: kartla tahsil − komisyon (KDV dahil ya da eklenir) − %1 gelir vergisi stopajı ± devir ± düzeltme = net.
  Taslak kontrol edilip onaylanır, banka ödeme listesi (CSV) alınır, ödenince tarih ve dekont no girilir. Eksi ya da en düşük
  tutarın altındaki hakediş sonraki döneme devreder. Aylık stopaj / komisyon KDV dökümü muhasebeye CSV olarak alınır.
  Sürücü vergi bilgileri (basit / gerçek usul / şirket / muaf, VKN-TCKN, vergi dairesi) sürücü kartında. Sürücü uygulamasında
  *Kazanç › Sıradaki ödeme* ve *Hakedişlerim*. Ayrıntı: `docs/hakedis.md`.
- **Yolcu gelmedi iptal ücreti:** sürücü "geldim" dedikten 5 dk sonra, binme noktasına 250 m yakınken "Yolcu gelmedi" ile iptal eder;
  yolcuya 90 ₺ yansır. Kayıtlı kart varsa (iyzico kart saklama) otomatik çekilir, yoksa yolcunun cari hesabına borç yazılır; borç Ödeme
  ekranından ya da sonraki yolculukta ödenir. Tahsil edilen ücret bekleyen sürücünün hakedişine eklenir. Ayrıntı: `docs/iptal-ucreti.md`.
- **Hero Cüzdan (yolcu bakiyesi) ve kampanyaları:** yolcu Hero Cüzdan’a kartla bakiye yükler, yolculuğu bakiyeden öder. Yükleme tutarına göre kampanya
  kendiliğinden uygulanır: hediye bakiye (sabit ya da %) ve/veya sonraki N yolculukta %X indirim. Kampanyalar, sınırlar ve yolcu
  bakiyeleri: Yönetim › *Hero Cüzdan*. Bakiyeyle ödenen yolculuk kartla ödenmiş gibi hakedişe girer; indirim ve hediyeyi
  HeroTaksi karşılar. Ayrıntı: `docs/bakiye.md`.
- **Sürücü hesaplaşması:** Yönetim › Sürücü › *Ödeme ve hesap*. Bakiye = kartla tahsil − komisyon − vergi kesintisi ± düzeltme − sürücüye ödenen + sürücüden alınan.
- **APK imza anahtarı:** `docs/apk-imza.md`.
- **Google Play:** paketler `com.herotaksi.yolcu` ve `com.herotaksi.surucu`, hedef API 36, AAB GitHub Actions'tan iner; hesap silme uygulama içinde ve `hesap-sil.html`'de. Yayın rehberi: `docs/google-play.md`.

