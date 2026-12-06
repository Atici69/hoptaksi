# Hero Cüzdan: yolcu bakiyesi ve yükleme kampanyaları

InDrive'daki gibi yolcu uygulamaya önceden bakiye yükler, yolculuğu bakiyesinden öder. Her yükleme bir kampanyaya bağlanabilir:
"şu kadar yüklersen şu kadar hediye" ya da "şu kadar yolculukta şu yüzde indirim".

## Yolcu tarafı

- **Ödeme › Hero Cüzdan:** (ana ekranda da Hero Cüzdan kartı: bakiyesi olana bakiye ve indirim hakkı, olmayana kampanya) kullanılabilir bakiye (yüklenen + hediye), açık indirim hakları, yükleme kampanyaları, son hareketler.
- **Bakiye yükle:** kampanya kartından ya da hazır tutarlardan (varsayılan 250 / 500 / 1.000 ₺) seç ya da tutarı yaz.
  Ekran anında gösterir: kartından çekilecek tutar, hediye bakiye, indirim hakkı, yeni bakiye ve bir üst kampanyaya
  ne kadar kaldığı ("250 ₺ daha yüklersen → …").
- Ödeme kartla: iyzico Ödeme Formu ya da Sipay ödeme sayfası (3D Secure). iyzico'da kayıtlı kart varsa **"Kayıtlı kartla yükle"**
  tek dokunuşla çeker. Dönüş adresi `/?odeme=ok|hata&bakiye=1`.
- **Yolculuk sonunda "👛 Cüzdan":** tutar anında düşülür, önce hediye bakiye kullanılır. Bakiye yetmezse eksik tutar
  gösterilir ve "Bakiye yükle" düğmesi açılır; yükleme bitince aynı ödeme ekranına dönülür.
- Bakiyeyle ödemede açık iptal ücreti borcu da bakiyeden kapanır (`pax_charges.method = sonraki_bakiye`).

## Kampanya kuralları

| Alan | Anlamı |
| --- | --- |
| `min_amount` | Yükleme eşiği: bu tutar ve üstü |
| `bonus` | Sabit hediye bakiye (₺) |
| `bonus_pct`, `bonus_max` | Yüklenen tutarın yüzdesi kadar hediye, en fazla `bonus_max` ₺ (0 = sınırsız) |
| `disc_pct`, `disc_rides`, `disc_max`, `disc_days` | Sonraki `disc_rides` yolculukta %`disc_pct` indirim, yolculuk başı en fazla `disc_max` ₺, `disc_days` gün geçerli |
| `once` | Yolcu başına yalnız bir kez |
| `starts_at`, `ends_at`, `active` | Yayın aralığı ve açık/kapalı |

- Yüklenen tutarı geçmeyen **en yüksek eşikli** kampanya uygulanır (eşit eşikte hediyesi büyük olan). Kampanyalar birleşmez.
- Kampanya, yükleme başlarken belirlenir ve ödemeyle birlikte saklanır (`pax_payments.grant_json`); sonradan kampanya
  değişse de o yüklemenin hakkı değişmez. Uygulama gördüğü kampanyayı gönderir; arada değiştiyse sunucu `needConfirm` ile yeniden onay ister.
- **Yolculuk indirimi** uygulamadan ödenen (bakiye ya da kart) yolculuklarda geçerlidir. İlk yolculuk indirimiyle (%20, en fazla 100 ₺)
  birleşmez; büyük olan uygulanır. Kartla ödemede hak, ödeme onaylanınca düşer.
- Örnek kampanyalar (ilk kurulumda eklenir, panelden değiştirilir): 300 ₺ → +20 ₺ · 500 ₺ → +50 ₺ · 1.000 ₺ → +100 ₺ ve 5 yolculukta %10 (en fazla 50 ₺, 30 gün).

## Para akışı ve sürücü hakedişi

- Yükleme parası HeroTaksi'nin ödeme kuruluşu hesabına geçer. Bakiye yolcuya karşı **borçtur** (Yönetim › Hero Cüzdan › *Yolcu bakiyeleri*).
- Bakiyeyle ödenen yolculuk kartla ödenmiş gibi **HeroTaksi'de tahsil edilmiş** sayılır: sürücü taksimetre + bahşişin tamamını
  hakedişinde alır (komisyon ve stopaj kart yolculuğuyla aynı). İndirim ve hediye bakiyeyi HeroTaksi karşılar.
- Sürücü ekranında: "👛 Ücret yolcunun uygulama bakiyesinden ödendi. Yolcudan para alma."

## İade

- Yolcu kullanmadığı **yüklenen** bakiyenin iadesini isteyebilir (yasal metin: `iptal-iade.html` madde 5, 14 gün).
  Yönetici parayı karta (iyzico / Sipay panelinden) ya da IBAN'a gönderir, sonra Yolcu › Hero Cüzdan › **"İade edildi olarak düş"** ile kaydeder.
- Hediye bakiye ve indirim hakları iade edilmez. Yüklenmiş bakiyesi olan üye silinemez (önce iade).
- **Bakiye düzelt:** yönetici gerekçeyle hediye ya da yüklenen bakiyeyi artırıp azaltabilir (örn. şikâyet telafisi). Bakiye eksiye inemez.

## Ayarlar

Yönetim paneli › **Hero Cüzdan**: bakiye aç/kapat, en az / en fazla yükleme (100 / 5.000 ₺), bir yolcunun en yüksek bakiyesi
(10.000 ₺), hazır tutarlar. Bakiye kapatılınca yükleme ve bakiyeyle ödeme durur, bakiyeler korunur. Kartla ödeme kapalıysa yükleme yapılamaz.

## Veri

| Tablo / sütun | İş |
| --- | --- |
| `passengers.wallet_cash`, `wallet_bonus` | Yüklenen ve hediye bakiye (koşullu `UPDATE` ile düşülür; eksiye inmez) |
| `wallet_tx` | Hareketler: `yukleme`, `hediye`, `yolculuk`, `iade`, `duzeltme` |
| `wallet_campaigns`, `wallet_config` | Kampanyalar ve ayarlar |
| `pax_perks` | Yolculuk indirimi hakları (kalan yolculuk, son gün) |
| `pax_payments` (`kind = 'bakiye'`) | Kartla yükleme ödemeleri (borç ödemeleriyle aynı tablo) |
| `rides.payment = 'bakiye'`, `wallet_cash`, `wallet_bonus`, `perk_id`, `perk_disc` | Bakiyeyle ödenen yolculuk |

## Uçlar

| Uç | İş |
| --- | --- |
| `GET /api/wallet/campaigns` | Herkese açık kampanya listesi (kampanyalar sayfası) |
| `GET /api/p/wallet` | Yolcu: bakiye, haklar, kampanyalar, hareketler, ayarlar |
| `POST /api/p/wallet/topup` | Yolcu: `amount`, `saved` (kayıtlı kartla), `campaign_id` (gördüğü kampanya) |
| `POST /api/ride/pay` `payment: 'bakiye'` | Yolculuğu bakiyeyle öde (yetmezse 402 + `short`) |
| `GET /api/admin/wallet` | Yönetici: özet, kampanyalar, son yüklemeler |
| `POST /api/admin/wallet/config` · `/campaign` · `/campaign/delete` | Ayarlar ve kampanya yönetimi |
| `POST /api/admin/passenger/wallet` | `cash`, `bonus` (±), `kind` = `duzeltme` · `iade`, `note` |

Test: `node tests/wallet.mjs` (sunucu `SIPAY_TEST=1 IYZICO_TEST=1` ile; 1313 ₺ yükleme taklitte reddedilir).

## Tanıtım

- Uygulama ana ekranı: Hero Cüzdan kartı (`walletBanner`).
- Tanıtım sitesi: 2. slayt "Bakiye yükle, hediye kazan", Ödeme yöntemleri ve Kampanyalar bölümlerinde Hero Cüzdan;
  rakamlar `https://app.herotaksi.com.tr/api/wallet/campaigns`'tan gelir (ulaşılamazsa varsayılan metin kalır).
- `kampanyalar.html#cuzdan`: güncel cüzdan kampanyaları ve koşullar.

## Not

Bakiye yalnız HeroTaksi yolculuklarında kullanılan kapalı devre ön ödemedir. Yüklemeler lisanslı ödeme kuruluşu üzerinden alınır;
bakiye üst sınırı (varsayılan 10.000 ₺) panelden ayarlanır.
