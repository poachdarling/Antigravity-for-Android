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
LOADER_BIN="$PREFIX/bin/loader"
TMP_DIR="$PREFIX/tmp"
L2S_DIR="$PREFIX/l2s"

mkdir -p "$ROOTFS_DIR" "$PREFIX/bin" "$TMP_DIR" "$L2S_DIR" "$HOME/workspace"

PROOT_ZIP_URL="https://github.com/ahmed-alnassif/proot/releases/download/v26.10.08-a179d3e/proot-aarch64.zip"
UBUNTU_BASE_DIR="https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release"

if [[ ! -x "$PROOT_BIN" ]]; then
  echo "[1/3] Downloading prebuilt Android PRoot (aarch64)..."
  if ! curl -fsSL "$PROOT_ZIP_URL" -o "$TMP_DIR/proot-aarch64.zip"; then
    LATEST_URL="$(curl -fsSL https://api.github.com/repos/ahmed-alnassif/proot/releases/latest \
      | python3 -c "import sys,json; d=json.load(sys.stdin); print(next(a['browser_download_url'] for a in d['assets'] if a['name']=='proot-aarch64.zip'))")"
    curl -fsSL "$LATEST_URL" -o "$TMP_DIR/proot-aarch64.zip"
  fi
  unzip -qo "$TMP_DIR/proot-aarch64.zip" -d "$PREFIX/bin"
  rm -f "$TMP_DIR/proot-aarch64.zip"
  chmod +x "$PROOT_BIN" "$LOADER_BIN"
  echo "[ok] proot-aarch64 installed at $PROOT_BIN"
else
  echo "[ok] proot-aarch64 already present"
fi

if [[ ! -f "$ROOTFS_DIR/bin/bash" && ! -f "$ROOTFS_DIR/usr/bin/bash" ]]; then
  echo "[2/3] Resolving latest Ubuntu Base 24.04 ARM64 tarball..."
  UBUNTU_FILE="$(curl -fsSL "$UBUNTU_BASE_DIR/SHA256SUMS" 2>/dev/null \
    | grep -oE 'ubuntu-base-24\.04\.[0-9]+-base-arm64\.tar\.gz' \
    | sort -V | tail -n 1 || true)"
  UBUNTU_FILE="${UBUNTU_FILE:-ubuntu-base-24.04.5-base-arm64.tar.gz}"
  echo "[download] $UBUNTU_BASE_DIR/$UBUNTU_FILE"
  curl -fsSL "$UBUNTU_BASE_DIR/$UBUNTU_FILE" -o "$TMP_DIR/ubuntu-arm64.tar.gz"
  echo "[3/3] Extracting Ubuntu ARM64 rootfs..."
  tar -xzf "$TMP_DIR/ubuntu-arm64.tar.gz" -C "$ROOTFS_DIR" --exclude='dev/*' || true
  rm -f "$TMP_DIR/ubuntu-arm64.tar.gz"

  # Configure DNS & minimal base environment inside rootfs
  printf "nameserver 1.1.1.1\nnameserver 8.8.8.8\n" > "$ROOTFS_DIR/etc/resolv.conf"
  printf "127.0.0.1 localhost\n" > "$ROOTFS_DIR/etc/hosts"
  mkdir -p "$ROOTFS_DIR/root/.local/bin" "$ROOTFS_DIR/workspace"
  echo "[ok] Ubuntu ARM64 rootfs ready at $ROOTFS_DIR"
else
  echo "[ok] Ubuntu ARM64 rootfs already extracted"
fi

# Generate quick launcher
cat > "$PREFIX/bin/ubuntu-shell" <<EOF
#!/usr/bin/env bash
export PROOT_TMP_DIR="$TMP_DIR"
export PROOT_LOADER="$LOADER_BIN"
export PROOT_L2S_DIR="$L2S_DIR"
export PROOT_NO_SECCOMP=1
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
    /bin/bash --login "\$@"
EOF
chmod +x "$PREFIX/bin/ubuntu-shell"
echo "[done] Launch anytime with: $PREFIX/bin/ubuntu-shell"
