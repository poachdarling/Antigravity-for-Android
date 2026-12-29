import fs from 'node:fs';
import path from 'node:path';
import { getCompatWrapperScriptForExport } from './compatWrapper.ts';
import { getMcpServerScriptForExport } from './mcpBridge.ts';

export interface ExportFile {
  path: string;
  language: string;
  description: string;
  content: string;
}

const SCRIPT_BOOTSTRAP_UBUNTU = `#!/usr/bin/env bash
set -euo pipefail

# ForgeDroid Rootless Ubuntu 24.04 ARM64 PRoot Bootstrap (Zero Source Compilation)
ARCH="$(uname -m)"
if [[ "$ARCH" != "aarch64" && "$ARCH" != "arm64" ]]; then
  echo "[warn] Detected host architecture: $ARCH (this script targets ARM64/aarch64 Android devices)."
fi

PREFIX="\${PREFIX:-$HOME/.forgedroid}"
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
    LATEST_URL="$(curl -fsSL https://api.github.com/repos/ahmed-alnassif/proot/releases/latest \\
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
  UBUNTU_FILE="$(curl -fsSL "$UBUNTU_BASE_DIR/SHA256SUMS" 2>/dev/null \\
    | grep -oE 'ubuntu-base-24\\.04\\.[0-9]+-base-arm64\\.tar\\.gz' \\
    | sort -V | tail -n 1 || true)"
  UBUNTU_FILE="\${UBUNTU_FILE:-ubuntu-base-24.04.5-base-arm64.tar.gz}"
  echo "[download] $UBUNTU_BASE_DIR/$UBUNTU_FILE"
  curl -fsSL "$UBUNTU_BASE_DIR/$UBUNTU_FILE" -o "$TMP_DIR/ubuntu-arm64.tar.gz"
  echo "[3/3] Extracting Ubuntu ARM64 rootfs..."
  tar -xzf "$TMP_DIR/ubuntu-arm64.tar.gz" -C "$ROOTFS_DIR" --exclude='dev/*' || true
  rm -f "$TMP_DIR/ubuntu-arm64.tar.gz"

  # Configure DNS & minimal base environment inside rootfs
  printf "nameserver 1.1.1.1\\nnameserver 8.8.8.8\\n" > "$ROOTFS_DIR/etc/resolv.conf"
  printf "127.0.0.1 localhost\\n" > "$ROOTFS_DIR/etc/hosts"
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
exec "$PROOT_BIN" \\
  --link2symlink \\
  -0 \\
  -r "$ROOTFS_DIR" \\
  -b /dev \\
  -b /proc \\
  -b /sys \\
  -b "$HOME/workspace:/workspace" \\
  -w /workspace \\
  /usr/bin/env -i \\
    HOME=/root \\
    TERM=xterm-256color \\
    COLORTERM=truecolor \\
    LANG=C.UTF-8 \\
    PATH=/root/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \\
    /bin/bash --login "\\$@"
EOF
chmod +x "$PREFIX/bin/ubuntu-shell"
echo "[done] Launch anytime with: $PREFIX/bin/ubuntu-shell"
`;

const SCRIPT_NODE_ARM64 = `#!/usr/bin/env bash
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

URL="https://nodejs.org/dist/\${NODE_VER}/node-\${NODE_VER}-linux-\${NARCH}.tar.xz"
echo "[download] $URL"
mkdir -p /usr/local
curl -fsSL "$URL" | tar -xJ --strip-components=1 -C /usr/local
echo "[ok] Node.js: $(node -v) | npm: $(npm -v)"
`;

const SCRIPT_ANTIGRAVITY_ARM64 = `#!/usr/bin/env bash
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
`;

const SCRIPT_CRAFT_ANYTHING_ARM64 = `#!/usr/bin/env bash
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
ASSET_URL="$(curl -fsSL https://api.github.com/repos/storytold/craft-anything/releases/latest \\
  | python3 -c "import sys,json,re; d=json.load(sys.stdin); pat=re.compile(r'linux.*(\${MATCH}).*\\\\.tar\\\\.gz$', re.I); hits=[a['browser_download_url'] for a in d.get('assets',[]) if pat.search(a.get('name',''))]; print(hits[0] if hits else '')")"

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
`;

const SCRIPT_REA_ARM64 = `#!/usr/bin/env bash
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
`;

const SCRIPT_CAMOFOX_ARM64 = `#!/usr/bin/env bash
set -euo pipefail

# Camofox Browser (jo-inc/camofox-browser) + Prebuilt Camoufox lin.arm64.zip
# Zero Firefox compilation. Run with --fetch-binary to download the ~1.8 GB browser archive.
FETCH_BINARY="\${1:-}"
mkdir -p "$HOME/.forgedroid/tools"

apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \\
  git curl unzip xvfb libgtk-3-0 libasound2t64 libdbus-glib-1-2 libxtst6 libx11-xcb1 2>/dev/null \\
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
  echo "[query] Resolving prebuilt camoufox lin.\${CARCH}.zip release..."
  FOX_URL="$(curl -fsSL https://api.github.com/repos/daijro/camoufox/releases/latest \\
    | python3 -c "import sys,json; d=json.load(sys.stdin); hits=[a['browser_download_url'] for a in d.get('assets',[]) if 'lin.\${CARCH}.zip' in a.get('name','')]; print(hits[0] if hits else '')")"
  if [[ -n "$FOX_URL" ]]; then
    mkdir -p "$HOME/.cache/camoufox"
    echo "[download] $FOX_URL"
    curl -fsSL "$FOX_URL" -o /tmp/camoufox-arm64.zip
    unzip -qo /tmp/camoufox-arm64.zip -d "$HOME/.cache/camoufox"
    rm -f /tmp/camoufox-arm64.zip
    echo "[ok] Camoufox prebuilt ARM64 binary extracted to ~/.cache/camoufox"
  else
    echo "[warn] Could not resolve lin.\${CARCH}.zip release automatically."
  fi
else
  echo "[note] Wrapper installed. Pass --fetch-binary on Wi-Fi to download the ~1.8 GB prebuilt lin.arm64.zip browser."
fi
echo "[ok] Start server anytime: cd ~/.forgedroid/tools/camofox-browser && npm start"
`;

const SCRIPT_LINK_TOOLS_MCP = `#!/usr/bin/env bash
set -euo pipefail

# Links Craft Anything, REA, Camofox, workspace tools & agy-compat into Antigravity (agy) via MCP
# Zero source compilation; runs over prebuilt Node.js v22 LTS linux-arm64.
DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
FORGEDROID_HOME="\${HOME}/.forgedroid"
LOCAL_BIN="\${HOME}/.local/bin"
AGY_DIR="\${HOME}/.gemini/antigravity-cli"
WORKSPACE_DIR="\${FORGEDROID_WORKSPACE:-/workspace}"

mkdir -p "$FORGEDROID_HOME" "$LOCAL_BIN" "$AGY_DIR" "\${HOME}/.gemini" "$WORKSPACE_DIR/.agy"

if [[ -f "$DIR/forgedroid-mcp-server.mjs" ]]; then
  cp "$DIR/forgedroid-mcp-server.mjs" "$FORGEDROID_HOME/forgedroid-mcp-server.mjs"
  chmod +x "$FORGEDROID_HOME/forgedroid-mcp-server.mjs"
fi

if [[ -f "$DIR/agy-compat.mjs" ]]; then
  cp "$DIR/agy-compat.mjs" "$LOCAL_BIN/agy-compat"
  chmod +x "$LOCAL_BIN/agy-compat"
  echo "[ok] agy-compat CLI wrapper installed at $LOCAL_BIN/agy-compat"
fi

NODE_BIN="$(command -v node || echo /usr/local/bin/node)"
CRAFT_BIN="$(command -v craft-anything || true)"
REA_BIN="$(command -v rea-agents || true)"

python3 - "$AGY_DIR/mcp_config.json" "\${HOME}/.gemini/mcp_config.json" "$WORKSPACE_DIR/.agy/mcp.json" "$NODE_BIN" "$FORGEDROID_HOME/forgedroid-mcp-server.mjs" "$WORKSPACE_DIR" "$CRAFT_BIN" "$REA_BIN" <<'PY'
import json, os, sys
paths = sys.argv[1:4]
node_bin, mcp_path, workspace, craft_bin, rea_bin = sys.argv[4:9]

servers = {
    "forgedroid-tools": {
        "command": node_bin,
        "args": [mcp_path],
        "env": {"FORGEDROID_WORKSPACE": workspace},
    }
}
if rea_bin:
    servers["rea"] = {"command": rea_bin, "args": ["mcp"]}
if craft_bin:
    servers["craft-anything"] = {"command": craft_bin, "args": ["mcp"]}

for p in paths:
    data = {}
    if os.path.exists(p):
        try:
            with open(p, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception:
            data = {}
    merged = dict(data.get("mcpServers") or {})
    merged.update(servers)
    data["mcpServers"] = merged
    with open(p, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
        f.write("\\n")
    os.chmod(p, 0o600)
PY

cat > "$WORKSPACE_DIR/GEMINI.md" <<'EOF'
# ForgeDroid Linked Tools (ARM64)
- Craft Anything (\`craft_study\` / \`craft-anything\`)
- REA (\`rea_inspect\` / \`rea-agents\`)
- Camofox (\`camofox_snapshot\` / \`camofox-browser\`)
- Workspace (\`forgedroid_list_files\`, \`forgedroid_read_file\`)
- OpenAI-compatible CLI wrapper: \`agy-compat\`
EOF

cat > "$LOCAL_BIN/agy-linked" <<EOF
#!/usr/bin/env bash
export PATH="\$HOME/.local/bin:\$PATH"
export FORGEDROID_WORKSPACE="$WORKSPACE_DIR"
exec agy --add-dir "$WORKSPACE_DIR" "\$@"
EOF
chmod +x "$LOCAL_BIN/agy-linked"

echo "[ok] MCP configs merged, GEMINI.md written, and agy-linked ready."
`;

const SCRIPT_INSTALL_ALL = `#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
echo "=== ForgeDroid ARM64 Prebuilt Toolchain Installer ==="
bash "$DIR/01-install-node-arm64.sh"
bash "$DIR/02-install-antigravity-arm64.sh"
bash "$DIR/03-install-craft-anything-arm64.sh"
bash "$DIR/04-install-rea-arm64.sh"
bash "$DIR/06-link-tools-mcp-arm64.sh"
echo "=== Core ARM64 tools installed & linked to agy ==="
echo "Optional (1.8 GB browser binary): bash $DIR/05-install-camofox-arm64.sh --fetch-binary"
`;

const SETTINGS_GRADLE = `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "ForgeDroid"
include(":app")
`;

const ROOT_BUILD_GRADLE = `plugins {
    id("com.android.application") version "8.7.3" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.0.21" apply false
}
`;

const GRADLE_PROPERTIES = `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
kotlin.code.style=official
android.nonTransitiveRClass=true
`;

const APP_BUILD_GRADLE = `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.forgedroid.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.forgedroid.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        // Strictly ARM64 devices — lean APK with zero x86/armeabi bloat
        ndk {
            abiFilters += listOf("arm64-v8a")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
    }
    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.navigation:navigation-compose:2.8.5")
    implementation("androidx.security:security-crypto:1.1.0-alpha06")
    implementation("androidx.browser:browser:1.8.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
}
`;

const ANDROID_MANIFEST = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />

    <application
        android:allowBackup="false"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="@style/Theme.ForgeDroid"
        android:usesCleartextTraffic="true">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:windowSoftInputMode="adjustResize"
            android:configChanges="orientation|screenSize|keyboardHidden">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <service
            android:name=".service.UbuntuSessionService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="Persistent rootless Ubuntu ARM64 PRoot terminal and local agent tool runner" />
        </service>
    </application>
</manifest>
`;

const STRINGS_XML = `<resources>
    <string name="app_name">ForgeDroid</string>
</resources>
`;

const THEMES_XML = `<resources>
    <style name="Theme.ForgeDroid" parent="android:Theme.Material.NoActionBar">
        <item name="android:windowBackground">#090B0E</item>
        <item name="android:statusBarColor">#090B0E</item>
        <item name="android:navigationBarColor">#12161D</item>
    </style>
</resources>
`;

const THEME_KT = `package com.forgedroid.app.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val ObsidianBg = Color(0xFF090B0E)
val ObsidianSurface = Color(0xFF12161D)
val ObsidianElevated = Color(0xFF171C25)
val ObsidianBorder = Color(0xFF232A36)
val TextPrimary = Color(0xFFF2F4F8)
val TextSecondary = Color(0xFF98A2B3)
val AccentAmber = Color(0xFFF59E0B)
val AccentCyan = Color(0xFF22D3EE)
val StatusOk = Color(0xFF10B981)
val StatusErr = Color(0xFFEF4444)

private val ForgeColorScheme = darkColorScheme(
    primary = AccentAmber,
    onPrimary = Color(0xFF090B0E),
    secondary = AccentCyan,
    onSecondary = Color(0xFF090B0E),
    background = ObsidianBg,
    onBackground = TextPrimary,
    surface = ObsidianSurface,
    onSurface = TextPrimary,
    surfaceVariant = ObsidianElevated,
    onSurfaceVariant = TextSecondary,
    outline = ObsidianBorder,
    error = StatusErr,
)

@Composable
fun ForgeDroidTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = ForgeColorScheme,
        content = content
    )
}
`;

const KEYSTORE_STORE_KT = `package com.forgedroid.app.data

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

data class ProviderConfig(
    val label: String,
    val baseUrl: String,
    val apiKey: String,
    val model: String,
    val systemPrompt: String
)

/**
 * Hardware-backed Android Keystore storage for user-supplied OpenAI-compatible credentials.
 * Zero hardcoded keys; BYOK only.
 */
class KeystoreStore(context: Context) {
    private val masterKey = MasterKey.Builder(context)
        .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
        .build()

    private val prefs = EncryptedSharedPreferences.create(
        context,
        "forgedroid_byok_vault",
        masterKey,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )

    fun save(config: ProviderConfig) {
        prefs.edit()
            .putString("label", config.label)
            .putString("base_url", config.baseUrl.trimEnd('/'))
            .putString("api_key", config.apiKey)
            .putString("model", config.model)
            .putString("system_prompt", config.systemPrompt)
            .apply()
    }

    fun load(): ProviderConfig = ProviderConfig(
        label = prefs.getString("label", "Custom OpenAI Endpoint") ?: "Custom OpenAI Endpoint",
        baseUrl = prefs.getString("base_url", "https://api.openai.com/v1") ?: "https://api.openai.com/v1",
        apiKey = prefs.getString("api_key", "") ?: "",
        model = prefs.getString("model", "gpt-4o-mini") ?: "gpt-4o-mini",
        systemPrompt = prefs.getString(
            "system_prompt",
            "You are ForgeDroid, an autonomous coding agent running inside an ARM64 Ubuntu PRoot environment on Android with Antigravity CLI, Craft Anything, REA, and Camofox Browser."
        ) ?: ""
    )
}
`;

const ARM64_TOOLCHAIN_KT = `package com.forgedroid.app.data

data class Arm64Tool(
    val id: String,
    val name: String,
    val summary: String,
    val scriptAsset: String,
    val sizeEstimate: String,
    val launchCommand: String,
    val requiresOptIn: Boolean = false
)

object Arm64Toolchain {
    val tools = listOf(
        Arm64Tool(
            id = "ubuntu-arm64",
            name = "Ubuntu 24.04 Base (ARM64)",
            summary = "Prebuilt proot-aarch64 + official Ubuntu Base arm64 tarball.",
            scriptAsset = "scripts/00-bootstrap-ubuntu-arm64.sh",
            sizeEstimate = "~110 MB unpacked",
            launchCommand = "~/.forgedroid/bin/ubuntu-shell"
        ),
        Arm64Tool(
            id = "node-arm64",
            name = "Node.js v22 LTS (ARM64)",
            summary = "Prebuilt linux-arm64 tarball; zero compilation.",
            scriptAsset = "scripts/01-install-node-arm64.sh",
            sizeEstimate = "~95 MB unpacked",
            launchCommand = "node -v && npm -v"
        ),
        Arm64Tool(
            id = "antigravity",
            name = "Antigravity CLI (agy)",
            summary = "Official installer executed inside Ubuntu ARM64 PRoot.",
            scriptAsset = "scripts/02-install-antigravity-arm64.sh",
            sizeEstimate = "~35 MB binary",
            launchCommand = "agy"
        ),
        Arm64Tool(
            id = "craft-anything",
            name = "Craft Anything",
            summary = "Prebuilt linux-aarch64 release tarball (no Rust build).",
            scriptAsset = "scripts/03-install-craft-anything-arm64.sh",
            sizeEstimate = "~22 MB tarball",
            launchCommand = "craft-anything --help"
        ),
        Arm64Tool(
            id = "rea",
            name = "REA (Reverse Engineer Anything)",
            summary = "Pure JS rea-agents via npx (--ignore-scripts).",
            scriptAsset = "scripts/04-install-rea-arm64.sh",
            sizeEstimate = "~12 MB package",
            launchCommand = "rea-agents --help"
        ),
        Arm64Tool(
            id = "camofox",
            name = "Camofox Browser",
            summary = "Node wrapper + prebuilt camoufox lin.arm64.zip + Xvfb.",
            scriptAsset = "scripts/05-install-camofox-arm64.sh",
            sizeEstimate = "~1.8 GB unpacked",
            launchCommand = "cd ~/.forgedroid/tools/camofox-browser && npm start",
            requiresOptIn = true
        )
    )
}
`;

const OPENAI_CLIENT_KT = `package com.forgedroid.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Provider-agnostic OpenAI-compatible HTTP client supporting any custom Base URL,
 * API key, and model ID (OpenAI, OpenRouter, Groq, DeepSeek, Ollama, vLLM, etc.).
 */
class OpenAIClient {
    private val http = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .build()

    private val jsonType = "application/json; charset=utf-8".toMediaType()

    suspend fun chat(
        config: ProviderConfig,
        history: List<Pair<String, String>>
    ): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val messages = JSONArray().apply {
                if (config.systemPrompt.isNotBlank()) {
                    put(JSONObject().put("role", "system").put("content", config.systemPrompt))
                }
                history.forEach { (role, content) ->
                    put(JSONObject().put("role", role).put("content", content))
                }
            }
            val bodyJson = JSONObject()
                .put("model", config.model)
                .put("messages", messages)
                .put("temperature", 0.3)

            val endpoint = "\${config.baseUrl.trimEnd('/')}/chat/completions"
            val reqBuilder = Request.Builder()
                .url(endpoint)
                .post(bodyJson.toString().toRequestBody(jsonType))
            if (config.apiKey.isNotBlank()) {
                reqBuilder.header("Authorization", "Bearer \${config.apiKey}")
            }

            http.newCall(reqBuilder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) error("HTTP \${resp.code}: \$raw")
                val parsed = JSONObject(raw)
                parsed.getJSONArray("choices")
                    .getJSONObject(0)
                    .getJSONObject("message")
                    .getString("content")
            }
        }
    }

    suspend fun testConnection(config: ProviderConfig): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val reqBuilder = Request.Builder()
                .url("\${config.baseUrl.trimEnd('/')}/models")
                .get()
            if (config.apiKey.isNotBlank()) {
                reqBuilder.header("Authorization", "Bearer \${config.apiKey}")
            }
            http.newCall(reqBuilder.build()).execute().use { resp ->
                if (!resp.isSuccessful) error("HTTP \${resp.code}")
                "Connected to \${config.baseUrl}"
            }
        }
    }
}
`;

const UBUNTU_SERVICE_KT = `package com.forgedroid.app.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Binder
import android.os.IBinder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.io.OutputStreamWriter

/**
 * Foreground Service keeping the rootless Ubuntu ARM64 PRoot bash session alive
 * across Android app switches and screen locks.
 */
class UbuntuSessionService : Service() {
    inner class LocalBinder : Binder() {
        fun getService(): UbuntuSessionService = this@UbuntuSessionService
    }

    private val binder = LocalBinder()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var process: Process? = null
    private var stdinWriter: OutputStreamWriter? = null

    private val _terminalOutput = MutableStateFlow("ForgeDroid ARM64 shell ready.\\n")
    val terminalOutput: StateFlow<String> = _terminalOutput

    override fun onBind(intent: Intent?): IBinder = binder

    override fun onCreate() {
        super.onCreate()
        startNotification()
        startShell()
    }

    private fun startNotification() {
        val channelId = "forgedroid_ubuntu_session"
        val mgr = getSystemService(NotificationManager::class.java)
        val ch = NotificationChannel(
            channelId,
            "Ubuntu ARM64 Session",
            NotificationManager.IMPORTANCE_LOW
        )
        mgr.createNotificationChannel(ch)
        val notif = Notification.Builder(this, channelId)
            .setContentTitle("ForgeDroid Ubuntu ARM64")
            .setContentText("Background shell session active")
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setOngoing(true)
            .build()
        startForeground(101, notif)
    }

    private fun startShell() {
        scope.launch {
            val launcher = File(filesDir, ".forgedroid/bin/ubuntu-shell")
            val cmd = if (launcher.canExecute()) listOf(launcher.absolutePath) else listOf("/system/bin/sh")
            val pb = ProcessBuilder(cmd)
                .directory(filesDir)
                .redirectErrorStream(true)
            pb.environment()["HOME"] = filesDir.absolutePath
            pb.environment()["PREFIX"] = File(filesDir, ".forgedroid").absolutePath
            pb.environment()["TERM"] = "xterm-256color"

            val proc = pb.start()
            process = proc
            stdinWriter = OutputStreamWriter(proc.outputStream)

            BufferedReader(InputStreamReader(proc.inputStream)).useLines { lines ->
                lines.forEach { line ->
                    val next = (_terminalOutput.value + line + "\\n").takeLast(24_000)
                    _terminalOutput.value = next
                }
            }
        }
    }

    fun writeCommand(cmd: String) {
        scope.launch {
            runCatching {
                stdinWriter?.apply {
                    write(cmd)
                    flush()
                }
            }
        }
    }

    fun runAssetScript(assetPath: String, args: String = "") {
        scope.launch {
            val scriptName = File(assetPath).name
            val dest = File(filesDir, "scripts/\$scriptName").apply {
                parentFile?.mkdirs()
                writeText(assets.open(assetPath).bufferedReader().readText())
                setExecutable(true)
            }
            writeCommand("bash '\${dest.absolutePath}' \$args\\n")
        }
    }

    override fun onDestroy() {
        process?.destroy()
        super.onDestroy()
    }
}
`;

const MAIN_ACTIVITY_KT = `package com.forgedroid.app

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Bundle
import android.os.IBinder
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.forgedroid.app.data.*
import com.forgedroid.app.service.UbuntuSessionService
import com.forgedroid.app.theme.*
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private var sessionService by mutableStateOf<UbuntuSessionService?>(null)
    private val conn = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
            sessionService = (service as UbuntuSessionService.LocalBinder).getService()
        }
        override fun onServiceDisconnected(name: ComponentName?) {
            sessionService = null
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val svcIntent = Intent(this, UbuntuSessionService::class.java)
        startForegroundService(svcIntent)
        bindService(svcIntent, conn, Context.BIND_AUTO_CREATE)

        val vault = KeystoreStore(applicationContext)
        val client = OpenAIClient()

        setContent {
            ForgeDroidTheme {
                ForgeDroidRoot(vault = vault, client = client, service = sessionService)
            }
        }
    }

    override fun onDestroy() {
        runCatching { unbindService(conn) }
        super.onDestroy()
    }
}

@Composable
private fun ForgeDroidRoot(
    vault: KeystoreStore,
    client: OpenAIClient,
    service: UbuntuSessionService?
) {
    var tab by remember { mutableIntStateOf(0) }
    var config by remember { mutableStateOf(vault.load()) }
    val termOutput by (service?.terminalOutput?.collectAsState() ?: remember { mutableStateOf("Starting shell…") })

    Scaffold(
        containerColor = ObsidianBg,
        bottomBar = {
            NavigationBar(containerColor = ObsidianSurface) {
                listOf("Agent" to Icons.Outlined.SmartToy, "Terminal" to Icons.Outlined.Terminal, "Tools" to Icons.Outlined.Build, "Settings" to Icons.Outlined.Settings)
                    .forEachIndexed { idx, (label, icon) ->
                        NavigationBarItem(
                            selected = tab == idx,
                            onClick = { tab = idx },
                            icon = { Icon(icon, contentDescription = label) },
                            label = { Text(label) }
                        )
                    }
            }
        }
    ) { padding ->
        Box(modifier = Modifier.fillMaxSize().padding(padding).padding(16.dp)) {
            when (tab) {
                0 -> AgentPane(config, client)
                1 -> TerminalPane(termOutput) { cmd -> service?.writeCommand(cmd) }
                2 -> ToolsPane(
                    termOutput = termOutput,
                    onSendCommand = { cmd -> service?.writeCommand(cmd) },
                    onInstall = { script, args -> service?.runAssetScript(script, args); tab = 1 }
                )
                3 -> SettingsPane(config, client) { updated ->
                    config = updated
                    vault.save(updated)
                }
            }
        }
    }
}

@Composable
private fun AgentPane(config: ProviderConfig, client: OpenAIClient) {
    val scope = rememberCoroutineScope()
    var input by remember { mutableStateOf("") }
    var messages by remember { mutableStateOf(listOf("assistant" to "Ready on \${config.model} (\${config.baseUrl}).")) }
    var busy by remember { mutableStateOf(false) }

    Column(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(messages) { (role, text) ->
                Surface(color = if (role == "user") ObsidianElevated else ObsidianSurface) {
                    Text("\${role.uppercase()}\\n\$text", modifier = Modifier.fillMaxWidth().padding(12.dp), color = TextPrimary)
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(value = input, onValueChange = { input = it }, modifier = Modifier.weight(1f), placeholder = { Text("Ask agent…") })
            Button(enabled = !busy && input.isNotBlank(), onClick = {
                val prompt = input
                input = ""
                messages = messages + ("user" to prompt)
                busy = true
                scope.launch {
                    val res = client.chat(config, messages)
                    messages = messages + ("assistant" to res.getOrElse { "Error: \${it.message}" })
                    busy = false
                }
            }) { Text(if (busy) "…" else "Send") }
        }
    }
}

@Composable
private fun TerminalPane(output: String, onSend: (String) -> Unit) {
    var cmd by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.weight(1f).fillMaxWidth().background(ObsidianSurface).padding(10.dp)) {
            item { Text(output, fontFamily = FontFamily.Monospace, color = TextPrimary) }
        }
        Spacer(Modifier.height(6.dp))
        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            val keys = listOf("ESC" to "\\u001b", "TAB" to "\\t", "CTRL+C" to "\\u0003", "/" to "/", "|" to "|", "~" to "~", "agy" to "agy\\n")
            items(keys) { (label, seq) ->
                OutlinedButton(onClick = { onSend(seq) }) { Text(label) }
            }
        }
        Spacer(Modifier.height(6.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(value = cmd, onValueChange = { cmd = it }, modifier = Modifier.weight(1f), placeholder = { Text("Enter Ubuntu command…") })
            Button(onClick = { onSend("\$cmd\\n"); cmd = "" }) { Text("Run") }
        }
    }
}

@Composable
private fun ToolsPane(
    termOutput: String,
    onSendCommand: (String) -> Unit,
    onInstall: (String, String) -> Unit
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val capturedUrl = remember(termOutput) { AntigravityAuthHelper.extractAuthUrl(termOutput) }
    var authCode by remember { mutableStateOf("") }

    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Surface(color = ObsidianSurface, modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Antigravity Google Sign-In", style = MaterialTheme.typography.titleMedium, color = AccentCyan)
                Text(
                    if (capturedUrl != null) "Authorization link detected — tap Open Google Sign-In, then paste your code below."
                    else "Tap Start Google Login to run agy login --no-browser inside Ubuntu ARM64 PRoot.",
                    color = TextSecondary
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (capturedUrl != null) {
                        Button(onClick = {
                            AntigravityAuthHelper.openGoogleSignInTab(context, capturedUrl)
                        }) { Text("Open Google Sign-In") }
                    } else {
                        Button(onClick = {
                            onSendCommand("agy login --no-browser\\n")
                        }) { Text("Start Google Login") }
                    }
                    OutlinedButton(onClick = { onInstall("scripts/02-install-antigravity-arm64.sh", "") }) {
                        Text("Install agy")
                    }
                }
                if (capturedUrl != null) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = authCode,
                            onValueChange = { authCode = it },
                            modifier = Modifier.weight(1f),
                            placeholder = { Text("Paste verification code…") }
                        )
                        Button(
                            enabled = authCode.isNotBlank(),
                            onClick = {
                                onSendCommand("\${authCode.trim()}\\n")
                                authCode = ""
                            }
                        ) { Text("Verify") }
                    }
                }
            }
        }
        LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            items(Arm64Toolchain.tools) { tool ->
                Surface(color = ObsidianSurface, modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(tool.name, style = MaterialTheme.typography.titleMedium, color = TextPrimary)
                        Text("\${tool.summary} · \${tool.sizeEstimate}", color = TextSecondary)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = {
                                val args = if (tool.requiresOptIn) "--fetch-binary" else ""
                                onInstall(tool.scriptAsset, args)
                            }) { Text("Install ARM64") }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingsPane(config: ProviderConfig, client: OpenAIClient, onSave: (ProviderConfig) -> Unit) {
    val scope = rememberCoroutineScope()
    var baseUrl by remember { mutableStateOf(config.baseUrl) }
    var apiKey by remember { mutableStateOf(config.apiKey) }
    var model by remember { mutableStateOf(config.model) }
    var status by remember { mutableStateOf("") }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("OpenAI-Compatible BYOK Endpoint", style = MaterialTheme.typography.titleMedium, color = AccentAmber)
        OutlinedTextField(value = baseUrl, onValueChange = { baseUrl = it }, label = { Text("Base URL") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(value = apiKey, onValueChange = { apiKey = it }, label = { Text("API Key (Android Keystore)") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(value = model, onValueChange = { model = it }, label = { Text("Model ID") }, modifier = Modifier.fillMaxWidth())
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = {
                val updated = config.copy(baseUrl = baseUrl, apiKey = apiKey, model = model)
                onSave(updated)
                status = "Saved encrypted in Android Keystore."
            }) { Text("Save") }
            OutlinedButton(onClick = {
                val test = config.copy(baseUrl = baseUrl, apiKey = apiKey, model = model)
                scope.launch {
                    status = client.testConnection(test).getOrElse { "Failed: \${it.message}" }
                }
            }) { Text("Test") }
        }
        if (status.isNotBlank()) Text(status, color = AccentCyan)
    }
}
`;

const GITHUB_WORKFLOW_APK = `name: Build ForgeDroid ARM64 APK

on:
  workflow_dispatch:
  push:
    branches: [main, master]

jobs:
  build-arm64-apk:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'
      - name: Ensure Android SDK 35 & Build Tools
        run: |
          yes | "\$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses > /dev/null 2>&1 || true
          "\$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "platforms;android-35" "build-tools;35.0.0" > /dev/null
          chmod +x app/src/main/assets/scripts/*.sh || true
      - uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.10.2'
      - name: Build arm64-v8a Debug APK
        run: gradle assembleDebug --no-daemon --stacktrace
      - name: Upload ForgeDroid ARM64 APK
        uses: actions/upload-artifact@v4
        with:
          name: forgedroid-arm64-v8a-debug
          path: app/build/outputs/apk/debug/app-debug.apk
`;

const README_MD = `# ForgeDroid — Full ARM64 Android AI Agent & Ubuntu Terminal

Native Kotlin + Jetpack Compose Android project strictly targeting **\`arm64-v8a\` / \`aarch64\`** devices with **zero on-device source compilation** — every tool uses prebuilt ARM64 binaries inside a rootless Ubuntu 24.04 PRoot container.

## Included Prebuilt ARM64 Scripts (\`app/src/main/assets/scripts/\`)
- \`00-bootstrap-ubuntu-arm64.sh\` — Prebuilt \`proot-aarch64\` + Ubuntu Base 24.04 \`arm64\` tarball
- \`01-install-node-arm64.sh\` — Official \`node-v22.14.0-linux-arm64.tar.xz\`
- \`02-install-antigravity-arm64.sh\` — Official Antigravity CLI (\`agy\`) inside Ubuntu ARM64 PRoot
- \`03-install-craft-anything-arm64.sh\` — GitHub Releases \`linux-aarch64\` tarball (zero Rust compile)
- \`04-install-rea-arm64.sh\` — \`rea-agents\` pure JS/TS (\`--ignore-scripts\`)
- \`05-install-camofox-arm64.sh\` — \`camofox-browser\` wrapper + prebuilt \`camoufox lin.arm64.zip\` + Xvfb
- \`06-link-tools-mcp-arm64.sh\` — Links Craft Anything, REA, Camofox, workspace tools & \`agy-compat\` into \`agy\` via MCP
- \`forgedroid-mcp-server.mjs\` — Zero-dependency stdio MCP server exposing all ForgeDroid tools
- \`agy-compat.mjs\` — OpenAI-compatible CLI wrapper allowing custom Base URL / Key / Model alongside \`agy\`
- \`install-all-arm64.sh\` — One-command installer for all core ARM64 tools + MCP linking

## Build the Installable \`arm64-v8a\` APK
### Option 1: GitHub Actions (No Local Android Studio Required)
1. Push this extracted folder to a GitHub repository.
2. Open the **Actions** tab and run **Build ForgeDroid ARM64 APK**.
3. Download \`forgedroid-arm64-v8a-debug\` and install \`app-debug.apk\` on your ARM64 Android phone.

### Option 2: Android Studio
1. Open this directory in Android Studio Ladybug+ (JDK 17).
2. Let Gradle sync.
3. Click **Build → Build Bundle(s) / APK(s) → Build APK(s)**.

## Custom OpenAI-Compatible Endpoint (BYOK)
Open **Settings**, enter your custom \`Base URL\`, \`API Key\`, and \`Model ID\`, and tap **Save** — credentials are stored encrypted via Android Keystore (\`EncryptedSharedPreferences\`).
`;

const ANTIGRAVITY_AUTH_KT = `package com.forgedroid.app.data

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent

/**
 * Opens Google OAuth authorization URLs captured from \`agy login --no-browser\`
 * inside an in-app Chrome Custom Tab so users stay inside ForgeDroid on Android.
 */
object AntigravityAuthHelper {
    private val googleUrlRegex = Regex("""https://accounts\\.google\\.com/[^\\s"'<>]+""", RegexOption.IGNORE_CASE)

    fun extractAuthUrl(terminalChunk: String): String? =
        googleUrlRegex.find(terminalChunk)?.value?.trimEnd('.', ',', ';', ')')

    fun openGoogleSignInTab(context: Context, authUrl: String) {
        val uri = Uri.parse(authUrl)
        if (uri.scheme != "https") return
        runCatching {
            val customTabs = CustomTabsIntent.Builder()
                .setShowTitle(true)
                .build()
            customTabs.launchUrl(context, uri)
        }.onFailure {
            val fallback = Intent(Intent.ACTION_VIEW, uri).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(fallback)
        }
    }
}
`;

export function getAndroidProjectFiles(): ExportFile[] {
  const base: ExportFile[] = [
    { path: 'settings.gradle.kts', language: 'kotlin', description: 'Gradle project definition & repositories', content: SETTINGS_GRADLE },
    { path: 'build.gradle.kts', language: 'kotlin', description: 'Top-level Android & Kotlin Compose plugins', content: ROOT_BUILD_GRADLE },
    { path: 'gradle.properties', language: 'properties', description: 'Gradle memory & AndroidX flags', content: GRADLE_PROPERTIES },
    { path: 'app/build.gradle.kts', language: 'kotlin', description: 'arm64-v8a ABI lock, targetSdk 28 for PRoot exec, Compose BOM & OkHttp', content: APP_BUILD_GRADLE },
    { path: 'app/src/main/AndroidManifest.xml', language: 'xml', description: 'Launcher icons, permissions & Foreground Service declaration', content: ANDROID_MANIFEST },
    { path: 'app/src/main/res/values/strings.xml', language: 'xml', description: 'App title resource', content: STRINGS_XML },
    { path: 'app/src/main/res/values/themes.xml', language: 'xml', description: 'Obsidian edge-to-edge Android window theme', content: THEMES_XML },
    { path: 'app/src/main/res/values/ic_launcher_background.xml', language: 'xml', description: 'Obsidian adaptive icon background color', content: '' },
    { path: 'app/src/main/res/drawable/ic_launcher_foreground.xml', language: 'xml', description: 'ForgeDroid cyan/amber vector adaptive icon foreground', content: '' },
    { path: 'app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml', language: 'xml', description: 'Adaptive launcher icon definition', content: '' },
    { path: 'app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml', language: 'xml', description: 'Round adaptive launcher icon definition', content: '' },
    { path: 'app/src/main/java/com/forgedroid/app/theme/Theme.kt', language: 'kotlin', description: 'Material 3 Obsidian / Amber / Cyan color scheme', content: THEME_KT },
    { path: 'app/src/main/java/com/forgedroid/app/data/KeystoreStore.kt', language: 'kotlin', description: 'Hardware-backed EncryptedSharedPreferences BYOK vault', content: KEYSTORE_STORE_KT },
    { path: 'app/src/main/java/com/forgedroid/app/data/Arm64Toolchain.kt', language: 'kotlin', description: 'Prebuilt ARM64 toolchain catalog & launch metadata', content: ARM64_TOOLCHAIN_KT },
    { path: 'app/src/main/java/com/forgedroid/app/data/AntigravityAuthHelper.kt', language: 'kotlin', description: 'In-app Chrome Custom Tabs Google Sign-In helper for agy', content: ANTIGRAVITY_AUTH_KT },
    { path: 'app/src/main/java/com/forgedroid/app/data/OpenAIClient.kt', language: 'kotlin', description: 'Provider-agnostic OpenAI-compatible HTTP client', content: OPENAI_CLIENT_KT },
    { path: 'app/src/main/java/com/forgedroid/app/service/UbuntuSessionService.kt', language: 'kotlin', description: 'Native Kotlin Ubuntu 24.04 ARM64 downloader, tar extractor & PRoot service', content: UBUNTU_SERVICE_KT },
    { path: 'app/src/main/java/com/forgedroid/app/MainActivity.kt', language: 'kotlin', description: 'Clean 3-tab Jetpack Compose Terminal, Tools & Settings cockpit', content: MAIN_ACTIVITY_KT },
    { path: 'app/src/main/assets/scripts/00-bootstrap-ubuntu-arm64.sh', language: 'bash', description: 'Prebuilt proot-aarch64 + Ubuntu 24.04 Base ARM64 bootstrap', content: SCRIPT_BOOTSTRAP_UBUNTU },
    { path: 'app/src/main/assets/scripts/01-install-node-arm64.sh', language: 'bash', description: 'Prebuilt Node.js v22 LTS linux-arm64 tarball installer', content: SCRIPT_NODE_ARM64 },
    { path: 'app/src/main/assets/scripts/02-install-antigravity-arm64.sh', language: 'bash', description: 'Antigravity CLI (agy) installer inside Ubuntu ARM64 PRoot', content: SCRIPT_ANTIGRAVITY_ARM64 },
    { path: 'app/src/main/assets/scripts/03-install-craft-anything-arm64.sh', language: 'bash', description: 'Craft Anything prebuilt linux-aarch64 release tarball installer', content: SCRIPT_CRAFT_ANYTHING_ARM64 },
    { path: 'app/src/main/assets/scripts/04-install-rea-arm64.sh', language: 'bash', description: 'REA pure JS/TS installer (--ignore-scripts)', content: SCRIPT_REA_ARM64 },
    { path: 'app/src/main/assets/scripts/05-install-camofox-arm64.sh', language: 'bash', description: 'Camofox wrapper + prebuilt camoufox lin.arm64.zip + Xvfb', content: SCRIPT_CAMOFOX_ARM64 },
    { path: 'app/src/main/assets/scripts/06-link-tools-mcp-arm64.sh', language: 'bash', description: 'Links Craft Anything, REA, Camofox & agy-compat into agy via MCP', content: SCRIPT_LINK_TOOLS_MCP },
    { path: 'app/src/main/assets/scripts/forgedroid-mcp-server.mjs', language: 'javascript', description: 'Zero-dependency stdio MCP server exposing all ForgeDroid tools to agy', content: getMcpServerScriptForExport() },
    { path: 'app/src/main/assets/scripts/agy-compat.mjs', language: 'javascript', description: 'Standalone OpenAI-compatible CLI agent wrapper (zero deps, ARM64/x64)', content: getCompatWrapperScriptForExport() },
    { path: 'app/src/main/assets/scripts/install-all-arm64.sh', language: 'bash', description: 'One-command installer for all core ARM64 tools', content: SCRIPT_INSTALL_ALL },
    { path: '.github/workflows/build-apk.yml', language: 'yaml', description: 'One-click GitHub Actions workflow to compile arm64-v8a APK', content: GITHUB_WORKFLOW_APK },
    { path: 'README.md', language: 'markdown', description: 'APK build instructions & ARM64 PRoot overview', content: README_MD },
  ];

  const liveRoot = path.resolve(process.cwd(), 'android-arm64');
  return base
    .map((entry) => {
      const livePath = path.join(liveRoot, entry.path);
      if (fs.existsSync(livePath) && fs.statSync(livePath).isFile()) {
        return { ...entry, content: fs.readFileSync(livePath, 'utf8') };
      }
      return entry;
    })
    .filter((entry) => entry.content.length > 0);
}
