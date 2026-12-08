# Hero Taksi — Güvenlik düzeltmeleri ve canlıya geçiş kontrolü

Bu belge `security/hardening-2026-12-08` dalındaki güvenlik değişikliklerinin kapsamını ve canlıya geçmeden önce gereken tek seferlik hazırlığı açıklar.

## Bu dalda yapılanlar

- Cloudflare dağıtımını tetikleyen `workflow_run` yalnızca aynı depodaki `main` dalının başarılı iş akışlarında çalışır.
- Elle başlatılan üretim dağıtımı yalnızca `main` dalında çalışır.
- PR kodları imzalı APK anahtarlarına veya parolalarına erişemez; PR APK denetimi imzasız yapılır.
- Üretim APK imzalama işlemi yalnızca `main` dalı veya `main` üzerinde elle başlatılan çalışmada yapılır.
- Demo/kapı parolasının PBKDF2 özeti `cloudflare/app.toml` ve `cloudflare/site.toml` içindeki düz metin değişkenlerinden çıkarılıp Cloudflare Worker Secret olarak dağıtılacak şekilde düzenlenmiştir.
- Android sürücü oturum belirteci AES-GCM ile Android Keystore anahtarı kullanılarak saklanır; eski SharedPreferences kaydı ilk erişimde taşınır.
- iOS oturum belirteci UserDefaults yerine Keychain'de saklanır; eski kayıt ilk erişimde taşınır.
- Demo yönetici/sürücü/yolcu parola özetleri 10.000'den 100.000 PBKDF2 iterasyonuna yükseltildi; demo parolası değişmedi.
- Test, iOS ve yönetim iş akışlarının GITHUB_TOKEN izinleri azaltılmış; write yetkili yardımcı iş akışları main dalıyla sınırlandırılmıştır.
- Bozuk E2E test satırları, önceki geçerli test sürümü temel alınarak düzeltilmiş; Chrome başlatma ve sekme oluşturma dayanıklılığı korunmuştur.

## Canlıya geçmeden önce GitHub Actions Secrets

GitHub deposunda **Settings → Secrets and variables → Actions** bölümünde aşağıdaki değerler kontrol edilebilir; ilk GATE_HASH taşıması için kullanıcı işlemi gerekmez.

| Secret adı | Değerin kaynağı |
|---|---|
| `GATE_HASH` | İsteğe bağlı override/rotasyon Secret'ı. İlk güvenilir dağıtım, mevcut PBKDF2 özetini Git geçmişindeki önceki güvenilir commit'ten alıp Worker Secret'a taşır. Sonradan parola/hash yenilenirse bu Secret eklenerek üzerine yazılabilir. |
| `APK_KEYSTORE_PASSWORD` | Mevcut iki keystore dosyasının parolası; eski APK derlemeleri çalıştığı için muhtemelen zaten tanımlıdır, yine de doğrulanmalıdır. |
| `APK_KEYSTORE_YOLCU_B64` | Keystore taşıma aşamasında eklenecek; şimdilik mevcut dosyadan derleme yapılabilir. |
| `APK_KEYSTORE_SURUCU_B64` | Keystore taşıma aşamasında eklenecek; şimdilik mevcut dosyadan derleme yapılabilir. |

Mevcut APK imzalama akışı `APK_KEYSTORE_PASSWORD` ve depodaki keystore dosyalarıyla geçici olarak çalışmayı sürdürür. Keystore dosyalarını depodan kaldırmadan önce iki Base64 Secret'ı ekleyin, yedek alın ve imzalı APK derlemesini doğrulayın. İmza anahtarları değişirse mevcut uygulamalar normal güncelleme alamayabilir.

Base64 üretme komutları (kendi bilgisayarında, depo kök dizininde):

```bash
base64 -w0 android/hoptaksi-keystore.jks
base64 -w0 android-sofor/hoptaksi-keystore.jks
```

macOS üzerinde `base64 -i dosya` kullanılabilir. Base64 çıktısını sohbet, issue, log veya herkese açık bir yere göndermeyin.

## Değişmeden bırakılanlar

- Canlı D1 veritabanı, kullanıcı kayıtları ve mevcut kullanıcı PBKDF2 parola özetleri değiştirilmedi.
- Android keystore dosyaları depodan silinmedi.
- Cloudflare, iyzico, Sipay, Netgsm ve e-posta sağlayıcı anahtarları iptal edilmedi veya yenilenmedi.
- Canlı sunucuya dağıtım yapılmadı.
- Android Keystore ve iOS Keychain geçişleri kodda hazırlandı; PR CI doğrulaması tamamlanmadan canlı uygulamaya dağıtılmamalıdır.
- `main` dalı için GitHub branch protection etkinleştirilmedi; mevcut bağlantı bu yönetim ayarını değiştirmeyi desteklemiyor.
- Depo kökündeki `.gitignore` yerel `.env` ve imza anahtarı dosyalarının yanlışlıkla yeniden eklenmesini önleyecek şekilde genişletildi; zaten takip edilen iki `.jks` dosyası hâlâ depoda duruyor.

## Erişim ve doğrulama sınırları

- GitHub Actions Secret değerleri okunamaz; Secret adlarının mevcut olup olmadığı bu incelemede doğrulanamadı.
- Cloudflare Dashboard'daki mevcut Worker Secret değerleri, Natro canlı ortam değişkenleri ve D1 içindeki ödeme/e-posta ayarları doğrudan okunmadı.
- Git geçmişinin tamamında gizli anahtar taraması yapılmadı; bu dal yalnızca mevcut kaynak ağacındaki önemli dosyaları ve workflow'ları kapsar.
- Android/iOS kodu CI derlemesinden geçiyor; gerçek telefonlarda oturum taşıma ve yeniden giriş senaryosu ayrıca denenmelidir.

## Kontrol ve birleştirme sırası

1. PR #71 içindeki tüm CI kontrolleri başarılı olmalıdır.
2. PR incelenir ve `main` dalına birleştirilir. İlk başarılı dağıtım mevcut `GATE_HASH` değerini otomatik olarak Worker Secret'a taşır.
3. Birleştirmeden sonra APK derlemesi ve Cloudflare dağıtımı kontrol edilir.
4. Daha sonraki taşıma aşamasında iki Base64 Secret eklenir; mevcut kurulu APK'lar aynı imza ile güncellenebildiği doğrulanmadan keystore dosyaları depodan kaldırılmaz.

**Önemli:** GitHub Secret değerleri daha sonra arayüzden okunamaz. Yanlış değer girilirse yeni değerle güncellenir. Hiçbir gerçek şifre veya API anahtarı sohbet üzerinden paylaşılmamalıdır.
