export type NavTab = 'agent' | 'terminal' | 'tools' | 'settings';

export interface ProviderProfile {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
}

export interface AgentToolCall {
  id: string;
  name: string;
  argumentsRaw: string;
  parsedArgs: Record<string, unknown>;
  status: 'pending_approval' | 'running' | 'completed' | 'denied' | 'error';
  output?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  timestamp: string;
  toolCallId?: string;
  toolCalls?: AgentToolCall[];
  model?: string;
  error?: boolean;
}

export interface TerminalTabMeta {
  id: string;
  title: string;
  status: 'running' | 'exited';
  exitCode: number | null;
}

export interface ToolRuntimeState {
  id: 'ubuntu-arm64' | 'node-arm64' | 'antigravity' | 'craft-anything' | 'rea' | 'camofox';
  name: string;
  shortDesc: string;
  category: 'runtime' | 'agent' | 'reverse' | 'browser';
  targetArch: string;
  repoUrl: string;
  sizeEstimate: string;
  binaryStrategy: string;
  launchCommand: string;
  optInWarning?: string;
  arm64ScriptName: string;
  status: 'installed' | 'not_installed' | 'installing' | 'failed';
  versionOrPath: string;
  hostArch: string;
  lastChecked: string;
  lastError?: string;
}

export interface SystemInfo {
  hostOs: string;
  hostArch: string;
  targetAndroidArch: string;
  nodeVersion: string;
  uptimeSec: number;
}

export interface AndroidExportFile {
  path: string;
  language: string;
  description: string;
  content: string;
}

export interface WorkspaceFileEntry {
  name: string;
  path: string;
  type: 'file' | 'directory';
  size: number;
  modifiedAt: string;
}
