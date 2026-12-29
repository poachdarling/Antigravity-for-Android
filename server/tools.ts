import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runOneShotCommand } from './ptyBridge.ts';

export type ToolId = 'ubuntu-arm64' | 'node-arm64' | 'antigravity' | 'craft-anything' | 'rea' | 'camofox';

export interface ToolSpec {
  id: ToolId;
  name: string;
  shortDesc: string;
  category: 'runtime' | 'agent' | 'reverse' | 'browser';
  targetArch: string;
  repoUrl: string;
  sizeEstimate: string;
  binaryStrategy: string;
  launchCommand: string;
  optInWarning?: string;
  checkCmd: string;
  installScript: string;
  arm64ScriptName: string;
}

const LOCAL_BIN = path.join(os.homedir(), '.local', 'bin');
const TOOLS_DIR = path.join(os.homedir(), '.forgedroid', 'tools');

export const TOOL_SPECS: ToolSpec[] = [
  {
    id: 'ubuntu-arm64',
    name: 'Ubuntu 24.04 Base',
    shortDesc: 'Rootless Ubuntu ARM64 PRoot user-space with glibc, apt, bash, curl, and git.',
    category: 'runtime',
    targetArch: 'arm64 / aarch64',
    repoUrl: 'https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/',
    sizeEstimate: '~29 MB tarball (~110 MB unpacked)',
    binaryStrategy: 'Prebuilt proot-aarch64 + ubuntu-base-24.04-base-arm64.tar.gz',
    launchCommand: 'cat /etc/os-release && uname -m',
    checkCmd: 'test -f /etc/os-release && cat /etc/os-release | head -n 2',
    arm64ScriptName: '00-bootstrap-ubuntu-arm64.sh',
    installScript: String.raw`
set -e
mkdir -p "$HOME/.forgedroid/tools" "$HOME/.local/bin"
echo "[host] Architecture: $(uname -m) | Kernel: $(uname -r)"
echo "[info] Verifying Linux user-space & core utilities..."
for bin in bash curl git tar unzip python3; do
  if command -v "$bin" >/dev/null 2>&1; then
    echo "  [ok] $bin -> $(command -v "$bin")"
  else
    echo "  [missing] $bin"
  fi
done
echo "[arm64-manifest] Target rootfs URL: https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/ubuntu-base-24.04.2-base-arm64.tar.gz"
echo "[arm64-manifest] Host preview already runs Linux; exported Android APK extracts Ubuntu ARM64 PRoot into context.filesDir/rootfs/ubuntu-arm64."
`,
  },
  {
    id: 'node-arm64',
    name: 'Node.js v22 LTS',
    shortDesc: 'Prebuilt Linux binary runtime powering REA and Camofox browser wrapper.',
    category: 'runtime',
    targetArch: 'arm64 / aarch64',
    repoUrl: 'https://nodejs.org/dist/latest-v22.x/',
    sizeEstimate: '~28 MB archive (~95 MB unpacked)',
    binaryStrategy: 'Official node-v22.x.x-linux-arm64.tar.xz (zero compile)',
    launchCommand: 'node -v && npm -v',
    checkCmd: 'command -v node >/dev/null 2>&1 && node -v',
    arm64ScriptName: '01-install-node-arm64.sh',
    installScript: `
set -e
echo "[host] Checking Node.js binary..."
if command -v node >/dev/null 2>&1; then
  echo "[ok] Node.js already installed: $(node -v) at $(command -v node)"
  echo "[ok] npm version: $(npm -v)"
  echo "[arm64-manifest] Android ARM64 script fetches node-v22.x.x-linux-arm64.tar.xz directly to /usr/local."
  exit 0
fi
ARCH=$(uname -m)
case "$ARCH" in
  aarch64|arm64) NARCH="arm64" ;;
  x86_64|amd64) NARCH="x64" ;;
  *) echo "[error] Unsupported arch: $ARCH"; exit 1 ;;
esac
NODE_VER="v22.14.0"
URL="https://nodejs.org/dist/\${NODE_VER}/node-\${NODE_VER}-linux-\${NARCH}.tar.xz"
echo "[download] $URL"
mkdir -p "$HOME/.local"
curl -fsSL "$URL" | tar -xJ --strip-components=1 -C "$HOME/.local"
echo "[ok] Installed Node.js $("$HOME/.local/bin/node" -v)"
`,
  },
  {
    id: 'antigravity',
    name: 'Antigravity CLI',
    shortDesc: 'Google Antigravity terminal agent TUI launched directly via agy inside bash.',
    category: 'agent',
    targetArch: 'arm64 / aarch64',
    repoUrl: 'https://antigravity.google/cli',
    sizeEstimate: '~35 MB prebuilt binary',
    binaryStrategy: 'Official curl installer auto-selects linux-arm64 inside Ubuntu PRoot',
    launchCommand: 'agy',
    checkCmd: 'command -v agy >/dev/null 2>&1 && agy --version || (test -x "$HOME/.local/bin/agy" && "$HOME/.local/bin/agy" --version)',
    arm64ScriptName: '02-install-antigravity-arm64.sh',
    installScript: String.raw`
set -e
mkdir -p "$HOME/.local/bin"
export PATH="$HOME/.local/bin:$PATH"
echo "[host] Running official Antigravity CLI installer (arch: $(uname -m))..."
echo "[cmd] curl -fsSL https://antigravity.google/cli/install.sh | bash"
curl -fsSL https://antigravity.google/cli/install.sh | bash
if command -v agy >/dev/null 2>&1; then
  echo "[ok] agy installed at $(command -v agy)"
  agy --version || true
else
  echo "[note] Installer finished. Add ~/.local/bin to PATH or verify upstream access."
fi
`,
  },
  {
    id: 'craft-anything',
    name: 'Craft Anything',
    shortDesc: 'Reverse-engineer and rebuild apps, sites, and binaries in Clean-Room or Deep mode.',
    category: 'reverse',
    targetArch: 'arm64 / aarch64',
    repoUrl: 'https://github.com/storytold/craft-anything',
    sizeEstimate: '~22 MB prebuilt tarball',
    binaryStrategy: 'GitHub Releases linux-aarch64 prebuilt archive (no Rust / cargo build)',
    launchCommand: 'craft-anything --help',
    checkCmd: 'command -v craft-anything >/dev/null 2>&1 && echo "found:$(command -v craft-anything)"',
    arm64ScriptName: '03-install-craft-anything-arm64.sh',
    installScript: `
set -e
mkdir -p "$HOME/.local/bin" "$HOME/.forgedroid/tools/craft-anything"
ARCH=$(uname -m)
case "$ARCH" in
  aarch64|arm64) MATCH="aarch64|arm64" ;;
  x86_64|amd64) MATCH="x86_64|amd64" ;;
  *) echo "[error] Unsupported arch: $ARCH"; exit 1 ;;
esac
echo "[query] Fetching latest release metadata from storytold/craft-anything for arch ($MATCH)..."
ASSET_URL=$(curl -fsSL https://api.github.com/repos/storytold/craft-anything/releases/latest \
  | python3 -c "import sys,json,re; d=json.load(sys.stdin); assets=d.get('assets',[]); pat=re.compile(r'linux.*(\${MATCH}).*\\.tar\\.gz$', re.I); hits=[a['browser_download_url'] for a in assets if pat.search(a.get('name',''))]; print(hits[0] if hits else '')" 2>/dev/null || true)

if [ -z "$ASSET_URL" ]; then
  echo "[warn] Could not resolve a matching prebuilt tar.gz from GitHub Releases (network restricted or asset renamed)."
  echo "[info] Installing lightweight local CLI helper stub at ~/.local/bin/craft-anything is skipped to keep binaries authentic."
  echo "[next] Inside Android ARM64 Ubuntu PRoot, run assets/scripts/03-install-craft-anything-arm64.sh directly."
  exit 2
fi
echo "[download] $ASSET_URL"
curl -fsSL "$ASSET_URL" -o /tmp/craft-anything.tar.gz
tar -xzf /tmp/craft-anything.tar.gz -C "$HOME/.forgedroid/tools/craft-anything"
BIN=$(find "$HOME/.forgedroid/tools/craft-anything" -type f -name "craft-anything" | head -n 1)
if [ -n "$BIN" ]; then
  chmod +x "$BIN"
  ln -sf "$BIN" "$HOME/.local/bin/craft-anything"
  echo "[ok] Installed prebuilt binary at $HOME/.local/bin/craft-anything"
fi
rm -f /tmp/craft-anything.tar.gz
`,
  },
  {
    id: 'rea',
    name: 'REA (Reverse Engineer Anything)',
    shortDesc: 'Local MCP server and CLI returning evidence graphs for JS, Electron, web, and APKs.',
    category: 'reverse',
    targetArch: 'arm64 / aarch64 (Pure JS)',
    repoUrl: 'https://github.com/morluto/rea',
    sizeEstimate: '~12 MB npm package (zero compile)',
    binaryStrategy: 'npx rea-agents with --ignore-scripts (pure JS/TS over Node ARM64)',
    launchCommand: 'npx --yes rea-agents --help',
    checkCmd: 'test -d "$HOME/.forgedroid/tools/rea/node_modules/rea-agents" && echo "installed" || (command -v rea-agents >/dev/null 2>&1 && echo "global")',
    arm64ScriptName: '04-install-rea-arm64.sh',
    installScript: String.raw`
set -e
mkdir -p "$HOME/.forgedroid/tools/rea" "$HOME/.local/bin"
cd "$HOME/.forgedroid/tools/rea"
if [ ! -f package.json ]; then
  npm init -y >/dev/null 2>&1
fi
echo "[install] Installing rea-agents (pure JS, --ignore-scripts, zero native compilation)..."
npm install --no-audit --no-fund --ignore-scripts rea-agents
ln -sf "$HOME/.forgedroid/tools/rea/node_modules/.bin/rea-agents" "$HOME/.local/bin/rea-agents" || true
echo "[ok] REA ready. Run: rea-agents setup OR npx rea-agents analyze-javascript-application <path> --json"
`,
  },
  {
    id: 'camofox',
    name: 'Camofox Browser',
    shortDesc: 'Stealth headless Camoufox automation server with compact accessibility snapshots.',
    category: 'browser',
    targetArch: 'arm64 / aarch64',
    repoUrl: 'https://github.com/jo-inc/camofox-browser',
    sizeEstimate: '~1.8 GB unpacked Firefox/Camoufox binary',
    binaryStrategy: 'camofox-browser wrapper + prebuilt camoufox-*-lin.arm64.zip + Xvfb',
    optInWarning: 'Downloads the patched Camoufox/Firefox binary (~1.8 GB unpacked). Best installed on Wi-Fi inside Ubuntu ARM64 PRoot.',
    launchCommand: 'cd ~/.forgedroid/tools/camofox-browser && npm start',
    checkCmd: 'test -d "$HOME/.forgedroid/tools/camofox-browser" && echo "wrapper-installed"',
    arm64ScriptName: '05-install-camofox-arm64.sh',
    installScript: `
set -e
mkdir -p "$HOME/.forgedroid/tools"
if [ ! -d "$HOME/.forgedroid/tools/camofox-browser" ]; then
  echo "[clone] Cloning jo-inc/camofox-browser (shallow)..."
  git clone --depth 1 https://github.com/jo-inc/camofox-browser.git "$HOME/.forgedroid/tools/camofox-browser"
fi
cd "$HOME/.forgedroid/tools/camofox-browser"
echo "[install] Installing Node wrapper dependencies (--ignore-scripts where heavy)..."
npm install --no-audit --no-fund --omit=dev
ARCH=$(uname -m)
case "$ARCH" in
  aarch64|arm64) CARCH="arm64" ;;
  x86_64|amd64) CARCH="x86_64" ;;
  *) echo "[error] Unsupported arch: $ARCH"; exit 1 ;;
esac
echo "[query] Looking up latest prebuilt camoufox lin.\${CARCH}.zip release..."
FOX_URL=$(curl -fsSL https://api.github.com/repos/daijro/camoufox/releases/latest \
  | python3 -c "import sys,json; d=json.load(sys.stdin); hits=[a['browser_download_url'] for a in d.get('assets',[]) if 'lin.\${CARCH}.zip' in a.get('name','')]; print(hits[0] if hits else '')" 2>/dev/null || true)
if [ -n "$FOX_URL" ]; then
  echo "[info] Resolved prebuilt binary: $FOX_URL"
  echo "[note] Skipping automatic 1.8 GB browser download inside preview container; run inside Android Ubuntu PRoot with 'bash 05-install-camofox-arm64.sh --fetch-binary' to unpack."
else
  echo "[note] Prebuilt Camoufox release lookup skipped or offline. Wrapper cloned cleanly."
fi
echo "[ok] Camofox wrapper ready at $HOME/.forgedroid/tools/camofox-browser"
`,
  },
];

export interface ToolRuntimeState extends ToolSpec {
  status: 'installed' | 'not_installed' | 'installing' | 'failed';
  versionOrPath: string;
  hostArch: string;
  lastChecked: string;
  lastError?: string;
}

const installingSet = new Set<ToolId>();
const lastLogs = new Map<ToolId, string[]>();
const lastErrors = new Map<ToolId, string>();

export function getToolLogs(id: ToolId): string[] {
  return lastLogs.get(id) || [];
}

export async function probeAllTools(): Promise<{ hostArch: string; hostOs: string; tools: ToolRuntimeState[] }> {
  const hostArch = `${os.platform()}/${os.arch()}`;
  let hostOs = `${os.type()} ${os.release()}`;
  try {
    const osRel = fs.readFileSync('/etc/os-release', 'utf8');
    const m = osRel.match(/PRETTY_NAME="?([^"\n]+)"?/);
    if (m) hostOs = m[1];
  } catch {
    // Fallback to os.type()
  }

  const tools = await Promise.all(
    TOOL_SPECS.map(async (spec): Promise<ToolRuntimeState> => {
      if (installingSet.has(spec.id)) {
        return {
          ...spec,
          status: 'installing',
          versionOrPath: 'Installing now…',
          hostArch,
          lastChecked: new Date().toISOString(),
        };
      }
      const res = await runOneShotCommand(spec.checkCmd, 5000);
      const output = (res.stdout || '').trim().split('\n')[0] || '';
      const installed = res.exitCode === 0 && output.length > 0;
      const err = lastErrors.get(spec.id);
      return {
        ...spec,
        status: installed ? 'installed' : err ? 'failed' : 'not_installed',
        versionOrPath: installed ? output.slice(0, 80) : 'Not detected in host PATH',
        hostArch,
        lastChecked: new Date().toISOString(),
        lastError: err,
      };
    })
  );

  return { hostArch, hostOs, tools };
}

export function runToolInstallStream(
  id: ToolId,
  onLog: (line: string, stream: 'stdout' | 'stderr' | 'status') => void,
  onDone: (exitCode: number) => void
): () => void {
  const spec = TOOL_SPECS.find((t) => t.id === id);
  if (!spec) {
    onLog(`Unknown tool ID: ${id}`, 'stderr');
    onDone(1);
    return () => {};
  }

  if (installingSet.has(id)) {
    onLog(`${spec.name} is already installing.`, 'status');
    onDone(1);
    return () => {};
  }

  installingSet.add(id);
  lastErrors.delete(id);
  const logs: string[] = [];
  lastLogs.set(id, logs);

  const pushLog = (line: string, stream: 'stdout' | 'stderr' | 'status') => {
    logs.push(line);
    if (logs.length > 400) logs.shift();
    onLog(line, stream);
  };

  pushLog(`Starting setup for ${spec.name} (target: ${spec.targetArch}, host: ${os.platform()}/${os.arch()})`, 'status');

  const proc = spawn('/bin/bash', ['-lc', spec.installScript], {
    env: {
      ...process.env,
      PATH: `${LOCAL_BIN}:${process.env.PATH || '/usr/local/bin:/usr/bin:/bin'}`,
      FORGEDROID_TOOLS_DIR: TOOLS_DIR,
    },
  });

  const handleChunk = (stream: 'stdout' | 'stderr') => (chunk: Buffer) => {
    const lines = chunk.toString('utf8').split(/\r?\n/);
    for (const l of lines) {
      if (l.trim().length > 0) pushLog(l, stream);
    }
  };

  proc.stdout.on('data', handleChunk('stdout'));
  proc.stderr.on('data', handleChunk('stderr'));

  proc.on('close', (code) => {
    installingSet.delete(id);
    const exitCode = code ?? 0;
    if (exitCode === 0) {
      pushLog(`${spec.name} setup completed cleanly.`, 'status');
    } else {
      const msg = `Setup exited with code ${exitCode}.`;
      lastErrors.set(id, msg);
      pushLog(msg, 'stderr');
    }
    onDone(exitCode);
  });

  proc.on('error', (err) => {
    installingSet.delete(id);
    lastErrors.set(id, err.message);
    pushLog(`Process error: ${err.message}`, 'stderr');
    onDone(1);
  });

  return () => {
    if (proc.exitCode === null) {
      proc.kill('SIGTERM');
    }
  };
}
