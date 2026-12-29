#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo "=== ForgeDroid ARM64 Prebuilt Toolchain Installer ==="
bash "$DIR/01-install-node-arm64.sh"
bash "$DIR/02-install-antigravity-arm64.sh"
bash "$DIR/03-install-craft-anything-arm64.sh"
bash "$DIR/04-install-rea-arm64.sh"
bash "$DIR/06-link-tools-mcp-arm64.sh"
echo "=== Core ARM64 tools installed & linked to agy ==="
echo "Optional (1.8 GB browser binary): bash $DIR/05-install-camofox-arm64.sh --fetch-binary"
