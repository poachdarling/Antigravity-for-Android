#!/usr/bin/env bash
set -euo pipefail

# Prebuilt Node.js v22 LTS linux-arm64 tarball (Zero Compilation)
NODE_VER="v22.14.0"
ARCH="$(uname -m)"
if [[ "$ARCH" == "aarch64" || "$ARCH" == "arm64" ]]; then
  NARCH="arm64"
elif [[ "$ARCH" == "x86_64" ]]; then
  NARCH="x64"
else
  echo "[error] Unsupported architecture: $ARCH"
  exit 1
fi

URL="https://nodejs.org/dist/${NODE_VER}/node-${NODE_VER}-linux-${NARCH}.tar.xz"
echo "[download] $URL"
mkdir -p /usr/local
curl -fsSL "$URL" | tar -xJ --strip-components=1 -C /usr/local
echo "[ok] Node.js: $(node -v) | npm: $(npm -v)"
