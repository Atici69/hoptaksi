# Ödeme: nakit ve kredi kartı (iyzico)

Yolcu yolculuk sonunda iki yöntemden birini seçer:

| Yöntem | Nasıl çalışır |
| --- | --- |
| **Nakit** | Yolcu onaylar, taksimetre tutarını (+ bahşiş) sürücüye elden öder. Sürücü ekranında "Yolcu nakit ödeyecek: … ₺ tahsil et" görünür. |
| **Kredi kartı** | Uygulama iyzico'nun 3D Secure ödeme sayfasını açar. Kart bilgisi HeroTaksi'ye hiç gelmez. iyzico sonucu sunucuya döner, sunucu sonucu iyzico'dan tekrar sorgulayıp tutar ve yolculuk eşleşirse yolculuğu "ödendi" sayar. Sürücü ekranında "Ücret kartla ödendi, yolcudan para alma" görünür. |

- Kart reddedilirse yolcu aynı ekrana döner; tekrar deneyebilir ya da nakde geçebilir.
- **İlk yolculuk kampanyası** (%20, en fazla 100 ₺) yalnız kredi kartıyla ödenen ilk yolculukta kendiliğinden düşülür.
  Farkı HeroTaksi karşılar; sürücünün taksimetre tutarı ve kazancı değişmez.
- Kartla tahsil edilen tutar HeroTaksi'nin iyzico hesabına geçer; sürücü ayrıntısında ve sürücünün Kazanç ekranında
  "kartla ödenen (hakedişine aktarılır)" olarak görünür. Sürücüye aktarım, sürücünün ödeme yöntemine (IBAN / Papara) göre yapılır.
- Cüzdan ve araçta POS seçenekleri kaldırıldı.

## Neden iyzico (Sipay ile karşılaştırma, Aralık 2026)

| | iyzico | Sipay |
| --- | --- | --- |
| Yayımlanan oran | %4,29 + 0,25 ₺ (BSMV dahil, aylık 20.000 ₺ üstü); pazarlıkla düşer | Yayımlanmış oran yok, teklifle |
| Hazır ödeme sayfası (kart verisi bizde değil) | Ödeme Formu (Checkout Form) | Var (Sipay ile ödeme / ödeme linki); doğrudan API'de kart numarası sunucumuzdan geçer |
| Test ortamı | Kendi başına açılan sandbox hesabı, anında test anahtarı | provisioning.sipay.com.tr, test bilgileri Sipay'den |
| Sürücülere pay dağıtımı (ileride) | Pazaryeri (alt üye işyeri) ürünü | Var |
| Ön provizyon (tutarı bloke et, sonra çek) | API ile var | Var |

Kart verisinin HeroTaksi sunucusundan geçmemesi, kendi kendine açılan test ortamı ve daha önce iyzico kararı alınmış olması nedeniyle
iyzico eklendi. Sipay'den daha düşük oran teklifi gelirse ödeme kodu tek bir yerde (`server/worker.js` → `iyzico`, `/api/ride/pay`,
`/api/pay/iyzico/callback`) toplandığı için sağlayıcı değiştirmek küçük bir iştir.

## Açmak için

1. **Test:** https://sandbox-merchant.iyzipay.com adresinden ücretsiz sandbox hesabı aç → Ayarlar › Firma Ayarları'ndan API anahtarı ve gizli anahtarı al.
2. GitHub › Settings › Secrets and variables › Actions:
   - `IYZICO_API_KEY` = API anahtarı
   - `IYZICO_SECRET_KEY` = gizli anahtar
   - `IYZICO_BASE_URL` = boş bırak (test: `https://sandbox-api.iyzipay.com`) · canlıda `https://api.iyzipay.com`
3. "Cloudflare'e yayınla" işini çalıştır. Yönetim paneli › Ayarlar › **Kredi kartıyla ödeme** kartında durum "Açık · test" olur.
4. Test kartı (iyzico sandbox): `5528 7900 0000 0008`, son kullanma ileri bir tarih, CVC `123`, 3D şifresi sayfada yazar.
5. **Canlı:** iyzico'ya kurumsal başvuru → canlı anahtarları aynı gizli değişkenlere yaz, `IYZICO_BASE_URL=https://api.iyzipay.com` ekle, yayını yeniden çalıştır.

Anahtarlar yokken kredi kartı seçeneği soluk görünür ("yakında"), yolcular nakit öder; hiçbir şey bozulmaz.

iyzico'nun ödeme sonucunu gönderdiği adres: `https://app.herotaksi.com.tr/api/pay/iyzico/callback`

## Uçlar

| Uç | Ne yapar |
| --- | --- |
| `POST /api/ride/pay` | `{id, tip, stars, payment:'nakit'\|'kart'}` · kartta yanıt `{url}` (iyzico ödeme sayfası), yolcu girişi gerekir |
| `POST /api/pay/iyzico/callback` | iyzico dönüşü (`token`); doğrular, `/?odeme=ok\|hata&ride=…` adresine yönlendirir |
| `GET /api/auth/options` | `card: true/false` · kart ödemesi açık mı |
| `GET /api/p/me` | `promo` · ilk yolculuk indirimi hakkı |
