import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WORKSPACE_ROOT } from './files.ts';

const LOCAL_BIN = path.join(os.homedir(), '.local', 'bin');
const GEMINI_DIR = path.join(os.homedir(), '.gemini');

function getEnv() {
  return {
    ...process.env,
    PATH: `${LOCAL_BIN}:${process.env.PATH || '/usr/local/bin:/usr/bin:/bin'}`,
    TERM: 'xterm-256color',
    NO_COLOR: '1',
    BROWSER: 'true',
  };
}

export function resolveAgyBinary(): string | null {
  const localCandidate = path.join(LOCAL_BIN, 'agy');
  if (fs.existsSync(localCandidate)) {
    try {
      fs.accessSync(localCandidate, fs.constants.X_OK);
      return localCandidate;
    } catch {
      // Not executable
    }
  }
  const pathDirs = (process.env.PATH || '/usr/local/bin:/usr/bin:/bin').split(path.delimiter);
  for (const dir of pathDirs) {
    const candidate = path.join(dir, 'agy');
    if (fs.existsSync(candidate)) {
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        // Not executable
      }
    }
  }
  return null;
}

function runBin(bin: string, args: string[], timeoutMs = 8000): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve) => {
    const proc = spawn(bin, args, {
      cwd: WORKSPACE_ROOT,
      env: getEnv(),
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve({ stdout, stderr: stderr + '\n[timed out]', exitCode: 124 });
    }, timeoutMs);

    proc.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < 32_000) stdout += chunk.toString('utf8');
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 16_000) stderr += chunk.toString('utf8');
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, exitCode: code ?? 0 });
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve({ stdout, stderr: err.message, exitCode: 1 });
    });
  });
}

function stripAnsi(raw: string): string {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
}

function extractGoogleAuthUrl(text: string): string | null {
  const clean = stripAnsi(text);
  // Match Google OAuth URLs first, then any clean https URL
  const googleMatch = clean.match(/https:\/\/accounts\.google\.com\/[^\s"'<>]+/i);
  if (googleMatch) return googleMatch[0].replace(/[.,;)]+$/, '');
  const genericMatch = clean.match(/https:\/\/[^\s"'<>]*(?:oauth|auth|login|signin)[^\s"'<>]*/i);
  if (genericMatch) return genericMatch[0].replace(/[.,;)]+$/, '');
  return null;
}

export interface AntigravityStatus {
  installed: boolean;
  binaryPath: string | null;
  version: string | null;
  authenticated: boolean;
  accountEmail: string | null;
  authSource: 'cli_status' | 'credentials_file' | 'none';
  hasCredentialsDir: boolean;
  loginFlow: {
    state: 'idle' | 'starting' | 'waiting_for_code' | 'verifying' | 'authenticated' | 'error';
    authUrl: string | null;
    log: string[];
    error: string | null;
  };
  checkedAt: string;
}

interface LoginSession {
  proc: ChildProcessWithoutNullStreams | null;
  state: AntigravityStatus['loginFlow']['state'];
  authUrl: string | null;
  log: string[];
  error: string | null;
}

const activeLogin: LoginSession = {
  proc: null,
  state: 'idle',
  authUrl: null,
  log: [],
  error: null,
};

function appendLoginLog(line: string) {
  const clean = stripAnsi(line).trim();
  if (!clean) return;
  // Never store potential authorization codes or bearer tokens in logs
  if (/ya29\.|4\/0A|client_secret|refresh_token/i.test(clean)) {
    activeLogin.log.push('[redacted credential line]');
  } else {
    activeLogin.log.push(clean.slice(0, 400));
  }
  if (activeLogin.log.length > 80) activeLogin.log.shift();
}

export async function getAntigravityStatus(): Promise<AntigravityStatus> {
  const binaryPath = resolveAgyBinary();
  let version: string | null = null;
  let authenticated = false;
  let accountEmail: string | null = null;
  let authSource: AntigravityStatus['authSource'] = 'none';

  // Detect credential presence without ever reading secret contents
  let hasCredentialsDir = false;
  try {
    if (fs.existsSync(GEMINI_DIR)) {
      const files = fs.readdirSync(GEMINI_DIR);
      hasCredentialsDir = files.some((f) => /oauth|cred|token|auth|antigravity/i.test(f));
    }
  } catch {
    hasCredentialsDir = false;
  }

  if (binaryPath) {
    const verRes = await runBin(binaryPath, ['--version'], 4000);
    if (verRes.exitCode === 0 && verRes.stdout.trim()) {
      version = verRes.stdout.trim().split('\n')[0].slice(0, 64);
    }
    const statusRes = await runBin(binaryPath, ['login', '--status'], 5000);
    if (statusRes.exitCode === 0) {
      authenticated = true;
      authSource = 'cli_status';
      const emailMatch = stripAnsi(statusRes.stdout).match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
      if (emailMatch) accountEmail = emailMatch[1];
    } else if (hasCredentialsDir) {
      authSource = 'credentials_file';
    }
  }

  if (authenticated && activeLogin.state === 'verifying') {
    activeLogin.state = 'authenticated';
  }

  return {
    installed: Boolean(binaryPath),
    binaryPath,
    version,
    authenticated,
    accountEmail,
    authSource,
    hasCredentialsDir,
    loginFlow: {
      state: activeLogin.state,
      authUrl: activeLogin.authUrl,
      log: [...activeLogin.log],
      error: activeLogin.error,
    },
    checkedAt: new Date().toISOString(),
  };
}

// Lightweight Python PTY driver so `agy login --no-browser` sees a real TTY
const LOGIN_PTY_PY = String.raw`
import os, pty, select, sys, signal

bin_path = sys.argv[1]
pid, fd = pty.fork()
if pid == 0:
    os.execvp(bin_path, [bin_path, "login", "--no-browser"])

stdin_fd = sys.stdin.fileno()
out_fd = sys.stdout.fileno()
try:
    while True:
        rlist, _, _ = select.select([fd, stdin_fd], [], [], 0.1)
        if fd in rlist:
            try:
                data = os.read(fd, 4096)
                if not data:
                    break
                os.write(out_fd, data)
            except OSError:
                break
        if stdin_fd in rlist:
            try:
                inp = os.read(stdin_fd, 4096)
                if not inp:
                    break
                os.write(fd, inp)
            except OSError:
                break
        done, status = os.waitpid(pid, os.WNOHANG)
        if done == pid:
            sys.exit(os.WEXITSTATUS(status) if os.WIFEXITED(status) else 1)
finally:
    try:
        os.close(fd)
    except Exception:
        pass
`;

export function startAntigravityLogin(): AntigravityStatus['loginFlow'] {
  const binaryPath = resolveAgyBinary();
  if (!binaryPath) {
    activeLogin.state = 'error';
    activeLogin.authUrl = null;
    activeLogin.log = [];
    activeLogin.error = 'Antigravity CLI (agy) is not installed yet. Install it first from the Tools tab.';
    return {
      state: activeLogin.state,
      authUrl: null,
      log: [],
      error: activeLogin.error,
    };
  }

  cancelAntigravityLogin();

  activeLogin.state = 'starting';
  activeLogin.authUrl = null;
  activeLogin.log = ['Starting agy login --no-browser…'];
  activeLogin.error = null;

  const proc = spawn('python3', ['-u', '-c', LOGIN_PTY_PY, binaryPath], {
    cwd: WORKSPACE_ROOT,
    env: getEnv(),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  activeLogin.proc = proc;

  const handleData = (chunk: Buffer) => {
    const raw = chunk.toString('utf8');
    const url = extractGoogleAuthUrl(raw);
    if (url && !activeLogin.authUrl) {
      activeLogin.authUrl = url;
      activeLogin.state = 'waiting_for_code';
    }
    raw.split(/\r?\n/).forEach((line) => appendLoginLog(line));
    if (activeLogin.state === 'starting' && activeLogin.log.length > 1) {
      activeLogin.state = 'waiting_for_code';
    }
  };

  proc.stdout.on('data', handleData);
  proc.stderr.on('data', handleData);

  proc.on('close', (code) => {
    activeLogin.proc = null;
    if (code === 0) {
      activeLogin.state = 'authenticated';
      activeLogin.error = null;
      appendLoginLog('Google sign-in completed.');
    } else if (activeLogin.state !== 'idle') {
      activeLogin.state = 'error';
      activeLogin.error = `Sign-in process exited with code ${code ?? 1}.`;
    }
  });

  proc.on('error', (err) => {
    activeLogin.proc = null;
    activeLogin.state = 'error';
    activeLogin.error = err.message;
  });

  return {
    state: activeLogin.state,
    authUrl: activeLogin.authUrl,
    log: [...activeLogin.log],
    error: activeLogin.error,
  };
}

export function submitAntigravityCode(code: string): { ok: boolean; error?: string } {
  if (!activeLogin.proc || activeLogin.proc.exitCode !== null) {
    return { ok: false, error: 'No active sign-in flow. Start Google Sign-In first.' };
  }
  const sanitized = code.replace(/[\r\n\0]/g, '').trim();
  if (!sanitized || sanitized.length > 2048) {
    return { ok: false, error: 'Please paste a valid verification code.' };
  }
  activeLogin.state = 'verifying';
  activeLogin.error = null;
  appendLoginLog('Submitting verification code to Antigravity CLI…');
  try {
    activeLogin.proc.stdin.write(`${sanitized}\r`);
    return { ok: true };
  } catch (err) {
    activeLogin.state = 'error';
    activeLogin.error = err instanceof Error ? err.message : 'Failed to send code.';
    return { ok: false, error: activeLogin.error };
  }
}

export function cancelAntigravityLogin() {
  if (activeLogin.proc) {
    try {
      activeLogin.proc.kill('SIGTERM');
    } catch {
      // Ignore already exited
    }
    activeLogin.proc = null;
  }
  activeLogin.state = 'idle';
  activeLogin.authUrl = null;
  activeLogin.error = null;
}

export async function logoutAntigravity(): Promise<{ ok: boolean; message: string }> {
  cancelAntigravityLogin();
  const binaryPath = resolveAgyBinary();
  let cliMsg = '';
  if (binaryPath) {
    const res = await runBin(binaryPath, ['logout'], 6000);
    if (res.exitCode === 0) {
      cliMsg = 'Signed out via agy logout.';
    }
  }
  // Remove only Antigravity auth/token files inside ~/.gemini if present
  try {
    if (fs.existsSync(GEMINI_DIR)) {
      for (const entry of fs.readdirSync(GEMINI_DIR)) {
        if (/oauth|cred|token/i.test(entry)) {
          fs.rmSync(path.join(GEMINI_DIR, entry), { force: true, recursive: false });
        }
      }
    }
  } catch {
    // Ignore permission issues
  }
  activeLogin.state = 'idle';
  activeLogin.log = [];
  activeLogin.authUrl = null;
  return { ok: true, message: cliMsg || 'Cleared cached Antigravity Google credentials.' };
}

export function runAntigravityPromptStream(
  prompt: string,
  onChunk: (text: string, stream: 'stdout' | 'stderr') => void,
  onDone: (exitCode: number) => void
): () => void {
  const binaryPath = resolveAgyBinary();
  if (!binaryPath) {
    onChunk('Antigravity CLI (agy) is not installed on this host yet.', 'stderr');
    onDone(127);
    return () => {};
  }

  // Strictly shell: false so user prompts can never trigger shell injection
  const proc = spawn(binaryPath, ['-p', prompt], {
    cwd: WORKSPACE_ROOT,
    env: getEnv(),
    shell: false,
  });

  proc.stdout.on('data', (chunk: Buffer) => onChunk(chunk.toString('utf8'), 'stdout'));
  proc.stderr.on('data', (chunk: Buffer) => onChunk(chunk.toString('utf8'), 'stderr'));
  proc.on('close', (code) => onDone(code ?? 0));
  proc.on('error', (err) => {
    onChunk(err.message, 'stderr');
    onDone(1);
  });

  return () => {
    if (proc.exitCode === null) proc.kill('SIGTERM');
  };
}
