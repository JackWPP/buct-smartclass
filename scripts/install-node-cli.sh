#!/usr/bin/env sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
npm install -g "$ROOT/cli"
printf '%s\n' 'Installed buct-sc. Run: buct-sc --help'
