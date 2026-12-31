#!/usr/bin/env sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
if [ ! -f "$ROOT/desktop/src/core.js" ]; then
  printf '%s\n' "Error: missing $ROOT/desktop/src/core.js. Run this script from a complete buct-smartclass repository checkout." >&2
  exit 1
fi
npm install -g "$ROOT/cli"
printf '%s\n' "Note: npm install -g links to $ROOT/cli — keep this repository checkout intact (do not move or delete it)."
if ! command -v buct-sc >/dev/null 2>&1; then
  NPM_PREFIX="$(npm prefix -g 2>/dev/null || true)"
  NPM_BIN=""
  if [ -n "$NPM_PREFIX" ]; then
    NPM_BIN="$NPM_PREFIX/bin"
  fi
  printf '%s\n' "Warning: 'buct-sc' was not found on PATH." >&2
  if [ -n "$NPM_BIN" ]; then
    printf '%s\n' "Add npm's global bin directory to PATH: export PATH=\"$NPM_BIN:\$PATH\"" >&2
  fi
else
  printf '%s\n' 'Installed buct-sc. Run: buct-sc --help'
fi
