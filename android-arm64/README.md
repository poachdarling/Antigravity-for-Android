# ForgeDroid — Full ARM64 Android AI Agent & Ubuntu Terminal

Native Kotlin + Jetpack Compose Android project strictly targeting **`arm64-v8a` / `aarch64`** devices with **zero on-device source compilation** — every tool uses prebuilt ARM64 binaries inside a rootless Ubuntu 24.04 PRoot container.

## Included Prebuilt ARM64 Scripts (`app/src/main/assets/scripts/`)
- `00-bootstrap-ubuntu-arm64.sh` — Prebuilt `proot-aarch64` + Ubuntu Base 24.04 `arm64` tarball
- `01-install-node-arm64.sh` — Official `node-v22.14.0-linux-arm64.tar.xz`
- `02-install-antigravity-arm64.sh` — Official Antigravity CLI (`agy`) inside Ubuntu ARM64 PRoot
- `03-install-craft-anything-arm64.sh` — GitHub Releases `linux-aarch64` tarball (zero Rust compile)
- `04-install-rea-arm64.sh` — `rea-agents` pure JS/TS (`--ignore-scripts`)
- `05-install-camofox-arm64.sh` — `camofox-browser` wrapper + prebuilt `camoufox lin.arm64.zip` + Xvfb
- `06-link-tools-mcp-arm64.sh` — Links Craft Anything, REA, Camofox, workspace tools & `agy-compat` into `agy` via MCP
- `forgedroid-mcp-server.mjs` — Zero-dependency stdio MCP server exposing all ForgeDroid tools
- `agy-compat.mjs` — OpenAI-compatible CLI wrapper allowing custom Base URL / Key / Model alongside `agy`
- `install-all-arm64.sh` — One-command installer for all core ARM64 tools + MCP linking

## Build the Installable `arm64-v8a` APK
### Option 1: GitHub Actions (No Local Android Studio Required)
1. Push this extracted folder to a GitHub repository.
2. Open the **Actions** tab and run **Build ForgeDroid ARM64 APK**.
3. Download `forgedroid-arm64-v8a-debug` and install `app-debug.apk` on your ARM64 Android phone.

### Option 2: Android Studio
1. Open this directory in Android Studio Ladybug+ (JDK 17).
2. Let Gradle sync.
3. Click **Build → Build Bundle(s) / APK(s) → Build APK(s)**.

## Custom OpenAI-Compatible Endpoint (BYOK)
Open **Settings**, enter your custom `Base URL`, `API Key`, and `Model ID`, and tap **Save** — credentials are stored encrypted via Android Keystore (`EncryptedSharedPreferences`).
