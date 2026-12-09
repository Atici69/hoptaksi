# Ödeme ve cüzdan atomikliği — uygulanmış düzeltmeler

Bu dosya daha önce hazırlanmış bir yama notuydu. İçindeki eski diff artık uygulanacak talimat değildir; düzeltmeler `server/worker.js` içinde `fix/full-audit-2026-12-09` dalına işlendi.

## Uygulanan kontroller

1. **iyzico onayı:** Yolculuk ödemesi, bakiye yüklemesi ve kayıtlı karttan tahsilat yalnızca `status=success`, `paymentStatus=SUCCESS`, `fraudStatus=1` ve tutar eşleşmesi birlikte sağlanırsa başarılı sayılır.
2. **Cüzdanla yolculuk:** Yolcu bakiyesinin düşülmesi ve yolculuğun `paid=1` yapılması tek D1 batch transaction içindedir. Eşzamanlı çift istek aynı yolculuk için ikinci tahsilat yapamaz.
3. **Bakiye yükleme:** Ödeme kaydının başarıya alınması, cüzdana para/bonus yazılması, hareket defteri ve kampanya haklarının eklenmesi tek transaction içinde yürür. Yinelenen sağlayıcı dönüşü ikinci kez bakiye yüklemez.
4. **İptal borçları:** Birden fazla borç kaleminin ödenmiş duruma geçirilmesi tek transaction içinde yapılır.
5. **Kartla borç ödeme:** Ödeme kaydı ve ona bağlı borç kalemleri aynı transaction içinde güncellenir; işlem yarıda kalırsa ödeme başarı kaydı da geri alınır.
6. **Natro uyumluluğu:** Natro SQLite adaptöründeki `DB.batch()` artık `BEGIN IMMEDIATE / COMMIT / ROLLBACK` ile D1'in transaction davranışını taklit eder.

## Regresyon testleri

- `tests/wallet.mjs`: bakiye yükleme, yinelenen callback, bakiye ile ödeme, kampanya, bakiye yetersizliği ve eşzamanlı çift ödeme senaryoları.
- `tests/worker-security-static.mjs`: iyzico fraud durumu ve ödeme transaction kontrolleri.
- `tests/natro-d1.mjs`: Natro batch işlemi hata aldığında önceki yazımların geri alındığını doğrular.

Bu değişiklikler için PR #76 CI sonuçları kontrol edilmelidir. Canlı iyzico/Sipay hesaplarıyla gerçek tahsilat testi yapılmış sayılmaz.
