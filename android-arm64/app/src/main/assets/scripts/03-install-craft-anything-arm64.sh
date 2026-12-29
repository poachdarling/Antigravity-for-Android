#!/usr/bin/env bash
set -euo pipefail

# Craft Anything (storytold/craft-anything) — Prebuilt linux-aarch64 binary only
# Zero Rust / cargo compilation on Android.
mkdir -p "$HOME/.local/bin" "$HOME/.forgedroid/tools/craft-anything"
ARCH="$(uname -m)"
if [[ "$ARCH" == "aarch64" || "$ARCH" == "arm64" ]]; then
  MATCH="aarch64|arm64"
else
  MATCH="x86_64|amd64"
fi

echo "[query] Finding latest prebuilt linux ($MATCH) release from storytold/craft-anything..."
ASSET_URL="$(curl -fsSL https://api.github.com/repos/storytold/craft-anything/releases/latest \
  | python3 -c "import sys,json,re; d=json.load(sys.stdin); pat=re.compile(r'linux.*(${MATCH}).*\\.tar\\.gz$', re.I); hits=[a['browser_download_url'] for a in d.get('assets',[]) if pat.search(a.get('name',''))]; print(hits[0] if hits else '')")"

if [[ -z "$ASSET_URL" ]]; then
  echo "[error] No matching prebuilt linux-$MATCH tarball found in latest GitHub release."
  exit 1
fi

echo "[download] $ASSET_URL"
curl -fsSL "$ASSET_URL" -o /tmp/craft-anything.tar.gz
tar -xzf /tmp/craft-anything.tar.gz -C "$HOME/.forgedroid/tools/craft-anything"
rm -f /tmp/craft-anything.tar.gz

BIN="$(find "$HOME/.forgedroid/tools/craft-anything" -type f -name 'craft-anything' | head -n 1)"
if [[ -z "$BIN" ]]; then
  echo "[error] Binary 'craft-anything' not found inside extracted archive."
  exit 1
fi

chmod +x "$BIN"
ln -sf "$BIN" "$HOME/.local/bin/craft-anything"
echo "[ok] Craft Anything prebuilt binary linked at $HOME/.local/bin/craft-anything"
