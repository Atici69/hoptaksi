# Güvenli biniş kodu — uygulama ve yayın kapısı

## Uygulanan değişiklikler
- Yeni kabul edilen çağrılar ve sürücüye atanmış rezervasyonlar için altı haneli kod Web Crypto ile üretilir.
- Kod yolcu ekranındaki sürücü/buluşma kartında gösterilir. Yolcuya kodu yalnızca araca binerken sürücüye söylemesi gerektiği belirtilir.
- Sürücü, yolcunun ekranındaki kodu girmeden yolculuğu başlatamaz. Sunucu doğrulaması `POST /api/ride/status` durum geçişinde, `startTrip` çağrısından önce yapılır.
- Kod sürücü `publicRide` yanıtlarından ve kabul yanıtından çıkarılır; yalnızca yolcuya dönen yolculuk verisinde bulunur.
- Yolcunun `POST /api/ride/start` isteği artık yolculuk başlatamaz. Yolcu arayüzündeki eski çağrı, sürücü tarafından başlatılan durumu izleme davranışına zarar vermeden 403 alır.
- Önceden kabul edilmiş, dört haneli kod taşıyan yolculuklar için geçiş uyumluluğu korunur. Yeni kodlar altı hanelidir.

## Güvenlik sınırı / tamamlanmamış konu
Yanlış kod için beş deneme / on dakika kilidi şu an Worker isolate belleğinde tutulur. Cloudflare birden fazla isolate çalıştırabileceğinden bu sayaç **kalıcı veya dağıtık rate limit değildir**. Bu nedenle kaba kuvvet denemelerine karşı tam koruma olarak kabul edilmemelidir.

Üretim yayını öncesi:
1. Paylaşımlı ve kalıcı deneme sayacı (Cloudflare rate-limit binding veya onaylı, eklemeli D1 migration) uygulanmalı.
2. Migration yalnızca izole test veritabanında doğrulanmalı; canlı D1/SQLite üzerinde bu dal kapsamında hiçbir değişiklik yapılmadı.
3. CI statik kontrolü ve gerçek Worker entegrasyon testleri geçmeli.
4. Android/iOS WebView'de yolcu PIN gösterimi ve sürücü PIN girişi fiziksel cihazlarda doğrulanmalı.

## Canlı sistem güvenliği
Bu dalda üretim veritabanına, D1'e, SQLite'a veya canlı Worker'a dokunulmadı. Kod yalnızca feature branch üzerindedir. Üretime alma bu güvenlik kapıları tamamlanana kadar yapılmamalıdır.
