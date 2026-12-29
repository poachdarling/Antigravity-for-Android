#!/usr/bin/env bash
set -euo pipefail

# Google Antigravity CLI (agy) inside Ubuntu ARM64 PRoot
# Runs against glibc (ld-linux-aarch64.so.1) to avoid Android Bionic DNS/ELF issues.
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates git unzip tar python3

echo "[install] Running official Antigravity CLI installer..."
curl -fsSL https://antigravity.google/cli/install.sh | bash

export PATH="$HOME/.local/bin:$PATH"
mkdir -p "$HOME/.gemini"
chmod 700 "$HOME/.gemini"
grep -q '.local/bin' "$HOME/.bashrc" 2>/dev/null || echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.bashrc"

if command -v agy >/dev/null 2>&1; then
  echo "[ok] Antigravity CLI ready: $(command -v agy)"
  agy --version || true
  echo "[next] Run 'agy login --no-browser' or tap 'Sign in with Google' in ForgeDroid."
else
  echo "[warn] Install finished; open a new shell to pick up ~/.local/bin in PATH."
fi
