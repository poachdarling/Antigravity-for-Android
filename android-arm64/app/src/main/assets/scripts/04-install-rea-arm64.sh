#!/usr/bin/env bash
set -euo pipefail

# REA — Reverse Engineer Anything (morluto/rea)
# Pure JS/TS runner over prebuilt Node.js linux-arm64 (zero native addon builds).
mkdir -p "$HOME/.forgedroid/tools/rea" "$HOME/.local/bin"
cd "$HOME/.forgedroid/tools/rea"
[[ -f package.json ]] || npm init -y >/dev/null

echo "[install] Installing rea-agents (--ignore-scripts avoids node-gyp compilation)..."
npm install --no-audit --no-fund --ignore-scripts rea-agents
ln -sf "$HOME/.forgedroid/tools/rea/node_modules/.bin/rea-agents" "$HOME/.local/bin/rea-agents"

echo "[ok] REA ready. Run: rea-agents setup"
echo "[tip] Standalone JS/Electron inspection: rea-agents analyze-javascript-application /workspace --json"
