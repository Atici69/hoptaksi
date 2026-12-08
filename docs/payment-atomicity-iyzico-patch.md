# Ödeme atomikliği + iyzico sıkılaştırma (§6.1 + §6.2)

Bu yama, repo'nun main dalındaki server/worker.js (PR #67 sonrası sürüm) üzerine uygulanır.
Değişiklikler yerel olarak test edildi: wallet 61/61, payment 24/24, paxcancel 19/19, func 45/45 geçti.

## Değişiklikler

1. iyzico sıkılaştırma (3 yerde):
   - `String(dd.fraudStatus) !== '-1'` → `=== '1'` (iyzico yalnız '1' onaylı sayar)
   - `(!d.paymentStatus || d.paymentStatus === 'SUCCESS')` → `d.paymentStatus === 'SUCCESS'`

2. settleCharges: çok adımlı UPDATE'ler D1 batch() ile tek transaction'a taşındı.

3. Bakiye ödeme akışı: wallet debit + ride update aynı batch içinde atomik hale getirildi;
   yarış durumunda manuel iade korundu (walletCredit geri çağrılır).
