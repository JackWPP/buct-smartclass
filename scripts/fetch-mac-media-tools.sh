#!/usr/bin/env sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
DEST="$ROOT_DIR/desktop/build/macos-arm64"
BUILD_ID="1795207104_9.1"
FFMPEG_URL="https://ffmpeg.martin-riedl.de/download/macos/arm64/$BUILD_ID/ffmpeg.zip"
FFPROBE_URL="https://ffmpeg.martin-riedl.de/download/macos/arm64/$BUILD_ID/ffprobe.zip"
FFMPEG_SHA256="1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1"
FFPROBE_SHA256="6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd"

mkdir -p "$DEST"

fetch_binary() {
  name=$1
  url=$2
  expected=$3
  archive="$DEST/.$name.zip"
  extracted="$DEST/.$name.tmp"
  attempt=1
  while [ "$attempt" -le 2 ]; do
    rm -f "$archive" "$extracted"
    if curl -fL --connect-timeout 20 --retry 2 "$url" -o "$archive"; then
      actual=$(shasum -a 256 "$archive" | awk '{print $1}')
      if [ "$actual" = "$expected" ] && unzip -p "$archive" "$name" > "$extracted"; then
        chmod 755 "$extracted"
        mv "$extracted" "$DEST/$name"
        rm -f "$archive"
        return 0
      fi
      if [ "$actual" != "$expected" ]; then
        echo "Checksum mismatch for $name: expected $expected, got $actual" >&2
      fi
    fi
    attempt=$((attempt + 1))
  done
  rm -f "$archive" "$extracted"
  echo "Unable to fetch a valid macOS $name binary from $url" >&2
  return 1
}

validate_binary() {
  name=$1
  binary="$DEST/$name"
  [ -x "$binary" ] || return 1
  file "$binary" | grep -q 'Mach-O 64-bit executable arm64' || return 1
  version=$("$binary" -version 2>&1) || return 1
  printf '%s\n' "$version" | grep -q -- '--enable-gpl' || return 1
  printf '%s\n' "$version" | grep -q -- '--enable-version3' || return 1
  if printf '%s\n' "$version" | grep -q -- '--enable-nonfree'; then
    echo "$name contains --enable-nonfree and must not be redistributed" >&2
    return 1
  fi
  if otool -L "$binary" | awk '/^\// && $0 !~ /:$/ {print $1}' | grep -Ev '^/(usr/lib|System/Library)/' | grep -q .; then
    echo "$name has a non-system dynamic library dependency" >&2
    otool -L "$binary" >&2
    return 1
  fi
}

valid_cache=false
if [ -f "$DEST/.pin" ] && [ "$(cat "$DEST/.pin")" = "$BUILD_ID" ]; then
  if validate_binary ffmpeg && validate_binary ffprobe; then
    valid_cache=true
  fi
fi

if [ "$valid_cache" = false ]; then
  fetch_binary ffmpeg "$FFMPEG_URL" "$FFMPEG_SHA256"
  fetch_binary ffprobe "$FFPROBE_URL" "$FFPROBE_SHA256"
fi

validate_binary ffmpeg
validate_binary ffprobe
printf '%s\n' "$BUILD_ID" > "$DEST/.pin"
cp "$ROOT_DIR/third_party/licenses/ffmpeg-GPL-3.0.txt" "$DEST/LICENSE.txt"

: > "$DEST/VERSION.txt"
"$DEST/ffmpeg" -version >> "$DEST/VERSION.txt" 2>&1
"$DEST/ffprobe" -version >> "$DEST/VERSION.txt" 2>&1
ffmpeg_configuration=$("$DEST/ffmpeg" -version 2>&1 | sed -n 's/^configuration: //p')
ffprobe_configuration=$("$DEST/ffprobe" -version 2>&1 | sed -n 's/^configuration: //p')

cat > "$DEST/SOURCE-OFFER.txt" <<EOF
BUCT SmartClass macOS arm64 FFmpeg / FFprobe source offer

The unmodified binaries in this directory were fetched from:
- $FFMPEG_URL
  SHA-256: $FFMPEG_SHA256
- $FFPROBE_URL
  SHA-256: $FFPROBE_SHA256

Build configuration:
- ffmpeg: $ffmpeg_configuration
- ffprobe: $ffprobe_configuration

Complete corresponding source code:
- FFmpeg 9.1 source: https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz
- Build scripts: https://git.martin-riedl.de/ffmpeg/build-script
- Build provenance: https://ffmpeg.martin-riedl.de/

The binaries are separate subprocesses and are licensed under GPL-3.0-or-later;
see LICENSE.txt beside them. If you cannot obtain the corresponding source from
the locations above, request it through:
https://github.com/JackWPP/buct-smartclass/issues
EOF

printf 'macOS arm64 media tools ready: %s\n' "$DEST"
