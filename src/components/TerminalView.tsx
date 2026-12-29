import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import {
  Copy,
  Check,
  Plus,
  RotateCw,
  Trash2,
  X,
  FolderOpen,
  CornerDownLeft,
  Keyboard,
  Maximize2,
  Minimize2,
  Minus,
} from 'lucide-react';

interface TerminalViewProps {
  pendingCommand?: { id: number; cmd: string } | null;
  onPendingConsumed?: () => void;
  onOpenFiles?: () => void;
  compact?: boolean;
  maximized?: boolean;
  onToggleMaximize?: () => void;
}

interface TabState {
  id: string;
  title: string;
  connected: boolean;
  exited: boolean;
}

interface ExtraKeyDef {
  label: string;
  seq: string;
  modifier?: 'ctrl' | 'alt';
  span?: 2;
  title?: string;
}

const EXTRA_KEYS_ROW_1: ExtraKeyDef[] = [
  { label: 'ESC', seq: '\x1b', title: 'Escape' },
  { label: 'CTRL', seq: '', modifier: 'ctrl', title: 'Toggle Ctrl modifier' },
  { label: 'ALT', seq: '', modifier: 'alt', title: 'Toggle Alt modifier' },
  { label: 'TAB', seq: '\t', title: 'Tab / Autocomplete' },
  { label: '↑', seq: '\x1b[A', title: 'Arrow Up' },
  { label: '↓', seq: '\x1b[B', title: 'Arrow Down' },
  { label: '←', seq: '\x1b[D', title: 'Arrow Left' },
  { label: '→', seq: '\x1b[C', title: 'Arrow Right' },
];

const EXTRA_KEYS_ROW_2: ExtraKeyDef[] = [
  { label: 'ENTER', seq: '\r', span: 2, title: 'Send Enter' },
  { label: '/', seq: '/' },
  { label: '|', seq: '|' },
  { label: '~', seq: '~' },
  { label: '-', seq: '-' },
  { label: '^C', seq: '\x03', title: 'Interrupt (Ctrl+C)' },
  { label: '^D', seq: '\x04', title: 'EOF / Exit (Ctrl+D)' },
];

const FONT_SIZE_KEY = 'forgedroid.termFontSize.v1';
const MIN_FONT_SIZE = 10;
const MAX_FONT_SIZE = 20;

function loadInitialFontSize(): number {
  try {
    const raw = Number(localStorage.getItem(FONT_SIZE_KEY));
    if (Number.isFinite(raw) && raw >= MIN_FONT_SIZE && raw <= MAX_FONT_SIZE) {
      return raw;
    }
  } catch {
    // Storage unavailable
  }
  return typeof window !== 'undefined' && window.innerWidth < 640 ? 12 : 13;
}

function createTabId(index: number): string {
  return `fd-tab-${index}`;
}

export const TerminalView: React.FC<TerminalViewProps> = ({
  pendingCommand,
  onPendingConsumed,
  onOpenFiles,
  compact = false,
  maximized = false,
  onToggleMaximize,
}) => {
  const [tabs, setTabs] = useState<TabState[]>([
    { id: createTabId(1), title: 'Ubuntu 1', connected: false, exited: false },
  ]);
  const [activeId, setActiveId] = useState<string>(createTabId(1));
  const [inputLine, setInputLine] = useState('');
  const [showLineBar, setShowLineBar] = useState(false);
  const [ctrlArmed, setCtrlArmed] = useState(false);
  const [altArmed, setAltArmed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [fontSize, setFontSize] = useState<number>(loadInitialFontSize);
  const [dims, setDims] = useState<{ cols: number; rows: number }>({ cols: 80, rows: 24 });

  const counterRef = useRef(2);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const wsMapRef = useRef<Map<string, WebSocket>>(new Map());
  const xtermMapRef = useRef<Map<string, { term: XTerm; fit: FitAddon; mountedEl: HTMLDivElement }>>(new Map());
  const activeIdRef = useRef(activeId);
  const ctrlArmedRef = useRef(ctrlArmed);
  const altArmedRef = useRef(altArmed);
  const fontSizeRef = useRef(fontSize);
  const pendingQueueRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);

  activeIdRef.current = activeId;
  ctrlArmedRef.current = ctrlArmed;
  altArmedRef.current = altArmed;
  fontSizeRef.current = fontSize;

  const activeTab = useMemo(() => tabs.find((t) => t.id === activeId) || tabs[0], [tabs, activeId]);

  const sendRaw = (tabId: string, data: string) => {
    const ws = wsMapRef.current.get(tabId);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'input', data }));
      return true;
    }
    return false;
  };

  const sendResize = (tabId: string, cols: number, rows: number) => {
    const ws = wsMapRef.current.get(tabId);
    if (ws && ws.readyState === WebSocket.OPEN && cols > 0 && rows > 0) {
      ws.send(JSON.stringify({ type: 'resize', cols, rows }));
    }
  };

  const refitTab = (tabId: string) => {
    const entry = xtermMapRef.current.get(tabId);
    if (!entry) return;
    try {
      entry.fit.fit();
      setDims({ cols: entry.term.cols, rows: entry.term.rows });
      sendResize(tabId, entry.term.cols, entry.term.rows);
    } catch {
      // Ignore transient zero-size layout during pane transitions
    }
  };

  const ensureXTerm = (tabId: string) => {
    const existing = xtermMapRef.current.get(tabId);
    if (existing) return existing;

    const mountedEl = document.createElement('div');
    mountedEl.style.width = '100%';
    mountedEl.style.height = '100%';

    const term = new XTerm({
      cursorBlink: true,
      cursorStyle: 'block',
      fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: fontSizeRef.current,
      lineHeight: 1.25,
      allowProposedApi: true,
      convertEol: false,
      scrollback: 5000,
      theme: {
        background: '#090B0E',
        foreground: '#E5E7EB',
        cursor: '#22D3EE',
        cursorAccent: '#090B0E',
        selectionBackground: '#F59E0B44',
        black: '#171C25',
        red: '#F87171',
        green: '#34D399',
        yellow: '#FBBF24',
        blue: '#60A5FA',
        magenta: '#C084FC',
        cyan: '#22D3EE',
        white: '#E5E7EB',
        brightBlack: '#667085',
        brightRed: '#FCA5A5',
        brightGreen: '#6EE7B7',
        brightYellow: '#FDE68A',
        brightBlue: '#93C5FD',
        brightMagenta: '#D8B4FE',
        brightCyan: '#67E8F9',
        brightWhite: '#F9FAFB',
      },
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());

    term.onData((raw) => {
      let payload = raw;
      if (ctrlArmedRef.current && payload.length === 1) {
        const code = payload.toUpperCase().charCodeAt(0) - 64;
        if (code >= 1 && code <= 26) {
          payload = String.fromCharCode(code);
        }
        setCtrlArmed(false);
      } else if (altArmedRef.current && payload.length > 0) {
        payload = `\x1b${payload}`;
        setAltArmed(false);
      }
      sendRaw(tabId, payload);
    });

    // Respond to OSC 11 background color queries emitted by Antigravity TUI
    term.parser.registerOscHandler(11, (data) => {
      if (data === '?') {
        sendRaw(tabId, '\x1b]11;rgb:0909/0b0b/0e0e\x1b\\');
        return true;
      }
      return false;
    });

    const entry = { term, fit, mountedEl };
    xtermMapRef.current.set(tabId, entry);
    return entry;
  };

  const connectTab = (tabId: string) => {
    const existing = wsMapRef.current.get(tabId);
    if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const entry = ensureXTerm(tabId);
    const cols = Math.max(40, entry.term.cols || 80);
    const rows = Math.max(12, entry.term.rows || 24);
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws?session=${encodeURIComponent(tabId)}&cols=${cols}&rows=${rows}`);
    wsMapRef.current.set(tabId, ws);

    ws.onopen = () => {
      setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, connected: true, exited: false } : t)));
      refitTab(tabId);
      if (pendingQueueRef.current && activeIdRef.current === tabId) {
        const cmd = pendingQueueRef.current;
        pendingQueueRef.current = null;
        sendRaw(tabId, cmd.endsWith('\r') || cmd.endsWith('\n') ? cmd : `${cmd}\r`);
      }
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data as string) as {
          type: string;
          data?: string;
          scrollback?: string;
        };
        if (msg.type === 'init') {
          entry.term.reset();
          if (msg.scrollback) {
            entry.term.write(msg.scrollback);
          }
          setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, connected: true, exited: false } : t)));
        } else if (msg.type === 'output' && typeof msg.data === 'string') {
          entry.term.write(msg.data);
        } else if (msg.type === 'exit') {
          setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, exited: true } : t)));
        }
      } catch {
        // Ignore malformed frames
      }
    };

    ws.onclose = () => {
      setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, connected: false } : t)));
      if (wsMapRef.current.get(tabId) === ws) {
        wsMapRef.current.delete(tabId);
      }
    };
  };

  // Sync font size changes across all xterm tabs & refit active PTY immediately
  useEffect(() => {
    try {
      localStorage.setItem(FONT_SIZE_KEY, String(fontSize));
    } catch {
      // Storage unavailable
    }
    xtermMapRef.current.forEach((entry) => {
      entry.term.options.fontSize = fontSize;
    });
    if (activeIdRef.current) {
      requestAnimationFrame(() => refitTab(activeIdRef.current));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fontSize]);

  // Refit whenever maximized toggles or quick line bar opens/closes
  useEffect(() => {
    if (!activeIdRef.current) return;
    const id = requestAnimationFrame(() => refitTab(activeIdRef.current));
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maximized, showLineBar]);

  // Mount active xterm instance inside container & keep sized cleanly via rAF-debounced ResizeObserver
  useEffect(() => {
    const container = hostRef.current;
    if (!container || !activeTab) return;

    const entry = ensureXTerm(activeTab.id);
    container.innerHTML = '';
    container.appendChild(entry.mountedEl);

    if (!entry.term.element) {
      entry.term.open(entry.mountedEl);
    }

    const scheduleRefit = () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        refitTab(activeTab.id);
      });
    };

    requestAnimationFrame(() => {
      refitTab(activeTab.id);
      entry.term.focus();
    });

    const ro = new ResizeObserver(scheduleRefit);
    ro.observe(container);
    return () => {
      ro.disconnect();
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab?.id]);

  // Connect WebSockets for all open tabs
  useEffect(() => {
    tabs.forEach((t) => connectTab(t.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs.length]);

  // Cleanup on unmount
  useEffect(() => {
    const sockets = wsMapRef.current;
    const terms = xtermMapRef.current;
    return () => {
      sockets.forEach((ws) => ws.close());
      sockets.clear();
      terms.forEach((e) => e.term.dispose());
      terms.clear();
    };
  }, []);

  // Execute external launch commands (e.g., Launch agy, agy-linked, agy-compat)
  useEffect(() => {
    if (!pendingCommand || !activeTab) return;
    const normalized = pendingCommand.cmd.replace(/\n$/, '\r');
    const payload = normalized.endsWith('\r') ? normalized : `${normalized}\r`;
    const sent = sendRaw(activeTab.id, payload);
    if (!sent) {
      pendingQueueRef.current = payload;
    }
    const entry = xtermMapRef.current.get(activeTab.id);
    if (entry) {
      requestAnimationFrame(() => entry.term.focus());
    }
    onPendingConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCommand?.id, activeTab?.id]);

  const handleAddTab = () => {
    const idx = counterRef.current++;
    const id = createTabId(idx);
    setTabs((prev) => [...prev, { id, title: `Ubuntu ${idx}`, connected: false, exited: false }]);
    setActiveId(id);
  };

  const handleCloseTab = (tabId: string) => {
    if (tabs.length <= 1) return;
    wsMapRef.current.get(tabId)?.close();
    wsMapRef.current.delete(tabId);
    const entry = xtermMapRef.current.get(tabId);
    if (entry) {
      entry.term.dispose();
      xtermMapRef.current.delete(tabId);
    }
    void fetch(`/api/terminals/${encodeURIComponent(tabId)}`, { method: 'DELETE' }).catch(() => {
      // Ignore transient close error
    });
    const remaining = tabs.filter((t) => t.id !== tabId);
    setTabs(remaining);
    if (activeId === tabId) setActiveId(remaining[0].id);
  };

  const handleRestart = () => {
    if (!activeTab) return;
    const entry = xtermMapRef.current.get(activeTab.id);
    const ws = wsMapRef.current.get(activeTab.id);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'restart',
          cols: entry?.term.cols || 80,
          rows: entry?.term.rows || 24,
        })
      );
      entry?.term.focus();
    } else {
      connectTab(activeTab.id);
    }
  };

  const handleClear = () => {
    if (!activeTab) return;
    const entry = xtermMapRef.current.get(activeTab.id);
    entry?.term.clear();
    const ws = wsMapRef.current.get(activeTab.id);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'clear' }));
    }
    entry?.term.focus();
  };

  const handleCopy = async () => {
    if (!activeTab) return;
    const entry = xtermMapRef.current.get(activeTab.id);
    if (!entry) return;
    const selected = entry.term.getSelection();
    let text = selected;
    if (!text) {
      const buf = entry.term.buffer.active;
      const lines: string[] = [];
      for (let i = 0; i < buf.length; i++) {
        const line = buf.getLine(i)?.translateToString(true);
        if (line !== undefined) lines.push(line);
      }
      text = lines.join('\n').trimEnd();
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  const sendQuickLauncher = (cmd: string) => {
    if (!activeTab) return;
    sendRaw(activeTab.id, `${cmd}\r`);
    xtermMapRef.current.get(activeTab.id)?.term.focus();
  };

  const handleExtraKey = (key: ExtraKeyDef) => {
    if (!activeTab) return;
    if (key.modifier === 'ctrl') {
      setCtrlArmed((v) => !v);
      setAltArmed(false);
      xtermMapRef.current.get(activeTab.id)?.term.focus();
      return;
    }
    if (key.modifier === 'alt') {
      setAltArmed((v) => !v);
      setCtrlArmed(false);
      xtermMapRef.current.get(activeTab.id)?.term.focus();
      return;
    }
    sendRaw(activeTab.id, key.seq);
    setCtrlArmed(false);
    setAltArmed(false);
    xtermMapRef.current.get(activeTab.id)?.term.focus();
  };

  const submitCommand = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTab) return;
    let payload = inputLine;
    if (ctrlArmed && payload.length === 1) {
      const code = payload.toUpperCase().charCodeAt(0) - 64;
      if (code >= 1 && code <= 26) {
        sendRaw(activeTab.id, String.fromCharCode(code));
        setInputLine('');
        setCtrlArmed(false);
        return;
      }
    }
    if (altArmed && payload.length > 0) {
      payload = `\x1b${payload}`;
      setAltArmed(false);
    }
    sendRaw(activeTab.id, `${payload}\r`);
    setInputLine('');
    xtermMapRef.current.get(activeTab.id)?.term.focus();
  };

  const adjustFontSize = (delta: number) => {
    setFontSize((prev) => Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, prev + delta)));
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[#090B0E]">
      {/* Row 1: Fixed Tab Bar + Pinned Non-Shrinking Icon Controls */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-1 border-b border-[#232A36] bg-[#0D1015] px-2">
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const active = tab.id === activeTab?.id;
            return (
              <div
                key={tab.id}
                className={`flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors ${
                  active
                    ? 'border-[#22D3EE]/50 bg-[#12161D] text-[#F2F4F8]'
                    : 'border-transparent text-[#98A2B3] hover:bg-[#12161D]/60 hover:text-[#F2F4F8]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveId(tab.id)}
                  className="shrink-0 whitespace-nowrap"
                >
                  {tab.title}
                </button>
                {tabs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleCloseTab(tab.id)}
                    aria-label={`Close ${tab.title}`}
                    className="rounded p-0.5 text-[#667085] hover:text-[#F2F4F8]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={handleAddTab}
            title="New Terminal Tab"
            aria-label="New Terminal Tab"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#98A2B3] hover:bg-[#12161D] hover:text-[#22D3EE]"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>

        {/* Pinned action cluster: fixed width, never clips or shifts */}
        <div className="flex shrink-0 items-center gap-0.5 border-l border-[#232A36] pl-1.5">
          {onOpenFiles && (
            <button
              type="button"
              onClick={onOpenFiles}
              title="Browse Workspace Files"
              aria-label="Browse Workspace Files"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#98A2B3] hover:bg-[#12161D] hover:text-[#F2F4F8]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            title="Copy Terminal Output"
            aria-label="Copy Terminal Output"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#98A2B3] hover:bg-[#12161D] hover:text-[#F2F4F8]"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={handleClear}
            title="Clear Screen"
            aria-label="Clear Screen"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#98A2B3] hover:bg-[#12161D] hover:text-[#F2F4F8]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRestart}
            title="Restart Shell"
            aria-label="Restart Shell"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#98A2B3] hover:bg-[#12161D] hover:text-[#F59E0B]"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </button>
          {onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              title={maximized ? 'Restore Split View' : 'Maximize Terminal'}
              aria-label={maximized ? 'Restore Split View' : 'Maximize Terminal'}
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors ${
                maximized
                  ? 'bg-[#22D3EE]/15 text-[#22D3EE]'
                  : 'text-[#98A2B3] hover:bg-[#12161D] hover:text-[#22D3EE]'
              }`}
            >
              {maximized ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>
      </div>

      {/* Real Full-Screen xterm.js Viewport */}
      <div
        ref={hostRef}
        onClick={() => activeTab && xtermMapRef.current.get(activeTab.id)?.term.focus()}
        className={`relative min-h-0 flex-1 overflow-hidden bg-[#090B0E] p-1.5 ${compact ? 'min-h-[240px]' : ''}`}
      />

      {/* Quick Utility & Launcher Bar (always fits, zero horizontal clipping) */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-1.5 border-t border-[#232A36] bg-[#0B0E13] px-2">
        {/* Left: Zoom A- / size / A+ + Line Input toggle */}
        <div className="flex shrink-0 items-center gap-1">
          <div className="flex items-center rounded-md border border-[#232A36] bg-[#12161D]">
            <button
              type="button"
              onClick={() => adjustFontSize(-1)}
              disabled={fontSize <= MIN_FONT_SIZE}
              title="Decrease terminal font size"
              aria-label="Decrease font size"
              className="flex h-6 w-6 items-center justify-center text-[#98A2B3] hover:text-[#F2F4F8] disabled:opacity-35"
            >
              <Minus className="h-3 w-3" />
            </button>
            <span className="min-w-[22px] text-center font-mono text-[10px] font-medium text-[#D1D5DB] tabular-nums">
              {fontSize}
            </span>
            <button
              type="button"
              onClick={() => adjustFontSize(1)}
              disabled={fontSize >= MAX_FONT_SIZE}
              title="Increase terminal font size"
              aria-label="Increase font size"
              className="flex h-6 w-6 items-center justify-center text-[#98A2B3] hover:text-[#F2F4F8] disabled:opacity-35"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setShowLineBar((v) => !v);
              setTimeout(() => inputRef.current?.focus(), 40);
            }}
            title="Toggle quick line input bar"
            className={`flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[10.5px] font-medium whitespace-nowrap ${
              showLineBar
                ? 'border-[#22D3EE]/50 bg-[#171C25] text-[#22D3EE]'
                : 'border-[#232A36] bg-[#12161D] text-[#98A2B3] hover:text-[#F2F4F8]'
            }`}
          >
            <Keyboard className="h-3 w-3" />
            <span>Line</span>
          </button>
          <span className="hidden pl-1 font-mono text-[10px] text-[#667085] tabular-nums sm:inline">
            {dims.cols}×{dims.rows}
          </span>
        </div>

        {/* Right: Quick CLI Launchers */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => sendQuickLauncher('agy')}
            title="Launch Antigravity CLI (agy)"
            className="h-6 shrink-0 rounded-md border border-[#22D3EE]/40 bg-[#22D3EE]/10 px-2 font-mono text-[10.5px] font-medium text-[#22D3EE] whitespace-nowrap hover:bg-[#22D3EE]/20"
          >
            agy
          </button>
          <button
            type="button"
            onClick={() => sendQuickLauncher('agy-linked')}
            title="Launch agy with ForgeDroid MCP tools linked"
            className="h-6 shrink-0 rounded-md border border-[#232A36] bg-[#12161D] px-2 font-mono text-[10.5px] font-medium text-[#D1D5DB] whitespace-nowrap hover:border-[#22D3EE]/40 hover:text-[#22D3EE]"
          >
            linked
          </button>
          <button
            type="button"
            onClick={() => sendQuickLauncher('agy-compat')}
            title="Launch OpenAI-compatible CLI wrapper (agy-compat)"
            className="h-6 shrink-0 rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2 font-mono text-[10.5px] font-medium text-[#F59E0B] whitespace-nowrap hover:bg-[#F59E0B]/20"
          >
            compat
          </button>
        </div>
      </div>

      {/* Fitted 2-Row Extra Keys Grid — ALL buttons always visible, zero scrolling/shifting */}
      <div className="shrink-0 space-y-1 border-t border-[#232A36] bg-[#0D1015] p-1.5">
        <div className="grid grid-cols-8 gap-1">
          {EXTRA_KEYS_ROW_1.map((k) => {
            const armed = (k.modifier === 'ctrl' && ctrlArmed) || (k.modifier === 'alt' && altArmed);
            return (
              <button
                key={k.label}
                type="button"
                title={k.title}
                onClick={() => handleExtraKey(k)}
                className={`flex h-8 min-w-0 items-center justify-center rounded-md border font-mono text-[10.5px] font-medium whitespace-nowrap transition-colors ${
                  armed
                    ? 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#F59E0B]'
                    : 'border-[#232A36] bg-[#12161D] text-[#D1D5DB] hover:bg-[#171C25] active:bg-[#1F2633]'
                }`}
              >
                {k.label}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-8 gap-1">
          {EXTRA_KEYS_ROW_2.map((k) => (
            <button
              key={k.label}
              type="button"
              title={k.title}
              onClick={() => handleExtraKey(k)}
              className={`flex h-8 min-w-0 items-center justify-center rounded-md border font-mono text-[10.5px] font-medium whitespace-nowrap transition-colors ${
                k.span === 2 ? 'col-span-2' : ''
              } ${
                k.label === 'ENTER'
                  ? 'border-[#22D3EE]/35 bg-[#12161D] text-[#22D3EE] hover:bg-[#171C25]'
                  : k.label === '^C' || k.label === '^D'
                  ? 'border-[#232A36] bg-[#12161D] text-[#F59E0B] hover:bg-[#171C25]'
                  : 'border-[#232A36] bg-[#12161D] text-[#D1D5DB] hover:bg-[#171C25] active:bg-[#1F2633]'
              }`}
            >
              {k.label}
            </button>
          ))}
        </div>
      </div>

      {/* Optional Mobile Line Input Bar */}
      {showLineBar && (
        <form
          onSubmit={submitCommand}
          className="flex shrink-0 items-center gap-2 border-t border-[#232A36] bg-[#12161D] px-3 py-1.5"
        >
          <span className="shrink-0 font-mono text-sm font-semibold text-[#22D3EE]">$</span>
          <input
            ref={inputRef}
            type="text"
            value={inputLine}
            onChange={(e) => setInputLine(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Send full command line…"
            className="min-h-[36px] flex-1 bg-transparent font-mono text-sm text-[#F2F4F8] placeholder-[#667085] focus:outline-none"
          />
          <button
            type="submit"
            className="flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg bg-[#22D3EE] px-3 text-xs font-semibold text-[#090B0E] whitespace-nowrap"
          >
            <span>Send</span>
            <CornerDownLeft className="h-3.5 w-3.5" />
          </button>
        </form>
      )}
    </div>
  );
};
