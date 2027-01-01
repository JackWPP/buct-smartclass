#!/usr/bin/env sh
# Run `./sc doctor` for DNS / proxy / direct / WebVPN / session / FFmpeg diagnostics.
# Read-only by default. Does not print cookies or WebVPN ticket values.
set -eu

usage() {
  cat <<'EOF'
Usage: diagnose.sh [--json] [--out <dir>] [--project-root <dir>]
EOF
}

JSON=0
OUT_DIR=""
PROJECT_ROOT=""

while [ $# -gt 0 ]; do
  case "$1" in
    --json)
      JSON=1
      shift
      ;;
    --out)
      [ $# -ge 2 ] || { printf '%s\n' "Missing value for --out" >&2; exit 1; }
      OUT_DIR="$2"
      shift 2
      ;;
    --out=*)
      OUT_DIR="${1#--out=}"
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
    *)
      printf '%s\n' "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
# shellcheck source=_common.sh
. "$SCRIPT_DIR/_common.sh"

ROOT=$(resolve_smartclass_root "$SCRIPT_DIR" "$PROJECT_ROOT")
SC="$ROOT/sc"

set -- doctor
if [ "$JSON" = "1" ]; then
  set -- "$@" --json
fi
if [ -n "$OUT_DIR" ]; then
  set -- "$@" --out "$OUT_DIR"
fi

exec "$SC" "$@"
