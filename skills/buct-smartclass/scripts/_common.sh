#!/usr/bin/env sh
# Shared helpers for the buct-smartclass Agent Skill POSIX scripts.
# Only locates the project checkout; all CLI logic stays in smartclass.py / ./sc.

_sc_is_repo_root() {
  cand="$1"
  [ -n "$cand" ] && [ -f "$cand/smartclass.py" ] && [ -f "$cand/sc" ]
}

_sc_canon_dir() {
  dir="$1"
  [ -d "$dir" ] || return 1
  (CDPATH= cd -- "$dir" && pwd -P)
}

_sc_follow_symlink_dir() {
  cur="$1"
  hops=0
  while [ -L "$cur" ] && [ "$hops" -lt 16 ]; do
    raw=$(readlink "$cur") || return 1
    case "$raw" in
      /*) cur="$raw" ;;
      *) cur="$(dirname -- "$cur")/$raw" ;;
    esac
    hops=$((hops + 1))
  done
  _sc_canon_dir "$cur"
}

resolve_smartclass_root() {
  script_dir="$1"
  project_root="${2:-}"
  skill_root=$(CDPATH= cd -- "$script_dir/.." && pwd -P)

  if [ -n "$project_root" ]; then
    cand=$(_sc_canon_dir "$project_root" || printf '')
    if _sc_is_repo_root "$cand"; then
      printf '%s\n' "$cand"
      return 0
    fi
  fi

  if [ -n "${BUCT_SMARTCLASS_HOME:-}" ]; then
    cand=$(_sc_canon_dir "$BUCT_SMARTCLASS_HOME" || printf '')
    if _sc_is_repo_root "$cand"; then
      printf '%s\n' "$cand"
      return 0
    fi
  fi

  # Pointer written by scripts/install-skill.sh (or install-skill.ps1) in copy mode.
  pointer="$skill_root/project-root.txt"
  if [ -f "$pointer" ]; then
    line=$(head -n 1 "$pointer" | tr -d '\r' | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')
    if [ -n "$line" ]; then
      cand=$(_sc_canon_dir "$line" || printf '')
      if _sc_is_repo_root "$cand"; then
        printf '%s\n' "$cand"
        return 0
      fi
    fi
  fi

  # In-repo layout: <repo>/skills/buct-smartclass/scripts
  for rel in "$skill_root/../.." "$skill_root/../../.."; do
    cand=$(_sc_canon_dir "$rel" || printf '')
    if _sc_is_repo_root "$cand"; then
      printf '%s\n' "$cand"
      return 0
    fi
  done

  # Symlink install: follow the skill directory symlink back to the checkout.
  raw_skill_root=$(dirname -- "$script_dir")
  if [ -L "$raw_skill_root" ]; then
    real_skill=$(_sc_follow_symlink_dir "$raw_skill_root" || printf '')
    if [ -n "$real_skill" ]; then
      for rel in "$real_skill/../.." "$real_skill/../../.."; do
        cand=$(_sc_canon_dir "$rel" || printf '')
        if _sc_is_repo_root "$cand"; then
          printf '%s\n' "$cand"
          return 0
        fi
      done
    fi
  fi

  # Walk up from the current working directory.
  walk="$PWD"
  while :; do
    if _sc_is_repo_root "$walk"; then
      printf '%s\n' "$walk"
      return 0
    fi
    parent=$(dirname -- "$walk")
    [ "$parent" = "$walk" ] && break
    walk="$parent"
  done

  printf '%s\n' \
    "Cannot locate the buct-smartclass repository root (needs smartclass.py and sc). Set BUCT_SMARTCLASS_HOME, pass --project-root <dir>, or re-run scripts/install-skill.sh." >&2
  return 1
}
