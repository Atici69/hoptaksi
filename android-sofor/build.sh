#!/usr/bin/env bash
# HeroTaksi Sürücü uygulaması: imzalı APK + Google Play AAB (ayrıntı: tools/android-build.sh, docs/google-play.md)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec bash "$ROOT/tools/android-build.sh" "$ROOT/android-sofor" herotaksi-surucu "${1:-$ROOT/android-sofor/build}"
