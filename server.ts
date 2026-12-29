import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import express, { type Request, type Response } from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { ZipArchive } from 'archiver';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import {
  buildStaticProjectEvidence,
  ensureWorkspaceDir,
  listWorkspaceDirectory,
  readWorkspaceFile,
  writeWorkspaceFile,
} from './server/files.ts';
import { TerminalManager, runOneShotCommand } from './server/ptyBridge.ts';
import { TOOL_SPECS, getToolLogs, probeAllTools, runToolInstallStream, type ToolId } from './server/tools.ts';
import { getAndroidProjectFiles } from './server/androidProject.ts';
import {
  cancelAntigravityLogin,
  getAntigravityStatus,
  logoutAntigravity,
  runAntigravityPromptStream,
  startAntigravityLogin,
  submitAntigravityCode,
} from './server/antigravity.ts';
import { getLinkedToolsStatus, linkAllToolsToAntigravity } from './server/mcpBridge.ts';
import {
  configureCompatWrapper,
  getCompatStatus,
  installCompatCliWrapper,
  stopCompatServer,
} from './server/compatWrapper.ts';

dotenv.config();
ensureWorkspaceDir();

const PORT = Number(process.env.PORT || 3000);
const app = express();
app.use(express.json({ limit: '2mb' }));

const server = http.createServer(app);
const terminals = new TerminalManager();

// --- URL validation helpers ---
function validateHttpUrl(raw: string, blockPrivate: boolean): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  // Always block cloud metadata endpoints
  if (host === '169.254.169.254' || host === 'metadata.google.internal') {
    throw new Error('Blocked metadata host.');
  }
  if (blockPrivate) {
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      (net.isIPv6(host) && (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')))
    ) {
      throw new Error('Private or loopback addresses are blocked for web snapshots.');
    }
  }
  return parsed;
}

function normalizeChatUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean;
  return `${clean}/chat/completions`;
}

function normalizeModelsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/models')) return clean;
  if (clean.endsWith('/chat/completions')) {
    return clean.slice(0, -'/chat/completions'.length) + '/models';
  }
  return `${clean}/models`;
}

function extractReadableText(html: string): { title: string; snippet: string; links: { ref: string; text: string; href: string }[] } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : 'Untitled Page';

  const links: { ref: string; text: string; href: string }[] = [];
  const linkRegex = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  let idx = 1;
  while ((m = linkRegex.exec(html)) !== null && links.length < 25) {
    const href = m[1].trim();
    const label = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (label && href && !href.startsWith('javascript:')) {
      links.push({ ref: `e${idx}`, text: label.slice(0, 60), href });
      idx += 1;
    }
  }

  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

  return { title, snippet: stripped.slice(0, 3500), links };
}

// --- Environment & System info ---
app.get('/api/system', async (_req: Request, res: Response) => {
  let osName = `${os.type()} ${os.release()}`;
  try {
    const rel = fs.readFileSync('/etc/os-release', 'utf8');
    const match = rel.match(/PRETTY_NAME="?([^"\n]+)"?/);
    if (match) osName = match[1];
  } catch {
    // Use fallback
  }
  const hostUname = await runOneShotCommand('uname -m', 3000);
  res.json({
    hostOs: osName,
    hostArch: (hostUname.stdout || os.arch()).trim(),
    targetAndroidArch: 'arm64-v8a / aarch64',
    nodeVersion: process.version,
    uptimeSec: Math.round(os.uptime()),
  });
});

// --- Tools Management & Live Streaming Auto-Setup ---
app.get('/api/tools', async (_req: Request, res: Response) => {
  try {
    const data = await probeAllTools();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to probe tools.' });
  }
});

app.get('/api/tools/:id/logs', (req: Request, res: Response) => {
  const id = req.params.id as ToolId;
  if (!TOOL_SPECS.some((t) => t.id === id)) {
    res.status(404).json({ error: 'Tool not found.' });
    return;
  }
  res.json({ id, logs: getToolLogs(id) });
});

app.post('/api/tools/:id/install', (req: Request, res: Response) => {
  const id = req.params.id as ToolId;
  if (!TOOL_SPECS.some((t) => t.id === id)) {
    res.status(404).json({ error: 'Tool not found.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event: string, payload: unknown) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  const cancel = runToolInstallStream(
    id,
    (line, stream) => sendEvent('log', { line, stream, ts: Date.now() }),
    (exitCode) => {
      sendEvent('done', { exitCode });
      if (!res.writableEnded) res.end();
    }
  );

  req.on('close', () => {
    cancel();
  });
});

// --- Antigravity Linked Tools (MCP) & OpenAI-Compatible Wrapper (agy-compat) ---
app.get('/api/antigravity/links', (_req: Request, res: Response) => {
  try {
    res.json(getLinkedToolsStatus());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to check linked tools.' });
  }
});

app.post('/api/antigravity/link-tools', (_req: Request, res: Response) => {
  try {
    res.json(linkAllToolsToAntigravity());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to link tools to Antigravity.' });
  }
});

app.get('/api/antigravity/compat/status', (_req: Request, res: Response) => {
  try {
    res.json(getCompatStatus());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to read compat wrapper status.' });
  }
});

app.post('/api/antigravity/compat/configure', async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const status = await configureCompatWrapper({
      enabled: Boolean(body.enabled),
      baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
      apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
      model: typeof body.model === 'string' ? body.model : undefined,
      label: typeof body.label === 'string' ? body.label : undefined,
    });
    res.json(status);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to configure compat wrapper.' });
  }
});

app.post('/api/antigravity/compat/install-cli', (_req: Request, res: Response) => {
  try {
    const cliPath = installCompatCliWrapper();
    res.json({ path: cliPath, status: getCompatStatus() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to install agy-compat CLI.' });
  }
});

// --- Antigravity CLI Google Sign-In & Auth Management ---
app.get('/api/antigravity/status', async (_req: Request, res: Response) => {
  try {
    res.json(await getAntigravityStatus());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to check Antigravity status.' });
  }
});

app.post('/api/antigravity/login/start', (_req: Request, res: Response) => {
  const flow = startAntigravityLogin();
  if (flow.state === 'error') {
    res.status(400).json({ error: flow.error, flow });
    return;
  }
  res.json({ ok: true, flow });
});

app.post('/api/antigravity/login/code', (req: Request, res: Response) => {
  const code = typeof req.body?.code === 'string' ? req.body.code : '';
  const result = submitAntigravityCode(code);
  if (!result.ok) {
    res.status(400).json(result);
    return;
  }
  res.json(result);
});

app.post('/api/antigravity/login/cancel', (_req: Request, res: Response) => {
  cancelAntigravityLogin();
  res.json({ ok: true });
});

app.post('/api/antigravity/logout', async (_req: Request, res: Response) => {
  const result = await logoutAntigravity();
  res.json(result);
});

app.post('/api/antigravity/prompt', (req: Request, res: Response) => {
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  if (!prompt) {
    res.status(400).json({ error: 'Prompt is required.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event: string, payload: unknown) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  const cancel = runAntigravityPromptStream(
    prompt,
    (text, stream) => sendEvent('chunk', { text, stream }),
    (exitCode) => {
      sendEvent('done', { exitCode });
      if (!res.writableEnded) res.end();
    }
  );

  req.on('close', () => {
    cancel();
  });
});

// --- Tool Quick Actions (Craft Anything, REA, Camofox) ---
app.post('/api/tools/craft/study', (req: Request, res: Response) => {
  try {
    const targetPath = typeof req.body?.targetPath === 'string' ? req.body.targetPath : '.';
    const mode = req.body?.mode === 'deep' ? 'deep' : 'clean-room';
    const evidence = buildStaticProjectEvidence(targetPath);
    res.json({
      tool: 'craft-anything',
      mode,
      summary: `${mode === 'deep' ? 'Deep' : 'Clean-Room'} study scanned ${evidence.fileCount} files in "${evidence.target}".`,
      evidence,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Craft Anything study failed.' });
  }
});

app.post('/api/tools/rea/analyze', async (req: Request, res: Response) => {
  try {
    const targetPath = typeof req.body?.targetPath === 'string' ? req.body.targetPath : '.';
    const evidence = buildStaticProjectEvidence(targetPath);
    res.json({
      tool: 'rea',
      engine: 'Static Evidence Analyzer (local)',
      evidence,
      mcpSnippet: {
        command: 'npx',
        args: ['-y', 'rea-agents', 'mcp'],
      },
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'REA analysis failed.' });
  }
});

app.post('/api/tools/camofox/snapshot', async (req: Request, res: Response) => {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  if (!rawUrl) {
    res.status(400).json({ error: 'Please enter a URL to inspect.' });
    return;
  }

  let targetUrl: URL;
  try {
    targetUrl = validateHttpUrl(rawUrl, true);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid URL.' });
    return;
  }

  // First try local camofox-browser daemon if user launched it
  const camofoxBase = process.env.CAMOFOX_URL || 'http://127.0.0.1:9377';
  try {
    const health = await fetch(`${camofoxBase}/health`, { signal: AbortSignal.timeout(1200) });
    if (health.ok) {
      const snapRes = await fetch(`${camofoxBase}/snapshot?url=${encodeURIComponent(targetUrl.toString())}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (snapRes.ok) {
        const data = await snapRes.json();
        res.json({ source: 'camofox-daemon', url: targetUrl.toString(), snapshot: data });
        return;
      }
    }
  } catch {
    // Daemon not running locally; fall back to direct lightweight HTML accessibility snapshot
  }

  try {
    const resp = await fetch(targetUrl.toString(), {
      headers: { 'User-Agent': 'ForgeDroid/1.0 (Accessibility Snapshot)' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    const html = await resp.text();
    const parsed = extractReadableText(html.slice(0, 200_000));
    res.json({
      source: 'lightweight-fetch',
      note: 'Camofox daemon not active on port 9377; returned compact accessibility text snapshot.',
      url: targetUrl.toString(),
      status: resp.status,
      ...parsed,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? `Could not fetch snapshot: ${err.message}` : 'Snapshot fetch failed.',
    });
  }
});

// --- Confined Workspace Files Explorer ---
app.get('/api/files', (req: Request, res: Response) => {
  try {
    const dir = typeof req.query.path === 'string' ? req.query.path : '.';
    res.json(listWorkspaceDirectory(dir));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to list directory.' });
  }
});

app.get('/api/files/read', (req: Request, res: Response) => {
  try {
    const file = typeof req.query.path === 'string' ? req.query.path : '';
    if (!file) {
      res.status(400).json({ error: 'Missing file path.' });
      return;
    }
    res.json(readWorkspaceFile(file));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to read file.' });
  }
});

app.post('/api/files/write', (req: Request, res: Response) => {
  try {
    const file = typeof req.body?.path === 'string' ? req.body.path : '';
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    if (!file) {
      res.status(400).json({ error: 'Missing file path.' });
      return;
    }
    res.json(writeWorkspaceFile(file, content));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save file.' });
  }
});

// --- Custom OpenAI-Compatible BYOK Proxy (NO Google/Gemini defaults) ---
app.post('/api/agent/test', async (req: Request, res: Response) => {
  const { baseUrl, apiKey, model } = req.body || {};
  if (!baseUrl || typeof baseUrl !== 'string') {
    res.status(400).json({ error: 'Base URL is required.' });
    return;
  }
  let targetUrl: URL;
  try {
    targetUrl = validateHttpUrl(normalizeModelsUrl(baseUrl), false);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Base URL.' });
    return;
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (typeof apiKey === 'string' && apiKey.trim()) {
    headers['Authorization'] = `Bearer ${apiKey.trim()}`;
  }

  try {
    const resp = await fetch(targetUrl.toString(), {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      res.status(resp.status).json({ ok: false, error: errText.slice(0, 300) || `HTTP ${resp.status}` });
      return;
    }
    const data = (await resp.json()) as { data?: { id?: string }[] };
    const models = Array.isArray(data?.data) ? data.data.map((m) => m.id).filter(Boolean).slice(0, 40) : [];
    res.json({
      ok: true,
      endpoint: targetUrl.toString(),
      modelCount: models.length,
      models,
      selectedModelAvailable: model ? models.includes(model) : true,
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to reach OpenAI-compatible endpoint.',
    });
  }
});

app.post('/api/agent/chat', async (req: Request, res: Response) => {
  const { baseUrl, apiKey, model, messages, tools, temperature, maxTokens } = req.body || {};
  if (!baseUrl || typeof baseUrl !== 'string' || !model || typeof model !== 'string') {
    res.status(400).json({ error: 'Base URL and Model ID are required.' });
    return;
  }

  let endpointUrl: URL;
  try {
    endpointUrl = validateHttpUrl(normalizeChatUrl(baseUrl), false);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Base URL.' });
    return;
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (typeof apiKey === 'string' && apiKey.trim()) {
    headers['Authorization'] = `Bearer ${apiKey.trim()}`;
  }

  const payload: Record<string, unknown> = {
    model,
    messages: Array.isArray(messages) ? messages : [],
    temperature: typeof temperature === 'number' ? temperature : 0.3,
    stream: false,
  };
  if (typeof maxTokens === 'number' && maxTokens > 0) {
    payload.max_tokens = maxTokens;
  }
  if (Array.isArray(tools) && tools.length > 0) {
    payload.tools = tools;
    payload.tool_choice = 'auto';
  }

  try {
    const resp = await fetch(endpointUrl.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(90_000),
    });

    const raw = await resp.text();
    if (!resp.ok) {
      res.status(resp.status).json({ error: raw.slice(0, 600) || `Upstream returned HTTP ${resp.status}` });
      return;
    }

    const parsed = JSON.parse(raw);
    res.json(parsed);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to call OpenAI-compatible chat endpoint.',
    });
  }
});

// --- Terminal Session REST endpoints ---
app.get('/api/terminals', (_req: Request, res: Response) => {
  res.json({ sessions: terminals.list() });
});

app.post('/api/terminals/exec', async (req: Request, res: Response) => {
  const command = typeof req.body?.command === 'string' ? req.body.command : '';
  if (!command.trim()) {
    res.status(400).json({ error: 'Command is required.' });
    return;
  }
  const result = await runOneShotCommand(command, 25_000);
  res.json(result);
});

app.delete('/api/terminals/:id', (req: Request, res: Response) => {
  const ok = terminals.close(req.params.id);
  res.json({ ok });
});

// --- Full Native ARM64 Android Project Export ---
app.get('/api/android/files', (_req: Request, res: Response) => {
  res.json({
    projectName: 'ForgeDroid-ARM64-Android',
    abi: 'arm64-v8a',
    files: getAndroidProjectFiles(),
  });
});

app.get('/api/android/export.zip', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="ForgeDroid-ARM64-Android.zip"');

  const archive = new ZipArchive({ zlib: { level: 9 } });
  archive.on('error', (err: Error) => {
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    }
  });
  archive.pipe(res);

  const liveDir = path.resolve(process.cwd(), 'android-arm64');
  if (fs.existsSync(liveDir)) {
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'build' || entry.name === '.gradle') continue;
          walk(full);
        } else if (entry.isFile()) {
          const rel = path.relative(liveDir, full).replace(/\\/g, '/');
          const isScript = rel.endsWith('.sh') || rel.endsWith('.mjs');
          archive.append(fs.readFileSync(full), {
            name: `ForgeDroid-ARM64/${rel}`,
            mode: isScript ? 0o755 : 0o644,
          });
        }
      }
    };
    walk(liveDir);
    const workflowFile = path.resolve(process.cwd(), '.github', 'workflows', 'build-apk.yml');
    if (fs.existsSync(workflowFile)) {
      const wf = fs.readFileSync(workflowFile, 'utf8').replace(/\s*defaults:\n\s*run:\n\s*working-directory:\s*android-arm64\n/, '\n').replace(/path:\s*android-arm64\//, 'path: ');
      archive.append(wf, { name: 'ForgeDroid-ARM64/.github/workflows/build-apk.yml', mode: 0o644 });
    }
  } else {
    for (const file of getAndroidProjectFiles()) {
      const isScript = file.path.endsWith('.sh');
      archive.append(file.content, {
        name: `ForgeDroid-ARM64/${file.path}`,
        mode: isScript ? 0o755 : 0o644,
      });
    }
  }

  void archive.finalize();
});

// --- Real-Time WebSocket PTY Terminal Server (/ws) ---
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws: WebSocket, req) => {
  const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
  const requestedId = url.searchParams.get('session') || undefined;
  const cols = Number(url.searchParams.get('cols') || 80);
  const rows = Number(url.searchParams.get('rows') || 24);

  const session = terminals.getOrCreate(requestedId, undefined, cols, rows);

  const sendJson = (obj: unknown) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  };

  sendJson({
    type: 'init',
    session: session.info(),
    sessions: terminals.list(),
    scrollback: session.getScrollback(),
  });

  const onOutput = (data: string) => {
    sendJson({ type: 'output', sessionId: session.id, data });
  };
  const onExit = (exitCode: number) => {
    sendJson({ type: 'exit', sessionId: session.id, exitCode, session: session.info() });
  };

  session.on('output', onOutput);
  session.on('exit', onExit);

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString('utf8')) as {
        type: string;
        data?: string;
        cols?: number;
        rows?: number;
      };
      if (msg.type === 'input' && typeof msg.data === 'string') {
        session.write(msg.data);
      } else if (msg.type === 'resize' && typeof msg.cols === 'number' && typeof msg.rows === 'number') {
        session.resize(msg.cols, msg.rows);
      } else if (msg.type === 'restart') {
        session.restart(msg.cols || cols, msg.rows || rows);
        sendJson({ type: 'init', session: session.info(), sessions: terminals.list(), scrollback: '' });
      } else if (msg.type === 'clear') {
        session.clearBuffer();
      }
    } catch {
      // Ignore malformed client frames
    }
  });

  ws.on('close', () => {
    session.off('output', onOutput);
    session.off('exit', onExit);
  });
});

// --- Frontend Serving (Vite Dev Middleware / Prod Static) ---
async function start() {
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'));

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ForgeDroid running on http://0.0.0.0:${PORT}`);
  });
}

process.on('SIGINT', () => {
  stopCompatServer();
  terminals.shutdown();
  process.exit(0);
});
process.on('SIGTERM', () => {
  stopCompatServer();
  terminals.shutdown();
  process.exit(0);
});

void start();
