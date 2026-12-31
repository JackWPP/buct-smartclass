#!/usr/bin/env sh
# Read-only verification of files downloaded by the BUCT SmartClass CLI.
# Exit codes: 0 = complete, 2 = incomplete / leftovers / no work dir, 1 = path not found / invalid args.
set -eu

usage() {
  cat <<'EOF'
Usage: verify-download.sh <path> [--project-root <dir>]
EOF
}

TARGET_PATH=""
PROJECT_ROOT=""

while [ $# -gt 0 ]; do
  case "$1" in
    --path)
      [ $# -ge 2 ] || { printf '%s\n' "Missing value for --path" >&2; exit 1; }
      TARGET_PATH="$2"
      shift 2
      ;;
    --path=*)
      TARGET_PATH="${1#--path=}"
      shift
      ;;
    --project-root)
      [ $# -ge 2 ] || { printf '%s\n' "Missing value for --project-root" >&2; exit 1; }
      PROJECT_ROOT="$2"
      shift 2
      ;;
    --project-root=*)
      PROJECT_ROOT="${1#--project-root=}"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    --)
      shift
      [ $# -ge 1 ] && [ -z "$TARGET_PATH" ] && { TARGET_PATH="$1"; shift; }
      ;;
    -*)
      printf '%s\n' "Unknown option: $1" >&2
      exit 1
      ;;
    *)
      if [ -z "$TARGET_PATH" ]; then
        TARGET_PATH="$1"
      else
        printf '%s\n' "Unexpected argument: $1" >&2
        exit 1
      fi
      shift
      ;;
  esac
done

[ -n "$TARGET_PATH" ] || { usage >&2; exit 1; }

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
# shellcheck source=_common.sh
. "$SCRIPT_DIR/_common.sh"

ROOT=$(resolve_smartclass_root "$SCRIPT_DIR" "$PROJECT_ROOT")

if [ ! -e "$TARGET_PATH" ]; then
  printf 'NOT FOUND: %s\n' "$TARGET_PATH"
  exit 1
fi

find_ffprobe() {
  if [ -n "${BUCT_FFPROBE_PATH:-}" ] && [ -x "$BUCT_FFPROBE_PATH" ]; then
    printf '%s\n' "$BUCT_FFPROBE_PATH"
    return 0
  fi
  if command -v ffprobe >/dev/null 2>&1; then
    command -v ffprobe
    return 0
  fi
  if [ "$(uname -s)" = "Darwin" ]; then
    for cand in \
      "/opt/homebrew/bin/ffprobe" \
      "/usr/local/bin/ffprobe" \
      "$ROOT/desktop/build/macos-arm64/ffprobe" \
      "/Applications/BUCT SmartClass.app/Contents/Resources/media-tools/ffprobe"
    do
      if [ -x "$cand" ]; then
        printf '%s\n' "$cand"
        return 0
      fi
    done
  fi
  return 1
}

file_size_bytes() {
  f="$1"
  if stat -f%z "$f" >/dev/null 2>&1; then
    stat -f%z "$f"
  elif stat -c%s "$f" >/dev/null 2>&1; then
    stat -c%s "$f"
  else
    wc -c < "$f" | tr -d ' '
  fi
}

format_bytes() {
  awk -v b="$1" 'BEGIN {
    if (b < 1024) { printf "%d B", b; exit }
    units[1]="KB"; units[2]="MB"; units[3]="GB"; units[4]="TB"
    v = b + 0.0
    for (i = 1; i <= 4; i++) {
      v = v / 1024.0
      if (v < 1024.0 || i == 4) { printf "%.2f %s", v, units[i]; exit }
    }
  }'
}

format_duration() {
  awk -v s="$1" 'BEGIN {
    total = int(s + 0)
    if (total < 0) total = 0
    h = int(total / 3600)
    m = int((total % 3600) / 60)
    sec = total % 60
    if (h >= 1) printf "%d:%02d:%02d", h, m, sec
    else printf "%d:%02d", m, sec
  }'
}

is_work_dir() {
  d="$1"
  [ -f "$d/video.json" ] && return 0
  [ -d "$d/parts" ] && return 0
  for mp4 in "$d"/*.mp4 "$d"/*.MP4; do
    [ -f "$mp4" ] && return 0
  done
  return 1
}

describe_video_json() {
  vj="$1"
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$vj" <<'PY' 2>/dev/null || printf 'video.json: present but unreadable\n'
import json, sys
with open(sys.argv[1], "r", encoding="utf-8") as fh:
    meta = json.load(fh)
title = str(meta.get("title", ""))
mode = str(meta.get("track_mode", ""))
names = ",".join(str(x) for x in (meta.get("selected_track_names") or []))
segs = len(meta.get("segments") or [])
print(f"video.json: title={title} | track_mode={mode} | selected={names} | segments={segs}")
PY
  elif command -v node >/dev/null 2>&1; then
    node - "$vj" <<'JS' 2>/dev/null || printf 'video.json: present but unreadable\n'
const fs = require("node:fs");
const meta = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const names = Array.isArray(meta.selected_track_names) ? meta.selected_track_names.join(",") : "";
const segs = Array.isArray(meta.segments) ? meta.segments.length : 0;
console.log(`video.json: title=${meta.title ?? ""} | track_mode=${meta.track_mode ?? ""} | selected=${names} | segments=${segs}`);
JS
  else
    printf '%s\n' 'video.json: present'
  fi
}

expected_duration() {
  vj="$1"
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$vj" <<'PY' 2>/dev/null || true
import json, math, sys
try:
    with open(sys.argv[1], "r", encoding="utf-8") as fh:
        meta = json.load(fh)
    segments = meta.get("segments") if isinstance(meta.get("segments"), list) else []
    durations = [float(seg.get("duration")) for seg in segments]
    expected = float(meta.get("duration") or 0)
    if len(segments) > 1 and all(math.isfinite(value) and value > 0 for value in durations):
        expected = sum(durations)
    elif len(segments) == 1 and expected <= 0 and math.isfinite(durations[0]):
        expected = durations[0]
    if math.isfinite(expected) and expected > 0:
        print(f"{expected:.6f}")
except (OSError, ValueError, TypeError, json.JSONDecodeError):
    pass
PY
  elif command -v node >/dev/null 2>&1; then
    node - "$vj" <<'JS' 2>/dev/null || true
const fs = require("node:fs");
try {
  const meta = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  const segments = Array.isArray(meta.segments) ? meta.segments : [];
  const durations = segments.map((seg) => Number(seg?.duration));
  let expected = Number(meta.duration) || 0;
  if (segments.length > 1 && durations.every((value) => Number.isFinite(value) && value > 0)) {
    expected = durations.reduce((sum, value) => sum + value, 0);
  } else if (segments.length === 1 && expected <= 0 && Number.isFinite(durations[0])) {
    expected = durations[0];
  }
  if (Number.isFinite(expected) && expected > 0) console.log(expected.toFixed(6));
} catch {}
JS
  fi
}

duration_matches() {
  awk -v actual="$1" -v expected="$2" 'BEGIN {
    if (actual <= 0 || expected <= 0) exit 1
    delta = actual - expected
    if (delta < 0) delta = -delta
    tolerance = expected * 0.03
    if (tolerance < 10) tolerance = 10
    exit(delta <= tolerance ? 0 : 1)
  }'
}

TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/buct-verify.XXXXXX")
trap 'rm -rf -- "$TMP_DIR"' EXIT HUP INT TERM

WORK_LIST="$TMP_DIR/workdirs"
: > "$WORK_LIST"

if [ ! -d "$TARGET_PATH" ]; then
  dirname -- "$TARGET_PATH" > "$WORK_LIST"
elif is_work_dir "$TARGET_PATH"; then
  printf '%s\n' "$TARGET_PATH" > "$WORK_LIST"
else
  for sub in "$TARGET_PATH"/*; do
    if [ -d "$sub" ] && is_work_dir "$sub"; then
      printf '%s\n' "$sub" >> "$WORK_LIST"
    fi
  done
  if [ ! -s "$WORK_LIST" ]; then
    printf 'NO WORK DIR: no video.json, mp4 or parts/ under %s\n' "$TARGET_PATH"
    exit 2
  fi
fi

FFPROBE=$(find_ffprobe || printf '')
ALL_COMPLETE=1

while IFS= read -r wd; do
  [ -n "$wd" ] || continue
  printf '=== %s\n' "$wd"

  if [ -f "$wd/video.json" ]; then
    describe_video_json "$wd/video.json"
  else
    printf '%s\n' 'video.json: missing'
  fi

  FINALS_FILE="$TMP_DIR/finals"
  PARTS_FILE="$TMP_DIR/parts"
  LEFTOVERS_FILE="$TMP_DIR/leftovers"
  TEMPS_FILE="$TMP_DIR/temps"
  : > "$FINALS_FILE"
  : > "$PARTS_FILE"
  : > "$LEFTOVERS_FILE"
  : > "$TEMPS_FILE"

  for f in "$wd"/*.mp4 "$wd"/*.MP4; do
    [ -f "$f" ] || continue
    base=$(basename -- "$f")
    case "$base" in
      *.merging*) continue ;;
    esac
    printf '%s\n' "$f" >> "$FINALS_FILE"
  done

  if [ -d "$wd/parts" ]; then
    for f in "$wd/parts"/*.mp4 "$wd/parts"/*.MP4; do
      [ -f "$f" ] || continue
      base=$(basename -- "$f")
      case "$base" in
        *.merging*) continue ;;
      esac
      printf '%s\n' "$f" >> "$PARTS_FILE"
    done
  fi

  find "$wd" -type f \( -name '*.part' -o -name '*.merging*' \) | LC_ALL=C sort > "$LEFTOVERS_FILE"
  find "$wd" -type f -name '.concat.txt' | LC_ALL=C sort > "$TEMPS_FILE"

  EXPECTED_DURATION=""
  if [ -f "$wd/video.json" ]; then
    EXPECTED_DURATION=$(expected_duration "$wd/video.json")
  fi
  MEDIA_COUNT=0
  INVALID_COUNT=0
  LEFTOVER_COUNT=0
  DURATION_CHECKED=0
  DURATION_UNVERIFIED=0

  while IFS= read -r f; do
    [ -n "$f" ] || continue
    MEDIA_COUNT=$((MEDIA_COUNT + 1))
    base=$(basename -- "$f")
    bytes=$(file_size_bytes "$f")
    human=$(format_bytes "$bytes")
    if [ "$bytes" -le 0 ]; then
      INVALID_COUNT=$((INVALID_COUNT + 1))
      dur_str="empty-file"
    elif [ -n "$FFPROBE" ]; then
      PROBE_OUT="$TMP_DIR/ffprobe-duration"
      if "$FFPROBE" -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "$f" >"$PROBE_OUT" 2>/dev/null; then
        dur_raw=$(head -n 1 "$PROBE_OUT" | tr -d '\r')
        case "$dur_raw" in
          ''|*[!0-9.]*)
            INVALID_COUNT=$((INVALID_COUNT + 1))
            dur_str="probe-parse-failed"
            ;;
          *)
            if ! awk -v value="$dur_raw" 'BEGIN { exit(value > 0 ? 0 : 1) }'; then
              INVALID_COUNT=$((INVALID_COUNT + 1))
              dur_str="probe-parse-failed"
            else
              DURATION_CHECKED=$((DURATION_CHECKED + 1))
              if [ -n "$EXPECTED_DURATION" ]; then
                if duration_matches "$dur_raw" "$EXPECTED_DURATION"; then
                  dur_str=$(format_duration "$dur_raw")
                else
                  INVALID_COUNT=$((INVALID_COUNT + 1))
                  dur_str="$(format_duration "$dur_raw") (expected $(format_duration "$EXPECTED_DURATION"), mismatch)"
                fi
              else
                DURATION_UNVERIFIED=1
                dur_str="$(format_duration "$dur_raw") (expected-duration-unverified)"
              fi
            fi
            ;;
        esac
      else
        INVALID_COUNT=$((INVALID_COUNT + 1))
        dur_str="probe-failed"
      fi
    else
      DURATION_UNVERIFIED=1
      dur_str="ffprobe-unavailable-duration-unverified"
    fi
    printf 'final: %s | %s bytes | %s | duration=%s\n' "$base" "$bytes" "$human" "$dur_str"
  done < "$FINALS_FILE"

  while IFS= read -r f; do
    [ -n "$f" ] || continue
    MEDIA_COUNT=$((MEDIA_COUNT + 1))
    base=$(basename -- "$f")
    bytes=$(file_size_bytes "$f")
    human=$(format_bytes "$bytes")
    if [ "$bytes" -le 0 ]; then
      INVALID_COUNT=$((INVALID_COUNT + 1))
      printf 'part-mp4: %s | %s bytes | %s | EMPTY\n' "$base" "$bytes" "$human"
    else
      printf 'part-mp4: %s | %s bytes | %s\n' "$base" "$bytes" "$human"
    fi
  done < "$PARTS_FILE"

  while IFS= read -r f; do
    [ -n "$f" ] || continue
    LEFTOVER_COUNT=$((LEFTOVER_COUNT + 1))
    base=$(basename -- "$f")
    bytes=$(file_size_bytes "$f")
    printf 'LEFTOVER: %s | %s bytes | %s\n' "$base" "$bytes" "$f"
  done < "$LEFTOVERS_FILE"

  while IFS= read -r f; do
    [ -n "$f" ] || continue
    base=$(basename -- "$f")
    bytes=$(file_size_bytes "$f")
    printf 'temp: %s | %s bytes\n' "$base" "$bytes"
  done < "$TEMPS_FILE"

  if [ "$MEDIA_COUNT" -gt 0 ] && [ "$DURATION_CHECKED" -eq 0 ]; then
    DURATION_UNVERIFIED=1
  fi
  if [ "$MEDIA_COUNT" -gt 0 ] && [ "$INVALID_COUNT" -eq 0 ] && [ "$LEFTOVER_COUNT" -eq 0 ]; then
    printf 'result: COMPLETE (%s media file(s), no invalid media or .part/.merging leftovers)\n' "$MEDIA_COUNT"
    if [ "$DURATION_UNVERIFIED" -gt 0 ]; then
      printf '%s\n' 'note: duration unverified (missing metadata, no final MP4, or ffprobe unavailable)'
    fi
  else
    [ "$MEDIA_COUNT" -eq 0 ] && printf '%s\n' 'result: INCOMPLETE (no completed mp4)'
    [ "$INVALID_COUNT" -gt 0 ] && printf 'result: INCOMPLETE (%s invalid media file(s))\n' "$INVALID_COUNT"
    [ "$LEFTOVER_COUNT" -gt 0 ] && printf '%s\n' 'result: INCOMPLETE (leftover .part/.merging files)'
    ALL_COMPLETE=0
  fi
done < "$WORK_LIST"

if [ "$ALL_COMPLETE" = "1" ]; then
  exit 0
else
  exit 2
fi
