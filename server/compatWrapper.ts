import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WORKSPACE_ROOT } from './files.ts';

const HOME = os.homedir();
const LOCAL_BIN = path.join(HOME, '.local', 'bin');
const COMPAT_CLI_PATH = path.join(LOCAL_BIN, 'agy-compat');
const DEFAULT_PROXY_PORT = Number(process.env.COMPAT_PROXY_PORT || 4410);

export interface CompatConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string; // Stored strictly in memory, never written to disk or logged
  model: string;
  label: string;
  port: number;
}

const config: CompatConfig = {
  enabled: false,
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
  label: 'Custom OpenAI Endpoint',
  port: DEFAULT_PROXY_PORT,
};

let proxyServer: http.Server | null = null;
let proxyRunning = false;
let requestCount = 0;
let lastError: string | null = null;

function validateProviderUrl(raw: string): URL {
  const parsed = new URL(raw);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are allowed.');
  }
  const h = parsed.hostname.toLowerCase();
  if (h === '169.254.169.254' || h === 'metadata.google.internal') {
    throw new Error('Cloud metadata hosts are blocked.');
  }
  return parsed;
}

function chatEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  return clean.endsWith('/chat/completions') ? clean : `${clean}/chat/completions`;
}

function modelsEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/models')) return clean;
  if (clean.endsWith('/chat/completions')) return clean.slice(0, -'/chat/completions'.length) + '/models';
  return `${clean}/models`;
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk: Buffer) => {
      data += chunk.toString('utf8');
      if (data.length > 4_000_000) {
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

// Convert Gemini-style generateContent contents -> OpenAI messages
function geminiToOpenAIMessages(body: Record<string, unknown>): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const sys = body.systemInstruction as { parts?: { text?: string }[] } | undefined;
  if (sys?.parts?.length) {
    const sysText = sys.parts.map((p) => p.text || '').join('\n').trim();
    if (sysText) out.push({ role: 'system', content: sysText });
  }
  const contents = Array.isArray(body.contents) ? (body.contents as Record<string, unknown>[]) : [];
  for (const item of contents) {
    const role = item.role === 'model' ? 'assistant' : 'user';
    const parts = Array.isArray(item.parts) ? (item.parts as { text?: string }[]) : [];
    const text = parts.map((p) => p.text || '').join('');
    out.push({ role, content: text });
  }
  return out;
}

// Standalone interactive CLI wrapper `agy-compat` (zero external deps, runs on x86_64 & arm64!)
const AGY_COMPAT_CLI_SOURCE = `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';

const PROXY_URL = process.env.FORGEDROID_COMPAT_URL || 'http://127.0.0.1:${DEFAULT_PROXY_PORT}';
const WORKSPACE = process.env.FORGEDROID_WORKSPACE || process.cwd();
const DIRECT_BASE = process.env.OPENAI_BASE_URL || '';
const DIRECT_KEY = process.env.OPENAI_API_KEY || '';
const DIRECT_MODEL = process.env.OPENAI_MODEL || '';

const USE_DIRECT = Boolean(DIRECT_BASE && DIRECT_MODEL);
const TARGET_URL = USE_DIRECT ? DIRECT_BASE.replace(/\\/+$/, '') + '/chat/completions' : PROXY_URL + '/v1/chat/completions';

const CYAN = '\\x1b[36m';
const AMBER = '\\x1b[33m';
const DIM = '\\x1b[90m';
const RESET = '\\x1b[0m';
const BOLD = '\\x1b[1m';
const RED = '\\x1b[31m';
const GREEN = '\\x1b[32m';

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'run_bash',
      description: 'Run a shell command in the workspace and return stdout/stderr.',
      parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a workspace file.',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Write a workspace file.',
      parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files in the workspace directory.',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
    },
  },
];

function safePath(rel = '.') {
  const full = path.resolve(WORKSPACE, String(rel || '.'));
  if (full !== WORKSPACE && !full.startsWith(WORKSPACE + path.sep)) throw new Error('Path escapes workspace');
  return full;
}

function execTool(name, args) {
  try {
    if (name === 'run_bash') {
      const r = spawnSync('/bin/bash', ['-lc', String(args.command || '')], { cwd: WORKSPACE, encoding: 'utf8', timeout: 20000 });
      return ('exit=' + (r.status ?? 0) + '\\n' + (r.stdout || '') + (r.stderr ? '\\nSTDERR:\\n' + r.stderr : '')).slice(0, 8000);
    }
    if (name === 'list_files') {
      return fs.readdirSync(safePath(args.path || '.')).filter((n) => !['node_modules', '.git', 'dist'].includes(n)).join('\\n');
    }
    if (name === 'read_file') {
      return fs.readFileSync(safePath(args.path || ''), 'utf8').slice(0, 12000);
    }
    if (name === 'write_file') {
      const p = safePath(args.path || '');
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, String(args.content || ''), 'utf8');
      return 'Wrote ' + p;
    }
    return 'Unknown tool: ' + name;
  } catch (err) {
    return 'Error: ' + (err instanceof Error ? err.message : String(err));
  }
}

async function chatTurn(messages) {
  const headers = { 'Content-Type': 'application/json' };
  if (USE_DIRECT && DIRECT_KEY) headers['Authorization'] = 'Bearer ' + DIRECT_KEY;
  const payload = {
    model: USE_DIRECT ? DIRECT_MODEL : 'active',
    messages,
    tools: TOOLS,
    tool_choice: 'auto',
    temperature: 0.3,
  };
  const resp = await fetch(TARGET_URL, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(90000) });
  const raw = await resp.text();
  if (!resp.ok) throw new Error('HTTP ' + resp.status + ': ' + raw.slice(0, 300));
  return JSON.parse(raw);
}

const messages = [
  {
    role: 'system',
    content: 'You are agy-compat, a custom OpenAI-compatible coding agent CLI inside ForgeDroid with direct access to the Linux workspace and linked tools (craft-anything, rea-agents, camofox-browser). Target Android architecture is arm64-v8a / aarch64.',
  },
];

async function handlePrompt(prompt) {
  messages.push({ role: 'user', content: prompt });
  for (let step = 0; step < 6; step++) {
    process.stdout.write(DIM + 'thinking…' + RESET);
    const data = await chatTurn(messages);
    process.stdout.write('\\r\\x1b[2K');
    const msg = data.choices?.[0]?.message || {};
    messages.push({ role: 'assistant', content: msg.content || null, ...(msg.tool_calls ? { tool_calls: msg.tool_calls } : {}) });
    if (msg.content) console.log(msg.content);
    const calls = msg.tool_calls || [];
    if (!calls.length) break;
    for (const tc of calls) {
      let args = {};
      try { args = JSON.parse(tc.function?.arguments || '{}'); } catch {}
      console.log(CYAN + '[tool] ' + tc.function?.name + ' ' + DIM + JSON.stringify(args) + RESET);
      const out = execTool(tc.function?.name, args);
      console.log(DIM + out.slice(0, 400) + RESET);
      messages.push({ role: 'tool', tool_call_id: tc.id, content: out });
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const pIdx = args.indexOf('-p');
  if (pIdx !== -1 && args[pIdx + 1]) {
    try { await handlePrompt(args[pIdx + 1]); } catch (err) { console.error(RED + String(err) + RESET); process.exit(1); }
    return;
  }

  console.log('');
  console.log(BOLD + CYAN + '  ForgeDroid agy-compat' + RESET + DIM + ' · OpenAI-Compatible Agent Wrapper' + RESET);
  console.log(DIM + '  Endpoint: ' + (USE_DIRECT ? DIRECT_BASE + ' (' + DIRECT_MODEL + ')' : PROXY_URL + ' (linked to active ForgeDroid BYOK profile)') + RESET);
  console.log(DIM + '  Commands: /exit · /clear · /status · /tools' + RESET);
  console.log('');

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: AMBER + 'agy-compat> ' + RESET });
  rl.prompt();
  rl.on('line', async (line) => {
    const t = line.trim();
    if (!t) { rl.prompt(); return; }
    if (t === '/exit' || t === '/quit') { rl.close(); return; }
    if (t === '/clear') { messages.length = 1; console.log(GREEN + 'Cleared history.' + RESET); rl.prompt(); return; }
    if (t === '/tools') { console.log('Tools: run_bash, read_file, write_file, list_files (plus craft-anything, rea-agents via bash)'); rl.prompt(); return; }
    if (t === '/status') {
      try {
        const s = await fetch(PROXY_URL + '/health', { signal: AbortSignal.timeout(2000) });
        console.log(await s.text());
      } catch (e) { console.log(RED + 'Proxy offline: ' + e.message + RESET); }
      rl.prompt(); return;
    }
    try {
      await handlePrompt(t);
    } catch (err) {
      console.error(RED + 'Error: ' + (err instanceof Error ? err.message : String(err)) + RESET);
    }
    rl.prompt();
  });
}

main();
`;

export function installCompatCliWrapper(): string {
  fs.mkdirSync(LOCAL_BIN, { recursive: true });
  fs.writeFileSync(COMPAT_CLI_PATH, AGY_COMPAT_CLI_SOURCE, { encoding: 'utf8', mode: 0o755 });
  return COMPAT_CLI_PATH;
}

export function getCompatStatus() {
  return {
    enabled: config.enabled,
    running: proxyRunning,
    listenUrl: `http://127.0.0.1:${config.port}`,
    geminiCompatBaseUrl: `http://127.0.0.1:${config.port}`,
    openaiCompatBaseUrl: `http://127.0.0.1:${config.port}/v1`,
    targetBaseUrl: config.baseUrl,
    targetModel: config.model,
    label: config.label,
    hasApiKey: Boolean(config.apiKey.trim()),
    requestCount,
    lastError,
    cliWrapperPath: fs.existsSync(COMPAT_CLI_PATH) ? COMPAT_CLI_PATH : null,
    envSnippet: `export GOOGLE_GEMINI_BASE_URL="http://127.0.0.1:${config.port}"\nexport OPENAI_BASE_URL="http://127.0.0.1:${config.port}/v1"\nexport OPENAI_MODEL="${config.model}"\nagy-compat`,
  };
}

function ensureProxyServer(): Promise<void> {
  if (proxyServer && proxyRunning) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', `http://127.0.0.1:${config.port}`);

      const writeJson = (code: number, obj: unknown) => {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(obj));
      };

      if (url.pathname === '/health') {
        writeJson(200, {
          ok: true,
          enabled: config.enabled,
          targetBaseUrl: config.baseUrl,
          targetModel: config.model,
          requestCount,
        });
        return;
      }

      if (!config.enabled) {
        writeJson(503, { error: 'Compat wrapper is disabled. Enable it inside ForgeDroid Tools -> Custom URL Wrapper.' });
        return;
      }

      requestCount += 1;
      lastError = null;

      try {
        // 1. OpenAI-compatible /v1/models or Gemini /v1beta/models
        if (req.method === 'GET' && (url.pathname === '/v1/models' || url.pathname === '/v1beta/models')) {
          const target = validateProviderUrl(modelsEndpoint(config.baseUrl));
          const headers: Record<string, string> = {};
          if (config.apiKey.trim()) headers['Authorization'] = `Bearer ${config.apiKey.trim()}`;
          const r = await fetch(target.toString(), { headers, signal: AbortSignal.timeout(10_000) });
          const raw = await r.text();
          if (url.pathname === '/v1beta/models' && r.ok) {
            const parsed = JSON.parse(raw) as { data?: { id?: string }[] };
            const models = (parsed.data || []).map((m) => ({
              name: `models/${m.id}`,
              displayName: m.id,
              supportedGenerationMethods: ['generateContent', 'streamGenerateContent'],
            }));
            writeJson(200, { models });
            return;
          }
          res.writeHead(r.status, { 'Content-Type': 'application/json' });
          res.end(raw);
          return;
        }

        // 2. OpenAI-compatible /v1/chat/completions pass-through
        if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
          const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
          const target = validateProviderUrl(chatEndpoint(config.baseUrl));
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (config.apiKey.trim()) headers['Authorization'] = `Bearer ${config.apiKey.trim()}`;
          const outBody = { ...body, model: !body.model || body.model === 'active' ? config.model : body.model };
          const r = await fetch(target.toString(), {
            method: 'POST',
            headers,
            body: JSON.stringify(outBody),
            signal: AbortSignal.timeout(90_000),
          });
          const raw = await r.text();
          res.writeHead(r.status, { 'Content-Type': 'application/json' });
          res.end(raw);
          return;
        }

        // 3. Gemini REST -> OpenAI-compatible translation (/v1beta/models/*:generateContent)
        if (req.method === 'POST' && /\/v1beta\/models\/[^:]+:(?:stream)?generateContent/i.test(url.pathname)) {
          const isStream = /streamGenerateContent/i.test(url.pathname);
          const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
          const messages = geminiToOpenAIMessages(body);
          const target = validateProviderUrl(chatEndpoint(config.baseUrl));
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (config.apiKey.trim()) headers['Authorization'] = `Bearer ${config.apiKey.trim()}`;
          const r = await fetch(target.toString(), {
            method: 'POST',
            headers,
            body: JSON.stringify({ model: config.model, messages, stream: false }),
            signal: AbortSignal.timeout(90_000),
          });
          const raw = await r.text();
          if (!r.ok) {
            writeJson(r.status, { error: { message: raw.slice(0, 400) } });
            return;
          }
          const parsed = JSON.parse(raw) as {
            choices?: { message?: { content?: string }; finish_reason?: string }[];
          };
          const text = parsed.choices?.[0]?.message?.content || '';
          const geminiResp = {
            candidates: [
              {
                content: { role: 'model', parts: [{ text }] },
                finishReason: 'STOP',
              },
            ],
            modelVersion: config.model,
          };
          if (isStream) {
            res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
            res.write(`data: ${JSON.stringify(geminiResp)}\n\n`);
            res.end();
          } else {
            writeJson(200, geminiResp);
          }
          return;
        }

        writeJson(404, { error: `Unsupported route: ${url.pathname}` });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Compat proxy error';
        lastError = msg;
        writeJson(502, { error: msg });
      }
    });

    server.on('error', (err) => {
      proxyRunning = false;
      lastError = err.message;
      reject(err);
    });

    // Strictly bind loopback only — never expose user-key proxy externally
    server.listen(config.port, '127.0.0.1', () => {
      proxyServer = server;
      proxyRunning = true;
      resolve();
    });
  });
}

export async function configureCompatWrapper(input: {
  enabled: boolean;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  label?: string;
}) {
  if (typeof input.baseUrl === 'string' && input.baseUrl.trim()) {
    validateProviderUrl(input.baseUrl.trim());
    config.baseUrl = input.baseUrl.trim();
  }
  if (typeof input.apiKey === 'string') {
    config.apiKey = input.apiKey.trim();
  }
  if (typeof input.model === 'string' && input.model.trim()) {
    config.model = input.model.trim();
  }
  if (typeof input.label === 'string' && input.label.trim()) {
    config.label = input.label.trim();
  }
  config.enabled = Boolean(input.enabled);
  installCompatCliWrapper();

  if (config.enabled) {
    await ensureProxyServer();
  }
  return getCompatStatus();
}

export function stopCompatServer() {
  if (proxyServer) {
    proxyServer.close();
    proxyServer = null;
    proxyRunning = false;
  }
}

export function getCompatWrapperScriptForExport(): string {
  return AGY_COMPAT_CLI_SOURCE;
}
