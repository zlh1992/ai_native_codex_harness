#!/bin/sh
set -eu
repo=$(cd "$(dirname "$0")/.." && pwd)
revision=fcbdb57851be70192fd0c21faa9e529146e93ff1
build_dir=${PORTAL_AUTO_BUILD_DIR:-"$repo/.tools/portal-router"}
mkdir -p "$build_dir"
cd "$build_dir"
if [ ! -f source.tar.gz ]; then
  curl -fLsS "https://codeload.github.com/openai/codex/tar.gz/$revision" -o source.partial
  mv source.partial source.tar.gz
fi
echo 'e6d2e4a946a4199dcd313e1c71b130b02a86283cc222d3fc350f5c901a6697bf  source.tar.gz' | shasum -a 256 -c -
tar -xzf source.tar.gz
cd "codex-$revision/codex-rs"
patch -p1 < "$repo/runtime/auto/codex.patch"
cp "$repo/runtime/auto/portal_route.rs" core/src/session/portal_route.rs
CARGO_PROFILE_DEV_DEBUG=0 cargo build --locked -p codex-cli
./target/debug/codex --portal-router-version
install_dir="$repo/.tools/portal-router/bin"
mkdir -p "$install_dir"
install -m 755 ./target/debug/codex "$install_dir/codex.new"
mv "$install_dir/codex.new" "$install_dir/codex"
echo "$install_dir/codex"
