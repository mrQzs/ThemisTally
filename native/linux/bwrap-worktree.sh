#!/bin/sh
# ThemisTally Broker v2 Linux bubblewrap (bwrap) wrapper for isolated worktree bash_exec.
# Usage:
#   bwrap-worktree.sh --src <dir> --build <dir> --tmp <dir> --cwd <dir> [--cache <dir>] -- <exe> [args...]
set -eu

SRC_DIR=""
BUILD_DIR=""
TMP_DIR=""
CWD_DIR=""
CACHE_DIR=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --src)
      SRC_DIR="$2"
      shift 2
      ;;
    --build)
      BUILD_DIR="$2"
      shift 2
      ;;
    --tmp)
      TMP_DIR="$2"
      shift 2
      ;;
    --cwd)
      CWD_DIR="$2"
      shift 2
      ;;
    --cache)
      CACHE_DIR="$2"
      shift 2
      ;;
    --)
      shift
      break
      ;;
    *)
      echo "bwrap-worktree.sh: unknown option: $1" >&2
      exit 2
      ;;
  esac
done

if [ -z "$SRC_DIR" ] || [ -z "$BUILD_DIR" ] || [ -z "$TMP_DIR" ] || [ -z "$CWD_DIR" ] || [ "$#" -lt 1 ]; then
  echo "bwrap-worktree.sh: missing required --src, --build, --tmp, --cwd, or command" >&2
  exit 2
fi

if ! command -v bwrap >/dev/null 2>&1; then
  echo "bwrap-worktree.sh: bwrap binary not found on PATH" >&2
  exit 127
fi

CMD_ARGC="$#"
TARGET_EXE="$1"
RESOLVED_EXE="$TARGET_EXE"
case "$RESOLVED_EXE" in
  /*) ;;
  *)
    RESOLVED_EXE="$(command -v "$TARGET_EXE" 2>/dev/null || printf '%s' "$TARGET_EXE")"
    ;;
esac

# Append bwrap flags after target command arguments, then rotate target arguments after --
set -- "$@" \
  --unshare-all \
  --die-with-parent \
  --new-session \
  --proc /proc \
  --dev /dev \
  --tmpfs /tmp

for sysdir in /usr /bin /lib /lib64 /etc/alternatives /etc/ssl /etc/ca-certificates; do
  if [ -e "$sysdir" ]; then
    set -- "$@" --ro-bind "$sysdir" "$sysdir"
  fi
done

for sysfile in /etc/ld.so.cache /etc/ld.so.conf; do
  if [ -e "$sysfile" ]; then
    set -- "$@" --ro-bind "$sysfile" "$sysfile"
  fi
done

if [ -d /etc/ld.so.conf.d ]; then
  set -- "$@" --ro-bind /etc/ld.so.conf.d /etc/ld.so.conf.d
fi

# Bind executable parent directory read-only when outside /usr and /bin (e.g., ~/.bun/bin, nvm)
case "$RESOLVED_EXE" in
  /*)
    EXE_DIR="$(dirname "$RESOLVED_EXE")"
    case "$EXE_DIR" in
      /usr|/usr/*|/bin|/bin/*) ;;
      *)
        if [ -d "$EXE_DIR" ]; then
          set -- "$@" --ro-bind "$EXE_DIR" "$EXE_DIR"
        fi
        ;;
    esac
    ;;
esac

# Source tree is strictly read-only; mask .agent inside src if present
set -- "$@" --ro-bind "$SRC_DIR" "$SRC_DIR"
if [ -d "$SRC_DIR/.agent" ]; then
  set -- "$@" --tmpfs "$SRC_DIR/.agent"
fi

# Writable build, tmp, and optional cache directories
set -- "$@" --bind "$BUILD_DIR" "$BUILD_DIR" --bind "$TMP_DIR" "$TMP_DIR"
if [ -n "$CACHE_DIR" ] && [ -d "$CACHE_DIR" ]; then
  set -- "$@" --bind "$CACHE_DIR" "$CACHE_DIR"
fi

set -- "$@" --chdir "$CWD_DIR" --

# Rotate the original target command arguments from the front to the end (after --)
i=0
while [ "$i" -lt "$CMD_ARGC" ]; do
  arg="$1"
  shift
  set -- "$@" "$arg"
  i=$((i + 1))
done

exec bwrap "$@"
