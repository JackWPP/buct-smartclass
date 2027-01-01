#!/usr/bin/env sh
# Install the buct-smartclass Agent Skill into a user skill directory on macOS / Linux.
set -eu

SKILL_NAME="buct-smartclass"
MARKER_NAME=".skill-install.json"
POINTER_NAME="project-root.txt"

usage() {
  cat <<'EOF'
Usage: scripts/install-skill.sh [options]

Options:
  --target <dir>              Destination skill directory (default: ~/.codex/skills/buct-smartclass)
  --client codex|claude|cursor
                              Preset destination for a client skill directory
  --mode copy|symlink         Install mode: copy (default) or symlink
  --force                     Replace an existing unmanaged directory, file, or different symlink
  --dry-run                   Preview changes without modifying files
  -h, --help                  Show this help text
EOF
}

die() {
  printf '%s\n' "Error: $*" >&2
  exit 1
}

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

sha256_file() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v openssl >/dev/null 2>&1; then
    openssl dgst -sha256 "$1" | awk '{print $NF}'
  else
    die "No SHA-256 tool found (need shasum, sha256sum, or openssl)."
  fi
}

sha256_stdin() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum | awk '{print $1}'
  elif command -v openssl >/dev/null 2>&1; then
    openssl dgst -sha256 | awk '{print $NF}'
  else
    die "No SHA-256 tool found (need shasum, sha256sum, or openssl)."
  fi
}

resolve_abs_path() {
  target_path="$1"
  case "$target_path" in
    /) printf '/\n'; return 0 ;;
    *) target_path=$(printf '%s' "$target_path" | sed 's:/*$::') ;;
  esac
  if [ -d "$target_path" ] && [ ! -L "$target_path" ]; then
    (CDPATH= cd -- "$target_path" && pwd -P)
    return 0
  fi
  parent_dir=$(dirname -- "$target_path")
  base_name=$(basename -- "$target_path")
  case "$parent_dir" in
    /*) ;;
    *) parent_dir="$PWD/$parent_dir" ;;
  esac
  if [ -d "$parent_dir" ]; then
    printf '%s/%s\n' "$(CDPATH= cd -- "$parent_dir" && pwd -P | sed 's:/*$::')" "$base_name"
  else
    # Parent does not exist yet; normalize relative prefix without requiring mkdir.
    case "$target_path" in
      /*) printf '%s\n' "$target_path" ;;
      *) printf '%s/%s\n' "$PWD" "$target_path" ;;
    esac
  fi
}

resolve_link_target() {
  link_path="$1"
  hops=0
  cur="$link_path"
  while [ -L "$cur" ] && [ "$hops" -lt 16 ]; do
    raw=$(readlink "$cur") || return 1
    case "$raw" in
      /*) cur="$raw" ;;
      *) cur="$(dirname -- "$cur")/$raw" ;;
    esac
    hops=$((hops + 1))
  done
  resolve_abs_path "$cur"
}

tree_manifest() {
  root_dir="$1"
  exclude_generated="${2:-0}"
  (
    cd -- "$root_dir" || exit 1
    find . -type f | sed 's:^\./::' | LC_ALL=C sort | while IFS= read -r rel; do
      if [ "$exclude_generated" = "1" ]; then
        case "$rel" in
          "$MARKER_NAME"|"$POINTER_NAME") continue ;;
        esac
      fi
      hash=$(sha256_file "$rel")
      printf '%s=%s\n' "$rel" "$hash"
    done
  )
}

count_files() {
  root_dir="$1"
  exclude_generated="${2:-0}"
  (
    cd -- "$root_dir" || exit 1
    find . -type f | sed 's:^\./::' | while IFS= read -r rel; do
      if [ "$exclude_generated" = "1" ]; then
        case "$rel" in
          "$MARKER_NAME"|"$POINTER_NAME") continue ;;
        esac
      fi
      printf 'x\n'
    done | wc -l | tr -d ' '
  )
}

read_marker_field() {
  marker_file="$1"
  field="$2"
  sed -n "s/^[[:space:]]*\"$field\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" "$marker_file" | head -n 1
}

remove_existing_entry() {
  entry="$1"
  if [ -L "$entry" ]; then
    # Remove only the symlink itself, never its target.
    rm -f -- "$entry"
  elif [ -d "$entry" ]; then
    rm -rf -- "$entry"
  else
    rm -f -- "$entry"
  fi
}

TARGET_DIR=""
CLIENT=""
MODE="copy"
FORCE=0
DRY_RUN=0

while [ $# -gt 0 ]; do
  case "$1" in
    --target)
      [ $# -ge 2 ] || die "Missing value for --target"
      TARGET_DIR="$2"
      shift 2
      ;;
    --target=*)
      TARGET_DIR="${1#--target=}"
      shift
      ;;
    --client)
      [ $# -ge 2 ] || die "Missing value for --client"
      CLIENT="$2"
      shift 2
      ;;
    --client=*)
      CLIENT="${1#--client=}"
      shift
      ;;
    --mode)
      [ $# -ge 2 ] || die "Missing value for --mode"
      MODE="$2"
      shift 2
      ;;
    --mode=*)
      MODE="${1#--mode=}"
      shift
      ;;
    --force)
      FORCE=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "Unknown option: $1"
      ;;
  esac
done

case "$MODE" in
  copy|symlink) ;;
  *) die "Invalid --mode: $MODE (expected copy or symlink)" ;;
esac

if [ -n "$CLIENT" ] && [ -n "$TARGET_DIR" ]; then
  die "Use either --client or --target, not both."
fi

if [ -z "$TARGET_DIR" ]; then
  case "${CLIENT:-codex}" in
    codex) TARGET_DIR="$HOME/.codex/skills/$SKILL_NAME" ;;
    claude) TARGET_DIR="$HOME/.claude/skills/$SKILL_NAME" ;;
    cursor) TARGET_DIR="$HOME/.cursor/skills/$SKILL_NAME" ;;
    *) die "Invalid --client: $CLIENT (expected codex, claude, or cursor)" ;;
  esac
fi

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
REPO_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd -P)
SOURCE_DIR="$REPO_ROOT/skills/$SKILL_NAME"

[ -f "$SOURCE_DIR/SKILL.md" ] || die "Skill source not found: $SOURCE_DIR/SKILL.md"

DEST_DIR=$(resolve_abs_path "$TARGET_DIR" | sed 's:/*$::')
SOURCE_CANON=$(printf '%s' "$SOURCE_DIR" | sed 's:/*$::')

if [ "$DEST_DIR" = "$SOURCE_CANON" ]; then
  die "Target directory cannot be the repository skill source directory ($DEST_DIR)."
fi
case "$DEST_DIR" in
  "$SOURCE_CANON"/*)
    die "Target directory cannot be inside the skill source directory ($DEST_DIR)."
    ;;
esac

SOURCE_MANIFEST=$(tree_manifest "$SOURCE_CANON" 0)
SOURCE_FINGERPRINT=$(printf '%s\n' "$SOURCE_MANIFEST" | sha256_stdin)
FILE_COUNT=$(count_files "$SOURCE_CANON" 0)

install_copy() {
  staging="${DEST_DIR}.staging-$$"
  rm -rf -- "$staging"
  parent_dir=$(dirname -- "$DEST_DIR")
  mkdir -p -- "$parent_dir" "$staging"
  (
    cd -- "$SOURCE_CANON" || exit 1
    find . -type d | while IFS= read -r dir; do
      [ "$dir" = "." ] && continue
      mkdir -p -- "$staging/$dir"
    done
    find . -type f | while IFS= read -r rel; do
      cp -p -- "$rel" "$staging/$rel"
    done
  ) || {
    rm -rf -- "$staging"
    die "Failed to copy skill files to staging directory."
  }
  if [ -d "$staging/scripts" ]; then
    for sh_file in "$staging/scripts"/*.sh; do
      [ -f "$sh_file" ] && chmod +x "$sh_file"
    done
  fi
  printf '%s\n' "$REPO_ROOT" > "$staging/$POINTER_NAME"
  installed_at=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
  cat > "$staging/$MARKER_NAME" <<EOF
{
  "skill": "$(json_escape "$SKILL_NAME")",
  "mode": "copy",
  "source": "$(json_escape "$SOURCE_CANON")",
  "projectRoot": "$(json_escape "$REPO_ROOT")",
  "installedAt": "$(json_escape "$installed_at")",
  "fingerprint": "$(json_escape "$SOURCE_FINGERPRINT")",
  "files": $FILE_COUNT,
  "installer": "scripts/install-skill.sh"
}
EOF
  if [ -e "$DEST_DIR" ] || [ -L "$DEST_DIR" ]; then
    remove_existing_entry "$DEST_DIR"
  fi
  mv -- "$staging" "$DEST_DIR"
}

install_symlink() {
  parent_dir=$(dirname -- "$DEST_DIR")
  mkdir -p -- "$parent_dir"
  if [ -e "$DEST_DIR" ] || [ -L "$DEST_DIR" ]; then
    remove_existing_entry "$DEST_DIR"
  fi
  ln -s -- "$SOURCE_CANON" "$DEST_DIR"
}

# Fresh destination
if [ ! -e "$DEST_DIR" ] && [ ! -L "$DEST_DIR" ]; then
  if [ "$DRY_RUN" = "1" ]; then
    printf '%s\n' "[dry-run] Would install ($MODE): $DEST_DIR"
    exit 0
  fi
  if [ "$MODE" = "symlink" ]; then
    install_symlink
    printf '%s\n' "Installed (symlink): $DEST_DIR -> $SOURCE_CANON"
  else
    install_copy
    printf '%s\n' "Installed (copy, $FILE_COUNT files): $DEST_DIR"
    printf '%s\n' "Wrote $POINTER_NAME (-> $REPO_ROOT) and $MARKER_NAME"
  fi
  exit 0
fi

# Existing symlink
if [ -L "$DEST_DIR" ]; then
  link_target=$(resolve_link_target "$DEST_DIR" || printf '')
  if [ "$link_target" = "$SOURCE_CANON" ] && [ "$MODE" = "symlink" ]; then
    printf '%s\n' "Up to date: $DEST_DIR -> $SOURCE_CANON (symlink)"
    exit 0
  fi
  if [ "$link_target" != "$SOURCE_CANON" ] && [ "$FORCE" != "1" ]; then
    die "Refusing to overwrite symlink $DEST_DIR -> ${link_target:-unknown}. Re-run with --force to replace."
  fi
  if [ "$DRY_RUN" = "1" ]; then
    printf '%s\n' "[dry-run] Would replace symlink ($MODE): $DEST_DIR"
    exit 0
  fi
  if [ "$MODE" = "symlink" ]; then
    install_symlink
    printf '%s\n' "Relinked: $DEST_DIR -> $SOURCE_CANON"
  else
    install_copy
    printf '%s\n' "Replaced symlink with copy ($FILE_COUNT files): $DEST_DIR"
    printf '%s\n' "Wrote $POINTER_NAME (-> $REPO_ROOT) and $MARKER_NAME"
  fi
  exit 0
fi

# Existing regular file (not a directory)
if [ ! -d "$DEST_DIR" ]; then
  if [ "$FORCE" != "1" ]; then
    die "Refusing to overwrite existing file $DEST_DIR. Re-run with --force to replace."
  fi
  if [ "$DRY_RUN" = "1" ]; then
    printf '%s\n' "[dry-run] Would replace file ($MODE): $DEST_DIR"
    exit 0
  fi
  if [ "$MODE" = "symlink" ]; then
    install_symlink
    printf '%s\n' "Replaced file with symlink: $DEST_DIR -> $SOURCE_CANON"
  else
    install_copy
    printf '%s\n' "Replaced file with copy ($FILE_COUNT files): $DEST_DIR"
  fi
  exit 0
fi

# Existing directory
HAS_MARKER=0
MARKER_FILE="$DEST_DIR/$MARKER_NAME"
if [ -f "$MARKER_FILE" ]; then
  MARKER_SKILL=$(read_marker_field "$MARKER_FILE" "skill")
  if [ "$MARKER_SKILL" = "$SKILL_NAME" ]; then
    HAS_MARKER=1
  fi
fi

DEST_MANIFEST=$(tree_manifest "$DEST_DIR" 1)
DEST_FINGERPRINT=$(printf '%s\n' "$DEST_MANIFEST" | sha256_stdin)
SAME_CONTENT=0
if [ "$DEST_FINGERPRINT" = "$SOURCE_FINGERPRINT" ]; then
  SAME_CONTENT=1
fi

if [ "$HAS_MARKER" = "0" ] && [ "$SAME_CONTENT" = "1" ] && [ "$MODE" = "copy" ]; then
  printf '%s\n' "Up to date: $DEST_DIR (identical content; unmanaged, left unchanged)"
  exit 0
fi

if [ "$HAS_MARKER" = "0" ] && [ "$FORCE" != "1" ]; then
  die "Refusing to overwrite unmanaged directory $DEST_DIR (missing $MARKER_NAME). Re-run with --force to replace."
fi

if [ "$MODE" = "copy" ] && [ "$HAS_MARKER" = "1" ]; then
  MARKER_FP=$(read_marker_field "$MARKER_FILE" "fingerprint")
  POINTER_VAL=""
  if [ -f "$DEST_DIR/$POINTER_NAME" ]; then
    POINTER_VAL=$(head -n 1 "$DEST_DIR/$POINTER_NAME" | tr -d '\r')
  fi
  if [ "$MARKER_FP" = "$SOURCE_FINGERPRINT" ] && [ "$SAME_CONTENT" = "1" ] && [ "$POINTER_VAL" = "$REPO_ROOT" ]; then
    printf '%s\n' "Up to date: $DEST_DIR (copy, $FILE_COUNT files)"
    exit 0
  fi
fi

if [ "$DRY_RUN" = "1" ]; then
  printf '%s\n' "[dry-run] Would update ($MODE): $DEST_DIR"
  exit 0
fi

if [ "$MODE" = "symlink" ]; then
  install_symlink
  printf '%s\n' "Switched to symlink: $DEST_DIR -> $SOURCE_CANON"
else
  install_copy
  printf '%s\n' "Updated (copy, $FILE_COUNT files): $DEST_DIR"
  printf '%s\n' "Wrote $POINTER_NAME (-> $REPO_ROOT) and $MARKER_NAME"
fi
