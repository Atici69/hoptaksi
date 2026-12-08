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
- Test, iOS ve yönetim iş akışlarının GITHUB_TOKEN izinleri azaltılmış; write yetkili yardımcı iş akışları main dalıyla sınırlandırılmıştır.
- Bozuk E2E test satırları, önceki geçerli test sürümü temel alınarak düzeltilmiş; Chrome başlatma ve sekme oluşturma dayanıklılığı korunmuştur.

## Canlıya geçmeden önce GitHub Actions Secrets

GitHub deposunda **Settings → Secrets and variables → Actions → New repository secret** bölümünden aşağıdakiler hazırlanmalıdır.

| Secret adı | Değerin kaynağı |
|---|---|
| `GATE_HASH` | Mevcut `main` dalındaki `cloudflare/app.toml` dosyasında bulunan `GATE_HASH` değeri. Aynı değer `cloudflare/site.toml` içinde de bulunur. Düz parolayı değil, mevcut PBKDF2 özetini kopyalayın. |
| `APK_KEYSTORE_YOLCU_B64` | `android/hoptaksi-keystore.jks` dosyasının Base64 içeriği |
| `APK_KEYSTORE_SURUCU_B64` | `android-sofor/hoptaksi-keystore.jks` dosyasının Base64 içeriği |
| `APK_KEYSTORE_PASSWORD` | İki mevcut keystore dosyasının parolası |

Keystore dosyaları şu anda depoda bulunduğu için, bu üç APK Secret'ı tanımlanmadan imzalı APK derlemesi çalıştırılmamalıdır. Mevcut keystore dosyalarını **yedeklemeden veya imzalı derlemeyi doğrulamadan silmeyin**. İmza anahtarları değişirse mevcut uygulamalar normal güncelleme alamayabilir.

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

## Kontrol ve birleştirme sırası

1. Yukarıdaki dört Secret GitHub'da tanımlanır.
2. PR #71 içindeki tüm CI kontrolleri başarılı olmalıdır.
3. Önce PR incelenir; onaydan sonra `main` dalına birleştirilir.
4. Birleştirmeden sonra APK derlemesi ve Cloudflare dağıtımı kontrol edilir.
5. İki APK da mevcut kurulu uygulamanın üzerine aynı imza ile güncellenebildiği doğrulanmadan keystore dosyaları depodan kaldırılmaz.

**Önemli:** GitHub Secret değerleri daha sonra arayüzden okunamaz. Yanlış değer girilirse yeni değerle güncellenir. Hiçbir gerçek şifre veya API anahtarı sohbet üzerinden paylaşılmamalıdır.
