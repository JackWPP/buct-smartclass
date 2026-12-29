#!/usr/bin/env bash
# Verify the actual distributables, including rebuilds with an unchanged version.
set -euo pipefail
cd "$(dirname "$0")/../desktop"
version=$(node -p "require('./package.json').version")
base="BUCT-SmartClass-${version}-macOS-arm64"
app="BUCT SmartClass.app"
resources="$app/Contents/Resources"
tmp=$(mktemp -d)
mounted=false
cleanup() {
  if [[ "$mounted" == true ]]; then
    hdiutil detach "$tmp/mount" -quiet || return 1
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT

hdiutil verify "../release/$base.dmg" -quiet
hdiutil attach "../release/$base.dmg" -readonly -nobrowse -mountpoint "$tmp/mount" -quiet
mounted=true
codesign --verify --deep --strict "$tmp/mount/$app"
for tool in ffmpeg ffprobe; do
  "$tmp/mount/$resources/media-tools/$tool" -version >/dev/null
done
for file in LICENSE.txt VERSION.txt SOURCE-OFFER.txt; do
  test -s "$tmp/mount/$resources/media-tools/$file"
done
unzip -tq "../release/$base.zip"
unzip -p "../release/$base.zip" "$resources/app.asar" > "$tmp/zip.asar"
cmp "$tmp/zip.asar" "$tmp/mount/$resources/app.asar"

node - "$tmp/zip.asar" <<'NODE'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { extractFile } = require('@electron/asar');
const read = file => extractFile(process.argv[2], file);
assert.equal(JSON.parse(read('package.json')).version, require('./package.json').version);
for (const file of [
  'src/media-library.js', 'src/media-server.js', 'src/media-cache-service.js',
  'src/progressive-stream.js', 'main.js', 'preload.js', 'renderer/app.js',
  'renderer/index.html',
]) {
  assert.ok(read(file).equals(fs.readFileSync(file)), `Stale player file: ${file}`);
}
NODE

cd ../release
cp "$tmp/mount/$resources/media-tools/SOURCE-OFFER.txt" "BUCT-SmartClass-${version}-FFmpeg-SOURCE-OFFER.txt"
for file in "$base.dmg" "$base.zip"; do
  shasum -a 256 "$file" > "$file.sha256"
done
echo "Verified macOS player, DMG and ZIP: $base"
