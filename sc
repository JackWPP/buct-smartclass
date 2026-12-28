#!/usr/bin/env sh
# BUCT SmartClass CLI launcher for macOS / Linux / WSL.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8

if [ -n "${BUCT_SMARTCLASS_PYTHON:-}" ]; then
  PY="$BUCT_SMARTCLASS_PYTHON"
elif command -v python3 >/dev/null 2>&1; then
  PY=python3
elif command -v python >/dev/null 2>&1; then
  PY=python
else
  echo "Error: Python 3.10+ is required (python3 not found). Set BUCT_SMARTCLASS_PYTHON to override." >&2
  exit 127
fi

exec "$PY" "$SCRIPT_DIR/smartclass.py" "$@"
