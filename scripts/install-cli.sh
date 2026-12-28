#!/usr/bin/env sh
# Install a tiny launcher that calls this checkout's ./sc from anywhere.
# Usage: scripts/install-cli.sh [bin-dir]   (default: $HOME/.local/bin)
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
BIN_DIR=${1:-"$HOME/.local/bin"}
NAME="buct-smartclass"

mkdir -p "$BIN_DIR"
cat > "$BIN_DIR/$NAME" <<EOF
#!/usr/bin/env sh
exec "$REPO_DIR/sc" "\$@"
EOF
chmod +x "$REPO_DIR/sc" "$BIN_DIR/$NAME"

echo "Installed: $BIN_DIR/$NAME -> $REPO_DIR/sc"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "Note: add $BIN_DIR to PATH, e.g.:  export PATH=\"$BIN_DIR:\$PATH\"" ;;
esac
echo "Try: buct-smartclass doctor"
