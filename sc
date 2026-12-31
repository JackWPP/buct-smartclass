#!/usr/bin/env sh
# BUCT SmartClass CLI launcher for macOS / Linux / WSL.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8

has_py310() {
  "$1" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)' >/dev/null 2>&1
}

if [ -n "${BUCT_SMARTCLASS_PYTHON:-}" ]; then
  PY="$BUCT_SMARTCLASS_PYTHON"
  if ! has_py310 "$PY"; then
    echo "Error: Python 3.10+ is required. Set BUCT_SMARTCLASS_PYTHON to override." >&2
    exit 1
  fi
  exec "$PY" "$SCRIPT_DIR/smartclass.py" "$@"
fi

SYS_PY=""
if command -v python3 >/dev/null 2>&1 && has_py310 python3; then
  SYS_PY=python3
elif command -v python >/dev/null 2>&1 && has_py310 python; then
  SYS_PY=python
fi

if command -v uv >/dev/null 2>&1 && [ -f "$SCRIPT_DIR/pyproject.toml" ]; then
  if [ -d "$SCRIPT_DIR/.venv" ] && [ -x "$SCRIPT_DIR/.venv/bin/python" ] && has_py310 "$SCRIPT_DIR/.venv/bin/python"; then
    exec uv run --project "$SCRIPT_DIR" --frozen python "$SCRIPT_DIR/smartclass.py" "$@"
  elif [ -z "$SYS_PY" ]; then
    exec uv run --project "$SCRIPT_DIR" --frozen python "$SCRIPT_DIR/smartclass.py" "$@"
  fi
fi

if [ -n "$SYS_PY" ]; then
  exec "$SYS_PY" "$SCRIPT_DIR/smartclass.py" "$@"
fi

echo "Error: Python 3.10+ is required (python3 not found). Set BUCT_SMARTCLASS_PYTHON to override." >&2
exit 127
