#!/usr/bin/env bash
# HeroTaksi · Natro paketlerini hazırlar.
#   dist/herotaksi-app.zip  → app.herotaksi.com.tr  (yolcu + sürücü uygulaması + API, Node.js)
#   dist/herotaksi-site.zip → herotaksi.com.tr      (tanıtım sitesi + yönetim paneli, statik)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/natro/dist}"
APP_URL="${APP_URL:-https://app.herotaksi.com.tr}"
rm -rf "$OUT"; mkdir -p "$OUT/app/public" "$OUT/site"

# --- uygulama + API ---
cp "$ROOT/natro/app.cjs" "$ROOT/natro/server.js" "$OUT/app/"
cp "$ROOT/server/worker.js" "$OUT/app/worker.js"
cp "$ROOT/server/hero-trust-client.mjs" "$OUT/app/hero-trust-client.mjs"
printf '{\n  "name": "herotaksi",\n  "private": true,\n  "type": "module",\n  "engines": { "node": ">=22.13" },\n  "scripts": { "start": "node app.cjs" }\n}\n' > "$OUT/app/package.json"
cp "$ROOT"/{index.html,sofor.html,kampanyalar.html,gizlilik.html,kullanim-kosullari.html,mesafeli-sozlesme.html,iptal-iade.html,sifre-yenile.html,hesap-sil.html,izle.html,sw.js,manifest.webmanifest,sofor.webmanifest} "$OUT/app/public/"
mkdir -p "$OUT/app/public/dl"; cp "$ROOT"/herotaksi.apk "$ROOT"/herotaksi-surucu.apk "$OUT/app/public/dl/" 2>/dev/null || true   # indirme sunucudan geçip sayılır
cp -r "$ROOT/brand" "$OUT/app/public/brand"

# --- tanıtım sitesi + yönetim paneli ---
cp -r "$ROOT/marketing/public/." "$OUT/site/"
cp -r "$ROOT/brand" "$OUT/site/brand"
cat > "$OUT/site/.htaccess" <<'HT'
RewriteEngine On
RewriteCond %{HTTPS} off
RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]
RewriteCond %{HTTP_HOST} ^www\.(.+)$ [NC]
RewriteRule ^ https://%1%{REQUEST_URI} [L,R=301]
RewriteRule ^admin/?$ admin.html [L]
RewriteRule ^surucu-ol/?$ surucu-ol.html [L]
RewriteRule ^gizlilik/?$ APP_URL_PLACEHOLDER/gizlilik [L,R=302]
Options -Indexes
HT
sed -i "s#APP_URL_PLACEHOLDER#$APP_URL#" "$OUT/site/.htaccess"

(cd "$OUT/app" && zip -qr ../herotaksi-app.zip .)
(cd "$OUT/site" && zip -qr ../herotaksi-site.zip .)
echo "HAZIR: $OUT/herotaksi-app.zip ($(du -h "$OUT/herotaksi-app.zip" | cut -f1)), $OUT/herotaksi-site.zip ($(du -h "$OUT/herotaksi-site.zip" | cut -f1))"
