import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Link2, PlugZap, RefreshCw, Terminal, ArrowDownToLine } from 'lucide-react';
import type { ProviderProfile } from '../types';

interface LinkedToolsStatus {
  linked: boolean;
  mcpServerPath: string;
  configPaths: string[];
  linkedServers: string[];
  detectedBinaries: Record<string, string | null>;
  agyLinkedBin: string | null;
  geminiMdPresent: boolean;
  writtenFiles?: string[];
}

interface CompatStatus {
  enabled: boolean;
  running: boolean;
  listenUrl: string;
  geminiCompatBaseUrl: string;
  openaiCompatBaseUrl: string;
  targetBaseUrl: string;
  targetModel: string;
  label: string;
  hasApiKey: boolean;
  requestCount: number;
  lastError: string | null;
  cliWrapperPath: string | null;
  envSnippet: string;
}

interface AntigravityBridgeCardProps {
  onLaunchTerminal: (cmd: string) => void;
  activeProfile?: ProviderProfile;
  activeApiKey?: string;
}

export const AntigravityBridgeCard: React.FC<AntigravityBridgeCardProps> = ({
  onLaunchTerminal,
  activeProfile,
  activeApiKey = '',
}) => {
  const [links, setLinks] = useState<LinkedToolsStatus | null>(null);
  const [compat, setCompat] = useState<CompatStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [linking, setLinking] = useState(false);
  const [savingCompat, setSavingCompat] = useState(false);
  const [copiedEnv, setCopiedEnv] = useState(false);
  const [linkMsg, setLinkMsg] = useState<string | null>(null);
  const [compatMsg, setCompatMsg] = useState<string | null>(null);
  const [compatError, setCompatError] = useState<string | null>(null);

  const [baseUrl, setBaseUrl] = useState(activeProfile?.baseUrl || 'https://api.openai.com/v1');
  const [model, setModel] = useState(activeProfile?.model || 'gpt-4o-mini');
  const [keyInput, setKeyInput] = useState(activeApiKey);

  const fetchStatus = useCallback(async () => {
    setLoading(true);
    try {
      const [lr, cr] = await Promise.all([
        fetch('/api/antigravity/links'),
        fetch('/api/antigravity/compat/status'),
      ]);
      if (lr.ok) {
        setLinks((await lr.json()) as LinkedToolsStatus);
      }
      if (cr.ok) {
        const cs = (await cr.json()) as CompatStatus;
        setCompat(cs);
        if (cs.targetBaseUrl && !activeProfile?.baseUrl) setBaseUrl(cs.targetBaseUrl);
        if (cs.targetModel && !activeProfile?.model) setModel(cs.targetModel);
      }
    } catch {
      // Quietly handle initial cold start; buttons let user retry
    } finally {
      setLoading(false);
    }
  }, [activeProfile?.baseUrl, activeProfile?.model]);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  const handleLinkAll = async () => {
    setLinking(true);
    setLinkMsg(null);
    try {
      const resp = await fetch('/api/antigravity/link-tools', { method: 'POST' });
      const data = (await resp.json()) as LinkedToolsStatus & { error?: string };
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setLinks(data);
      setLinkMsg(
        `Linked ${data.linkedServers.length} MCP server(s) and wrote GEMINI.md + agy-linked launcher.`
      );
    } catch (err) {
      setLinkMsg(err instanceof Error ? `Link failed: ${err.message}` : 'Link failed.');
    } finally {
      setLinking(false);
    }
  };

  const handleSyncActiveProfile = () => {
    if (!activeProfile) return;
    setBaseUrl(activeProfile.baseUrl);
    setModel(activeProfile.model);
    if (activeApiKey) setKeyInput(activeApiKey);
    setCompatMsg(`Loaded "${activeProfile.label}" — click Save & Start to apply.`);
    setCompatError(null);
  };

  const configureWrapper = async (enabled: boolean) => {
    setSavingCompat(true);
    setCompatMsg(null);
    setCompatError(null);
    try {
      const payload: Record<string, unknown> = {
        enabled,
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        label: activeProfile?.label || 'Custom OpenAI Endpoint',
      };
      if (keyInput.trim()) {
        payload.apiKey = keyInput.trim();
      }
      const resp = await fetch('/api/antigravity/compat/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await resp.json()) as CompatStatus & { error?: string };
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setCompat(data);
      setCompatMsg(
        enabled
          ? `Loopback wrapper live at ${data.listenUrl} → ${data.targetModel}`
          : 'Wrapper stopped (CLI script remains available).'
      );
    } catch (err) {
      setCompatError(err instanceof Error ? err.message : 'Unable to configure wrapper.');
    } finally {
      setSavingCompat(false);
    }
  };

  const handleCopyEnv = async () => {
    if (!compat?.envSnippet) return;
    try {
      await navigator.clipboard.writeText(compat.envSnippet);
      setCopiedEnv(true);
      setTimeout(() => setCopiedEnv(false), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  const binaryEntries = links
    ? Object.entries(links.detectedBinaries)
    : ([
        ['agy', null],
        ['craft-anything', null],
        ['rea-agents', null],
        ['camofox', null],
        ['agy-compat', null],
      ] as [string, string | null][]);

  return (
    <section className="grid gap-3 lg:grid-cols-2">
      {/* Card 1: MCP Linker — Craft Anything, REA, Camofox, Workspace -> agy */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-[#232A36] bg-[#12161D] p-4">
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-[#F2F4F8]">
                Linked Tools for Antigravity
              </h3>
              <p className="mt-0.5 text-xs text-[#98A2B3]">
                Binds Craft Anything, REA, Camofox, and workspace files into <span className="font-mono text-[#D1D5DB]">agy</span> via MCP.
              </p>
            </div>
            <span
              className={`shrink-0 text-xs font-medium ${
                links?.linked ? 'text-emerald-400' : 'text-[#98A2B3]'
              }`}
            >
              {loading ? 'Checking…' : links?.linked ? 'Linked' : 'Not linked'}
            </span>
          </div>

          {/* Detected Binaries Table */}
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg border border-[#232A36] bg-[#090B0E] p-3 text-[11px]">
            {binaryEntries.map(([name, binPath]) => (
              <div key={name} className="flex items-center justify-between gap-2 min-w-0">
                <span className="truncate font-mono text-[#D1D5DB]">{name}</span>
                <span className={`shrink-0 font-medium ${binPath ? 'text-emerald-400' : 'text-[#667085]'}`}>
                  {binPath ? 'Ready' : 'Missing'}
                </span>
              </div>
            ))}
          </div>

          <div className="space-y-0.5 text-[11px] text-[#98A2B3]">
            <p className="truncate">
              MCP servers:{' '}
              <span className="font-mono text-[#22D3EE]">
                {links?.linkedServers.length ? links.linkedServers.join(', ') : 'none yet'}
              </span>
            </p>
            <p>
              Workspace context:{' '}
              <span className={links?.geminiMdPresent ? 'text-emerald-400' : 'text-[#667085]'}>
                {links?.geminiMdPresent ? 'GEMINI.md synced' : 'Pending link'}
              </span>
              <span aria-hidden="true" className="mx-1.5 text-[#667085]">·</span>
              Launcher:{' '}
              <span className="font-mono text-[#D1D5DB]">
                {links?.agyLinkedBin ? 'agy-linked' : 'not written'}
              </span>
            </p>
          </div>

          {linkMsg && (
            <p className="text-[11px] leading-snug text-[#22D3EE]">{linkMsg}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-[#232A36] pt-3">
          <button
            type="button"
            disabled={linking}
            onClick={() => void handleLinkAll()}
            className="flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#F59E0B] px-3.5 text-xs font-semibold text-[#090B0E] whitespace-nowrap hover:opacity-90 disabled:opacity-40"
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>{linking ? 'Linking…' : links?.linked ? 'Re-link All Tools' : 'Link All Tools to agy'}</span>
          </button>

          <button
            type="button"
            onClick={() => onLaunchTerminal('agy-linked')}
            className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#232A36] bg-[#090B0E] px-3 text-xs font-medium text-[#22D3EE] whitespace-nowrap hover:border-[#22D3EE]/50"
          >
            <Terminal className="h-3.5 w-3.5" />
            <span>Launch agy-linked</span>
          </button>

          <button
            type="button"
            onClick={() => void fetchStatus()}
            title="Refresh linked tool status"
            aria-label="Refresh linked tool status"
            className="ml-auto flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-[#98A2B3] hover:bg-[#171C25] hover:text-[#F2F4F8]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Card 2: OpenAI-Compatible Wrapper (agy-compat loopback proxy + CLI) */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-[#232A36] bg-[#12161D] p-4">
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-[#F2F4F8]">
                Custom URL Wrapper (<span className="font-mono text-[#F59E0B]">agy-compat</span>)
              </h3>
              <p className="mt-0.5 text-xs text-[#98A2B3]">
                Local loopback proxy translating OpenAI-compatible & Gemini REST endpoints to your BYOK URL.
              </p>
            </div>
            <span
              className={`shrink-0 text-xs font-medium tabular-nums ${
                compat?.enabled && compat?.running ? 'text-emerald-400' : 'text-[#98A2B3]'
              }`}
            >
              {compat?.enabled && compat?.running ? 'Active' : 'Stopped'}
            </span>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#98A2B3]">Target Provider</span>
              {activeProfile && (
                <button
                  type="button"
                  onClick={handleSyncActiveProfile}
                  className="flex items-center gap-1 text-[11px] font-medium text-[#22D3EE] hover:underline whitespace-nowrap"
                >
                  <ArrowDownToLine className="h-3 w-3" />
                  <span>Use {activeProfile.label}</span>
                </button>
              )}
            </div>
            <input
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.openai.com/v1"
              className="min-h-[36px] w-full rounded-lg border border-[#232A36] bg-[#090B0E] px-3 font-mono text-xs text-[#F2F4F8] focus:border-[#F59E0B] focus:outline-none"
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="password"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                autoComplete="off"
                placeholder={compat?.hasApiKey ? 'Key loaded in RAM (leave blank to keep)' : 'API Key (RAM only)'}
                className="min-h-[36px] w-full rounded-lg border border-[#232A36] bg-[#090B0E] px-3 font-mono text-xs text-[#F2F4F8] focus:border-[#F59E0B] focus:outline-none"
              />
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="Model ID (e.g. gpt-4o-mini)"
                className="min-h-[36px] w-full rounded-lg border border-[#232A36] bg-[#090B0E] px-3 font-mono text-xs text-[#F2F4F8] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#98A2B3]">
            <span className="font-mono text-[#D1D5DB] tabular-nums">
              {compat?.listenUrl || 'http://127.0.0.1:4410'}
              <span aria-hidden="true" className="mx-1.5 text-[#667085]">·</span>
              {compat?.requestCount ?? 0} req
            </span>
            <button
              type="button"
              onClick={() => void handleCopyEnv()}
              className="flex items-center gap-1 text-[11px] font-medium text-[#98A2B3] hover:text-[#22D3EE]"
            >
              {copiedEnv ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              <span>{copiedEnv ? 'Copied env' : 'Copy env snippet'}</span>
            </button>
          </div>

          {(compatMsg || compat?.lastError || compatError) && (
            <p
              className={`text-[11px] leading-snug ${
                compatError || compat?.lastError ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {compatError || compat?.lastError || compatMsg}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-[#232A36] pt-3">
          <button
            type="button"
            disabled={savingCompat}
            onClick={() => void configureWrapper(true)}
            className="flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#F59E0B] px-3.5 text-xs font-semibold text-[#090B0E] whitespace-nowrap hover:opacity-90 disabled:opacity-40"
          >
            <PlugZap className="h-3.5 w-3.5" />
            <span>{savingCompat ? 'Saving…' : compat?.enabled ? 'Update Wrapper' : 'Start Wrapper'}</span>
          </button>

          {compat?.enabled && (
            <button
              type="button"
              disabled={savingCompat}
              onClick={() => void configureWrapper(false)}
              className="flex min-h-[38px] items-center rounded-lg border border-[#232A36] bg-[#090B0E] px-3 text-xs font-medium text-[#98A2B3] whitespace-nowrap hover:text-red-400"
            >
              Stop
            </button>
          )}

          <button
            type="button"
            onClick={() => onLaunchTerminal('agy-compat')}
            className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#232A36] bg-[#090B0E] px-3 text-xs font-medium text-[#22D3EE] whitespace-nowrap hover:border-[#22D3EE]/50"
          >
            <Terminal className="h-3.5 w-3.5" />
            <span>Launch agy-compat</span>
          </button>
        </div>
      </div>
    </section>
  );
};
