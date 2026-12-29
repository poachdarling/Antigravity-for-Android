import React, { useEffect, useRef, useState } from 'react';
import { Bot, Download, FolderOpen, Settings2, TerminalSquare, Wrench, WifiOff } from 'lucide-react';
import type { ChatMessage, NavTab, ProviderProfile } from './types';
import { DEFAULT_PROFILES } from './utils/agentTools';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { AgentView } from './components/AgentView';
import { TerminalView } from './components/TerminalView';
import { ToolsView } from './components/ToolsView';
import { SettingsExportView } from './components/SettingsExportView';
import { FilesDrawer } from './components/FilesDrawer';

const PROFILES_STORAGE_KEY = 'forgedroid.profiles.v1';
const ACTIVE_PROFILE_KEY = 'forgedroid.activeProfile.v1';
const SPLIT_PCT_KEY = 'forgedroid.splitPct.v1';

function loadProfiles(): ProviderProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_STORAGE_KEY);
    if (!raw) return DEFAULT_PROFILES;
    const parsed = JSON.parse(raw) as ProviderProfile[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_PROFILES;
  } catch {
    return DEFAULT_PROFILES;
  }
}

function loadSplitPct(): number {
  try {
    const n = Number(localStorage.getItem(SPLIT_PCT_KEY));
    if (Number.isFinite(n) && n >= 24 && n <= 76) return n;
  } catch {
    // Storage unavailable
  }
  return 50;
}

export default function App() {
  const [tab, setTab] = useState<NavTab>('agent');
  const [profiles, setProfiles] = useState<ProviderProfile[]>(loadProfiles);
  const [activeProfileId, setActiveProfileId] = useState<string>(() => {
    const saved = localStorage.getItem(ACTIVE_PROFILE_KEY);
    const list = loadProfiles();
    return list.some((p) => p.id === saved) ? (saved as string) : list[0].id;
  });

  // BYOK API key stays strictly in React session memory (never persisted to localStorage)
  const [apiKey, setApiKey] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingCmd, setPendingCmd] = useState<{ id: number; cmd: string } | null>(null);
  const [focusScript, setFocusScript] = useState<string | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [insertSnippet, setInsertSnippet] = useState<{ id: number; text: string } | null>(null);
  const [splitPct, setSplitPct] = useState<number>(loadSplitPct);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [terminalMaximized, setTerminalMaximized] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const isOnline = useOnlineStatus();

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (ev: MediaQueryListEvent) => setIsDesktop(ev.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0];

  useEffect(() => {
    try {
      localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles));
      localStorage.setItem(ACTIVE_PROFILE_KEY, activeProfileId);
    } catch {
      // Storage unavailable
    }
  }, [profiles, activeProfileId]);

  useEffect(() => {
    try {
      localStorage.setItem(SPLIT_PCT_KEY, String(Math.round(splitPct)));
    } catch {
      // Storage unavailable
    }
  }, [splitPct]);

  const handleSaveProfile = (profile: ProviderProfile) => {
    setProfiles((prev) => {
      const exists = prev.some((p) => p.id === profile.id);
      if (exists) return prev.map((p) => (p.id === profile.id ? profile : p));
      return [...prev, profile];
    });
  };

  const handleUpdateActiveProfile = (patch: Partial<ProviderProfile>) => {
    setProfiles((prev) =>
      prev.map((p) => (p.id === activeProfileId ? { ...p, ...patch } : p))
    );
  };

  const handleDeleteProfile = (id: string) => {
    setProfiles((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((p) => p.id !== id);
      if (activeProfileId === id) setActiveProfileId(next[0].id);
      return next;
    });
  };

  const launchInTerminal = (cmd: string) => {
    setPendingCmd({ id: Date.now(), cmd });
    if (window.innerWidth < 1024) {
      setTab('terminal');
    } else if (tab !== 'agent' && tab !== 'terminal') {
      setTab('agent');
    }
  };

  const inspectArm64Script = (scriptName: string) => {
    setFocusScript(scriptName);
    setTab('settings');
  };

  const handleSplitPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (terminalMaximized) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingSplit(true);
  };

  const handleSplitPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit || !splitContainerRef.current) return;
    const rect = splitContainerRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(24, Math.min(76, pct)));
  };

  const handleSplitPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDraggingSplit(false);
  };

  const navItems: { id: NavTab; label: string; icon: typeof Bot }[] = [
    { id: 'agent', label: 'Agent', icon: Bot },
    { id: 'terminal', label: 'Terminal', icon: TerminalSquare },
    { id: 'tools', label: 'Tools', icon: Wrench },
    { id: 'settings', label: 'Export', icon: Settings2 },
  ];

  const showSplitCockpit = tab === 'agent' || tab === 'terminal';

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#090B0E] text-[#F2F4F8]">
      {/* Compact 3-Zone Top Bar */}
      <header className="pt-safe flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[#232A36] bg-[#0D1015] px-4">
        <button
          type="button"
          onClick={() => setTab('agent')}
          className="font-display text-lg font-bold tracking-tight text-[#F2F4F8] whitespace-nowrap shrink-0"
        >
          ForgeDroid
        </button>

        <nav className="hidden items-center gap-6 text-sm font-medium text-[#98A2B3] md:flex">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#F2F4F8] ${
                tab === item.id ? 'text-[#22D3EE]' : ''
              }`}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setFilesOpen(true)}
            className="flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors hover:text-[#F2F4F8]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>Files</span>
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href="/api/android/export.zip"
            download="ForgeDroid-ARM64-Android.zip"
            className="flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#F59E0B] px-3 text-xs font-semibold text-[#090B0E] whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
          >
            <Download className="h-3.5 w-3.5" />
            <span>ARM64 APK Zip</span>
          </a>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="relative min-h-0 flex-1 overflow-hidden">
        {showSplitCockpit ? (
          <div
            ref={splitContainerRef}
            className={`flex h-full min-h-0 flex-col lg:flex-row ${isDraggingSplit ? 'select-none' : ''}`}
          >
            {/* Agent Pane */}
            <div
              style={isDesktop && !terminalMaximized ? { flexBasis: `${splitPct}%` } : undefined}
              className={`min-h-0 min-w-0 flex-col ${
                terminalMaximized
                  ? 'hidden'
                  : tab === 'agent'
                  ? 'flex flex-1 lg:flex-none'
                  : 'hidden lg:flex lg:flex-none'
              }`}
            >
              <AgentView
                profiles={profiles}
                activeProfileId={activeProfileId}
                onSelectProfile={setActiveProfileId}
                apiKey={apiKey}
                onApiKeyChange={setApiKey}
                onUpdateActiveProfile={handleUpdateActiveProfile}
                messages={messages}
                setMessages={setMessages}
                onRunInTerminal={launchInTerminal}
                onOpenSettings={() => setTab('settings')}
                insertSnippet={insertSnippet}
                onSnippetConsumed={() => setInsertSnippet(null)}
              />
            </div>

            {/* Draggable Desktop Split Divider */}
            {!terminalMaximized && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize Agent and Terminal panes"
                title="Drag to shrink or widen terminal (double-click to reset 50/50)"
                onPointerDown={handleSplitPointerDown}
                onPointerMove={handleSplitPointerMove}
                onPointerUp={handleSplitPointerUp}
                onPointerCancel={handleSplitPointerUp}
                onDoubleClick={() => setSplitPct(50)}
                className={`group hidden w-2 shrink-0 cursor-col-resize items-center justify-center border-x border-[#232A36] transition-colors lg:flex ${
                  isDraggingSplit ? 'bg-[#22D3EE]/20' : 'bg-[#0D1015] hover:bg-[#171C25]'
                }`}
              >
                <div
                  className={`h-10 w-0.5 rounded-full transition-colors ${
                    isDraggingSplit ? 'bg-[#22D3EE]' : 'bg-[#323C4D] group-hover:bg-[#22D3EE]'
                  }`}
                />
              </div>
            )}

            {/* Live Terminal Pane */}
            <div
              className={`min-h-0 min-w-0 flex-1 flex-col ${
                terminalMaximized
                  ? 'flex h-full'
                  : tab === 'terminal'
                  ? 'flex h-full'
                  : 'hidden lg:flex'
              }`}
            >
              <TerminalView
                pendingCommand={pendingCmd}
                onPendingConsumed={() => setPendingCmd(null)}
                onOpenFiles={() => setFilesOpen(true)}
                maximized={terminalMaximized}
                onToggleMaximize={() => setTerminalMaximized((v) => !v)}
              />
            </div>
          </div>
        ) : tab === 'tools' ? (
          <ToolsView
            onLaunchInTerminal={launchInTerminal}
            onInspectScript={inspectArm64Script}
            activeProfile={activeProfile}
            activeApiKey={apiKey}
          />
        ) : (
          <SettingsExportView
            profiles={profiles}
            activeProfileId={activeProfileId}
            onSelectProfile={setActiveProfileId}
            onSaveProfile={handleSaveProfile}
            onDeleteProfile={handleDeleteProfile}
            apiKey={apiKey}
            onApiKeyChange={setApiKey}
            focusScript={focusScript}
            onFocusScriptConsumed={() => setFocusScript(null)}
          />
        )}
      </main>

      {/* Offline Banner */}
      {!isOnline && (
        <div className="flex items-center justify-center gap-2 border-t border-[#F59E0B]/40 bg-[#F59E0B]/15 px-3 py-1.5 text-xs font-medium text-[#F59E0B]">
          <WifiOff className="h-3.5 w-3.5" />
          <span>Offline — cached app shell active. Terminal and API endpoints require connection.</span>
        </div>
      )}

      {/* Mobile Android-Style Bottom Navigation Bar */}
      <nav
        aria-label="Primary mobile navigation"
        className="pb-safe grid h-[58px] shrink-0 grid-cols-4 border-t border-[#232A36] bg-[#12161D] md:hidden"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 transition-colors ${
                active ? 'text-[#22D3EE]' : 'text-[#98A2B3]'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span className="text-[10.5px] font-medium whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Workspace Files Slide-Over Drawer */}
      <FilesDrawer
        open={filesOpen}
        onClose={() => setFilesOpen(false)}
        onInsertIntoAgent={(text) => {
          setInsertSnippet({ id: Date.now(), text });
          setTab('agent');
        }}
      />
    </div>
  );
}
