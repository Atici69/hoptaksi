# Cloud Code Görevi – Hero Taksi İBB/TUHİM Uygunluk Modülü

Bu görev, `docs/ibb-tuhim-uygunluk-mimarisi.md` belgesini esas alır. Önce mimari belgenin tamamını oku.

## Çalışma dalı ve yayın sınırı

- Repo: `Atici69/hoptaksi`
- Çalışma dalı: `feature/ibb-tuhim-driver-compliance`
- Hedef taban: `main`
- Yalnızca bu feature dalında çalış.
- `main` dalına merge etme, production deploy yapma ve canlı D1 üzerinde migration çalıştırma.
- Natro hosting dosyalarını veya Natro ayarlarını bu görev kapsamında değiştirme. Mevcut uygulama Cloudflare Worker + D1 mimarisindedir; mevcut yapılandırmayı doğrula.

## 1. Önce keşif yap – hemen kod değiştirme

Mevcut kodu ve testleri incele, ardından kısa bir keşif raporu hazırla:

- Worker giriş noktası ve route kayıtları.
- D1 migration dosyaları, sürücü/araç tabloları ve ilişkileri.
- Sürücü kayıt, belge yükleme, yönetici onayı ve sürücü profil akışları.
- Online/offline, çağrı oluşturma, çağrı atama, kabul, rezervasyon ve devam eden yolculuk akışları.
- RBAC/oturum/CSRF/rate-limit mekanizmaları.
- Bildirim ve Türkçe/İngilizce/Arapça çeviri altyapısı.
- Test komutları, CI ve staging ortamı.
- Mevcut özelliklerle çakışma ve migration riski.

Kod tabanında bulunmayan tablo, API veya özellik varmış gibi varsayma. Mimari belgedeki tablo ve route adlarını mevcut projeye uyarlamadan doğrudan kopyalama.

## 2. Uygulama

Keşif raporundan sonra şu sırayla uygula:

1. Sürücü kişisel mesleki belgesi, araç çalışma izni ve sürücü–araç yetkisini ayrı ayrı modelle.
2. Uygunluk durum makinesini kur: `not_submitted`, `pending_review`, `verified`, `rejected`, `suspended`, `expired`, `revoked`, `unknown`.
3. D1 migration'larını mevcut şema ve migration standardına uygun yaz; mevcut sürücü/araç kayıtlarını çoğaltma.
4. Yönetici için manuel inceleme, gerekçeli karar ve değiştirilemez denetim izi oluştur.
5. Sürücüye kendi uygunluk durumunu gösteren ekran ve gerekli belge gönderim akışını ekle.
6. Sunucu tarafında zorunlu uygunluk kontrolü uygula: online olma, yeni çağrı atama, çağrı kabulü ve rezervasyon üstlenme noktaları kontrol dışı kalmasın.
7. İstemciden gelen uygunluk bayrağına güvenme; her kararı sunucuda ve mevcut veritabanı kaydı üzerinden ver.
8. Kesin iptal/askıya alma/süre bitimi durumunda yeni iş kabulünü engelle. Devam eden yolculukları güvenli tamamlat; yeni çağrı atama.
9. Sağlayıcı adapter arayüzü ve mock/test adapter oluştur. İBB/TUHİM gerçek adapter'ını yalnızca resmî API sözleşmesi ve yazılı erişim izni varsa etkinleştir.
10. Sağlayıcı timeout, 5xx, kota veya kimlik doğrulama hatasını `unknown` olarak işle; bunları kesin iptal olarak kaydetme. Güncel doğrulama yoksa mimari belgedeki kontrollü güvenli politikayı uygula.
11. Sürücü ve yönetici arayüzlerinde Türkçe, İngilizce ve Arapça metinleri mevcut i18n yaklaşımıyla ekle.
12. Hassas alanları maskele; gereksiz kişisel veriyi saklama. API anahtarı, token, tam kimlik/kart numarası veya belge görselini loglama.
13. Yetki kontrolleri, rate limit, idempotency, zaman aşımı ve hata kayıtlarını mevcut mimariye uygun uygula.

## 3. Resmî entegrasyon için kesin sınırlar

- TUHİM portalına otomatik kullanıcı girişi, scraping, tarayıcı otomasyonu, tersine mühendislikle bulunmuş özel endpoint veya yetkisiz sorgu geliştirme.
- Kamuya açık dokümantasyonu bulunmayan API varmış gibi URL/şema uydurma.
- İBB/TUHİM yazılı izin ve teknik dokümanı sağlanmadıysa gerçek entegrasyonu `not_configured`/manuel doğrulama modunda bırak.
- API anahtarlarını GitHub'a, kaynak koda, D1 düz metnine, APK'ya veya loglara koyma.
- Gerekli Cloudflare secret adlarını ve tanımlama talimatlarını belgeleyebilirsin; gerçek değerleri üretme veya commit etme.

## 4. Testler

En az şu testleri ekle ve çalıştır:

- Sürücü + araç + ilişki geçerliyse online ve çağrı kabulü başarılı.
- Şoför kartı revoked/suspended/expired ise online ve yeni çağrı engellenir.
- Araç izni geçersizse o araçla çalışma engellenir.
- Sürücü–araç yetki eşleşmesi yoksa atama/kabul engellenir.
- Provider timeout/5xx/kota hatası unknown üretir; revoked üretmez.
- Yönetici manuel kararında gerekçe zorunludur ve audit kaydı oluşur.
- Sürücü yalnızca kendi kaydını görebilir.
- Yetkisiz kullanıcı uygunluk durumunu değiştiremez.
- İdempotent tekrar yanıtları çift kayıt veya çift işlem oluşturmaz.
- Devam eden yolculuk güvenli tamamlanabilir, yeni iş verilmez.
- Türkçe/İngilizce/Arapça metinler ve mobil ekranlar çalışır.
- Mevcut kayıt, login, harita/konum, çağrı, rezervasyon, ödeme, sürücü paneli ve admin testleri bozulmaz.
- Migration boş ve mevcut verili test DB'sinde çalışır.

Tüm test komutlarını, sonuçlarını ve varsa başarısızlıkları raporla. Test çalıştırılmadıysa başarılı gibi gösterme.

## 5. Çıktılar

- Uygulama kodu ve D1 migration'ları.
- `docs/ibb-tuhim-uygunluk-mimarisi.md` güncellemesi (gerçek kodla uyumlu son durum).
- `docs/ibb-tuhim-resmi-erisim-talebi.md`: İBB/TUHİM'e gönderilecek kurumsal teknik erişim talebi taslağı.
- `docs/ibb-tuhim-kurulum-ve-operasyon.md`: secret isimleri, staging kurulumu, yönetici inceleme akışı, operasyon ve geri alma adımları. Secret değerlerini yazma.
- Test raporu ve değişen dosya listesi.
- PR açıklaması: kapsam, güvenlik sınırları, testler, migration ve yayın riski.

İş tamamlandığında PR aç; merge ve production deploy yapma. PR içinde İBB/TUHİM gerçek API entegrasyonunun resmî erişim olmadan etkinleştirilmediğini açıkça belirt. Herhangi bir aşamada mevcut çalışan çağrı/ödeme/konum sistemini bozma riski görürsen dur, riski raporla ve güvenli alternatif sun.
