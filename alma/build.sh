#!/usr/bin/env bash
# Build in a clean extraction. Never patch a developer's checkout or personal app.
set -euo pipefail
cd "$(dirname "$0")/.."
revision=7e64038367facce29ee242ff8245614349888dae
checksum=e7a5b78253488350e2703732626b8667c682e00861f86cee0bfe47b64c979de9
node --check alma/overlay/internal/harnessteam/ui/app.js
mkdir -p .tools
tmp=$(mktemp -d "$PWD/.tools/alma-build.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
archive=${ALMA_ARCHIVE:-"$PWD/.tools/alma-$revision.tar.gz"}
if [[ ! -f "$archive" && -z "${ALMA_ARCHIVE:-}" ]]; then
  curl --fail --location --proto '=https' --proto-redir '=https' --retry 3 \
    "https://codeload.github.com/yetone/alma/tar.gz/$revision" -o "$tmp/alma.tar.gz"
  archive=$tmp/alma.tar.gz
fi
actual=$(shasum -a 256 "$archive" | awk '{print $1}')
if [[ "$actual" != "$checksum" ]]; then
  echo "Alma source checksum mismatch, refusing to build" >&2
  exit 1
fi
if [[ "$archive" == "$tmp/alma.tar.gz" ]]; then
  archive="$PWD/.tools/alma-$revision.tar.gz"
  mv "$tmp/alma.tar.gz" "$archive"
fi
tar -xzf "$archive" -C "$tmp" --strip-components=1 "alma-$revision/server-go"
cp -R alma/overlay/. "$tmp/server-go/"
git -C "$tmp/server-go" apply --unidiff-zero --whitespace=error < alma/entry.patch
(
  cd "$tmp/server-go"
  go test -mod=readonly ./internal/{router,originguard,wshub,harnessteam}
  go build -mod=readonly -buildvcs=false -o "$tmp/alma-server" ./cmd/alma-server
)
mv "$tmp/alma-server" .tools/alma-server
