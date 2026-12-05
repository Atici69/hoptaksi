#!/usr/bin/env bash
# HeroTaksi Android APK derleyicisi: yolcu (varsayılan) veya sürücü.
# Gereksinimler: JDK 17, Android SDK (build-tools 34.0.0, platforms;android-34)
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")" && pwd)"
SDK="${ANDROID_HOME:-/tmp/and/sdk}"
BT="$SDK/build-tools/34.0.0"
PLATFORM="$SDK/platforms/android-34/android.jar"
OUT="${1:-$APP_DIR/build}"
ROLE="${APP_ROLE:-passenger}"

case "$ROLE" in
  passenger)
    PACKAGE="com.hoptaksi.app"
    LABEL="HeroTaksi"
    HOME_URL="https://app.herotaksi.com.tr/"
    OUTPUT_APK="$APP_DIR/herotaksi.apk"
    KS="$APP_DIR/hoptaksi-keystore.jks"
    KEY_ALIAS="hoptaksi"
    ;;
  driver)
    PACKAGE="com.hoptaksi.driver"
    LABEL="HeroTaksi Sürücü"
    HOME_URL="https://app.herotaksi.com.tr/sofor.html"
    OUTPUT_APK="$APP_DIR/herotaksi-driver.apk"
    KS="$APP_DIR/hoptaksi-driver-keystore.jks"
    KEY_ALIAS="hoptaksidriver"
    ;;
  *)
    echo "APP_ROLE passenger veya driver olmalı." >&2
    exit 2
    ;;
esac

KS_PASS="${APK_KEYSTORE_PASSWORD:?APK_KEYSTORE_PASSWORD ortam değişkeni gerekli (GitHub gizli değişkeni)}"

rm -rf "$OUT"; mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex" "$OUT/src"
cp -R "$APP_DIR/java/." "$OUT/src/"
cp "$APP_DIR/AndroidManifest.xml" "$OUT/AndroidManifest.xml"

# Derleme hedefini manifest ve Java giriş URL'sine uygula; kaynak dosyalar değişmez.
sed -i "s#package=\"com.hoptaksi.app\"#package=\"$PACKAGE\"#" "$OUT/AndroidManifest.xml"
sed -i "s#android:label=\"HeroTaksi\"#android:label=\"$LABEL\"#" "$OUT/AndroidManifest.xml"
sed -i "s#package com.hoptaksi.app;#package $PACKAGE;#" "$OUT/src/com/hoptaksi/app/Main.java"
sed -i "s#https://app.herotaksi.com.tr/#$HOME_URL#" "$OUT/src/com/hoptaksi/app/Main.java"

cd "$OUT"
"$BT/aapt2" compile --dir "$APP_DIR/res" -o res.zip
"$BT/aapt2" link -o unsigned.apk -I "$PLATFORM" \
  --manifest "$OUT/AndroidManifest.xml" \
  -R res.zip --java gen --auto-add-overlay

javac -encoding UTF-8 -nowarn -source 8 -target 8 -bootclasspath "$PLATFORM" \
  -d classes $(find "$OUT/src" gen -name '*.java')

"$BT/d8" --lib "$PLATFORM" --min-api 24 --output dex $(find classes -name '*.class')

cp unsigned.apk unaligned.apk
(cd dex && zip -q ../unaligned.apk classes.dex)
"$BT/zipalign" -f 4 unaligned.apk aligned.apk

if [ ! -f "$KS" ]; then
  keytool -genkeypair -keystore "$KS" -alias "$KEY_ALIAS" -keyalg RSA -keysize 2048 \
    -validity 10000 -storepass "$KS_PASS" -keypass "$KS_PASS" \
    -dname "CN=$LABEL, O=HeroTaksi, C=TR" >/dev/null 2>&1
fi

"$BT/apksigner" sign --ks "$KS" --ks-key-alias "$KEY_ALIAS" \
  --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" \
  --out "$OUTPUT_APK" aligned.apk

echo "HAZIR: $OUTPUT_APK"
