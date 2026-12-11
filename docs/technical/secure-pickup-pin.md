# Güvenli biniş kodu — uygulama ve yayın kapısı

## Uygulanan değişiklikler
- Yeni kabul edilen çağrılar ve sürücüye atanmış rezervasyonlar için altı haneli kod Web Crypto ile üretilir.
- Kod yolcu ekranındaki sürücü/buluşma kartında gösterilir. Yolcuya kodu yalnızca araca binerken sürücüye söylemesi gerektiği belirtilir.
- Sürücü, yolcunun ekranındaki kodu girmeden yolculuğu başlatamaz. Sunucu doğrulaması `POST /api/ride/status` durum geçişinde, `startTrip` çağrısından önce yapılır.
- Kod sürücü `publicRide` yanıtlarından ve kabul yanıtından çıkarılır; yalnızca yolcuya dönen yolculuk verisinde bulunur.
- Yolcunun `POST /api/ride/start` isteği artık yolculuk başlatamaz. Yolcu arayüzündeki eski çağrı, sürücü tarafından başlatılan durumu izleme davranışına zarar vermeden 403 alır.
- Önceden kabul edilmiş, dört haneli kod taşıyan yolculuklar için geçiş uyumluluğu korunur. Yeni kodlar altı hanelidir.

## Güvenlik sınırı / kalan doğrulamalar
Yanlış PIN denemeleri mevcut D1 `rate_hits` tablosunda, Worker örnekleri arasında ortak sayaçla izlenir. Aynı yolculuk ve sürücü için 10 dakikalık pencerede beş hatalı denemeden sonra yeni denemeler engellenir; doğru kod girildiğinde sayaç temizlenir. Yeni tablo veya şema değişikliği gerektirmez.

Üretim yayını öncesi:
1. CI statik kontrolü ve gerçek Worker entegrasyon testleri geçmeli.
2. Mevcut D1 `rate_hits` tablosunun canlı ortamda hazır olduğu dağıtım öncesi kontrol edilmeli; bu dal canlı DB üzerinde değişiklik yapmaz.
3. Android/iOS WebView'de yolcu PIN gösterimi ve sürücü PIN girişi fiziksel cihazlarda doğrulanmalı.

## Canlı sistem güvenliği
Bu dalda üretim veritabanına, D1'e, SQLite'a veya canlı Worker'a dokunulmadı. Kod yalnızca feature branch üzerindedir. Üretime alma bu güvenlik kapıları tamamlanana kadar yapılmamalıdır.
