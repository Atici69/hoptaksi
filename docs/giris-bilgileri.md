# Giriş bilgileri ve adresler

> Bu depo herkese açık olabilir. Bu dosyada parola, erişim kodu, API anahtarı veya gerçek kullanıcı bilgisi tutulmaz.
> Önceki sürümlerde yayımlanmış tüm kapı parolalarını ve Android imzalama anahtarlarını ele geçirilmiş kabul edin.
 > Yayın öncesinde Cloudflare Worker `GATE_HASH` değerini değiştirin; Android imzalama anahtarlarının Git geçmişinde ifşa edildiğini dikkate alıp mevcut uygulama/Play imza uyumluluğunu doğrulamadan yeni anahtara geçmeyin.

## Adresler

| Ne | Adres |
| --- | --- |
| Ana sayfa | https://herotaksi.com.tr |
| Gerçek yönetim paneli | https://herotaksi.com.tr/admin.html |
| Gerçek uygulama + API | https://app.herotaksi.com.tr |

## Gizli indirme adresi

Ayrı bir indirme sayfası yoktur (Aralık 2026 kaldırıldı); APK'lar yalnız `app.herotaksi.com.tr/dl/` altından iner ve `cloudflare/app.toml` › `APK_ACIK` ile açılıp kapatılır.

Demo ortamı (demo.herotaksi.com.tr, demo-app.herotaksi.com.tr, demo veritabanı ve demo hesapları) 13 Aralık 2026'da tamamen kaldırıldı.
