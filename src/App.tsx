import { useEffect, useState } from 'react';
import { Download, FolderOpen, Settings2, Smartphone, TerminalSquare, Wrench, WifiOff } from 'lucide-react';
import type { NavTab, ProviderProfile } from './types';
import { DEFAULT_PROFILES } from './utils/agentTools';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall';
import { TerminalView } from './components/TerminalView';
import { ToolsView } from './components/ToolsView';
import { SettingsExportView } from './components/SettingsExportView';
import { FilesDrawer } from './components/FilesDrawer';

const PROFILES_STORAGE_KEY = 'forgedroid.profiles.v1';
const ACTIVE_PROFILE_KEY = 'forgedroid.activeProfile.v1';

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

export default function App() {
  const [tab, setTab] = useState<NavTab>('terminal');
  const [profiles, setProfiles] = useState<ProviderProfile[]>(loadProfiles);
  const [activeProfileId, setActiveProfileId] = useState<string>(() => {
    const saved = localStorage.getItem(ACTIVE_PROFILE_KEY);
    const list = loadProfiles();
    return list.some((p) => p.id === saved) ? (saved as string) : list[0].id;
  });

  // BYOK API key stays strictly in React session memory (never persisted to localStorage)
  const [apiKey, setApiKey] = useState('');
  const [pendingCmd, setPendingCmd] = useState<{ id: number; cmd: string } | null>(null);
  const [focusScript, setFocusScript] = useState<string | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);

  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, install } = usePWAInstall();

  const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0];

  useEffect(() => {
    try {
      localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles));
      localStorage.setItem(ACTIVE_PROFILE_KEY, activeProfileId);
    } catch {
      // Storage unavailable
    }
  }, [profiles, activeProfileId]);

  const handleSaveProfile = (profile: ProviderProfile) => {
    setProfiles((prev) => {
      const exists = prev.some((p) => p.id === profile.id);
      if (exists) return prev.map((p) => (p.id === profile.id ? profile : p));
      return [...prev, profile];
    });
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
    setTab('terminal');
  };

  const inspectArm64Script = (scriptName: string) => {
    setFocusScript(scriptName);
    setTab('settings');
  };

  const navItems: { id: NavTab; label: string; icon: typeof TerminalSquare }[] = [
    { id: 'terminal', label: 'Terminal', icon: TerminalSquare },
    { id: 'tools', label: 'Tools', icon: Wrench },
    { id: 'settings', label: 'Export', icon: Settings2 },
  ];

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#090B0E] text-[#F2F4F8]">
      {/* Compact 3-Zone Top Bar */}
      <header className="pt-safe flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[#232A36] bg-[#0D1015] px-4">
        <button
          type="button"
          onClick={() => setTab('terminal')}
          className="font-display text-lg font-bold tracking-tight text-[#F2F4F8] whitespace-nowrap shrink-0"
        >
          ForgeDroid
        </button>

        <nav className="hidden items-center gap-7 text-sm font-medium text-[#98A2B3] md:flex">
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
          {!isInstalled && isInstallable ? (
            <button
              type="button"
              onClick={() => void install()}
              className="flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#22D3EE] px-3 text-xs font-semibold text-[#090B0E] whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>Install App</span>
            </button>
          ) : (
            <a
              href="/api/android/export.zip"
              download="ForgeDroid-ARM64-Android.zip"
              className="flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#F59E0B] px-3 text-xs font-semibold text-[#090B0E] whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
            >
              <Download className="h-3.5 w-3.5" />
              <span>ARM64 Zip</span>
            </a>
          )}
        </div>
      </header>

      {/* Main Content Area — Terminal stays mounted so shells/agy never disconnect on tab switch */}
      <main className="relative min-h-0 flex-1 overflow-hidden">
        <div className={tab === 'terminal' ? 'h-full w-full' : 'hidden'}>
          <TerminalView
            pendingCommand={pendingCmd}
            onPendingConsumed={() => setPendingCmd(null)}
            onOpenFiles={() => setFilesOpen(true)}
            visible={tab === 'terminal'}
          />
        </div>

        {tab === 'tools' && (
          <ToolsView
            onLaunchInTerminal={launchInTerminal}
            onInspectScript={inspectArm64Script}
            activeProfile={activeProfile}
            activeApiKey={apiKey}
          />
        )}

        {tab === 'settings' && (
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
            onLaunchInTerminal={launchInTerminal}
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

      {/* Clean 3-Tab Mobile Navigation Bar */}
      <nav
        aria-label="Primary mobile navigation"
        className="pb-safe grid h-[58px] shrink-0 grid-cols-3 border-t border-[#232A36] bg-[#12161D] md:hidden"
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
              <span className="text-[11px] font-medium whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Workspace Files Slide-Over Drawer */}
      <FilesDrawer
        open={filesOpen}
        onClose={() => setFilesOpen(false)}
        onRunInTerminal={launchInTerminal}
      />
    </div>
  );
}
