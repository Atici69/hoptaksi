#!/usr/bin/env bash
# HeroTaksi APK derleme betiği (Gradle kullanmadan, Android build-tools ile)
# Gereksinimler: JDK 17, Android SDK (build-tools 34.0.0, platforms;android-34)
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")" && pwd)"
SDK="${ANDROID_HOME:-/tmp/and/sdk}"
BT="$SDK/build-tools/34.0.0"
PLATFORM="$SDK/platforms/android-34/android.jar"
OUT="${1:-$APP_DIR/build}"
KS="$APP_DIR/hoptaksi-keystore.jks"
KS_PASS="${APK_KEYSTORE_PASSWORD:?APK_KEYSTORE_PASSWORD ortam değişkeni gerekli (GitHub gizli değişkeni)}"
KEY_ALIAS="hoptaksi"

rm -rf "$OUT"; mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"
cd "$OUT"

"$BT/aapt2" compile --dir "$APP_DIR/res" -o res.zip
"$BT/aapt2" link -o unsigned.apk -I "$PLATFORM" \
  --manifest "$APP_DIR/AndroidManifest.xml" \
  -R res.zip --java gen --auto-add-overlay

javac -encoding UTF-8 -nowarn -source 8 -target 8 -bootclasspath "$PLATFORM" \
  -d classes $(find "$APP_DIR/java" gen -name '*.java')

"$BT/d8" --lib "$PLATFORM" --min-api 24 --output dex $(find classes -name '*.class')

cp unsigned.apk unaligned.apk
(cd dex && zip -q ../unaligned.apk classes.dex)
"$BT/zipalign" -f 4 unaligned.apk aligned.apk

# İmza anahtarı: CI'da APK_KEYSTORE_B64 gizli değişkeninden yazılır (depoda tutulmaz).
if [ -n "${APK_KEYSTORE_B64:-}" ]; then
  printf '%s' "$APK_KEYSTORE_B64" | base64 -d > "$KS"
fi
# CI'da asla yeni anahtar üretme: farklı imzalı APK, telefondaki uygulamanın üstüne kurulamaz.
if [ ! -f "$KS" ] && [ -n "${CI:-}" ]; then
  echo "HATA: imza anahtarı yok. APK_KEYSTORE_B64 gizli değişkenini ekle (docs/apk-imza.md)." >&2
  exit 1
fi
if [ ! -f "$KS" ]; then
  keytool -genkeypair -keystore "$KS" -alias "$KEY_ALIAS" -keyalg RSA -keysize 2048 \
    -validity 10000 -storepass "$KS_PASS" -keypass "$KS_PASS" \
    -dname "CN=HeroTaksi, O=HeroTaksi, C=TR" >/dev/null 2>&1
fi

"$BT/apksigner" sign --ks "$KS" --ks-key-alias "$KEY_ALIAS" \
  --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" \
  --out "$APP_DIR/herotaksi.apk" aligned.apk

echo "HAZIR: $APP_DIR/herotaksi.apk"
