// Settings kept in this browser's localStorage.
import { CODE_FONT_IDS, TEXT_FONT_IDS, type CodeFont, type TextFont } from './fonts';

export type OverflowPolicy = 'keep-start' | 'drop-oldest' | 'stop';
export type Theme = 'system' | 'light' | 'dark';
export type TextSize = 'small' | 'medium' | 'large';
export type LineSpacing = 'compact' | 'normal' | 'relaxed';
export type ThinkingView = 'collapsed' | 'open' | 'hidden';
export const COLOURS = ['default', 'ocean', 'sunset', 'forest', 'rose', 'ember', 'graphite', 'plain', 'custom'] as const;
export type Colour = (typeof COLOURS)[number];
export const STYLES = ['default', 'grid', 'brutalist', 'frosted', 'neon'] as const;
export type Style = (typeof STYLES)[number];
export const BACKENDS = ['lmstudio', 'ollama', 'openai'] as const;
export type Backend = (typeof BACKENDS)[number];

/** Where each local server listens by default. */
export function defaultServerUrl(backend: Backend): string {
  if (backend === 'ollama') return 'http://127.0.0.1:11434';
  if (backend === 'openai') return 'http://127.0.0.1:8080';
  return 'http://127.0.0.1:1234';
}

/** Accepts only http URLs on localhost or 127.0.0.1; returns the clean base URL, or null. */
export function normalizeLocalUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'http:') return null;
    if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Load settings for one model. Anything left out uses LM Studio's own default. */
export type ModelLoadSettings = {
  contextLength?: number;
  gpuOffload?: number; // 0 to 1
  keepInMemory?: boolean; // keep the whole model in memory (RAM); off unless chosen
};

export type Settings = {
  backend: Backend; // which local AI server to talk to
  serverUrl: string; // the local server's base URL (localhost or 127.0.0.1 only)
  selectedModel: string; // chosen model for Ollama / OpenAI-compatible servers ('' = first available)
  systemPrompt: string;
  temperature: number;
  maxTokens: number | null; // null = no limit
  overflow: OverflowPolicy;
  models: Record<string, ModelLoadSettings>; // by model key
  theme: Theme;
  textSize: TextSize;
  lineSpacing: LineSpacing; // the height of each line of chat text
  colour: Colour; // the background gradient and accent
  customColour: string; // "#rrggbb", used when colour is 'custom'
  style: Style; // overall look: surfaces, borders, backdrop and shapes
  textFont: TextFont;
  codeFont: CodeFont;
  thinking: ThinkingView; // how a reasoning model's thinking is shown
  ctrlEnterToSend: boolean; // false: Enter sends. true: Ctrl+Enter sends and Enter adds a new line
  autoTitle: boolean; // let the loaded model write chat names
  showSpeed: boolean; // tokens per second under each reply
  showContext: boolean; // the context dial in the top bar
};

export const DEFAULT_SETTINGS: Settings = {
  backend: 'lmstudio',
  serverUrl: 'http://127.0.0.1:1234',
  selectedModel: '',
  systemPrompt: '',
  temperature: 0.8,
  maxTokens: null,
  overflow: 'keep-start',
  models: {},
  theme: 'system',
  textSize: 'medium',
  lineSpacing: 'normal',
  colour: 'default',
  customColour: '#7c5cff',
  style: 'default',
  textFont: 'jakarta',
  codeFont: 'geist',
  thinking: 'collapsed',
  ctrlEnterToSend: false,
  autoTitle: true,
  showSpeed: false,
  showContext: true,
};

export const SETTINGS_KEY = 'homegpt-settings';

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    const backend: Backend = BACKENDS.includes(s.backend) ? s.backend : DEFAULT_SETTINGS.backend;
    return {
      backend,
      serverUrl: (typeof s.serverUrl === 'string' ? normalizeLocalUrl(s.serverUrl) : null) ?? defaultServerUrl(backend),
      selectedModel: typeof s.selectedModel === 'string' ? s.selectedModel : '',
      systemPrompt: typeof s.systemPrompt === 'string' ? s.systemPrompt : DEFAULT_SETTINGS.systemPrompt,
      temperature: isNumber(s.temperature) ? s.temperature : DEFAULT_SETTINGS.temperature,
      maxTokens: isNumber(s.maxTokens) && s.maxTokens > 0 ? s.maxTokens : null,
      overflow: s.overflow === 'drop-oldest' || s.overflow === 'stop' ? s.overflow : 'keep-start',
      models: s.models && typeof s.models === 'object' ? s.models : {},
      theme: s.theme === 'light' || s.theme === 'dark' ? s.theme : 'system',
      textSize: s.textSize === 'small' || s.textSize === 'large' ? s.textSize : 'medium',
      lineSpacing: s.lineSpacing === 'compact' || s.lineSpacing === 'relaxed' ? s.lineSpacing : 'normal',
      colour: COLOURS.includes(s.colour) ? s.colour : 'default',
      customColour: typeof s.customColour === 'string' && /^#[0-9a-f]{6}$/i.test(s.customColour) ? s.customColour : '#7c5cff',
      style: STYLES.includes(s.style) ? s.style : 'default',
      textFont: TEXT_FONT_IDS.includes(s.textFont) ? s.textFont : 'jakarta',
      codeFont: CODE_FONT_IDS.includes(s.codeFont) ? s.codeFont : 'geist',
      thinking: s.thinking === 'open' || s.thinking === 'hidden' ? s.thinking : 'collapsed',
      ctrlEnterToSend: s.ctrlEnterToSend === true,
      autoTitle: s.autoTitle !== false,
      showSpeed: s.showSpeed === true,
      showContext: s.showContext !== false,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Returns false if the browser refused (storage full or blocked). */
export function saveSettings(settings: Settings): boolean {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}
