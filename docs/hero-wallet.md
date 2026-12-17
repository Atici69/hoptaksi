# Hero Cüzdan — sürücü cari hesabı

## İş kuralı

Hero Cüzdan, sürücünün platform içindeki cari hesabıdır. Günlük hakedişler sürücünün banka hesabına otomatik gönderilmez; cüzdan bakiyesinde birikir.

1. **Günlük kapanış:** Her gün İstanbul saatiyle 03:00'te önceki 03:00–03:00 arasındaki 24 saatlik dönem kapanır.
2. **Cari ekstre:** Tamamlanmış ve önceki hakedişe girmemiş yolculuklar; komisyon, KDV, stopaj, iptal ücretleri, devir ve onaylı düzeltmelerle hesaplanır.
3. **Cüzdana aktarım:** Pozitif net hakediş aynı kapanışta Hero Cüzdan bakiyesine otomatik yazılır. Her hakediş payout_id üzerinden tekil ledger kaydıyla korunur; tekrar çalışan cron aynı tutarı ikinci kez ekleyemez. Sıfır/negatif bakiye cüzdana aktarılmaz; mevcut hakediş/devir muhasebe kuralı uygulanır.
4. **Sürücü çekimi:** Sürücü cüzdanında bulunan bakiyeden istediği tutarı kendisi girer. Girilen tutar cüzdandan düşecek toplam tutardır. Her çekimde 10 TL banka masrafı bu tutardan düşülür:
   - Sürücü 1.500 TL girerse cüzdanından 1.500 TL düşer.
   - Bankaya gönderilecek net tutar 1.490 TL olur.
   - Cüzdan bakiyesi yetersizse talep reddedilir; negatif bakiye oluşturulmaz.
5. **İşlem hedefi:** İstanbul saatiyle hafta içi 09:00–17:00 arası açılan talepler için en geç 1 saatlik işlem hedefi kaydedilir. Mesai öncesi, mesai sonrası, hafta sonu ve resmî tatilde açılan talepler ilk iş günü 09:00 için planlanır.
6. **Yönetim kuyruğu:** Talep yönetim panelindeki Hero Cüzdan çekim kuyruğuna düşer. Yönetici, bankacılık kanalından transferi tamamladıktan sonra dekont/işlem numarasıyla talebi “Gönderildi” olarak kapatır. Reddedilen talepte tutarın tamamı cüzdana iade edilir.

## Önemli operasyon notu

Banka transferi bu sürümde doğrudan bir banka API'si üzerinden otomatik yapılmaz. Uygulama; talebi, 10 TL masrafı, net gönderim tutarını, işlem hedefini, yönetim kuyruğunu ve durum bildirimlerini yönetir. Gerçek havale/EFT, yetkili yönetici tarafından bankacılık kanalında yapılır ve ardından panelden kapatılır. Banka entegrasyonu eklenmeden sürücüye otomatik transfer yapıldığı söylenmemelidir.

## Sürücü uygulaması

- Menüde **Hero Cüzdan** bulunur.
- Kullanıcı güncel çekilebilir bakiyeyi, cüzdan hareketlerini ve son çekim taleplerini görür.
- Çekim alanında girilen tutar, masraf ve bankaya gidecek net tutar açıkça gösterilir.
- IBAN, yönetim tarafından sürücü hesabında doğrulanmış olmalıdır.
- Ödeme talebi alındı, bankaya gönderildi veya reddedildi durumları bildirim olarak sürücüye iletilir.

## Veri modeli

- driver_wallets: sürücü başına tek bakiye satırı.
- driver_wallet_tx: hakediş kredisi, banka çekimi ve reddedilen çekim iadesi hareket defteri.
- driver_withdrawals: çekim talebi, masraf, net gönderim tutarı, IBAN anlık görüntüsü, planlanan işlem zamanı ve durum.
- payouts: günlük cari ekstre/hakediş kaydı. Cüzdana aktarılan hakedişin durumu cuzdana_aktarildi olur.

## API

| Uç | İş |
| --- | --- |
| GET /api/driver/wallet | Bakiye, son cüzdan hareketleri ve çekim talepleri |
| POST /api/driver/wallet/withdraw | Sürücünün tutar girerek çekim talebi oluşturması |
| GET /api/admin/driver-wallet/withdrawals | Yönetim çekim kuyruğu |
| POST /api/admin/driver-wallet/withdrawal/paid | Banka transferi tamamlandıktan sonra talebi kapatma |
| POST /api/admin/driver-wallet/withdrawal/reject | Talebi reddetme ve tutarı cüzdana iade etme |

## Güvenlik ve muhasebe

- Sürücü yalnızca kendi cüzdanını ve kendi çekim kayıtlarını okuyabilir.
- Çekim talebi sürücü kimliği doğrulanarak oluşturulur; tutar sunucuda doğrulanır.
- Bakiye düşümü, çekim talebi ve ledger hareketi D1 batch içinde birlikte yürütülür.
- Her hakedişin tekil payout kimliği, mükerrer cüzdan kredisi oluşmasını engeller.
- Her çekim talebinde cüzdandan düşülen brüt tutar, 10 TL masraf ve bankaya gönderilecek net tutar ayrı saklanır.
- Reddedilen talep tam brüt tutarla cüzdana iade edilir; iade ledger kaydı tekildir.
- Yolculuk ve vergi hesaplarının kaynağı hakediş/cari ekstre kayıtlarıdır; bildirim kutusunu temizlemek bu muhasebe kayıtlarını silmez.

## Test

- Statik kurallar: node tests/driver-wallet-static.mjs
- Hakediş regresyonu: node tests/payouts.mjs