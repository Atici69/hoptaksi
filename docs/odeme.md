# Ödeme: nakit ve kredi kartı (iyzico ya da Sipay)

## iyzico (önerilen · anahtarlar yönetim panelinden)

1. iyzico panelinde **Ayarlar › Firma Ayarları**'ndan **API anahtarı** ve **Gizli anahtar**ı kopyala
   (test için sandbox-merchant.iyzipay.com; test anahtarları `sandbox-` ile başlar).
2. Yönetim paneli › **Ayarlar › Kredi kartıyla ödeme**: anahtarları yapıştır, ortamı seç (Test / Canlı),
   sağlayıcıyı **iyzico** yap, **Kaydet**. Anahtarlar kaydedilmeden önce iyzico'da denenir; yanlışsa kaydedilmez.
3. iyzico'nun yolcuyu döndürdüğü adres kendiliğinden gönderilir: `https://app.herotaksi.com.tr/api/pay/iyzico/callback`.
4. Gizli anahtar veritabanında tutulur ve panele bir daha gönderilmez; panelde yalnızca API anahtarının başı/sonu görünür.
   İstersen panel yerine `IYZICO_API_KEY`, `IYZICO_SECRET_KEY`, `IYZICO_BASE_URL` gizli değişkenleri de kullanılabilir (panelde anahtar varsa panelinki geçerlidir).
5. Sağlayıcı seçimi: **Otomatik** (önce iyzico, yoksa Sipay), **iyzico**, **Sipay** ya da **Kapalı** (yalnız nakit).
6. iyzico test kartı: 5528 7900 0000 0008 · son kullanma ileri bir tarih · CVC 123 · 3D şifresi 283126.

Ödeme akışı iki sağlayıcıda aynıdır: yolcu kartını sağlayıcının 3D Secure sayfasında girer; sunucu dönüşte sonucu
sağlayıcıdan sorgular, tutar ve yolculuk eşleşirse "ödendi" sayar. Her yolculukta hangi sağlayıcıyla ödendiği (`pay_provider`) saklanır.

> **Canlı iyzico notu:** iyzico gerçek TCKN ister. 10 Aralık 2026'da gizlilik politikası TCKN toplanmasını kapsayacak şekilde güncellendi ve kod eklendi: yolcu TCKN'yi Hesap ekranından girer, numara `IDENTITY_ENCRYPTION_KEY` ile şifreli saklanır, uygulamada maskeli görünür. TCKN yoksa ödeme `need_identity` koduyla reddedilir ve uygulama Hesap ekranını önerir. Anahtar tanımlı değilse kaydetme `503` ile kapalıdır. Ayrıntı: `docs/SECURITY-HARDENING.md` › *T.C. kimlik numarası (TCKN): metin ve kod durumu*.

## Sipay

Yolcu yolculuk sonunda iki yöntemden birini seçer:

| Yöntem | Nasıl çalışır |
| --- | --- |
| **Nakit** | Yolcu onaylar, taksimetre tutarını (+ bahşiş) sürücüye elden öder. Sürücü ekranında "Yolcu nakit ödeyecek: … ₺ tahsil et" görünür. |
| **Kredi kartı** | Sunucu Sipay'de ödeme bağlantısı oluşturur (`/ccpayment/purchase/link`), uygulama Sipay'in 3D Secure ödeme sayfasını açar. Kart bilgisi HeroTaksi'ye hiç gelmez. Sipay yolcuyu `/api/pay/sipay/return` adresine döndürür; sunucu sonucu Sipay'den (`/ccpayment/api/checkstatus`) sorgular, tutar ve fatura numarası eşleşirse yolculuğu "ödendi" sayar. Sürücü ekranında "Ücret kartla ödendi, yolcudan para alma" görünür. |

- Kart reddedilirse ya da yolcu vazgeçerse aynı ekrana döner; tekrar deneyebilir ya da nakde geçebilir.
- Her deneme yeni bir fatura numarası (`invoice_id`) alır; nakde geçilince bekleyen kart denemesinin bağı kesilir.
- **İlk yolculuk kampanyası** (%20, en fazla 100 ₺) uygulamadan (kredi kartı ya da bakiye) ödenen ilk yolculukta kendiliğinden düşülür.
  Bakiye yükleme kampanyasından kazanılan yolculuk indirimiyle birleşmez, büyük olan uygulanır (`docs/bakiye.md`).
  Farkı HeroTaksi karşılar; sürücünün taksimetre tutarı ve kazancı değişmez.
- Kartla tahsil edilen tutar HeroTaksi'nin Sipay hesabına geçer; sürücü ayrıntısında ve sürücünün Kazanç ekranında
  "kartla ödenen (hakedişine aktarılır)" olarak görünür. Sürücüye aktarım sürücünün ödeme yöntemine (IBAN / Papara) göre yapılır.

## Açmak için

1. Sipay'e üye işyeri başvurusu yap (sipay.com.tr). Sipay test ve canlı ortam için şu üç bilgiyi verir:
   **App ID**, **App Secret**, **Merchant Key**.
2. GitHub › Settings › Secrets and variables › Actions:
   - `SIPAY_APP_ID`
   - `SIPAY_APP_SECRET`
   - `SIPAY_MERCHANT_KEY`
   - `SIPAY_BASE_URL` = boş bırak (test: `https://provisioning.sipay.com.tr`) · canlıda `https://app.sipay.com.tr`
3. "Cloudflare'e yayınla" işini çalıştır. Yönetim paneli › Ayarlar › **Kredi kartıyla ödeme** kartında durum "Açık · test" olur.
4. Test kartları Sipay belgesinde: https://apidocs.sipay.com.tr/test-cards-2130967m0
5. Canlıya geçerken canlı bilgileri aynı gizli değişkenlere yaz, `SIPAY_BASE_URL=https://app.sipay.com.tr` ekle, yayını yeniden çalıştır.
6. Sipay panelinde IP kısıtlaması açıksa Cloudflare çıkış IP'leri sabit olmadığı için kısıtlamayı kapalı bırak ya da Sipay'le konuş.

Bilgiler eklenene kadar kredi kartı seçeneği "yakında" olarak soluk görünür, yolcular nakit öder; hiçbir şey bozulmaz.

Sipay'in yolcuyu döndürdüğü adres: `https://app.herotaksi.com.tr/api/pay/sipay/return` (başarı `?r=ok`, vazgeçme `?r=iptal`).

## Güvenlik

- Sipay'e giden istekler `app_id` + `app_secret` ile alınan jetonla (2 saat geçerli, 100 dakikada yenilenir) yapılır.
- Durum sorgusundaki `hash_key`, Sipay belgesindeki algoritmayla üretilir (AES-256-CBC; anahtar `sha256(sha1(app_secret) + salt)`
  ilk 32 karakteri). Kod, Sipay belgesindeki örnek `hash_key`'i doğru çözdüğü doğrulanarak yazıldı.
- Dönüş adresine gelen `status` değerine tek başına güvenilmez; sonuç her zaman sunucudan Sipay'e sorulur.

## Neden Sipay (iyzico ile karşılaştırma, Aralık 2026)

İlk olarak iyzico eklendi, karşılaştırmadan sonra Sipay'e geçildi:

| | iyzico | Sipay |
| --- | --- | --- |
| Yayımlanan oran | %4,29 + 0,25 ₺ (BSMV dahil, aylık 20.000 ₺ üstü) | Yayımlanmış oran yok, teklifle; aidat yok |
| Para hesaba geçişi | Ertesi gün seçeneği | Ertesi gün |
| Hazır ödeme sayfası | Ödeme Formu | Ödeme bağlantısı (purchase/link) |
| Ön provizyon (tutarı bloke et, sonra çek) | API ile var | Var |

## Uçlar

| Uç | Ne yapar |
| --- | --- |
| `POST /api/ride/pay` | `{id, tip, stars, payment:'nakit'\|'kart'}` · kartta yanıt `{url}` (Sipay ödeme sayfası), yolcu girişi gerekir |
| `GET/POST /api/pay/sipay/return` | Sipay dönüşü (`invoice_id`); Sipay'den doğrular, `/?odeme=ok\|hata&ride=…` adresine yönlendirir |
| `GET /api/auth/options` | `card: true/false` · kart ödemesi açık mı |
| `GET /api/p/me` | `promo` · ilk yolculuk indirimi hakkı |
