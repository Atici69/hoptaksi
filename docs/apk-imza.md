# Android APK imza anahtarları

Yolcu ve sürücü uygulamaları ayrı Android paketleridir; her birinin imza anahtarı ayrı tutulur. Bir uygulama dağıtıldıktan sonra güncelleme yayımlarken aynı imza anahtarı gerekir.

## Önemli güvenlik notu

Önceki `.jks` dosyaları herkese açık Git geçmişinde bulunduğu için **ele geçirilmiş kabul edilmelidir**. Bu dosyaları yeniden kullanmayın ve Git geçmişinden indirmeyin. Yeni, birbirinden ayrı iki anahtar üretin. Henüz uygulamaları başka kişilere dağıtmadığınız ve Google Play'e yüklemediğiniz doğrulanmadan yeni anahtara geçiş yapmayın; mevcut kurulumlar varsa imza değişikliği güncellemeyi engelleyebilir.

## GitHub Actions Secrets

Aşağıdaki üç Repository Secret gereklidir:

- `APK_KEYSTORE_PASSWORD`: iki yeni anahtar için belirleyeceğiniz güçlü parola.
- `APK_KEYSTORE_YOLCU_B64`: yolcu uygulamasının yeni JKS dosyasının tek satır Base64 içeriği.
- `APK_KEYSTORE_SURUCU_B64`: sürücü uygulamasının yeni JKS dosyasının tek satır Base64 içeriği.

Her iki JKS dosyasında anahtar takma adı `hoptaksi` olmalıdır. Derleme betiği bu takma adını kullanır. İki dosya için aynı güçlü parolayı kullanın; parola Git deposuna, sohbete veya ekran görüntüsüne yazılmamalıdır.

GitHub'da: **Settings → Secrets and variables → Actions → New repository secret**. Secret değerlerini yalnızca GitHub'ın bu alanlarına girin.

## Windows bilgisayarda Base64 üretme

Yeni JKS dosyalarını oluşturduktan sonra PowerShell'de dosya yollarını kendi konumunuza göre düzenleyerek çalıştırın:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\HeroTaksi-Keys\yolcu.jks"))
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\HeroTaksi-Keys\surucu.jks"))
```

İlk çıktıyı `APK_KEYSTORE_YOLCU_B64`, ikinci çıktıyı `APK_KEYSTORE_SURUCU_B64` Secret alanına yapıştırın. Çıktıları sohbete veya GitHub dosyalarına koymayın.

## Güvenli saklama

- JKS dosyalarını depo klasörünün dışında saklayın.
- Şifreli ve çevrimdışı en az bir yedek oluşturun.
- `.jks`, parola ve Base64 değerlerini Git'e eklemeyin.
- Kaybolan anahtar, aynı uygulamanın imzalı güncellemesini yayımlamayı engelleyebilir.

## Derleme ve doğrulama

Pull request denetimi imzasız APK üretir; üretim imza sırlarını kullanmaz. İmzalı üretim derlemesi yalnızca `main` dalındaki güvenilir iş akışında çalışır ve üç Secret'ın da tanımlı olmasını zorunlu tutar. Üretim yayınına geçmeden önce Actions sonucunda yolcu ve sürücü APK/AAB çıktılarının oluştuğunu, imza doğrulamasının başarılı olduğunu kontrol edin.

Eski anahtar dosyalarının mevcut dalda silinmesi, Git geçmişindeki kopyalarını silmez. Herkese açık geçmişteki anahtarları tamamen kaldırmak için bilgisayarda koordineli Git geçmişi temizliği ve kontrollü force-push gerekir; bu işlem tamamlanmadan geçmişteki anahtarların erişilemez olduğu varsayılmamalıdır.
