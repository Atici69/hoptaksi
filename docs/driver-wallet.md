# Hero Cüzdan — sürücü cari hesabı

Bu belge yalnızca **sürücü uygulamasındaki Hero Cüzdan** içindir. Yolcu uygulamasındaki bakiye/cüzdan akışı ve Tiko Wallet bu kapsamda değildir.

## Güncel iş kuralı

1. Her gün İstanbul saatiyle **03:00'te** önceki 03:00–03:00 arası 24 saatlik dönem kapanır.
2. Tamamlanmış yolculuklar, kart/bakiye tahsilatları, nakit komisyonları, iptal ücretleri, stopaj, komisyon KDV'si, düzeltmeler ve önceki dönem devirleri mevcut hakediş hesaplayıcısıyla netleştirilir.
3. Pozitif net tutar, sürücünün kullanılabilir Hero Cüzdan bakiyesine tekilleştirilmiş ledger kaydıyla aktarılır. Sıfır veya negatif tutar cüzdana yazılmaz; sonraki döneme devreder.
4. Günlük cüzdan aktarımı bankaya ödeme değildir. Bakiye sürücünün cüzdanında birikir.
5. Sürücü dilediği zaman kısmi veya tam tutar için para çekme talebi açabilir.

## 10 TL banka masrafı

Girilen tutar, cüzdandan düşecek toplam tutardır. Sabit **10 TL** banka masrafı bu tutarın içinden kesilir.

| Sürücünün talebi | Cüzdandan düşen | Bankaya gönderilecek |
| ---: | ---: | ---: |
| 1.500 TL | 1.500 TL | 1.490 TL |
| 1.000 TL | 1.000 TL | 990 TL |

Talep oluşturulunca toplam tutar cüzdanın kullanılabilir bakiyesinden hemen rezerve edilir. Böylece aynı bakiye ikinci kez çekilemez.

## Banka transfer hedef zamanı

- Hafta içi 09:00–17:00 arasında açılan talep için hedef: talep saatinden itibaren en geç 1 saat.
- Mesai dışında, hafta sonu veya resmî tatilde açılan talep için hedef: ilk banka iş günü 09:00.
- Resmî tatil hesabında mevcut yönetim paneli tatil takvimi kullanılır.

**Entegrasyon sınırı:** Mevcut kod talebi kaydeder, hedef zamanı hesaplar ve yönetim panelinde ödeme kuyruğuna koyar. Bankaya gerçek transferi kendiliğinden başlatan bir banka/ödeme kuruluşu payout API'si henüz bağlı değildir. Bu nedenle yönetici transferi banka panelinden tamamlayıp banka referansını kaydeder. Otomatik banka transferi ve 1 saatlik fiilî SLA, sağlayıcının payout API'si, yetkisi ve gerçek ortam testleri tamamlanmadan garanti edilmiş sayılmaz.

## Durumlar ve muhasebe

- pending: talep alındı; tutar cüzdandan rezerve edildi.
- processing: yönetici transferi işleme aldı.
- paid: banka transferi yapıldı ve referans kaydedildi.
- failed: transfer başarısız; talep tutarının tamamı cüzdana geri yatırıldı ve iade ledger kaydı oluşturuldu.

Tüm kazanç ve çekim hareketleri driver_wallet_tx içinde tutulur. Günlük hakediş kredisi, çekim rezervasyonu ve başarısız çekim iadesi idempotency anahtarıyla tekilleştirilir. Sürücü cüzdanı eksiye düşürülemez.

Mevcut, daha önce onaylanmış fakat henüz ödenmemiş eski banka hakedişleri otomatik olarak cüzdana taşınmaz. Çifte ödeme riskini önlemek için bu kayıtlar yayın öncesi muhasebe mutabakatıyla ayrı değerlendirilmelidir. Aynı sürücüde farklı bir döneme ait açık eski taslak hakediş varsa günlük cüzdan kapanışı o sürücüyü atlar; taslak önce yönetim tarafından mutabık hale getirilmelidir. Bu koruma, aynı yolculukların hem eski banka hakedişine hem Hero Cüzdanına yazılmasını önler.

## API

| Uç | İş |
| --- | --- |
| GET /api/driver/wallet | Bakiye, hareketler, çekim talepleri |
| POST /api/driver/wallet/withdraw | Tutar ve idempotency anahtarıyla çekim talebi |
| GET /api/admin/driver-withdrawals | Yönetici ödeme kuyruğu |
| POST /api/admin/driver-withdrawal/processing | Talebi işlemde işaretle |
| POST /api/admin/driver-withdrawal/paid | Banka referansıyla tamamla |
| POST /api/admin/driver-withdrawal/failed | Başarısız talebi cüzdana iade et |
| POST /api/admin/driver-wallet/adjust | Gerekçeli yönetici bakiye düzeltmesi |

## Tablolar

- driver_wallets: kullanılabilir bakiye.
- driver_wallet_tx: hareket defteri ve idempotency anahtarları.
- driver_withdrawals: çekim tutarı, 10 TL masraf, bankaya gidecek tutar, IBAN anlık görüntüsü, durum, hedef zaman ve referans.

Testler: node tests/driver-wallet.mjs ve node tests/driver-wallet-static.mjs.
