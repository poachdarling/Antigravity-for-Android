#!/usr/bin/env bash
set -euo pipefail

# Camofox Browser (jo-inc/camofox-browser) + Prebuilt Camoufox lin.arm64.zip
# Zero Firefox compilation. Run with --fetch-binary to download the ~1.8 GB browser archive.
FETCH_BINARY="${1:-}"
mkdir -p "$HOME/.forgedroid/tools"

apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
  git curl unzip xvfb libgtk-3-0 libasound2t64 libdbus-glib-1-2 libxtst6 libx11-xcb1 2>/dev/null \
  || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git curl unzip xvfb libgtk-3-0 libasound2 libdbus-glib-1-2 libxtst6 libx11-xcb1

if [[ ! -d "$HOME/.forgedroid/tools/camofox-browser" ]]; then
  echo "[clone] Shallow cloning jo-inc/camofox-browser..."
  git clone --depth 1 https://github.com/jo-inc/camofox-browser.git "$HOME/.forgedroid/tools/camofox-browser"
fi

cd "$HOME/.forgedroid/tools/camofox-browser"
npm install --no-audit --no-fund --omit=dev

if [[ "$FETCH_BINARY" == "--fetch-binary" ]]; then
  ARCH="$(uname -m)"
  CARCH="arm64"
  [[ "$ARCH" == "x86_64" ]] && CARCH="x86_64"
  echo "[query] Resolving prebuilt camoufox lin.${CARCH}.zip release..."
  FOX_URL="$(curl -fsSL https://api.github.com/repos/daijro/camoufox/releases/latest \
    | python3 -c "import sys,json; d=json.load(sys.stdin); hits=[a['browser_download_url'] for a in d.get('assets',[]) if 'lin.${CARCH}.zip' in a.get('name','')]; print(hits[0] if hits else '')")"
  if [[ -n "$FOX_URL" ]]; then
    mkdir -p "$HOME/.cache/camoufox"
    echo "[download] $FOX_URL"
    curl -fsSL "$FOX_URL" -o /tmp/camoufox-arm64.zip
    unzip -qo /tmp/camoufox-arm64.zip -d "$HOME/.cache/camoufox"
    rm -f /tmp/camoufox-arm64.zip
    echo "[ok] Camoufox prebuilt ARM64 binary extracted to ~/.cache/camoufox"
  else
    echo "[warn] Could not resolve lin.${CARCH}.zip release automatically."
  fi
else
  echo "[note] Wrapper installed. Pass --fetch-binary on Wi-Fi to download the ~1.8 GB prebuilt lin.arm64.zip browser."
fi
echo "[ok] Start server anytime: cd ~/.forgedroid/tools/camofox-browser && npm start"
