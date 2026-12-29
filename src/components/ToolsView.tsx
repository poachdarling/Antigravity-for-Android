import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  ExternalLink,
  FileCode2,
  Globe,
  Play,
  RefreshCw,
  Search,
  Terminal,
  X,
} from 'lucide-react';
import type { ProviderProfile, ToolRuntimeState } from '../types';
import { AntigravityAuthCard } from './AntigravityAuthCard';
import { AntigravityBridgeCard } from './AntigravityBridgeCard';

interface ToolsViewProps {
  onLaunchInTerminal: (cmd: string) => void;
  onInspectScript: (scriptName: string) => void;
  activeProfile?: ProviderProfile;
  activeApiKey?: string;
}

interface QuickActionResult {
  title: string;
  content: string;
}

export const ToolsView: React.FC<ToolsViewProps> = ({
  onLaunchInTerminal,
  onInspectScript,
  activeProfile,
  activeApiKey,
}) => {
  const [hostArch, setHostArch] = useState('checking…');
  const [hostOs, setHostOs] = useState('');
  const [tools, setTools] = useState<ToolRuntimeState[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [logModal, setLogModal] = useState<{ name: string; lines: string[]; done: boolean; exitCode: number | null } | null>(null);

  // Interactive quick-action panels
  const [craftPath, setCraftPath] = useState('.');
  const [craftMode, setCraftMode] = useState<'clean-room' | 'deep'>('clean-room');
  const [reaPath, setReaPath] = useState('.');
  const [camofoxUrl, setCamofoxUrl] = useState('https://example.com');
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionResult, setActionResult] = useState<QuickActionResult | null>(null);

  const fetchTools = useCallback(async (attempt = 0) => {
    setLoading(true);
    if (attempt === 0) setFetchError(null);
    try {
      const resp = await fetch('/api/tools');
      if (!resp.ok) {
        throw new Error(`Server returned HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as { hostArch: string; hostOs: string; tools: ToolRuntimeState[] };
      setHostArch(data.hostArch);
      setHostOs(data.hostOs);
      setTools(data.tools);
      setFetchError(null);
    } catch (err) {
      if (attempt < 1) {
        await new Promise((r) => setTimeout(r, 1200));
        await fetchTools(attempt + 1);
        return;
      }
      setHostArch('unavailable');
      setFetchError(
        err instanceof Error
          ? `Could not reach backend tool API (${err.message}). Wait a moment if the server is restarting, then tap Refresh.`
          : 'Could not reach backend tool API.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchTools();
  }, [fetchTools]);

  const installTool = async (tool: ToolRuntimeState) => {
    if (installingId) return;
    setInstallingId(tool.id);
    setLogModal({ name: tool.name, lines: [], done: false, exitCode: null });

    try {
      const resp = await fetch(`/api/tools/${encodeURIComponent(tool.id)}/install`, { method: 'POST' });
      const reader = resp.body?.getReader();
      if (!reader) {
        setLogModal((prev) => (prev ? { ...prev, done: true, exitCode: 1, lines: [...prev.lines, 'No stream body returned.'] } : null));
        return;
      }

      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const events = buf.split('\n\n');
        buf = events.pop() || '';
        for (const chunk of events) {
          const eventMatch = chunk.match(/^event:\s*(.+)$/m);
          const dataMatch = chunk.match(/^data:\s*(.+)$/m);
          if (!dataMatch) continue;
          const evName = eventMatch ? eventMatch[1].trim() : 'message';
          try {
            const payload = JSON.parse(dataMatch[1]) as { line?: string; exitCode?: number };
            if (evName === 'log' && payload.line) {
              setLogModal((prev) => (prev ? { ...prev, lines: [...prev.lines, payload.line!] } : null));
            } else if (evName === 'done') {
              setLogModal((prev) =>
                prev ? { ...prev, done: true, exitCode: payload.exitCode ?? 0 } : null
              );
            }
          } catch {
            // Ignore malformed SSE chunk
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Install request failed.';
      setLogModal((prev) => (prev ? { ...prev, done: true, exitCode: 1, lines: [...prev.lines, msg] } : null));
    } finally {
      setInstallingId(null);
      void fetchTools();
    }
  };

  const installCoreAll = async () => {
    const coreIds = ['ubuntu-arm64', 'node-arm64', 'antigravity', 'craft-anything', 'rea'];
    for (const id of coreIds) {
      const t = tools.find((x) => x.id === id);
      if (t) await installTool(t);
    }
  };

  const runCraftStudy = async () => {
    setActionBusy('craft');
    try {
      const resp = await fetch('/api/tools/craft/study', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: craftPath, mode: craftMode }),
      });
      const data = await resp.json();
      setActionResult({ title: `Craft Anything (${craftMode})`, content: JSON.stringify(data, null, 2) });
    } catch (err) {
      setActionResult({
        title: `Craft Anything (${craftMode}) — Error`,
        content: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setActionBusy(null);
    }
  };

  const runReaInspect = async () => {
    setActionBusy('rea');
    try {
      const resp = await fetch('/api/tools/rea/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: reaPath }),
      });
      const data = await resp.json();
      setActionResult({ title: 'REA Evidence Report', content: JSON.stringify(data, null, 2) });
    } catch (err) {
      setActionResult({
        title: 'REA Evidence Report — Error',
        content: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setActionBusy(null);
    }
  };

  const runCamofoxSnap = async () => {
    setActionBusy('camofox');
    try {
      const resp = await fetch('/api/tools/camofox/snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: camofoxUrl }),
      });
      const data = await resp.json();
      setActionResult({ title: 'Camofox Accessibility Snapshot', content: JSON.stringify(data, null, 2) });
    } catch (err) {
      setActionResult({
        title: 'Camofox Accessibility Snapshot — Error',
        content: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setActionBusy(null);
    }
  };

  const statusLabel = (s: ToolRuntimeState['status']) => {
    if (s === 'installed') return 'Installed';
    if (s === 'installing') return 'Installing';
    if (s === 'failed') return 'Needs Attention';
    return 'Not installed';
  };

  const statusColor = (s: ToolRuntimeState['status']) => {
    if (s === 'installed') return 'text-emerald-400';
    if (s === 'installing') return 'text-[#F59E0B]';
    if (s === 'failed') return 'text-red-400';
    return 'text-[#98A2B3]';
  };

  return (
    <div className="h-full overflow-y-auto bg-[#090B0E] px-4 py-5 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Header & Architecture Banner */}
        <div className="flex flex-col gap-4 border-b border-[#232A36] pb-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-[#F2F4F8]">
              ARM64 Prebuilt Toolchain
            </h2>
            <p className="mt-1 text-sm text-[#98A2B3]">
              Target Android ABI: <span className="font-mono text-[#22D3EE]">arm64-v8a / aarch64</span>
              <span aria-hidden="true" className="mx-1.5 text-[#667085]">·</span>
              Live preview host: <span className="font-mono text-[#D1D5DB]">{hostArch}</span>
              {hostOs ? ` (${hostOs})` : ''}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchTools()}
              disabled={loading}
              className="flex min-h-[42px] items-center gap-1.5 rounded-lg border border-[#232A36] bg-[#12161D] px-3.5 text-xs font-medium text-[#D1D5DB] whitespace-nowrap hover:bg-[#171C25]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => void installCoreAll()}
              disabled={Boolean(installingId) || loading}
              className="flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#F59E0B] px-4 text-xs font-semibold text-[#090B0E] whitespace-nowrap hover:opacity-90 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Setup Core Tools</span>
            </button>
          </div>
        </div>

        {/* Inline Backend Error Banner */}
        {fetchError && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-200">
            <span>{fetchError}</span>
            <button
              type="button"
              onClick={() => void fetchTools(0)}
              className="shrink-0 rounded-lg border border-red-400/40 bg-[#090B0E] px-3 py-1.5 font-medium text-red-200 hover:bg-red-500/20"
            >
              Retry
            </button>
          </div>
        )}

        {/* Antigravity Google Sign-In & Auth Card */}
        <AntigravityAuthCard
          onLaunchTerminal={onLaunchInTerminal}
          onInstallAgy={() => {
            const agy = tools.find((t) => t.id === 'antigravity');
            if (agy) void installTool(agy);
          }}
        />

        {/* MCP Tool Linker & OpenAI-Compatible Wrapper (agy-compat) */}
        <AntigravityBridgeCard
          onLaunchTerminal={onLaunchInTerminal}
          activeProfile={activeProfile}
          activeApiKey={activeApiKey}
        />

        {/* Tool Rows */}
        <div className="grid gap-3 md:grid-cols-2">
          {loading && tools.length === 0
            ? Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-44 animate-pulse rounded-xl border border-[#232A36] bg-[#12161D]" />
              ))
            : tools.map((tool) => (
                <div
                  key={tool.id}
                  className="flex flex-col justify-between gap-4 rounded-xl border border-[#232A36] bg-[#12161D] p-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="font-display text-base font-bold text-[#F2F4F8]">{tool.name}</h3>
                      <span className={`shrink-0 text-xs font-medium ${statusColor(tool.status)}`}>
                        {statusLabel(tool.status)}
                      </span>
                    </div>

                    <p className="text-xs leading-relaxed text-[#98A2B3]">{tool.shortDesc}</p>

                    <div className="space-y-0.5 pt-1 text-[11px] text-[#667085]">
                      <p className="truncate font-mono text-[#98A2B3]">{tool.binaryStrategy}</p>
                      <p>
                        {tool.targetArch}
                        <span aria-hidden="true" className="mx-1.5">·</span>
                        {tool.sizeEstimate}
                      </p>
                      <p className="truncate font-mono">{tool.versionOrPath}</p>
                    </div>

                    {tool.optInWarning && (
                      <p className="text-[11px] leading-snug text-[#F59E0B]">{tool.optInWarning}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-[#232A36] pt-3">
                    <button
                      type="button"
                      disabled={Boolean(installingId)}
                      onClick={() => void installTool(tool)}
                      className="flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#F59E0B] px-3 text-xs font-semibold text-[#090B0E] whitespace-nowrap hover:opacity-90 disabled:opacity-40"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{tool.status === 'installed' ? 'Re-verify' : 'Install'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onLaunchInTerminal(tool.launchCommand)}
                      className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#232A36] bg-[#090B0E] px-3 text-xs font-medium text-[#22D3EE] whitespace-nowrap hover:border-[#22D3EE]/50"
                    >
                      <Terminal className="h-3.5 w-3.5" />
                      <span>Launch</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onInspectScript(tool.arm64ScriptName)}
                      className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#232A36] bg-[#090B0E] px-3 text-xs font-medium text-[#98A2B3] whitespace-nowrap hover:text-[#F2F4F8]"
                    >
                      <FileCode2 className="h-3.5 w-3.5" />
                      <span>ARM64 Script</span>
                    </button>

                    <a
                      href={tool.repoUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open ${tool.name} source`}
                      className="ml-auto flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-[#667085] hover:text-[#F2F4F8]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>
              ))}
        </div>

        {/* Interactive Quick Workbenches */}
        <section className="space-y-3 border-t border-[#232A36] pt-6">
          <h3 className="font-display text-lg font-bold text-[#F2F4F8]">Direct Tool Runners</h3>
          <div className="grid gap-3 md:grid-cols-3">
            {/* Craft Anything */}
            <div className="space-y-3 rounded-xl border border-[#232A36] bg-[#12161D] p-4">
              <div>
                <p className="text-sm font-semibold text-[#F2F4F8]">Craft Anything Study</p>
                <p className="text-xs text-[#98A2B3]">Scan target in Clean-Room or Deep mode.</p>
              </div>
              <input
                type="text"
                value={craftPath}
                onChange={(e) => setCraftPath(e.target.value)}
                placeholder="Relative path (e.g. .)"
                className="min-h-[38px] w-full rounded-lg border border-[#232A36] bg-[#090B0E] px-3 font-mono text-xs text-[#F2F4F8] focus:border-[#22D3EE] focus:outline-none"
              />
              <div className="flex items-center gap-1 rounded-lg bg-[#090B0E] p-1">
                {(['clean-room', 'deep'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setCraftMode(mode)}
                    className={`flex-1 rounded-md py-1.5 text-xs font-medium whitespace-nowrap ${
                      craftMode === mode ? 'bg-[#171C25] text-[#22D3EE]' : 'text-[#667085]'
                    }`}
                  >
                    {mode === 'clean-room' ? 'Clean-Room' : 'Deep'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={actionBusy === 'craft'}
                onClick={() => void runCraftStudy()}
                className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#22D3EE] px-3 text-xs font-semibold text-[#090B0E] hover:opacity-90 disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{actionBusy === 'craft' ? 'Scanning…' : 'Run Study'}</span>
              </button>
            </div>

            {/* REA */}
            <div className="space-y-3 rounded-xl border border-[#232A36] bg-[#12161D] p-4">
              <div>
                <p className="text-sm font-semibold text-[#F2F4F8]">REA Evidence Analyzer</p>
                <p className="text-xs text-[#98A2B3]">Extract files, deps, entry points, and routes.</p>
              </div>
              <input
                type="text"
                value={reaPath}
                onChange={(e) => setReaPath(e.target.value)}
                placeholder="Relative path (e.g. src)"
                className="min-h-[38px] w-full rounded-lg border border-[#232A36] bg-[#090B0E] px-3 font-mono text-xs text-[#F2F4F8] focus:border-[#22D3EE] focus:outline-none"
              />
              <button
                type="button"
                disabled={actionBusy === 'rea'}
                onClick={() => void runReaInspect()}
                className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#22D3EE] px-3 text-xs font-semibold text-[#090B0E] hover:opacity-90 disabled:opacity-40"
              >
                <Search className="h-3.5 w-3.5" />
                <span>{actionBusy === 'rea' ? 'Analyzing…' : 'Analyze Target'}</span>
              </button>
            </div>

            {/* Camofox */}
            <div className="space-y-3 rounded-xl border border-[#232A36] bg-[#12161D] p-4">
              <div>
                <p className="text-sm font-semibold text-[#F2F4F8]">Camofox Snapshot</p>
                <p className="text-xs text-[#98A2B3]">Compact accessibility text + link refs.</p>
              </div>
              <input
                type="url"
                value={camofoxUrl}
                onChange={(e) => setCamofoxUrl(e.target.value)}
                placeholder="https://example.com"
                className="min-h-[38px] w-full rounded-lg border border-[#232A36] bg-[#090B0E] px-3 font-mono text-xs text-[#F2F4F8] focus:border-[#22D3EE] focus:outline-none"
              />
              <button
                type="button"
                disabled={actionBusy === 'camofox'}
                onClick={() => void runCamofoxSnap()}
                className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#22D3EE] px-3 text-xs font-semibold text-[#090B0E] hover:opacity-90 disabled:opacity-40"
              >
                <Globe className="h-3.5 w-3.5" />
                <span>{actionBusy === 'camofox' ? 'Fetching…' : 'Capture Snapshot'}</span>
              </button>
            </div>
          </div>

          {actionResult && (
            <div className="rounded-xl border border-[#232A36] bg-[#0D1015]">
              <div className="flex items-center justify-between border-b border-[#232A36] px-4 py-2.5">
                <span className="text-xs font-semibold text-[#22D3EE]">{actionResult.title}</span>
                <button
                  type="button"
                  onClick={() => setActionResult(null)}
                  className="rounded p-1 text-[#667085] hover:text-[#F2F4F8]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <pre className="max-h-72 overflow-auto p-4 font-mono text-[11px] leading-relaxed text-[#D1D5DB]">
                {actionResult.content}
              </pre>
            </div>
          )}
        </section>
      </div>

      {/* Live Streaming Install Log Sheet */}
      {logModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4">
          <div className="flex max-h-[82vh] w-full max-w-2xl flex-col rounded-t-2xl border border-[#232A36] bg-[#12161D] sm:rounded-xl">
            <div className="mx-auto my-2 h-1 w-10 rounded-full bg-[#323C4D] sm:hidden" />
            <div className="flex items-center justify-between border-b border-[#232A36] px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-[#F2F4F8]">{logModal.name}</p>
                <p className="text-xs text-[#98A2B3]">
                  {logModal.done
                    ? logModal.exitCode === 0
                      ? 'Completed cleanly'
                      : `Finished with exit code ${logModal.exitCode}`
                    : 'Streaming live output…'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLogModal(null)}
                className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-[#98A2B3] hover:bg-[#171C25] hover:text-[#F2F4F8]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="flex-1 overflow-auto bg-[#090B0E] p-4 font-mono text-[11.5px] leading-relaxed text-[#D1D5DB]">
              {logModal.lines.length === 0 ? 'Starting installer…' : logModal.lines.join('\n')}
            </pre>
            <div className="flex justify-end border-t border-[#232A36] px-4 py-3">
              <button
                type="button"
                onClick={() => setLogModal(null)}
                className="min-h-[40px] rounded-lg bg-[#171C25] px-4 text-xs font-medium text-[#F2F4F8] hover:bg-[#232A36]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
