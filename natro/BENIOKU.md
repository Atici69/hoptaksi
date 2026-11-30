# HeroTaksi · Natro cPanel kurulumu

| Adres | İçerik | cPanel |
|---|---|---|
| `https://app.herotaksi.com.tr` | Yolcu (`/`) ve sürücü (`/sofor`) uygulaması, API (`/api/*`), APK'lar | Setup Node.js App |
| `https://herotaksi.com.tr` | Tanıtım sitesi, yönetim paneli (`/admin.html`) | public_html (statik) |

Paketler: `bash natro/build.sh` ya da GitHub › Actions › **Natro paketleri** › Artifacts.

## Uygulama + API (Node.js)
1. Domains: `app.herotaksi.com.tr` alt alan adı; SSL/TLS Status › Run AutoSSL.
2. File Manager: ev klasöründe `herotaksi-app` klasörü → `herotaksi-app.zip` yükle, Extract.
3. Setup Node.js App › Create Application:
   - Node.js version: 22.13 veya üstü · Mode: Production
   - Application root: `herotaksi-app` · Application URL: `app.herotaksi.com.tr`
   - Startup file: `app.cjs`
   - (İsteğe bağlı) ortam değişkeni `DB_PATH` = `/home/KULLANICI/herotaksi-data/herotaksi.db`
     (varsayılan zaten `herotaksi-app`'in yanındaki `herotaksi-data` klasörü)
4. Restart. Dene: `https://app.herotaksi.com.tr/api/driver/stats` → `{"ok":true,...}`

Güncelleme: yeni zip'i aynı klasöre yükleyip Extract (üzerine yaz) → Restart. Veritabanı
`herotaksi-data` klasöründe durduğu için silinmez.

## Tanıtım sitesi + yönetim paneli
`herotaksi.com.tr` belge kökünü (public_html) boşalt, `herotaksi-site.zip` yükle, Extract.

## Sunucu ilk açılış bilgileri
- Yönetim paneli şifresi ve sürücü giriş kodu, Cloudflare'deki ile aynı varsayılanlarla başlar;
  ilk girişte panelden değiştir. Eski sunucudaki yolculuk kayıtları taşınmaz.
