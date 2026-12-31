#!/usr/bin/env sh
# Start `./sc login` in the background for the BUCT SmartClass CLI.
# Prints PID, log paths and QR image path without printing credentials or session contents.
set -eu

usage() {
  cat <<'EOF'
Usage: start-login.sh [--timeout <sec>] [--force] [--webvpn] [--project-root <dir>]
EOF
}

TIMEOUT_SEC=600
FORCE=0
WEBVPN=0
PROJECT_ROOT=""

while [ $# -gt 0 ]; do
  case "$1" in
    --timeout)
      [ $# -ge 2 ] || { printf '%s\n' "Missing value for --timeout" >&2; exit 1; }
      TIMEOUT_SEC="$2"
      shift 2
      ;;
    --timeout=*)
      TIMEOUT_SEC="${1#--timeout=}"
      shift
      ;;
    --force)
      FORCE=1
      shift
      ;;
    --webvpn)
      WEBVPN=1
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

case "$TIMEOUT_SEC" in
  ''|*[!0-9]*)
    printf '%s\n' "Invalid --timeout value: $TIMEOUT_SEC" >&2
    exit 1
    ;;
esac

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
# shellcheck source=_common.sh
. "$SCRIPT_DIR/_common.sh"

ROOT=$(resolve_smartclass_root "$SCRIPT_DIR" "$PROJECT_ROOT")
STATE_DIR="$ROOT/.smartclass"
mkdir -p -- "$STATE_DIR"

LOG_PATH="$STATE_DIR/agent-login.log"
ERR_PATH="$STATE_DIR/agent-login.err.log"
QR_PATH="$STATE_DIR/login_qr.png"
rm -f -- "$LOG_PATH" "$ERR_PATH"

SC="$ROOT/sc"
set --
if [ "$WEBVPN" = "1" ]; then
  set -- "$@" --webvpn
fi
set -- "$@" login --timeout "$TIMEOUT_SEC"
if [ "$FORCE" = "1" ]; then
  set -- "$@" --force
fi

(
  cd -- "$ROOT" && exec nohup "$SC" "$@"
) >"$LOG_PATH" 2>"$ERR_PATH" </dev/null &
PID=$!

printf 'login_started pid=%s\n' "$PID"
printf 'root=%s\n' "$ROOT"
printf 'log=%s\n' "$LOG_PATH"
printf 'errlog=%s\n' "$ERR_PATH"
printf 'qr=%s\n' "$QR_PATH"

sleep 2

if kill -0 "$PID" 2>/dev/null; then
  printf '%s\n' 'status=running'
else
  EXIT_CODE=0
  wait "$PID" 2>/dev/null || EXIT_CODE=$?
  printf 'status=exited code=%s\n' "$EXIT_CODE"
fi

if [ -f "$LOG_PATH" ]; then
  tail -n 4 "$LOG_PATH" | while IFS= read -r line; do
    [ -n "$line" ] && printf 'log> %s\n' "$line"
  done
fi
if [ -f "$ERR_PATH" ]; then
  tail -n 2 "$ERR_PATH" | while IFS= read -r line; do
    [ -n "$line" ] && printf 'err> %s\n' "$line"
  done
fi

printf '%s\n' 'next: ask the human to scan the QR PNG with the mobile app (auto-refreshes about every 80s). Poll the log for 登录成功 / 错误, then run `./sc whoami` and resume the workflow.'
