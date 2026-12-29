#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';

const PROXY_URL = process.env.FORGEDROID_COMPAT_URL || 'http://127.0.0.1:4410';
const WORKSPACE = process.env.FORGEDROID_WORKSPACE || process.cwd();
const DIRECT_BASE = process.env.OPENAI_BASE_URL || '';
const DIRECT_KEY = process.env.OPENAI_API_KEY || '';
const DIRECT_MODEL = process.env.OPENAI_MODEL || '';

const USE_DIRECT = Boolean(DIRECT_BASE && DIRECT_MODEL);
const TARGET_URL = USE_DIRECT ? DIRECT_BASE.replace(/\/+$/, '') + '/chat/completions' : PROXY_URL + '/v1/chat/completions';

const CYAN = '\x1b[36m';
const AMBER = '\x1b[33m';
const DIM = '\x1b[90m';
const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const RED = '\x1b[31m';
const GREEN = '\x1b[32m';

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
      return ('exit=' + (r.status ?? 0) + '\n' + (r.stdout || '') + (r.stderr ? '\nSTDERR:\n' + r.stderr : '')).slice(0, 8000);
    }
    if (name === 'list_files') {
      return fs.readdirSync(safePath(args.path || '.')).filter((n) => !['node_modules', '.git', 'dist'].includes(n)).join('\n');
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
    process.stdout.write('\r\x1b[2K');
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
