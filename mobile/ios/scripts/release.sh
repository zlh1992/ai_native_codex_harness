#!/usr/bin/env bash
# No implicit uploads. Keep signing material outside the checkout.
set -euo pipefail
set +x
umask 077
cd "$(dirname "$0")/.."
die() { printf '%s\n' "$1" >&2; exit 1; }
case "$*" in
    archive|export|upload) mode="$1" ;;
    *) die 'Usage: release.sh archive|export|upload' ;;
esac
[[ "$#" == 1 ]] || die 'Expected one action'
[[ "${MOBILE_TEAM_ID:-}" =~ ^[A-Z0-9]{10}$ ]] || die 'Set MOBILE_TEAM_ID'
[[ "${MOBILE_BUILD_NUMBER:-}" =~ ^[1-9][0-9]*$ ]] || die 'Set MOBILE_BUILD_NUMBER to a positive integer'
bundle="${MOBILE_BUNDLE_ID:-cc.winy.harness.boss}"
[[ "$bundle" =~ ^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$ ]] || die 'Invalid MOBILE_BUNDLE_ID'
if [[ "$mode" == upload && "${MOBILE_ALLOW_UPLOAD:-}" != YES ]]; then
    die 'Upload disabled. Explicitly set MOBILE_ALLOW_UPLOAD=YES for this invocation only.'
fi
xcrun --sdk iphoneos --show-sdk-path >/dev/null || die 'Select the full Xcode developer directory'
auth=(-allowProvisioningUpdates)
if [[ -n "${ASC_KEY_PATH:-}${ASC_KEY_ID:-}${ASC_ISSUER_ID:-}" ]]; then
    [[ -f "${ASC_KEY_PATH:-}" && "$ASC_KEY_PATH" = /* && -n "${ASC_KEY_ID:-}" && -n "${ASC_ISSUER_ID:-}" ]] ||
        die 'Provide ASC_KEY_PATH (absolute), ASC_KEY_ID and ASC_ISSUER_ID together'
    auth+=(-authenticationKeyPath "$ASC_KEY_PATH" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")
fi
out="$PWD/.build/$MOBILE_TEAM_ID/$bundle/$MOBILE_BUILD_NUMBER"
archive="$out/Harness.xcarchive"
if [[ "$mode" == archive ]]; then
    [[ ! -e "$archive" ]] || die 'Archive already exists for that build number'
    bash scripts/check.sh
    xcodegen generate
    mkdir -p "$out"
    xcodebuild -project Harness.xcodeproj -scheme Harness -configuration Release \
        -destination 'generic/platform=iOS' -archivePath "$archive" \
        "DEVELOPMENT_TEAM=$MOBILE_TEAM_ID" "PRODUCT_BUNDLE_IDENTIFIER=$bundle" \
        "CURRENT_PROJECT_VERSION=$MOBILE_BUILD_NUMBER" "${auth[@]}" archive
    exit 0
fi

app="$archive/Products/Applications/Harness.app/Info.plist"
[[ -f "$app" ]] || die 'Run archive with the same team, bundle ID and build number first'
[[ "$(plutil -extract CFBundleIdentifier raw -o - "$app")" == "$bundle" ]] || die 'Unexpected bundle ID'
[[ "$(plutil -extract CFBundleVersion raw -o - "$app")" == "$MOBILE_BUILD_NUMBER" ]] || die 'Unexpected build number'
options="$out/$mode.plist"
cat > "$options" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
    <key>method</key><string>app-store-connect</string>
    <key>destination</key><string>$mode</string>
    <key>teamID</key><string>$MOBILE_TEAM_ID</string>
    <key>signingStyle</key><string>automatic</string>
    <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST
plutil -lint "$options"
xcodebuild -exportArchive -archivePath "$archive" -exportPath "$out/$mode" \
    -exportOptionsPlist "$options" "${auth[@]}"
if [[ "$mode" == export ]]; then
    [[ -s "$out/export/Harness.ipa" ]] || die 'No IPA was exported'
    printf '%s\n' "$out/export/Harness.ipa"
fi
