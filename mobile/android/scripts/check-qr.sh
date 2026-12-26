#!/usr/bin/env bash
# Decoder smoke test shared with the Portal's browser entry. No network or camera.
set -euo pipefail
cd "$(dirname "$0")/../../.."
core="${ZXING_CORE_JAR:-}"
if [[ -z "$core" ]]; then
  for jar in "${GRADLE_USER_HOME:-$HOME/.gradle}"/caches/modules-2/files-2.1/com.google.zxing/core/3.5.3/*/core-3.5.3.jar; do
    if [[ -f "$jar" ]]; then core="$jar"; break; fi
  done
fi
if [[ ! -f "$core" ]]; then
  echo 'Provide ZXING_CORE_JAR or run the Android Gradle build first.' >&2
  exit 1
fi
temp="$(mktemp -d)"
trap 'rm -rf "$temp"' EXIT
node --input-type=module - "$temp/portal.gif" <<'JS'
import fs from 'node:fs';
import { phoneEntry, phoneImage } from './public/mobile-connect.js';
import qr from 'qrcode-generator';
const entry = phoneEntry('https://boss.example.org/boss?view=tasks#overview');
fs.writeFileSync(process.argv[2], Buffer.from(phoneImage(entry, qr).split(',')[1], 'base64'));
JS
javac --release 17 -encoding UTF-8 -cp "$core" -d "$temp" \
  mobile/android/app/src/main/java/cc/winy/harness/boss/Endpoint.java \
  mobile/android/scripts/CheckQr.java
java -Djava.awt.headless=true -cp "$temp:$core" cc.winy.harness.boss.CheckQr "$temp/portal.gif"
