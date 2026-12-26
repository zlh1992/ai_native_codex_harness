#!/usr/bin/env bash
# Requires the isolated Portal fixture on https://127.0.0.1:8443 and Xcode 26+.
set +x
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
: "${MOBILE_E2E_CA:?Missing fixture CA}" "${MOBILE_E2E_USER:?Missing fixture user}" "${MOBILE_E2E_PASSWORD:?Missing fixture password}"
test -r "$MOBILE_E2E_CA"
account=$MOBILE_E2E_USER
passphrase=$MOBILE_E2E_PASSWORD
unset MOBILE_E2E_USER MOBILE_E2E_PASSWORD

temp="$(mktemp -d)"
device=
cleanup() {
  if [[ -n "$device" ]]; then
    xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
    xcrun simctl delete "$device" || echo 'Failed to remove the temporary iPhone simulator' >&2
  fi
  rm -rf "$temp"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

xcodegen generate
# Use a dedicated device, never the user's booted simulator or the Mac's trust store.
device="$(xcrun simctl create "Harness-E2E-$$" com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro-Max)"
xcrun simctl bootstatus "$device" -b
openssl x509 -in "$MOBILE_E2E_CA" -outform DER -out "$temp/ca.der"
xcrun simctl keychain "$device" add-root-cert "$temp/ca.der"
destination="platform=iOS Simulator,id=$device"
xcodebuild -quiet -project Harness.xcodeproj -scheme Harness -configuration Debug \
  -destination "$destination" -derivedDataPath "$temp/build" build-for-testing

# Do not retain automatic recordings, screenshots or failure attachments.
runfile="$(python3 - "$temp/build/Build/Products" <<'PY'
from pathlib import Path
import plistlib, sys
path, = Path(sys.argv[1]).glob('*.xctestrun')
data = plistlib.loads(path.read_bytes())
if "TestConfigurations" in data:
    targets = [t for c in data["TestConfigurations"] for t in c["TestTargets"]]
else:
    targets = [t for t in data.values() if isinstance(t, dict) and "TestBundlePath" in t]
if len(targets) != 1 or "HarnessUITests" not in targets[0].get("TestBundlePath", ""):
    raise SystemExit("Expected one UI test target")
targets[0].update(SystemAttachmentLifetime="keepNever", UserAttachmentLifetime="keepNever")
path.write_bytes(plistlib.dumps(data))
print(path)
PY
)"

# TEST_RUNNER_ is stripped by xcodebuild. Never pass secrets via build settings,
# generated project, command arguments or app launch arguments. Allow only stage names on CI.
(
  export TEST_RUNNER_MOBILE_E2E_USER="$account" TEST_RUNNER_MOBILE_E2E_PASSWORD="$passphrase"
  export TEST_RUNNER_MOBILE_E2E_PROJECT="${MOBILE_E2E_PROJECT:-MobileProject}"
  export TEST_RUNNER_MOBILE_E2E_CHAT="${MOBILE_E2E_CHAT:-MobileChat}"
  xcodebuild test-without-building -xctestrun "$runfile" -destination "$destination" \
    -parallel-testing-enabled NO -collect-test-diagnostics never -resultBundlePath "$temp/portal.xcresult"
) 2>&1 | awk 'match($0, /HARNESS_UI:(setup|login|workbench|compose|reply|logout|disconnect)/) {
    print substr($0, RSTART, RLENGTH); fflush()
}
match($0, /PortalTests[.]swift:[0-9]+/) { print substr($0, RSTART, RLENGTH); fflush() }'
xcrun xcresulttool get test-results summary --path "$temp/portal.xcresult" | python3 -c '
import json,sys
data=json.load(sys.stdin)
if data.get("passedTests") != 1 or data.get("failedTests") != 0:
    raise SystemExit("Expected one passing iOS UI test")
print("iOS E2E passed: setup, boss login, project, chat, fixture reply, logout, disconnect")
'
