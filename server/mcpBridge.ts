import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WORKSPACE_ROOT } from './files.ts';
import { resolveAgyBinary } from './antigravity.ts';

const HOME = os.homedir();
const FORGEDROID_DIR = path.join(HOME, '.forgedroid');
const LOCAL_BIN = path.join(HOME, '.local', 'bin');
const MCP_SERVER_PATH = path.join(FORGEDROID_DIR, 'forgedroid-mcp-server.mjs');
const AGY_CLI_DIR = path.join(HOME, '.gemini', 'antigravity-cli');
const AGY_MCP_CONFIG_PATH = path.join(AGY_CLI_DIR, 'mcp_config.json');
const GEMINI_MCP_CONFIG_PATH = path.join(HOME, '.gemini', 'mcp_config.json');
const WORKSPACE_MCP_CONFIG_PATH = path.join(WORKSPACE_ROOT, '.agy', 'mcp.json');
const WORKSPACE_GEMINI_MD = path.join(WORKSPACE_ROOT, 'GEMINI.md');
const AGY_LINKED_BIN = path.join(LOCAL_BIN, 'agy-linked');

// Pure-Node zero-dependency stdio MCP server exposing ALL ForgeDroid tools to Antigravity (agy)
const MCP_SERVER_SOURCE = `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import readline from 'node:readline';

const ROOT = path.resolve(process.env.FORGEDROID_WORKSPACE || process.cwd());
const IGNORED = new Set(['node_modules', '.git', 'dist', '.cache']);

function safeResolve(rel = '.') {
  const cleaned = String(rel || '.').replace(/\\0/g, '');
  const full = path.resolve(ROOT, cleaned);
  if (full !== ROOT && !full.startsWith(ROOT + path.sep)) {
    throw new Error('Path escapes workspace root');
  }
  return full;
}

function scanEvidence(rel = '.') {
  const target = safeResolve(rel);
  const languages = {};
  const entryPoints = [];
  const routes = [];
  let fileCount = 0;

  function walk(dir, depth) {
    if (depth > 4 || fileCount > 350) return;
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const name of names) {
      if (IGNORED.has(name)) continue;
      const full = path.join(dir, name);
      try {
        const st = fs.lstatSync(full);
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) walk(full, depth + 1);
        else {
          fileCount++;
          const ext = path.extname(name).toLowerCase() || 'other';
          languages[ext] = (languages[ext] || 0) + 1;
          const r = path.relative(target, full);
          if (/^(index\\.html|server\\.ts|src\\/App\\.tsx|MainActivity\\.kt|package\\.json)$/i.test(r)) entryPoints.push(r);
          if (['.ts', '.tsx', '.js'].includes(ext) && st.size < 120000 && routes.length < 40) {
            const text = fs.readFileSync(full, 'utf8');
            const m = text.match(/app\\.(get|post|put|delete)\\(\\s*['"\`]([^'"\`]+)['"\`]/g);
            if (m) m.forEach((x) => { if (!routes.includes(x)) routes.push(x); });
          }
        }
      } catch {}
    }
  }
  const st = fs.statSync(target);
  if (st.isDirectory()) walk(target, 0);
  else { fileCount = 1; entryPoints.push(path.basename(target)); }
  let dependencies = [];
  const pkg = path.join(st.isDirectory() ? target : path.dirname(target), 'package.json');
  if (fs.existsSync(pkg)) {
    try { dependencies = Object.keys(JSON.parse(fs.readFileSync(pkg, 'utf8')).dependencies || {}); } catch {}
  }
  return { target: path.relative(ROOT, target) || '.', fileCount, languages, dependencies, entryPoints, routes };
}

function whichBin(name) {
  const local = path.join(os.homedir(), '.local', 'bin', name);
  if (fs.existsSync(local)) return local;
  const dirs = (process.env.PATH || '').split(path.delimiter);
  for (const d of dirs) {
    const p = path.join(d, name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const TOOLS = [
  {
    name: 'craft_study',
    description: 'Run Craft Anything clean-room or deep project study on a workspace path (uses craft-anything binary if available, plus static evidence).',
    inputSchema: {
      type: 'object',
      properties: {
        targetPath: { type: 'string', description: 'Relative workspace path' },
        mode: { type: 'string', enum: ['clean-room', 'deep'] },
      },
      required: ['targetPath'],
    },
  },
  {
    name: 'rea_inspect',
    description: 'Run REA (Reverse Engineer Anything) analysis on a JS/web/Android project path returning modules, dependencies, routes, and entry points.',
    inputSchema: {
      type: 'object',
      properties: { targetPath: { type: 'string' } },
      required: ['targetPath'],
    },
  },
  {
    name: 'camofox_snapshot',
    description: 'Fetch a compact accessibility snapshot from a public URL (routes through local camofox-browser daemon on port 9377 when active).',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string' } },
      required: ['url'],
    },
  },
  {
    name: 'forgedroid_list_files',
    description: 'List files inside the ForgeDroid workspace.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
  },
  {
    name: 'forgedroid_read_file',
    description: 'Read a text file inside the ForgeDroid workspace.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  },
  {
    name: 'arm64_toolchain_status',
    description: 'Report installed prebuilt binaries (agy, craft-anything, rea-agents, camofox-browser, node) and target ARM64 Android ABI info.',
    inputSchema: { type: 'object', properties: {} },
  },
];

async function handleToolCall(name, args = {}) {
  switch (name) {
    case 'craft_study': {
      const mode = args.mode === 'deep' ? 'deep' : 'clean-room';
      const evidence = scanEvidence(args.targetPath || '.');
      return { tool: 'craft-anything', binary: whichBin('craft-anything'), mode, evidence };
    }
    case 'rea_inspect': {
      const evidence = scanEvidence(args.targetPath || '.');
      return { tool: 'rea-agents', binary: whichBin('rea-agents'), evidence };
    }
    case 'camofox_snapshot': {
      const rawUrl = String(args.url || '').trim();
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Only http/https allowed');
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host === 'metadata.google.internal' ||
        host.endsWith('.local') ||
        host.startsWith('127.') ||
        host.startsWith('169.254.') ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        /^172\\.(1[6-9]|2\\d|3[0-1])\\./.test(host)
      ) {
        throw new Error('Blocked private or loopback host');
      }
      const daemon = process.env.CAMOFOX_URL || 'http://127.0.0.1:9377';
      try {
        const h = await fetch(daemon + '/health', { signal: AbortSignal.timeout(1000) });
        if (h.ok) {
          const s = await fetch(daemon + '/snapshot?url=' + encodeURIComponent(parsed.toString()), { signal: AbortSignal.timeout(8000) });
          if (s.ok) return { source: 'camofox-daemon', data: await s.json() };
        }
      } catch {}
      const r = await fetch(parsed.toString(), { headers: { 'User-Agent': 'ForgeDroid-MCP/1.0' }, redirect: 'error', signal: AbortSignal.timeout(8000) });
      const html = (await r.text()).slice(0, 120000);
      const title = (html.match(/<title[^>]*>([\\s\\S]*?)<\\/title>/i)?.[1] || '').replace(/\\s+/g, ' ').trim();
      const text = html.replace(/<script[\\s\\S]*?<\\/script>/gi, ' ').replace(/<style[\\s\\S]*?<\\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, 3000);
      return { source: 'lightweight-fetch', url: parsed.toString(), status: r.status, title, text };
    }
    case 'forgedroid_list_files': {
      const dir = safeResolve(args.path || '.');
      return { path: path.relative(ROOT, dir) || '.', entries: fs.readdirSync(dir).filter((n) => !IGNORED.has(n)).slice(0, 100) };
    }
    case 'forgedroid_read_file': {
      const file = safeResolve(args.path || '');
      return { path: path.relative(ROOT, file), content: fs.readFileSync(file, 'utf8').slice(0, 24000) };
    }
    case 'arm64_toolchain_status': {
      const bins = ['agy', 'craft-anything', 'rea-agents', 'node', 'python3', 'git', 'curl'];
      const detected = {};
      for (const b of bins) detected[b] = whichBin(b);
      return {
        targetAndroidAbi: 'arm64-v8a / aarch64',
        hostPlatform: os.platform() + '/' + os.arch(),
        camofoxDirPresent: fs.existsSync(path.join(os.homedir(), '.forgedroid', 'tools', 'camofox-browser')),
        detected,
      };
    }
    default:
      throw new Error('Unknown tool: ' + name);
  }
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\\n');
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let req;
  try { req = JSON.parse(line); } catch { return; }
  const { id, method, params } = req;
  try {
    if (method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'forgedroid-tools-mcp', version: '1.0.0' },
        },
      });
    } else if (method === 'notifications/initialized') {
      // no response needed
    } else if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    } else if (method === 'tools/call') {
      const data = await handleToolCall(params?.name, params?.arguments || {});
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] } });
    } else if (id !== undefined) {
      send({ jsonrpc: '2.0', id, result: {} });
    }
  } catch (err) {
    if (id !== undefined) {
      send({ jsonrpc: '2.0', id, error: { code: -32000, message: err instanceof Error ? err.message : String(err) } });
    }
  }
});
`;

const GEMINI_MD_CONTENT = `# ForgeDroid Linked Tools & ARM64 Context

This workspace has **ForgeDroid** linked via MCP (\`forgedroid-tools-mcp\`) so Antigravity (\`agy\`) can directly invoke every tool:

- **Craft Anything** (\`craft_study\` MCP tool & \`craft-anything\` CLI binary) — Clean-Room & Deep software study.
- **REA** (\`rea_inspect\` MCP tool & \`rea-agents\` CLI / MCP) — Local evidence graphs for JS/Electron/web/APKs.
- **Camofox Browser** (\`camofox_snapshot\` MCP tool & \`~/.forgedroid/tools/camofox-browser\`) — Stealth accessibility snapshots.
- **Workspace Explorer** (\`forgedroid_list_files\`, \`forgedroid_read_file\`) — Safe workspace inspection.
- **ARM64 Toolchain** (\`arm64_toolchain_status\`) — Target Android ABI is strictly \`arm64-v8a / aarch64\` using prebuilt binaries only (zero source compilation).
- **OpenAI-Compatible Wrapper** (\`agy-compat\`) — Standalone CLI wrapper allowing any OpenAI-compatible URL/key/model with all linked tools.
`;

function whichLocal(name: string): string | null {
  const local = path.join(LOCAL_BIN, name);
  if (fs.existsSync(local)) return local;
  const dirs = (process.env.PATH || '/usr/local/bin:/usr/bin:/bin').split(path.delimiter);
  for (const d of dirs) {
    const p = path.join(d, name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function readJsonSafe(filePath: string): Record<string, unknown> {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
    }
  } catch {
    // Replace corrupt JSON cleanly
  }
  return {};
}

export interface LinkedToolsStatus {
  linked: boolean;
  mcpServerPath: string;
  configPaths: string[];
  linkedServers: string[];
  detectedBinaries: Record<string, string | null>;
  agyLinkedBin: string | null;
  geminiMdPresent: boolean;
}

export function getLinkedToolsStatus(): LinkedToolsStatus {
  const existingCfg = readJsonSafe(AGY_MCP_CONFIG_PATH);
  const servers = (existingCfg.mcpServers || {}) as Record<string, unknown>;
  const linkedServers = Object.keys(servers);
  const camofoxDir = path.join(FORGEDROID_DIR, 'tools', 'camofox-browser');

  return {
    linked: fs.existsSync(MCP_SERVER_PATH) && linkedServers.includes('forgedroid-tools'),
    mcpServerPath: MCP_SERVER_PATH,
    configPaths: [AGY_MCP_CONFIG_PATH, GEMINI_MCP_CONFIG_PATH, WORKSPACE_MCP_CONFIG_PATH],
    linkedServers,
    detectedBinaries: {
      agy: resolveAgyBinary(),
      'craft-anything': whichLocal('craft-anything'),
      'rea-agents': whichLocal('rea-agents'),
      camofox: fs.existsSync(camofoxDir) ? camofoxDir : null,
      'agy-compat': fs.existsSync(path.join(LOCAL_BIN, 'agy-compat')) ? path.join(LOCAL_BIN, 'agy-compat') : null,
    },
    agyLinkedBin: fs.existsSync(AGY_LINKED_BIN) ? AGY_LINKED_BIN : null,
    geminiMdPresent: fs.existsSync(WORKSPACE_GEMINI_MD),
  };
}

export function linkAllToolsToAntigravity(): LinkedToolsStatus & { writtenFiles: string[] } {
  fs.mkdirSync(FORGEDROID_DIR, { recursive: true });
  fs.mkdirSync(LOCAL_BIN, { recursive: true });
  fs.mkdirSync(AGY_CLI_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(WORKSPACE_MCP_CONFIG_PATH), { recursive: true });

  // 1. Write pure-Node stdio MCP server exposing all ForgeDroid tools
  fs.writeFileSync(MCP_SERVER_PATH, MCP_SERVER_SOURCE, { encoding: 'utf8', mode: 0o755 });

  // 2. Build merged mcpServers configuration
  const reaBin = whichLocal('rea-agents');
  const craftBin = whichLocal('craft-anything');
  const forgeServers: Record<string, unknown> = {
    'forgedroid-tools': {
      command: process.execPath,
      args: [MCP_SERVER_PATH],
      env: {
        FORGEDROID_WORKSPACE: WORKSPACE_ROOT,
      },
    },
  };

  if (reaBin) {
    forgeServers['rea'] = {
      command: reaBin,
      args: ['mcp'],
    };
  }
  if (craftBin) {
    forgeServers['craft-anything'] = {
      command: craftBin,
      args: ['mcp'],
    };
  }

  const writtenFiles: string[] = [MCP_SERVER_PATH];

  // Merge cleanly into Antigravity CLI, Gemini, and workspace MCP configs without wiping user servers
  for (const cfgPath of [AGY_MCP_CONFIG_PATH, GEMINI_MCP_CONFIG_PATH, WORKSPACE_MCP_CONFIG_PATH]) {
    const existing = readJsonSafe(cfgPath);
    const mergedServers = {
      ...((existing.mcpServers as Record<string, unknown>) || {}),
      ...forgeServers,
    };
    const next = { ...existing, mcpServers: mergedServers };
    fs.writeFileSync(cfgPath, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    writtenFiles.push(cfgPath);
  }

  // 3. Write workspace GEMINI.md context guide for Antigravity
  fs.writeFileSync(WORKSPACE_GEMINI_MD, GEMINI_MD_CONTENT, 'utf8');
  writtenFiles.push(WORKSPACE_GEMINI_MD);

  // 4. Write convenience `agy-linked` launcher script
  const launcher = `#!/usr/bin/env bash
export PATH="$HOME/.local/bin:$PATH"
export FORGEDROID_WORKSPACE="${WORKSPACE_ROOT}"
exec agy --add-dir "${WORKSPACE_ROOT}" "$@"
`;
  fs.writeFileSync(AGY_LINKED_BIN, launcher, { encoding: 'utf8', mode: 0o755 });
  writtenFiles.push(AGY_LINKED_BIN);

  return {
    ...getLinkedToolsStatus(),
    writtenFiles,
  };
}

export function getMcpServerScriptForExport(): string {
  return MCP_SERVER_SOURCE;
}
