import type { ProviderProfile } from '../types';

export const DEFAULT_SYSTEM_PROMPT =
  'You are ForgeDroid, an autonomous AI engineering agent with direct access to a Linux terminal and integrated reverse-engineering and browsing tools (Antigravity CLI, Craft Anything, REA, and Camofox Browser). The target Android architecture is strictly arm64-v8a / aarch64 using prebuilt binaries only (zero source compilation). Be concise, verify commands carefully, and report actual tool outputs honestly.';

export interface ProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  hint: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    hint: 'Official OpenAI API key',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-3.5-sonnet',
    hint: 'Multi-provider gateway',
  },
  {
    id: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    hint: 'Low-latency inference',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    hint: 'DeepSeek OpenAI endpoint',
  },
  {
    id: 'together',
    label: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    hint: 'Open-weight models',
  },
  {
    id: 'custom',
    label: 'Custom / Local',
    baseUrl: 'https://your-endpoint.example/v1',
    defaultModel: 'your-model-id',
    hint: 'vLLM, LM Studio, Ollama, proxy',
  },
];

export const DEFAULT_PROFILES: ProviderProfile[] = [
  {
    id: 'default-custom',
    label: 'Custom OpenAI Endpoint',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    temperature: 0.3,
    maxTokens: 2048,
  },
];

export const AGENT_TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'run_terminal',
      description: 'Execute a bash shell command inside the workspace Linux environment and capture stdout, stderr, and exit code.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command to run inside bash.' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files and directories inside the workspace directory.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path inside workspace (default ".").' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a text file from the workspace directory.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path to read.' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or overwrite a text file inside the workspace directory.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path to write.' },
          content: { type: 'string', description: 'Full file content.' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'craft_study',
      description: 'Run a Craft Anything style project study in clean-room or deep mode on a workspace target path.',
      parameters: {
        type: 'object',
        properties: {
          targetPath: { type: 'string', description: 'Relative target directory or file.' },
          mode: { type: 'string', enum: ['clean-room', 'deep'], description: 'Study mode.' },
        },
        required: ['targetPath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'rea_inspect',
      description: 'Run REA evidence analysis returning file counts, languages, dependencies, entry points, and HTTP routes.',
      parameters: {
        type: 'object',
        properties: {
          targetPath: { type: 'string', description: 'Relative target path to inspect.' },
        },
        required: ['targetPath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'camofox_browse',
      description: 'Fetch a compact accessibility snapshot (title, readable text, and e1/e2 link refs) from a public web URL.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Public http:// or https:// URL.' },
        },
        required: ['url'],
      },
    },
  },
];
