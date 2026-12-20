#!/usr/bin/env bash
set -euo pipefail

# Portable local build & stage helper for T3 Omnitrix.
# Hydrates `.work/t3code` if needed, builds the patched app, stages a signed
# `T3 Omnitrix.app`, and records its path in `~/.t3/omnitrix-repacker/pending-build`.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OMNITRIX_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO="${OMNITRIX_SOURCE_REPO:-$OMNITRIX_ROOT/.work/t3code}"
WORK_DIR="${T3CODE_HOME:-$HOME/.t3}/omnitrix-repacker"
APP="$HOME/Applications/T3 Omnitrix.app"
REPACK="$OMNITRIX_ROOT/packages/repackager/dist/omnitrix-repack.mjs"
PENDING="$WORK_DIR/pending-build"

ensure_repacker() {
  if [[ ! -f "$REPACK" ]]; then
    (cd "$OMNITRIX_ROOT" && pnpm --filter @t3-omnitrix/config --filter @t3-omnitrix/repackager build)
  fi
}

ensure_hydrated() {
  if [[ ! -d "$REPO/apps/web" || ! -d "$REPO/apps/server" ]]; then
    echo "-> Hydrating $REPO from mod/ layer..."
    node "$OMNITRIX_ROOT/scripts/mod-hydrate.mjs" --out "$REPO" --install
  fi
}

prepare() {
  ensure_repacker
  ensure_hydrated
  mkdir -p "$WORK_DIR"
  local staging
  staging="$(mktemp -d "$WORK_DIR/local-build.XXXXXXXX")"
  STAGED="$staging/T3 Omnitrix.app"
  node "$REPACK" build-repack --repo "$REPO" --out "$STAGED" --icon "$OMNITRIX_ROOT/assets/omnitrix.icns"
  codesign --verify --deep --strict "$STAGED"
  printf '%s\n' "$STAGED" > "$PENDING"
  echo "Verified build: $STAGED"
}

app_running() {
  /bin/ps -axo comm= | awk -v prefix="$APP/Contents/" '
    index($0, prefix) == 1 { found = 1 }
    END { exit !found }
  '
}

prune_old_builds() {
  local prefix count dir
  for prefix in "local-build." "local-backup."; do
    count=0
    while IFS= read -r dir; do
      [[ -z "$dir" ]] && continue
      count=$((count + 1))
      if ((count > 1)); then
        rm -rf "$dir"
      fi
    done < <(ls -1dt "$WORK_DIR/${prefix}"* 2>/dev/null || true)
  done
}

install_staged() {
  local staged="$1"
  local backup_dir
  codesign --verify --deep --strict "$staged"
  mkdir -p "$WORK_DIR"
  backup_dir="$(mktemp -d "$WORK_DIR/local-backup.XXXXXXXX")"

  if app_running; then
    osascript -e 'on run argv
      with timeout of 15 seconds
        tell application (item 1 of argv) to quit
      end timeout
    end run' "$APP"
    for _ in $(seq 1 30); do
      if ! app_running; then break; fi
      sleep 0.5
    done
    if app_running; then
      echo "Omnitrix is still running. Quit the app and rerun --install." >&2
      return 1
    fi
  fi

  mkdir -p "$(dirname "$APP")"
  if [[ -d "$APP" ]]; then
    mv "$APP" "$backup_dir/"
  fi
  if ! mv "$staged" "$APP"; then
    if [[ -d "$backup_dir/$(basename "$APP")" ]]; then
      mv "$backup_dir/$(basename "$APP")" "$APP"
    fi
    return 1
  fi
  if [[ -f "$PENDING" && "$(cat "$PENDING")" == "$staged" ]]; then
    rm -f "$PENDING"
  fi
  rmdir "$(dirname "$staged")" 2>/dev/null || true
  prune_old_builds
  open "$APP"
  echo "Installed build: $(stat -f %Sm "$APP/Contents/Resources/app.asar")"
  echo "Previous app: $backup_dir/$(basename "$APP")"
}

case "${1:-}" in
  --prepare) prepare ;;
  --install) install_staged "${2:?Pass the staged app path from --prepare}" ;;
  "") prepare; install_staged "$STAGED" ;;
  *) echo "Usage: $0 [--prepare | --install <staged-app>]" >&2; exit 1 ;;
esac
