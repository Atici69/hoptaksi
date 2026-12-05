# Yolcu gelmedi iptal ücreti ve yolcu cari hesabı

## Akış

1. Sürücü binme noktasına gelip **"Yolcuya geldim"** der; geliş zamanı (`rides.arrived_at`) kaydedilir.
2. Yolcu ekranında: *"Sürücün seni bekliyor. SS:DD'e kadar araca binmezsen sürücü çağrıyı iptal edebilir ve 90 ₺ iptal ücreti yansır."*
3. Sürücü ekranında **"Yolcu gelmedi"** düğmesi geri sayımla kilitli durur; bekleme süresi (varsayılan 5 dk) dolunca açılır.
4. Sürücü basınca sunucu şunları denetler:
   - yolculuk "geldi" durumunda ve bu sürücünün,
   - "geldim"den bu yana en az bekleme süresi geçmiş,
   - sürücü binme noktasına en fazla 250 m yakın (gönderilen ya da son bilinen konum).
5. Yolculuk iptal edilir (`no_show = 1`) ve yolcuya **iptal ücreti** yazılır (`pax_charges`):
   - **Kayıtlı kart varsa** iyzico'dan kayıtlı kartla 3D'siz çekilir (`/payment/auth`, `cardUserKey + cardToken`).
   - **Kart yoksa ya da çekim reddedilirse** yolcunun **cari hesabına borç** yazılır (hata nedeni saklanır).
6. Yolcuya bildirim gider; uygulama açılınca iptal kartı ve Ödeme sekmesinde kırmızı "!" görünür.

Sürücünün normal "Yolculuğu iptal et" düğmesi ücretsizdir.

## Borcun kapanması

| Yol | Nasıl | `method` |
| --- | --- | --- |
| Otomatik | iptal anında kayıtlı karttan | `kart_oto` |
| Ödeme ekranı | yolcu "Kayıtlı kartla öde" ya da "Kartla öde" (iyzico / Sipay sayfası) | `kart` |
| Sonraki yolculuk · kart | borç sepete "Önceki iptal ücreti" kalemi olarak eklenir | `sonraki_kart` |
| Sonraki yolculuk · nakit | yolcu taksimetre + borcu sürücüye elden öder; sürücü ekranında "… ₺ tahsil et" | `sonraki_nakit` |
| Yönetici | Yolcu › Cari hesap › "Elden alındı" / "Karttan çek" / "Sil" (gerekçeyle) | `yonetici_nakit` |

## Sürücü hakedişi

- Tahsil edilen ücretin **sürücü payı** (varsayılan %100) bekleyen sürücünün hakedişine "Yolcu gelmedi iptal ücretleri"
  satırıyla eklenir ve stopaj matrahına girer. Ücret tahsil edilmeden (borç açıkken) sürücüye geçmez.
- Borç sonraki yolculukta **nakit** alınırsa para o yolculuğun sürücüsündedir ve HeroTaksi'ye aittir: onun hakedişinden
  "Yolcudan HeroTaksi adına nakit alınan önceki iptal ücretleri" olarak düşülür.
- Sürücü hesap bakiyesi bu iki kalemi de içerir.

## Kayıtlı kart

- Kart, iyzico ödeme formunda yolcu **"kartımı kaydet"**i seçerse iyzico'da saklanır; iyzico'nun döndürdüğü `cardUserKey`,
  `cardToken`, kart türü ve son 4 hane yolcuya kaydedilir. Kart numarası HeroTaksi'ye gelmez.
- **Önemli:** iyzico'da ödeme formu üzerinden kart saklama ve kayıtlı kartla 3D'siz çekim işyerine özel açılan özelliklerdir.
  Açtırmak için iyzico'ya (entegrasyon@iyzico.com) yazılmalı: *"Checkout Form'da kart saklama ve kayıtlı kartla NON3D
  çekim (iptal ücreti için) açılsın."* Açılana kadar kart kaydedilmez, ücretler cari hesaba yazılır; hiçbir şey bozulmaz.
- Sipay ödeme bağlantısında kart saklama yoktur; Sipay kullanılırken iptal ücretleri cari hesaba yazılır.
- Yolcu kayıtlı kartını Ödeme ekranından silebilir (iyzico'dan da silinir). Yönetici kart jetonunu göremez, yalnız tür ve son 4 hane.

## Ayarlar

Yönetim paneli › Ayarlar › **İptal ücreti · yolcu gelmedi**: aç / kapat, tutar (90 ₺), en az bekleme (5 dk),
binme noktasına en fazla uzaklık (250 m), sürücünün payı (%100).

Yasal metinler: `iptal-iade.html` (madde 1), `kullanim-kosullari.html` (madde 4), `gizlilik.html` (kayıtlı kart).
Metinlerde tutar ve süre "şu an 90 ₺ / 5 dakika" diye yazılı; ayar değişirse bu sayfaları da güncelle.

## Uçlar

| Uç | İş |
| --- | --- |
| `GET /api/driver/config` | sürücü: ücret, bekleme, uzaklık, sürücü payı |
| `POST /api/driver/ride/noshow` | sürücü: yolcu gelmedi iptali (`id`, `lat`, `lon`) |
| `GET /api/p/account` | yolcu: borç, açık kalemler, geçmiş, kayıtlı kart |
| `POST /api/p/debt/pay` | yolcu: borcu öde (`saved: true` kayıtlı kartla) |
| `POST /api/p/card/delete` | yolcu: kayıtlı kartı sil |
| `GET/POST /api/admin/fees` | yönetici: ayarlar ve özet |
| `POST /api/admin/charge` | yönetici: `action` = `nakit` · `kart` · `sil` |

Test: `node tests/noshow.mjs` (41 kontrol).
