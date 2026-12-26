#!/usr/bin/env bash
# Run only against the disposable emulator and the loopback HTTPS fixture.
set +x
set -euo pipefail
cd "$(dirname "$0")/.."
: "${MOBILE_E2E_USER:?missing fixture user}" "${MOBILE_E2E_PASSWORD:?missing fixture password}" "${MOBILE_E2E_CA:?missing fixture CA}"
login="$MOBILE_E2E_USER"
password="$MOBILE_E2E_PASSWORD"
unset MOBILE_E2E_USER MOBILE_E2E_PASSWORD
umask 077

app=cc.winy.harness.boss.e2e
generated=app/build/mobile-e2e
if [[ "$(adb get-serialno)" != emulator-* ]]; then
  echo "Android E2E requires a disposable emulator" >&2
  exit 1
fi
cleanup() {
  adb reverse --remove tcp:8443 >/dev/null 2>&1 || true
  adb uninstall "$app.test" >/dev/null 2>&1 || true
  adb uninstall "$app" >/dev/null 2>&1 || true
  if [[ -f "$generated/res/raw/mobile_e2e_ca.pem" ]]; then unlink "$generated/res/raw/mobile_e2e_ca.pem"; fi
}
trap cleanup EXIT
mkdir -p "$generated/res/raw"
openssl x509 -in "$MOBILE_E2E_CA" -out "$generated/res/raw/mobile_e2e_ca.pem"
gradle --no-daemon -PmobileE2e=true :app:assembleE2e :app:assembleE2eAndroidTest

adb reverse tcp:8443 tcp:8443
adb install -r -t app/build/outputs/apk/e2e/app-e2e.apk
adb install -r -t app/build/outputs/apk/androidTest/e2e/app-e2e-androidTest.apk
adb shell pm clear "$app" >/dev/null
# Pass the one-use fixture via stdin. Neither Gradle nor am instrument gets password arguments.
printf '%s\n%s\n' "$login" "$password" | adb shell -T "run-as $app sh -c 'umask 077; mkdir -p files && cat > files/e2e-login'"
unset login password
result="$(timeout 180s adb shell am instrument -w -r "$app.test/cc.winy.harness.boss.PortalE2e" | tr -d '\r')"
if grep -qx 'INSTRUMENTATION_RESULT: harness=passed' <<<"$result" && grep -qx 'INSTRUMENTATION_CODE: -1' <<<"$result"; then
  echo 'Android emulator passed: HTTPS confirmation, WebView login, boss workspace, chat, reload, logout.'
else
  # Never print raw responses, exception stacks, HTML, logs or test account details.
  grep -E '^INSTRUMENTATION_RESULT: harness=failed-[a-z-]+$' <<<"$result" >&2 || true
  echo 'Android instrumentation failed' >&2
  exit 1
fi
