# Giriş bilgileri ve adresler

> Bu depo herkese açık olabilir. Bu dosyada parola, erişim kodu, API anahtarı veya gerçek kullanıcı bilgisi tutulmaz.
> Önceki sürümlerde yayımlanmış tüm demo/kapı parolalarını ve Android imzalama anahtarlarını ele geçirilmiş kabul edin.
 > Yayın öncesinde Cloudflare Worker `GATE_HASH` değerini ve demo hesap parolalarını değiştirin; Android imzalama anahtarlarının Git geçmişinde ifşa edildiğini dikkate alıp mevcut uygulama/Play imza uyumluluğunu doğrulamadan yeni anahtara geçmeyin.

## Adresler

| Ne | Adres |
| --- | --- |
| Ana sayfa | https://herotaksi.com.tr |
| Demo tanıtım sayfası | https://demo.herotaksi.com.tr |
| Demo yönetim paneli | https://demo.herotaksi.com.tr/admin.html |
| Demo yolcu uygulaması | https://demo-app.herotaksi.com.tr |
| Demo sürücü uygulaması | https://demo-app.herotaksi.com.tr/sofor |
| Gerçek yönetim paneli | https://herotaksi.com.tr/admin.html |
| Gerçek uygulama + API | https://app.herotaksi.com.tr |

## Gizli indirme adresi

İndirme yolunu bu depoda yayımlamayın. Cloudflare Worker yapılandırmasındaki `DOWNLOAD_PATH` değerini güçlü ve tahmin edilmesi zor yeni bir değerle değiştirin. Bu yol tek başına kimlik doğrulama yerine geçmez.

## Demo hesapları

Demo hesapları ve parolaları yalnızca demo ortamında, ayrı ve benzersiz kimlik bilgileriyle yönetilmelidir. Parolaları Git deposuna koymayın.

## Demo verisini sıfırlamak

GitHub Actions içindeki *Cloudflare'e yayınla* iş akışını kullanın. Demo verisini silen seçeneği yalnızca demo verisinin sıfırlanması gerektiğinde işaretleyin.
