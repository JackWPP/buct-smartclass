#!/usr/bin/env sh
# BUCT SmartClass CLI launcher for macOS / Linux / WSL.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8

if [ -n "${BUCT_SMARTCLASS_PYTHON:-}" ]; then
  PY="$BUCT_SMARTCLASS_PYTHON"
elif command -v uv >/dev/null 2>&1 && [ -f "$SCRIPT_DIR/pyproject.toml" ]; then
  exec uv run --project "$SCRIPT_DIR" --frozen python "$SCRIPT_DIR/smartclass.py" "$@"
elif command -v python3 >/dev/null 2>&1; then
  PY=python3
elif command -v python >/dev/null 2>&1; then
  PY=python
else
  echo "Error: Python 3.10+ is required (python3 not found). Set BUCT_SMARTCLASS_PYTHON to override." >&2
  exit 127
fi

if ! "$PY" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)' >/dev/null 2>&1; then
  echo "Error: Python 3.10+ is required. Set BUCT_SMARTCLASS_PYTHON to override." >&2
  exit 1
fi

exec "$PY" "$SCRIPT_DIR/smartclass.py" "$@"
