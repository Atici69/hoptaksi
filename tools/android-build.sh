#!/usr/bin/env bash
# HeroTaksi Android derleme (Gradle'sız, Android build-tools ile): imzalı APK + Google Play için imzalı AAB.
#   bash tools/android-build.sh <uygulama klasörü> <çıktı adı> [geçici klasör]
#   ör. bash tools/android-build.sh android herotaksi            → android/herotaksi.apk, android/herotaksi.aab
# Gereksinimler: JDK 17, Android SDK (build-tools 36.0.0, platforms;android-36),
# AAB için bundletool (BUNDLETOOL=/yol/bundletool-all.jar; yoksa yalnız APK üretilir).
set -euo pipefail

APP_DIR="$(cd "$1" && pwd)"
NAME="$2"
OUT="${3:-$APP_DIR/build}"
SDK="${ANDROID_HOME:-/tmp/and/sdk}"
BT="$SDK/build-tools/${BUILD_TOOLS:-36.0.0}"
PLATFORM="$SDK/platforms/android-${PLATFORM_API:-36}/android.jar"
KS_PASS="${APK_KEYSTORE_PASSWORD:-}"
KEY_ALIAS="hoptaksi"

rm -rf "$OUT"; mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"
# CI anahtarını uygulama kaynak ağacına yazma. Yerel geliştirmede mevcut kalıcı anahtar korunur.
if [ -n "${APK_KEYSTORE_PATH:-}" ]; then
  KS="$APK_KEYSTORE_PATH"
elif [ -n "${CI:-}" ]; then
  : "${RUNNER_TEMP:=${TMPDIR:-/tmp}}"
  KS="$RUNNER_TEMP/${NAME}-signing-${GITHUB_RUN_ID:-local}.jks"
else
  KS="$APP_DIR/hoptaksi-keystore.jks"
fi
if [ -n "${CI:-}" ]; then
  trap 'rm -f "$KS"' EXIT
fi
cd "$OUT"

echo "1/8 kaynaklar derleniyor (aapt2 compile)"
"$BT/aapt2" compile --dir "$APP_DIR/res" -o res.zip

echo "2/8 bağlanıyor (aapt2 link)"
"$BT/aapt2" link -o unsigned.apk -I "$PLATFORM" \
  --manifest "$APP_DIR/AndroidManifest.xml" \
  -R res.zip --java gen --auto-add-overlay --emit-ids ids.txt

echo "3/8 Java derleniyor"
javac -encoding UTF-8 -nowarn -source 8 -target 8 -bootclasspath "$PLATFORM" \
  -d classes $(find "$APP_DIR/java" gen -name '*.java')

echo "4/8 dex üretiliyor (d8)"
"$BT/d8" --lib "$PLATFORM" --min-api 24 --output dex $(find classes -name '*.class')

echo "5/8 APK paketleniyor"
cp unsigned.apk unaligned.apk
(cd dex && zip -q ../unaligned.apk classes.dex)
"$BT/zipalign" -f 4 unaligned.apk aligned.apk

if [ "${APK_SKIP_SIGNING:-0}" = "1" ]; then
  # PR kodu güvenilmeyen kabul edilir. Bu modda hiçbir imza sırrı okunmaz.
  cp aligned.apk "$APP_DIR/$NAME.apk"
  echo "PR denetimi: APK imzasız üretildi; üretim anahtarları kullanılmadı."
else
  if [ -z "$KS_PASS" ]; then
    echo "HATA: APK_KEYSTORE_PASSWORD ortam değişkeni gerekli." >&2
    exit 1
  fi
  echo "6/8 imzalama anahtarı"
  if [ -n "${APK_KEYSTORE_B64:-}" ]; then
    mkdir -p "$(dirname "$KS")"
    umask 077
    # PowerShell/clipboard copies may introduce whitespace; strip it before strict decoding.
    KEYSTORE_B64="$(printf '%s' "$APK_KEYSTORE_B64" | tr -d '[:space:]')"
    if [[ ! "$KEYSTORE_B64" =~ ^[A-Za-z0-9+/]+={0,2}$ ]]; then
      echo "::error::APK_KEYSTORE_B64 geçerli Base64 değil; Secret değerini JKS dosyasından yeniden üretin."
      exit 1
    fi
    printf '%s' "$KEYSTORE_B64" | base64 --decode > "$KS"
    chmod 600 "$KS"
    if ! keytool -list -keystore "$KS" -storepass "$KS_PASS" -alias "$KEY_ALIAS" >/dev/null 2>&1; then
      echo "::error::Keystore okunamadı veya hoptaksi alias/parolası eşleşmiyor."
      exit 1
    fi
  fi
  # CI'da asla yeni anahtar üretme: farklı imzalı sürüm, kurulu uygulamanın üstüne gelemez.
  if [ ! -f "$KS" ] && [ -n "${CI:-}" ]; then
    echo "HATA: imza anahtarı yok. APK_KEYSTORE_B64 gizli değişkenini ekle (docs/apk-imza.md)." >&2
    exit 1
  fi
  if [ ! -f "$KS" ]; then
    keytool -genkeypair -keystore "$KS" -alias "$KEY_ALIAS" -keyalg RSA -keysize 2048 \
      -validity 10000 -storepass "$KS_PASS" -keypass "$KS_PASS" \
      -dname "CN=HeroTaksi, O=HeroTaksi, C=TR" >/dev/null 2>&1
  fi

  echo "7/8 APK imzalanıyor (apksigner)"
  "$BT/apksigner" sign --ks "$KS" --ks-key-alias "$KEY_ALIAS" \
    --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" \
    --out "$APP_DIR/$NAME.apk" aligned.apk
  "$BT/apksigner" verify --print-certs "$APP_DIR/$NAME.apk" | head -3

  echo "8/8 Google Play paketi (AAB)"
  if [ -z "${BUNDLETOOL:-}" ] || [ ! -f "${BUNDLETOOL:-}" ]; then
    echo "  bundletool yok (BUNDLETOOL=…jar); AAB atlandı."
  else
    "$BT/aapt2" link --proto-format -o proto.apk -I "$PLATFORM" \
      --manifest "$APP_DIR/AndroidManifest.xml" -R res.zip --auto-add-overlay --stable-ids ids.txt
    rm -rf base && mkdir -p base && (cd base && unzip -q ../proto.apk)
    mkdir -p base/manifest base/dex
    mv base/AndroidManifest.xml base/manifest/
    cp dex/classes.dex base/dex/
    (cd base && zip -qr ../base.zip manifest dex res resources.pb)
    rm -f "$APP_DIR/$NAME.aab"
    java -jar "$BUNDLETOOL" build-bundle --modules=base.zip --output="$APP_DIR/$NAME.aab"
    jarsigner -sigalg SHA256withRSA -digestalg SHA-256 -keystore "$KS" \
      -storepass "$KS_PASS" -keypass "$KS_PASS" "$APP_DIR/$NAME.aab" "$KEY_ALIAS" >/dev/null
    jarsigner -verify "$APP_DIR/$NAME.aab" | tail -1
    test -s "$APP_DIR/$NAME.aab"
    java -jar "$BUNDLETOOL" validate --bundle="$APP_DIR/$NAME.aab"
    echo "AAB doğrulaması başarılı."
  fi
fi

echo "HAZIR: $APP_DIR/$NAME.apk$( [ -f "$APP_DIR/$NAME.aab" ] && echo " · $APP_DIR/$NAME.aab")"
