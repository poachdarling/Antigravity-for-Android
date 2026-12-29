import React, { useEffect, useRef, useState } from 'react';
import { Send, ShieldCheck, Zap, Play, X, Terminal, ChevronDown, ChevronRight, Trash2, KeyRound } from 'lucide-react';
import type { AgentToolCall, ChatMessage, ProviderProfile } from '../types';
import { AGENT_TOOL_DEFINITIONS, PROVIDER_PRESETS } from '../utils/agentTools';
import { AntigravityAuthCard } from './AntigravityAuthCard';

interface AgentViewProps {
  profiles: ProviderProfile[];
  activeProfileId: string;
  onSelectProfile: (id: string) => void;
  apiKey: string;
  onApiKeyChange: (key: string) => void;
  onUpdateActiveProfile: (patch: Partial<ProviderProfile>) => void;
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  onRunInTerminal: (cmd: string) => void;
  onOpenSettings: () => void;
  insertSnippet?: { id: number; text: string } | null;
  onSnippetConsumed?: () => void;
}

interface OpenAIResponseMessage {
  role?: string;
  content?: string | null;
  tool_calls?: {
    id: string;
    type: string;
    function: { name: string; arguments: string };
  }[];
}

export const AgentView: React.FC<AgentViewProps> = ({
  profiles,
  activeProfileId,
  onSelectProfile,
  apiKey,
  onApiKeyChange,
  onUpdateActiveProfile,
  messages,
  setMessages,
  onRunInTerminal,
  onOpenSettings,
  insertSnippet,
  onSnippetConsumed,
}) => {
  const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0];
  const [engine, setEngine] = useState<'byok' | 'antigravity'>('byok');
  const [agyAuthed, setAgyAuthed] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [autoRun, setAutoRun] = useState(false);
  const [expandedTools, setExpandedTools] = useState<Set<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy]);

  useEffect(() => {
    if (!insertSnippet) return;
    setInput((prev) => (prev ? `${prev}\n${insertSnippet.text}` : insertSnippet.text));
    onSnippetConsumed?.();
  }, [insertSnippet, onSnippetConsumed]);

  const toggleExpand = (id: string) => {
    setExpandedTools((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const executeToolCall = async (tc: AgentToolCall): Promise<string> => {
    const args = tc.parsedArgs;
    switch (tc.name) {
      case 'run_terminal': {
        const res = await fetch('/api/terminals/exec', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: String(args.command || '') }),
        });
        const data = (await res.json()) as { stdout?: string; stderr?: string; exitCode?: number; error?: string };
        if (data.error) return `Error: ${data.error}`;
        return `Exit code: ${data.exitCode ?? 0}\n${data.stdout || ''}${data.stderr ? `\nSTDERR:\n${data.stderr}` : ''}`.trim();
      }
      case 'list_files': {
        const res = await fetch(`/api/files?path=${encodeURIComponent(String(args.path || '.'))}`);
        return JSON.stringify(await res.json(), null, 2);
      }
      case 'read_file': {
        const res = await fetch(`/api/files/read?path=${encodeURIComponent(String(args.path || ''))}`);
        const data = (await res.json()) as { content?: string; error?: string };
        return data.error ? `Error: ${data.error}` : (data.content || '').slice(0, 6000);
      }
      case 'write_file': {
        const res = await fetch('/api/files/write', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: String(args.path || ''), content: String(args.content || '') }),
        });
        return JSON.stringify(await res.json(), null, 2);
      }
      case 'craft_study': {
        const res = await fetch('/api/tools/craft/study', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetPath: String(args.targetPath || '.'), mode: args.mode === 'deep' ? 'deep' : 'clean-room' }),
        });
        return JSON.stringify(await res.json(), null, 2);
      }
      case 'rea_inspect': {
        const res = await fetch('/api/tools/rea/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetPath: String(args.targetPath || '.') }),
        });
        return JSON.stringify(await res.json(), null, 2);
      }
      case 'camofox_browse': {
        const res = await fetch('/api/tools/camofox/snapshot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: String(args.url || '') }),
        });
        return JSON.stringify(await res.json(), null, 2);
      }
      default:
        return `Unknown tool: ${tc.name}`;
    }
  };

  const buildApiMessages = (history: ChatMessage[]) => {
    const out: Record<string, unknown>[] = [];
    if (activeProfile.systemPrompt.trim()) {
      out.push({ role: 'system', content: activeProfile.systemPrompt.trim() });
    }
    for (const m of history) {
      if (m.role === 'user') {
        out.push({ role: 'user', content: m.content });
      } else if (m.role === 'assistant') {
        const item: Record<string, unknown> = { role: 'assistant', content: m.content || null };
        if (m.toolCalls && m.toolCalls.length > 0) {
          item.tool_calls = m.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: tc.argumentsRaw },
          }));
        }
        out.push(item);
      } else if (m.role === 'tool' && m.toolCallId) {
        out.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.content });
      }
    }
    return out;
  };

  const callModel = async (history: ChatMessage[]) => {
    setBusy(true);
    try {
      const resp = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: activeProfile.baseUrl,
          apiKey,
          model: activeProfile.model,
          messages: buildApiMessages(history),
          tools: AGENT_TOOL_DEFINITIONS,
          temperature: activeProfile.temperature,
          maxTokens: activeProfile.maxTokens,
        }),
      });
      const data = (await resp.json()) as {
        error?: string;
        choices?: { message?: OpenAIResponseMessage }[];
      };

      if (!resp.ok || data.error) {
        throw new Error(data.error || `Request failed with status ${resp.status}`);
      }

      const msg = data.choices?.[0]?.message;
      const toolCalls: AgentToolCall[] = (msg?.tool_calls || []).map((tc) => {
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(tc.function.arguments || '{}') as Record<string, unknown>;
        } catch {
          parsed = {};
        }
        return {
          id: tc.id,
          name: tc.function.name,
          argumentsRaw: tc.function.arguments || '{}',
          parsedArgs: parsed,
          status: autoRun ? 'running' : 'pending_approval',
        };
      });

      const assistantMsg: ChatMessage = {
        id: `asst-${Date.now()}`,
        role: 'assistant',
        content: msg?.content || '',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        model: activeProfile.model,
      };

      const nextHistory = [...history, assistantMsg];
      setMessages(nextHistory);

      if (toolCalls.length > 0 && autoRun) {
        await runToolBatch(nextHistory, assistantMsg.id, toolCalls);
      }
    } catch (err) {
      const errMsg: ChatMessage = {
        id: `err-${Date.now()}`,
        role: 'assistant',
        content: err instanceof Error ? err.message : 'Unable to reach endpoint.',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        error: true,
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setBusy(false);
    }
  };

  const runToolBatch = async (baseHistory: ChatMessage[], assistantMsgId: string, calls: AgentToolCall[]) => {
    const toolMessages: ChatMessage[] = [];
    const updatedCalls: AgentToolCall[] = [...calls];

    for (let i = 0; i < calls.length; i++) {
      const tc = calls[i];
      try {
        const output = await executeToolCall(tc);
        updatedCalls[i] = { ...tc, status: 'completed', output };
        toolMessages.push({
          id: `tool-${Date.now()}-${i}`,
          role: 'tool',
          toolCallId: tc.id,
          content: output,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        });
      } catch (err) {
        const output = err instanceof Error ? err.message : 'Tool failed';
        updatedCalls[i] = { ...tc, status: 'error', output };
        toolMessages.push({
          id: `tool-${Date.now()}-${i}`,
          role: 'tool',
          toolCallId: tc.id,
          content: output,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          error: true,
        });
      }
    }

    const merged = [
      ...baseHistory.map((m) => (m.id === assistantMsgId ? { ...m, toolCalls: updatedCalls } : m)),
      ...toolMessages,
    ];
    setMessages(merged);
    await callModel(merged);
  };

  const handleApproveTool = async (msgId: string, tcId: string) => {
    const targetMsg = messages.find((m) => m.id === msgId);
    const tc = targetMsg?.toolCalls?.find((c) => c.id === tcId);
    if (!targetMsg || !tc) return;

    setBusy(true);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? { ...m, toolCalls: m.toolCalls?.map((c) => (c.id === tcId ? { ...c, status: 'running' } : c)) }
          : m
      )
    );

    const output = await executeToolCall(tc);
    const toolMsg: ChatMessage = {
      id: `tool-${Date.now()}`,
      role: 'tool',
      toolCallId: tc.id,
      content: output,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const updatedHistory = [
      ...messages.map((m) =>
        m.id === msgId
          ? { ...m, toolCalls: m.toolCalls?.map((c) => (c.id === tcId ? { ...c, status: 'completed' as const, output } : c)) }
          : m
      ),
      toolMsg,
    ];
    setMessages(updatedHistory);
    await callModel(updatedHistory);
  };

  const handleDenyTool = (msgId: string, tcId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? { ...m, toolCalls: m.toolCalls?.map((c) => (c.id === tcId ? { ...c, status: 'denied', output: 'Denied by user.' } : c)) }
          : m
      )
    );
  };

  const runAntigravityPrompt = async (prompt: string) => {
    setBusy(true);
    const msgId = `agy-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      {
        id: msgId,
        role: 'assistant',
        content: '',
        model: 'Antigravity (agy)',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
    try {
      const resp = await fetch('/api/antigravity/prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt }),
      });
      const reader = resp.body?.getReader();
      if (!reader) throw new Error('No response stream returned from Antigravity.');
      const decoder = new TextDecoder();
      let buf = '';
      let accum = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const events = buf.split('\n\n');
        buf = events.pop() || '';
        for (const chunk of events) {
          const evMatch = chunk.match(/^event:\s*(.+)$/m);
          const dataMatch = chunk.match(/^data:\s*(.+)$/m);
          if (!dataMatch) continue;
          const evName = evMatch ? evMatch[1].trim() : 'message';
          try {
            const payload = JSON.parse(dataMatch[1]) as { text?: string; exitCode?: number };
            if (evName === 'chunk' && payload.text) {
              accum += payload.text;
              setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, content: accum } : m)));
            } else if (evName === 'done' && (payload.exitCode ?? 0) !== 0 && !accum.trim()) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === msgId
                    ? { ...m, error: true, content: `Antigravity exited with code ${payload.exitCode}. Ensure agy is installed and signed in with Google.` }
                    : m
                )
              );
            }
          } catch {
            // Ignore malformed SSE chunk
          }
        }
      }
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? { ...m, error: true, content: err instanceof Error ? err.message : 'Antigravity failed.' }
            : m
        )
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt || busy) return;
    setInput('');
    const userMsg: ChatMessage = {
      id: `usr-${Date.now()}`,
      role: 'user',
      content: prompt,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (engine === 'antigravity') {
      await runAntigravityPrompt(prompt);
    } else {
      await callModel(nextHistory);
    }
  };

  const needsKey = engine === 'byok' && !apiKey.trim() && !/localhost|127\.0\.0\.1/.test(activeProfile.baseUrl);
  const visibleMessages = messages.filter((m) => m.role !== 'tool');

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#090B0E]">
      {/* Compact Agent Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232A36] bg-[#0D1015] px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-[#090B0E] p-0.5">
            <button
              type="button"
              onClick={() => setEngine('byok')}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                engine === 'byok' ? 'bg-[#171C25] text-[#F59E0B]' : 'text-[#667085] hover:text-[#D1D5DB]'
              }`}
            >
              OpenAI BYOK
            </button>
            <button
              type="button"
              onClick={() => setEngine('antigravity')}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                engine === 'antigravity' ? 'bg-[#171C25] text-[#22D3EE]' : 'text-[#667085] hover:text-[#D1D5DB]'
              }`}
            >
              Antigravity
            </button>
          </div>
          {engine === 'byok' ? (
            <select
              value={activeProfile.id}
              onChange={(e) => onSelectProfile(e.target.value)}
              aria-label="Select OpenAI-compatible provider profile"
              className="min-h-[32px] max-w-[180px] truncate rounded-lg border border-[#232A36] bg-[#12161D] px-2 text-xs font-medium text-[#F2F4F8] focus:border-[#22D3EE] focus:outline-none"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} · {p.model}
                </option>
              ))}
            </select>
          ) : (
            <span className={`truncate text-xs ${agyAuthed ? 'text-emerald-400' : 'text-[#98A2B3]'}`}>
              {agyAuthed ? 'Google signed in' : 'Sign in required'}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {engine === 'byok' && (
            <button
              type="button"
              onClick={() => setAutoRun((v) => !v)}
              className={`flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                autoRun
                  ? 'border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#F59E0B]'
                  : 'border-[#232A36] bg-[#12161D] text-[#98A2B3] hover:text-[#F2F4F8]'
              }`}
            >
              {autoRun ? <Zap className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
              <span>{autoRun ? 'Auto-Run' : 'Ask First'}</span>
            </button>
          )}
          {visibleMessages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              title="Clear Chat"
              className="flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg text-[#98A2B3] hover:bg-[#12161D] hover:text-[#F2F4F8]"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Chat & Inline Onboarding Body */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4">
        {visibleMessages.length === 0 ? (
          <div className="mx-auto max-w-xl space-y-6 pt-2">
            <div>
              <h2 className="font-display text-2xl font-bold tracking-tight text-[#F2F4F8]">
                {engine === 'antigravity' ? 'Google Antigravity Agent' : 'ARM64 Agent Cockpit'}
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[#98A2B3]">
                {engine === 'antigravity'
                  ? 'Sign in with your Google account to run Antigravity CLI (agy) directly inside your Linux workspace, or switch back to any custom OpenAI-compatible endpoint.'
                  : 'Connect any OpenAI-compatible URL, API key, and model ID to run shell commands, inspect projects with Craft Anything and REA, or fetch snapshots via Camofox.'}
              </p>
            </div>

            {engine === 'antigravity' && (
              <AntigravityAuthCard
                compact
                onLaunchTerminal={onRunInTerminal}
                onStatusChange={(authed) => setAgyAuthed(authed)}
              />
            )}

            {needsKey && (
              <div className="space-y-3 rounded-xl border border-[#F59E0B]/40 bg-[#12161D] p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#F59E0B]">
                    <KeyRound className="h-4 w-4" />
                    <span>Quick Connect (BYOK)</span>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="text-xs font-medium text-[#22D3EE] hover:underline whitespace-nowrap"
                  >
                    Manage Profiles
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {PROVIDER_PRESETS.slice(0, 5).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        onUpdateActiveProfile({
                          label: preset.label,
                          baseUrl: preset.baseUrl,
                          model: preset.defaultModel,
                        })
                      }
                      className={`rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        activeProfile.baseUrl === preset.baseUrl
                          ? 'border-[#22D3EE]/60 bg-[#22D3EE]/10 text-[#22D3EE]'
                          : 'border-[#232A36] bg-[#090B0E] text-[#98A2B3] hover:text-[#F2F4F8]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    type="url"
                    value={activeProfile.baseUrl}
                    onChange={(e) => onUpdateActiveProfile({ baseUrl: e.target.value })}
                    placeholder="https://api.openai.com/v1"
                    className="min-h-[42px] rounded-lg border border-[#232A36] bg-[#090B0E] px-3 font-mono text-xs text-[#F2F4F8] placeholder-[#667085] focus:border-[#F59E0B] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={activeProfile.model}
                    onChange={(e) => onUpdateActiveProfile({ model: e.target.value })}
                    placeholder="Model ID (e.g. gpt-4o-mini)"
                    className="min-h-[42px] rounded-lg border border-[#232A36] bg-[#090B0E] px-3 font-mono text-xs text-[#F2F4F8] placeholder-[#667085] focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => onApiKeyChange(e.target.value)}
                  placeholder="API Key (stored in session memory only)"
                  className="min-h-[42px] w-full rounded-lg border border-[#232A36] bg-[#090B0E] px-3 font-mono text-xs text-[#F2F4F8] placeholder-[#667085] focus:border-[#F59E0B] focus:outline-none"
                />
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-medium text-[#667085]">Starter tasks</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {[
                  'Inspect this project with REA and summarize routes and dependencies.',
                  'Check host CPU architecture and list which ARM64 prebuilt binaries are needed.',
                  'Run Craft Anything clean-room study on the current workspace.',
                  'Show the command to install Antigravity CLI inside Ubuntu ARM64 PRoot.',
                ].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => setInput(prompt)}
                    className="rounded-lg border border-[#232A36] bg-[#12161D] px-3.5 py-3 text-left text-xs leading-relaxed text-[#D1D5DB] transition-colors hover:border-[#323C4D] hover:bg-[#171C25]"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-4">
            {visibleMessages.map((msg) => (
              <div key={msg.id} className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
                <div className="mb-1 flex items-center gap-1.5 text-[11px] text-[#667085]">
                  <span>{msg.role === 'user' ? 'You' : msg.error ? 'Connection Error' : msg.model || 'Agent'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{msg.timestamp}</span>
                </div>

                {msg.content && (
                  <div
                    className={`max-w-[92%] whitespace-pre-wrap rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed ${
                      msg.role === 'user'
                        ? 'border-[#F59E0B]/35 bg-[#171C25] text-[#F2F4F8]'
                        : msg.error
                        ? 'border-red-500/40 bg-red-500/10 text-red-200'
                        : 'border-[#232A36] bg-[#12161D] text-[#E5E7EB]'
                    }`}
                  >
                    {msg.content}
                  </div>
                )}

                {msg.toolCalls && msg.toolCalls.length > 0 && (
                  <div className="mt-2 w-full max-w-[96%] space-y-2">
                    {msg.toolCalls.map((tc) => {
                      const expanded = expandedTools.has(tc.id) || tc.status === 'pending_approval';
                      return (
                        <div key={tc.id} className="rounded-lg border border-[#232A36] bg-[#0D1015]">
                          <div className="flex items-center justify-between gap-2 px-3 py-2">
                            <button
                              type="button"
                              onClick={() => toggleExpand(tc.id)}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs"
                            >
                              {expanded ? (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#667085]" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#667085]" />
                              )}
                              <span className="font-mono font-semibold text-[#22D3EE]">{tc.name}</span>
                              <span aria-hidden="true" className="text-[#667085]">·</span>
                              <span className="truncate text-[#98A2B3]">
                                {tc.status === 'pending_approval'
                                  ? 'Awaiting approval'
                                  : tc.status === 'running'
                                  ? 'Running…'
                                  : tc.status === 'completed'
                                  ? 'Done'
                                  : tc.status === 'denied'
                                  ? 'Denied'
                                  : 'Error'}
                              </span>
                            </button>

                            {tc.name === 'run_terminal' && typeof tc.parsedArgs.command === 'string' && (
                              <button
                                type="button"
                                onClick={() => onRunInTerminal(String(tc.parsedArgs.command))}
                                title="Send to Live Terminal"
                                className="flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[11px] text-[#98A2B3] hover:bg-[#171C25] hover:text-[#22D3EE]"
                              >
                                <Terminal className="h-3 w-3" />
                                <span className="hidden sm:inline">Terminal</span>
                              </button>
                            )}
                          </div>

                          {expanded && (
                            <div className="space-y-2 border-t border-[#232A36] px-3 py-2.5">
                              <pre className="max-h-40 overflow-auto font-mono text-[11px] text-[#D1D5DB]">
                                {tc.argumentsRaw}
                              </pre>

                              {tc.status === 'pending_approval' && (
                                <div className="flex items-center gap-2 pt-1">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleApproveTool(msg.id, tc.id)}
                                    className="flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#F59E0B] px-3.5 text-xs font-semibold text-[#090B0E] hover:opacity-90 disabled:opacity-50"
                                  >
                                    <Play className="h-3.5 w-3.5" />
                                    <span>Approve</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleDenyTool(msg.id, tc.id)}
                                    className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#232A36] bg-[#12161D] px-3.5 text-xs font-medium text-[#98A2B3] hover:text-[#F2F4F8]"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                    <span>Deny</span>
                                  </button>
                                </div>
                              )}

                              {tc.output && (
                                <pre className="max-h-48 overflow-auto border-t border-[#232A36] pt-2 font-mono text-[11px] leading-relaxed text-[#98A2B3]">
                                  {tc.output}
                                </pre>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
            {busy && (
              <div className="text-xs text-[#22D3EE]">
                {engine === 'antigravity' ? 'Streaming response from Antigravity…' : `Contacting ${activeProfile.model}…`}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Composer */}
      <form onSubmit={handleSend} className="flex items-end gap-2 border-t border-[#232A36] bg-[#12161D] px-3 py-2.5">
        <textarea
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSend(e);
            }
          }}
          placeholder="Assign a task to your agent…"
          className="max-h-28 min-h-[42px] flex-1 resize-none rounded-lg border border-[#232A36] bg-[#090B0E] px-3 py-2.5 text-sm text-[#F2F4F8] placeholder-[#667085] focus:border-[#F59E0B] focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="flex min-h-[42px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#F59E0B] px-4 text-xs font-semibold text-[#090B0E] whitespace-nowrap transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          <Send className="h-4 w-4" />
          <span className="hidden sm:inline">Send</span>
        </button>
      </form>
    </div>
  );
};
