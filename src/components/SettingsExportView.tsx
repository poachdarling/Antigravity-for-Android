import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  PlugZap,
  Plus,
  Smartphone,
  Terminal,
  Trash2,
  Wifi,
} from 'lucide-react';
import type { AndroidExportFile, ProviderProfile } from '../types';
import { DEFAULT_SYSTEM_PROMPT, PROVIDER_PRESETS } from '../utils/agentTools';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface SettingsExportViewProps {
  profiles: ProviderProfile[];
  activeProfileId: string;
  onSelectProfile: (id: string) => void;
  onSaveProfile: (profile: ProviderProfile) => void;
  onDeleteProfile: (id: string) => void;
  apiKey: string;
  onApiKeyChange: (key: string) => void;
  focusScript?: string | null;
  onFocusScriptConsumed?: () => void;
  onLaunchInTerminal?: (cmd: string) => void;
}

export const SettingsExportView: React.FC<SettingsExportViewProps> = ({
  profiles,
  activeProfileId,
  onSelectProfile,
  onSaveProfile,
  onDeleteProfile,
  apiKey,
  onApiKeyChange,
  focusScript,
  onFocusScriptConsumed,
  onLaunchInTerminal,
}) => {
  const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0];
  const [draft, setDraft] = useState<ProviderProfile>(activeProfile);
  const [testState, setTestState] = useState<{ busy: boolean; msg: string; ok?: boolean; models?: string[] }>({
    busy: false,
    msg: '',
  });
  const [exportFiles, setExportFiles] = useState<AndroidExportFile[]>([]);
  const [selectedFilePath, setSelectedFilePath] = useState<string>('app/build.gradle.kts');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [compatBusy, setCompatBusy] = useState(false);

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    setDraft(activeProfile);
  }, [activeProfile]);

  useEffect(() => {
    fetch('/api/android/files')
      .then((r) => r.json())
      .then((d: { files: AndroidExportFile[] }) => {
        setExportFiles(d.files || []);
      })
      .catch(() => {
        // Ignore transient fetch issue
      });
  }, []);

  useEffect(() => {
    if (!focusScript || exportFiles.length === 0) return;
    const match = exportFiles.find((f) => f.path.endsWith(focusScript));
    if (match) {
      setSelectedFilePath(match.path);
    }
    onFocusScriptConsumed?.();
  }, [focusScript, exportFiles, onFocusScriptConsumed]);

  const handleSave = () => {
    onSaveProfile(draft);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleAddProfile = () => {
    const id = `profile-${Date.now()}`;
    const created: ProviderProfile = {
      id,
      label: `Endpoint ${profiles.length + 1}`,
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'openai/gpt-4o-mini',
      systemPrompt: DEFAULT_SYSTEM_PROMPT,
      temperature: 0.3,
      maxTokens: 2048,
    };
    onSaveProfile(created);
    onSelectProfile(id);
  };

  const handleTest = async () => {
    setTestState({ busy: true, msg: 'Testing connection…' });
    try {
      const resp = await fetch('/api/agent/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: draft.baseUrl,
          apiKey,
          model: draft.model,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        modelCount?: number;
        models?: string[];
      };
      if (!resp.ok || !data.ok) {
        setTestState({ busy: false, ok: false, msg: data.error || `HTTP ${resp.status}` });
        return;
      }
      setTestState({
        busy: false,
        ok: true,
        msg: `Connected · ${data.modelCount ?? 0} models available`,
        models: data.models || [],
      });
    } catch (err) {
      setTestState({ busy: false, ok: false, msg: err instanceof Error ? err.message : 'Request failed.' });
    }
  };

  const handleApplyToCompat = async (launchAfter: boolean) => {
    setCompatBusy(true);
    setTestState({ busy: false, msg: '' });
    try {
      onSaveProfile(draft);
      const resp = await fetch('/api/antigravity/compat/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: true,
          baseUrl: draft.baseUrl,
          apiKey: apiKey.trim() || undefined,
          model: draft.model,
          label: draft.label,
        }),
      });
      const data = (await resp.json()) as { listenUrl?: string; error?: string };
      if (!resp.ok) {
        setTestState({ busy: false, ok: false, msg: data.error || `HTTP ${resp.status}` });
        return;
      }
      setTestState({
        busy: false,
        ok: true,
        msg: `Active in agy-compat (${data.listenUrl || '127.0.0.1:4410'})`,
      });
      if (launchAfter) {
        onLaunchInTerminal?.('agy-compat');
      }
    } catch (err) {
      setTestState({ busy: false, ok: false, msg: err instanceof Error ? err.message : 'Failed to enable agy-compat.' });
    } finally {
      setCompatBusy(false);
    }
  };

  const selectedFile = exportFiles.find((f) => f.path === selectedFilePath) || exportFiles[0];

  const handleCopyFile = async () => {
    if (!selectedFile) return;
    try {
      await navigator.clipboard.writeText(selectedFile.content);
      setCopiedPath(selectedFile.path);
      setTimeout(() => setCopiedPath(null), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#090B0E] px-4 py-5 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-8">
        {/* Section 1: OpenAI-Compatible BYOK Endpoint */}
        <section className="space-y-4">
          <div className="flex flex-col gap-3 border-b border-[#232A36] pb-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="font-display text-2xl font-bold tracking-tight text-[#F2F4F8]">
                Provider &amp; Model Settings
              </h2>
              <p className="mt-1 text-sm text-[#98A2B3]">
                Custom OpenAI-compatible endpoints powering <span className="font-mono text-[#F59E0B]">agy-compat</span> in the terminal. API keys stay strictly in session memory.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddProfile}
              className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-[#232A36] bg-[#12161D] px-3.5 text-xs font-medium text-[#F2F4F8] whitespace-nowrap hover:bg-[#171C25]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Profile</span>
            </button>
          </div>

          <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
            {/* Profile List */}
            <div className="space-y-1.5">
              {profiles.map((p) => {
                const active = p.id === activeProfile.id;
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 ${
                      active ? 'border-[#22D3EE]/50 bg-[#12161D]' : 'border-[#232A36] bg-[#0D1015]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectProfile(p.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-xs font-semibold text-[#F2F4F8]">{p.label}</p>
                      <p className="truncate font-mono text-[11px] text-[#667085]">{p.model}</p>
                    </button>
                    {profiles.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeleteProfile(p.id)}
                        aria-label={`Delete ${p.label}`}
                        className="rounded p-1 text-[#667085] hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Editor */}
            <div className="space-y-4 rounded-xl border border-[#232A36] bg-[#12161D] p-4">
              <div className="flex flex-wrap gap-1.5">
                {PROVIDER_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        label: preset.label,
                        baseUrl: preset.baseUrl,
                        model: preset.defaultModel,
                      }))
                    }
                    className="rounded-md border border-[#232A36] bg-[#090B0E] px-2.5 py-1.5 text-xs font-medium text-[#98A2B3] whitespace-nowrap hover:border-[#323C4D] hover:text-[#F2F4F8]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-xs text-[#98A2B3]">Profile Name</span>
                  <input
                    type="text"
                    value={draft.label}
                    onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                    className="min-h-[42px] w-full rounded-lg border border-[#232A36] bg-[#090B0E] px-3 text-sm text-[#F2F4F8] focus:border-[#22D3EE] focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-[#98A2B3]">Model ID</span>
                  <input
                    type="text"
                    value={draft.model}
                    onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                    placeholder="gpt-4o-mini"
                    className="min-h-[42px] w-full rounded-lg border border-[#232A36] bg-[#090B0E] px-3 font-mono text-xs text-[#F2F4F8] focus:border-[#22D3EE] focus:outline-none"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs text-[#98A2B3]">OpenAI-Compatible Base URL</span>
                <input
                  type="url"
                  value={draft.baseUrl}
                  onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                  placeholder="https://api.openai.com/v1"
                  className="min-h-[42px] w-full rounded-lg border border-[#232A36] bg-[#090B0E] px-3 font-mono text-xs text-[#F2F4F8] focus:border-[#22D3EE] focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#98A2B3]">API Key (active session memory only)</span>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => onApiKeyChange(e.target.value)}
                  placeholder="sk-…"
                  className="min-h-[42px] w-full rounded-lg border border-[#232A36] bg-[#090B0E] px-3 font-mono text-xs text-[#F2F4F8] focus:border-[#22D3EE] focus:outline-none"
                />
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-xs text-[#98A2B3]">Temperature ({draft.temperature.toFixed(1)})</span>
                  <input
                    type="range"
                    min="0"
                    max="1.5"
                    step="0.1"
                    value={draft.temperature}
                    onChange={(e) => setDraft({ ...draft, temperature: Number(e.target.value) })}
                    className="w-full accent-[#F59E0B]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-[#98A2B3]">Max Tokens</span>
                  <input
                    type="number"
                    min={128}
                    max={32768}
                    value={draft.maxTokens}
                    onChange={(e) => setDraft({ ...draft, maxTokens: Number(e.target.value) || 2048 })}
                    className="min-h-[40px] w-full rounded-lg border border-[#232A36] bg-[#090B0E] px-3 font-mono text-xs text-[#F2F4F8] focus:border-[#22D3EE] focus:outline-none"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs text-[#98A2B3]">System Prompt</span>
                <textarea
                  rows={3}
                  value={draft.systemPrompt}
                  onChange={(e) => setDraft({ ...draft, systemPrompt: e.target.value })}
                  className="w-full rounded-lg border border-[#232A36] bg-[#090B0E] px-3 py-2 text-xs leading-relaxed text-[#D1D5DB] focus:border-[#22D3EE] focus:outline-none"
                />
              </label>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSave}
                  className="flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#F59E0B] px-4 text-xs font-semibold text-[#090B0E] hover:opacity-90"
                >
                  {savedNotice ? <Check className="h-3.5 w-3.5" /> : null}
                  <span>{savedNotice ? 'Saved' : 'Save Profile'}</span>
                </button>
                <button
                  type="button"
                  disabled={testState.busy}
                  onClick={() => void handleTest()}
                  className="flex min-h-[42px] items-center gap-1.5 rounded-lg border border-[#232A36] bg-[#090B0E] px-4 text-xs font-medium text-[#22D3EE] hover:border-[#22D3EE]/50 disabled:opacity-40"
                >
                  <Wifi className="h-3.5 w-3.5" />
                  <span>{testState.busy ? 'Testing…' : 'Test Connection'}</span>
                </button>
                <button
                  type="button"
                  disabled={compatBusy}
                  onClick={() => void handleApplyToCompat(false)}
                  className="flex min-h-[42px] items-center gap-1.5 rounded-lg border border-[#F59E0B]/45 bg-[#F59E0B]/10 px-4 text-xs font-medium text-[#F59E0B] hover:bg-[#F59E0B]/20 disabled:opacity-40"
                >
                  <PlugZap className="h-3.5 w-3.5" />
                  <span>{compatBusy ? 'Applying…' : 'Use in agy-compat'}</span>
                </button>
                {onLaunchInTerminal && (
                  <button
                    type="button"
                    disabled={compatBusy}
                    onClick={() => void handleApplyToCompat(true)}
                    className="flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#22D3EE] px-4 text-xs font-semibold text-[#090B0E] hover:opacity-90 disabled:opacity-40"
                  >
                    <Terminal className="h-3.5 w-3.5" />
                    <span>Launch agy-compat</span>
                  </button>
                )}
                {testState.msg && (
                  <span className={`text-xs ${testState.ok ? 'text-emerald-400' : 'text-red-400'}`}>
                    {testState.msg}
                  </span>
                )}
              </div>

              {testState.models && testState.models.length > 0 && (
                <div className="space-y-1.5 border-t border-[#232A36] pt-3">
                  <p className="text-[11px] text-[#667085]">Detected models (tap to select)</p>
                  <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                    {testState.models.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, model: m }))}
                        className="rounded border border-[#232A36] bg-[#090B0E] px-2 py-1 font-mono text-[11px] text-[#D1D5DB] hover:border-[#22D3EE]"
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Section 2: Full Native Android ARM64 App Export */}
        <section className="space-y-4 border-t border-[#232A36] pt-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="font-display text-2xl font-bold tracking-tight text-[#F2F4F8]">
                Full Android ARM64 Project
              </h2>
              <p className="mt-1 text-sm text-[#98A2B3]">
                Optional Kotlin + Jetpack Compose (<code className="font-mono text-[#22D3EE]">arm64-v8a</code>) export bundle with rootless Ubuntu PRoot, prebuilt ARM64 scripts, MCP tool linker, <span className="font-mono text-[#D1D5DB]">agy-compat</span>, and a GitHub Actions workflow.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {!isInstalled && isInstallable && (
                <button
                  type="button"
                  onClick={() => void install()}
                  className="flex min-h-[42px] items-center gap-1.5 rounded-lg border border-[#232A36] bg-[#12161D] px-3.5 text-xs font-medium text-[#F2F4F8] whitespace-nowrap hover:bg-[#171C25]"
                >
                  <Smartphone className="h-3.5 w-3.5 text-[#22D3EE]" />
                  <span>Install Web App</span>
                </button>
              )}
              {!isInstalled && !isInstallable && isIOS && (
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(true)}
                  className="flex min-h-[42px] items-center gap-1.5 rounded-lg border border-[#232A36] bg-[#12161D] px-3.5 text-xs font-medium text-[#F2F4F8] whitespace-nowrap"
                >
                  <Smartphone className="h-3.5 w-3.5 text-[#22D3EE]" />
                  <span>Install on iOS</span>
                </button>
              )}
              <a
                href="/api/android/export.zip"
                download="ForgeDroid-ARM64-Android.zip"
                className="flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#22D3EE] px-4 text-xs font-semibold text-[#090B0E] whitespace-nowrap hover:opacity-90"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download Android ZIP</span>
              </a>
            </div>
          </div>

          <div className="grid overflow-hidden rounded-xl border border-[#232A36] bg-[#12161D] lg:grid-cols-[290px_1fr]">
            <div className="max-h-72 overflow-y-auto border-b border-[#232A36] lg:max-h-[460px] lg:border-b-0 lg:border-r">
              {exportFiles.map((file) => {
                const active = selectedFile?.path === file.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelectedFilePath(file.path)}
                    className={`flex w-full items-start gap-2.5 border-b border-[#232A36]/60 px-3 py-2.5 text-left transition-colors ${
                      active ? 'bg-[#171C25] text-[#22D3EE]' : 'text-[#D1D5DB] hover:bg-[#171C25]/50'
                    }`}
                  >
                    <FileCode2 className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" />
                    <div className="min-w-0">
                      <p className="truncate font-mono text-[11.5px] font-medium">{file.path}</p>
                      <p className="truncate text-[11px] text-[#667085]">{file.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex min-h-0 flex-col bg-[#090B0E]">
              <div className="flex items-center justify-between gap-2 border-b border-[#232A36] bg-[#0D1015] px-4 py-2">
                <span className="truncate font-mono text-xs text-[#D1D5DB]">
                  {selectedFile?.path || 'Loading project files…'}
                </span>
                {selectedFile && (
                  <button
                    type="button"
                    onClick={() => void handleCopyFile()}
                    className="flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[11px] text-[#98A2B3] hover:bg-[#171C25] hover:text-[#F2F4F8]"
                  >
                    {copiedPath === selectedFile.path ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                )}
              </div>
              <pre className="max-h-[420px] flex-1 overflow-auto p-4 font-mono text-[11.5px] leading-relaxed text-[#E5E7EB]">
                {selectedFile?.content || ''}
              </pre>
            </div>
          </div>
        </section>
      </div>

      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm space-y-3 rounded-xl border border-[#232A36] bg-[#12161D] p-5">
            <h3 className="font-display text-lg font-bold text-[#F2F4F8]">Add to Home Screen</h3>
            <p className="text-sm leading-relaxed text-[#98A2B3]">
              Open Safari&apos;s Share menu, scroll down, and tap Add to Home Screen to run ForgeDroid full-screen.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="min-h-[40px] w-full rounded-lg bg-[#171C25] text-xs font-semibold text-[#F2F4F8]"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
