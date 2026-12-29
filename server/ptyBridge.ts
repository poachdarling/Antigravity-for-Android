import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import { WORKSPACE_ROOT } from './files.ts';

// Lightweight zero-compile Python PTY wrapper so we never need node-pty / C++ builds.
const PYTHON_PTY_SCRIPT = String.raw`
import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios

cols = int(sys.argv[1]) if len(sys.argv) > 1 else 80
rows = int(sys.argv[2]) if len(sys.argv) > 2 else 24
cwd = sys.argv[3] if len(sys.argv) > 3 else os.getcwd()

pid, master_fd = pty.fork()
if pid == 0:
    try:
        os.chdir(cwd)
    except Exception:
        pass
    env = os.environ.copy()
    env["TERM"] = "xterm-256color"
    env["COLORTERM"] = "truecolor"
    env.setdefault("TERM_PROGRAM", "ForgeDroid")
    home = env.get("HOME", os.path.expanduser("~"))
    env["HOME"] = home
    env.setdefault("XDG_CONFIG_HOME", os.path.join(home, ".config"))
    env.setdefault("XDG_DATA_HOME", os.path.join(home, ".local", "share"))
    local_bin = os.path.join(home, ".local", "bin")
    env["PATH"] = f"{local_bin}:{env.get('PATH', '/usr/local/bin:/usr/bin:/bin')}"
    env["FORGEDROID_TARGET_ARCH"] = "arm64-v8a"
    env["PS1"] = r"\[\033[36m\]forgedroid\[\033[0m\]:\[\033[33m\]\w\[\033[0m\]\$ "
    shell = "/usr/bin/bash" if os.path.exists("/usr/bin/bash") else "/bin/bash"
    if not os.path.exists(shell):
        shell = "/bin/sh"
    os.execvpe(shell, [shell, "--noprofile", "--norc", "-i"], env)

def set_winsize(fd, r, c):
    try:
        ws = struct.pack("HHHH", max(4, r), max(10, c), 0, 0)
        fcntl.ioctl(fd, termios.TIOCSWINSZ, ws)
        os.kill(pid, signal.SIGWINCH)
    except Exception:
        pass

set_winsize(master_fd, rows, cols)

stdin_fd = sys.stdin.fileno()
in_buf = b""
out_fd = sys.stdout.fileno()

try:
    while True:
        rlist, _, _ = select.select([master_fd, stdin_fd], [], [], 0.1)
        if master_fd in rlist:
            try:
                data = os.read(master_fd, 4096)
                if not data:
                    break
                os.write(out_fd, data)
            except OSError:
                break
        if stdin_fd in rlist:
            chunk = os.read(stdin_fd, 4096)
            if not chunk:
                break
            in_buf += chunk
            while b"\n" in in_buf:
                line, in_buf = in_buf.split(b"\n", 1)
                if not line:
                    continue
                try:
                    msg = json.loads(line.decode("utf-8", "ignore"))
                    t = msg.get("t")
                    if t == "i":
                        d = msg.get("d", "")
                        os.write(master_fd, d.encode("utf-8"))
                    elif t == "r":
                        set_winsize(master_fd, int(msg.get("r", 24)), int(msg.get("c", 80)))
                    elif t == "k":
                        try:
                            os.kill(pid, signal.SIGTERM)
                        except Exception:
                            pass
                except Exception:
                    pass
        res_pid, _ = os.waitpid(pid, os.WNOHANG)
        if res_pid == pid:
            break
finally:
    try:
        os.close(master_fd)
    except Exception:
        pass
`;

export interface TerminalSessionInfo {
  id: string;
  title: string;
  status: 'running' | 'exited';
  exitCode: number | null;
  createdAt: string;
  cwd: string;
  hostArch: string;
}

const MAX_SCROLLBACK = 120_000;

export class TerminalSession extends EventEmitter {
  public readonly id: string;
  public title: string;
  public status: 'running' | 'exited' = 'running';
  public exitCode: number | null = null;
  public readonly createdAt: string;
  public readonly cwd: string;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private scrollback: string = '';

  constructor(id: string, title: string, cols = 80, rows = 24) {
    super();
    this.id = id;
    this.title = title;
    this.createdAt = new Date().toISOString();
    this.cwd = WORKSPACE_ROOT;
    this.spawnShell(cols, rows);
  }

  private spawnShell(cols: number, rows: number) {
    this.status = 'running';
    this.exitCode = null;
    const proc = spawn('python3', ['-u', '-c', PYTHON_PTY_SCRIPT, String(cols), String(rows), this.cwd], {
      cwd: this.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONUNBUFFERED: '1',
      },
    });
    this.proc = proc;

    const appendOutput = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      this.scrollback += text;
      if (this.scrollback.length > MAX_SCROLLBACK) {
        this.scrollback = this.scrollback.slice(this.scrollback.length - MAX_SCROLLBACK);
      }
      this.emit('output', text);
    };

    proc.stdout.on('data', appendOutput);
    proc.stderr.on('data', appendOutput);

    proc.on('close', (code) => {
      this.status = 'exited';
      this.exitCode = code ?? 0;
      const notice = `\r\n[Session exited with code ${this.exitCode}]\r\n`;
      this.scrollback += notice;
      this.emit('output', notice);
      this.emit('exit', this.exitCode);
    });

    proc.on('error', (err) => {
      this.status = 'exited';
      this.exitCode = -1;
      const notice = `\r\n[Terminal spawn error: ${err.message}]\r\n`;
      this.scrollback += notice;
      this.emit('output', notice);
      this.emit('exit', -1);
    });
  }

  public write(data: string) {
    if (!this.proc || this.status !== 'running') return;
    try {
      this.proc.stdin.write(JSON.stringify({ t: 'i', d: data }) + '\n');
    } catch {
      // Pipe closed
    }
  }

  public resize(cols: number, rows: number) {
    if (!this.proc || this.status !== 'running') return;
    try {
      this.proc.stdin.write(JSON.stringify({ t: 'r', c: cols, r: rows }) + '\n');
    } catch {
      // Pipe closed
    }
  }

  public restart(cols = 80, rows = 24) {
    this.kill();
    this.scrollback = '';
    this.spawnShell(cols, rows);
  }

  public clearBuffer() {
    this.scrollback = '';
  }

  public getScrollback(): string {
    return this.scrollback;
  }

  public kill() {
    if (this.proc) {
      try {
        this.proc.stdin.write(JSON.stringify({ t: 'k' }) + '\n');
        this.proc.kill('SIGTERM');
      } catch {
        // Already exited
      }
      this.proc = null;
    }
  }

  public info(): TerminalSessionInfo {
    return {
      id: this.id,
      title: this.title,
      status: this.status,
      exitCode: this.exitCode,
      createdAt: this.createdAt,
      cwd: this.cwd,
      hostArch: `${os.platform()}/${os.arch()}`,
    };
  }
}

export class TerminalManager {
  private sessions = new Map<string, TerminalSession>();
  private counter = 1;

  public getOrCreate(id?: string, title?: string, cols = 80, rows = 24): TerminalSession {
    if (id && this.sessions.has(id)) {
      return this.sessions.get(id)!;
    }
    const newId = id || `term-${Date.now()}-${this.counter}`;
    const newTitle = title || `Ubuntu ${this.counter}`;
    this.counter += 1;
    const session = new TerminalSession(newId, newTitle, cols, rows);
    this.sessions.set(newId, session);
    return session;
  }

  public get(id: string): TerminalSession | undefined {
    return this.sessions.get(id);
  }

  public list(): TerminalSessionInfo[] {
    return Array.from(this.sessions.values()).map((s) => s.info());
  }

  public close(id: string): boolean {
    const s = this.sessions.get(id);
    if (!s) return false;
    s.kill();
    this.sessions.delete(id);
    return true;
  }

  public shutdown() {
    for (const s of this.sessions.values()) {
      s.kill();
    }
    this.sessions.clear();
  }
}

export async function runOneShotCommand(command: string, timeoutMs = 20_000): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve) => {
    const proc = spawn('/bin/bash', ['-lc', command], {
      cwd: WORKSPACE_ROOT,
      env: {
        ...process.env,
        PATH: `${os.homedir()}/.local/bin:${process.env.PATH || '/usr/local/bin:/usr/bin:/bin'}`,
        FORGEDROID_TARGET_ARCH: 'arm64-v8a',
      },
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve({
        stdout,
        stderr: stderr + `\n[Timed out after ${timeoutMs}ms]`,
        exitCode: 124,
      });
    }, timeoutMs);

    proc.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < 64_000) stdout += chunk.toString('utf8');
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 32_000) stderr += chunk.toString('utf8');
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
