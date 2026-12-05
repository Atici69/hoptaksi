# APK imza anahtarları

Telefondaki uygulamanın silinmeden güncellenebilmesi için her sürüm **aynı anahtarla** imzalanmalı.
Bu anahtarlar şu an depoda `android/hoptaksi-keystore.jks` ve `android-sofor/hoptaksi-keystore.jks` olarak duruyor.
Depo gizli olsa da anahtarın depoda olması risklidir: depoya erişen herkes HeroTaksi adına sahte bir güncelleme imzalayabilir.

## Anahtarları GitHub gizli değişkenine taşıma (bir kerelik)

1. Bilgisayarında depoyu güncelle ve şu iki komutu çalıştır (çıktılar tek satırlık uzun metinlerdir):

   ```bash
   base64 -w0 android/hoptaksi-keystore.jks        # macOS: base64 -i android/hoptaksi-keystore.jks
   base64 -w0 android-sofor/hoptaksi-keystore.jks
   ```

2. GitHub → depo → **Settings › Secrets and variables › Actions › New repository secret**:
   - `APK_KEYSTORE_YOLCU_B64` → ilk komutun çıktısı
   - `APK_KEYSTORE_SURUCU_B64` → ikinci komutun çıktısı
   - `APK_KEYSTORE_PASSWORD` zaten tanımlı, dokunma.
3. **Actions › APK derle › Run workflow** ile derlemeyi çalıştır; yeşil biterse anahtarlar gizli değişkenden okunuyor demektir.
4. İki `.jks` dosyasını **kendi bilgisayarında güvenli bir yere yedekle** (kaybolursa uygulama bir daha aynı adla güncellenemez), sonra depodan sil:

   ```bash
   git rm --cached android/hoptaksi-keystore.jks android-sofor/hoptaksi-keystore.jks
   git commit -m "İmza anahtarları depodan çıkarıldı" && git push
   ```

Not: Dosyalar git geçmişinde kalmaya devam eder. Depo gizli kaldığı sürece bu kabul edilebilir;
depo bir gün herkese açılacaksa önce geçmiş temizlenmeli ya da (Play Store'a çıkmadan önce) yeni anahtara geçilmeli.

CI artık anahtar bulamazsa **yeni anahtar üretmez**, hata verip durur.
