#!/usr/bin/env bash
set -euo pipefail

REPO="${OMNITRIX_REPO:-TeddyBearies/t3-omnitrix}"
ACTION="${1:-install}"
INSTALL_DIR="$HOME/.t3/omnitrix-repacker"
CLI_PATH="$INSTALL_DIR/omnitrix-repack.mjs"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js 20+ is required. Install it from https://nodejs.org and re-run." >&2
  exit 1
fi

mkdir -p "$INSTALL_DIR"
echo "-> Fetching latest T3 Omnitrix installer from github.com/$REPO ..."
curl -fsSL "https://github.com/$REPO/releases/latest/download/omnitrix-repack.mjs" -o "$CLI_PATH"

echo "-> Running T3 Omnitrix ($ACTION) ..."
node "$CLI_PATH" "$ACTION" "${@:2}"
