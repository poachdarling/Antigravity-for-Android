#!/usr/bin/env bash
set -euo pipefail

# ForgeDroid Rootless Ubuntu 24.04 ARM64 PRoot Bootstrap (Zero Source Compilation)
ARCH="$(uname -m)"
if [[ "$ARCH" != "aarch64" && "$ARCH" != "arm64" ]]; then
  echo "[warn] Detected host architecture: $ARCH (this script targets ARM64/aarch64 Android devices)."
fi

PREFIX="${PREFIX:-$HOME/.forgedroid}"
ROOTFS_DIR="$PREFIX/rootfs/ubuntu-arm64"
PROOT_BIN="$PREFIX/bin/proot"
TMP_DIR="$PREFIX/tmp"

mkdir -p "$ROOTFS_DIR" "$PREFIX/bin" "$TMP_DIR" "$HOME/workspace"

UBUNTU_VERSION="24.04.2"
UBUNTU_URL="https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/ubuntu-base-${UBUNTU_VERSION}-base-arm64.tar.gz"
PROOT_URL="https://github.com/proot-me/proot/releases/download/v5.4.0/proot-v5.4.0-aarch64-static"

if [[ ! -x "$PROOT_BIN" ]]; then
  echo "[1/3] Downloading prebuilt static proot-aarch64 binary..."
  curl -fsSL "$PROOT_URL" -o "$PROOT_BIN"
  chmod +x "$PROOT_BIN"
  echo "[ok] proot-aarch64 installed at $PROOT_BIN"
else
  echo "[ok] proot-aarch64 already present"
fi

if [[ ! -f "$ROOTFS_DIR/bin/bash" ]]; then
  echo "[2/3] Downloading official Ubuntu Base ${UBUNTU_VERSION} ARM64 tarball (~29 MB)..."
  curl -fsSL "$UBUNTU_URL" -o "$TMP_DIR/ubuntu-arm64.tar.gz"
  echo "[3/3] Extracting Ubuntu ARM64 rootfs..."
  tar -xzf "$TMP_DIR/ubuntu-arm64.tar.gz" -C "$ROOTFS_DIR" --exclude='dev/*' || true
  rm -f "$TMP_DIR/ubuntu-arm64.tar.gz"

  # Configure DNS & minimal base environment inside rootfs
  printf "nameserver 1.1.1.1\nnameserver 8.8.8.8\n" > "$ROOTFS_DIR/etc/resolv.conf"
  mkdir -p "$ROOTFS_DIR/root/.local/bin" "$ROOTFS_DIR/workspace"
  echo "[ok] Ubuntu ARM64 rootfs ready at $ROOTFS_DIR"
else
  echo "[ok] Ubuntu ARM64 rootfs already extracted"
fi

# Generate quick launcher
cat > "$PREFIX/bin/ubuntu-shell" <<EOF
#!/usr/bin/env bash
exec "$PROOT_BIN" \
  --link2symlink \
  -0 \
  -r "$ROOTFS_DIR" \
  -b /dev \
  -b /proc \
  -b /sys \
  -b "$HOME/workspace:/workspace" \
  -w /workspace \
  /usr/bin/env -i \
    HOME=/root \
    TERM=xterm-256color \
    COLORTERM=truecolor \
    LANG=C.UTF-8 \
    PATH=/root/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    /bin/bash --login "$@"
EOF
chmod +x "$PREFIX/bin/ubuntu-shell"
echo "[done] Launch anytime with: $PREFIX/bin/ubuntu-shell"
