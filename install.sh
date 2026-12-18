#!/usr/bin/env bash
set -euo pipefail

REPO="${OMNITRIX_REPO:-TeddyBearies/t3-omnitrix}"
ACTION="${1:-install}"
INSTALL_DIR="${T3CODE_HOME:-$HOME/.t3}/omnitrix-repacker"
CLI_PATH="$INSTALL_DIR/omnitrix-repack.mjs"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js 20+ is required. Install it from https://nodejs.org and re-run." >&2
  exit 1
fi

mkdir -p "$INSTALL_DIR"
echo "-> Fetching latest T3 Omnitrix installer from github.com/$REPO ..."
TEMP_DIR="$(mktemp -d "$INSTALL_DIR/.download.XXXXXXXX")"
trap 'rm -rf "$TEMP_DIR"' EXIT
BASE="https://github.com/$REPO/releases/latest/download"
curl -fsSL "$BASE/omnitrix-repack.mjs" -o "$TEMP_DIR/omnitrix-repack.mjs"
curl -fsSL "$BASE/omnitrix-repack.mjs.sha256" -o "$TEMP_DIR/omnitrix-repack.mjs.sha256"
(cd "$TEMP_DIR" && shasum -a 256 -c omnitrix-repack.mjs.sha256)
mv "$TEMP_DIR/omnitrix-repack.mjs" "$CLI_PATH"

echo "-> Running T3 Omnitrix ($ACTION) ..."
node "$CLI_PATH" "$ACTION" "${@:2}"
