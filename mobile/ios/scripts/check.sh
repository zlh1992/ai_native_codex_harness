#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
case "$#" in
    0) ;;
    1) [[ "$1" == "--simulator" ]] || exit 2 ;;
    *) exit 2 ;;
esac

temp="$(mktemp -d)"
trap 'rm -rf "$temp"' EXIT
swiftc -swift-version 5 -warnings-as-errors Harness/PortalSite.swift Tests/main.swift -o "$temp/site-tests"
"$temp/site-tests"
swiftc -frontend -parse Harness/*.swift
bash -n scripts/release.sh
python3 - <<'PY'
import json, pathlib, plistlib, struct
root = pathlib.Path("Harness/Assets.xcassets")
info = plistlib.loads(pathlib.Path("Info.plist").read_bytes())
assert "NSAppTransportSecurity" not in info and info["NSCameraUsageDescription"]
assert plistlib.loads(pathlib.Path("Harness/PrivacyInfo.xcprivacy").read_bytes())["NSPrivacyTracking"] is False
assert json.loads((root / "Contents.json").read_text())["info"]["version"] == 1
icons = root / "AppIcon.appiconset"
item, = json.loads((icons / "Contents.json").read_text())["images"]
data = (icons / item["filename"]).read_bytes()
assert data[:8] == b"\x89PNG\r\n\x1a\n" and struct.unpack(">IIBB", data[16:26]) == (1024, 1024, 8, 2)
print("Plists and 1024px RGB app icon checked")
PY
if [[ "$(uname -s)" == Darwin ]]; then
    swiftc -typecheck -warnings-as-errors -swift-version 5 -target "$(uname -m)-apple-macosx14.0" \
        Harness/PortalSite.swift Harness/PortalSession.swift
    echo "WebKit delegate type check passed (macOS SDK)"
fi
if [[ "$#" == 1 ]]; then
    xcrun --sdk iphonesimulator --show-sdk-path >/dev/null
    xcodegen generate
    xcodebuild -project Harness.xcodeproj -scheme Harness -configuration Debug \
        -destination "generic/platform=iOS Simulator" -derivedDataPath "$temp/derived" CODE_SIGNING_ALLOWED=NO build
fi
