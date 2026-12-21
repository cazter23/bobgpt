// Model loading and token counting through LM Studio's SDK (a WebSocket on the same port as the chat server).
// Chat messages themselves still go through the OpenAI-compatible endpoint in api.ts.
import { LMStudioClient, type LLM } from '@lmstudio/sdk';

const DEFAULT_URL = 'http://127.0.0.1:1234';
let client: LMStudioClient | null = null;
let clientUrl: string | null = null;

function getClient(baseUrl: string): LMStudioClient {
  const wsUrl = baseUrl.replace(/^http:\/\//, 'ws://').replace(/\/+$/, '');
  if (!client || clientUrl !== wsUrl) {
    client = new LMStudioClient({ baseUrl: wsUrl });
    clientUrl = wsUrl;
  }
  return client;
}

/** Runs an SDK call; if it fails, the next call starts with a fresh connection. */
async function sdk<T>(run: (c: LMStudioClient) => Promise<T>, baseUrl = DEFAULT_URL): Promise<T> {
  try {
    return await run(getClient(baseUrl));
  } catch (e) {
    client = null;
    clientUrl = null;
    throw e;
  }
}

export type ModelOption = {
  key: string;
  name: string;
  sizeBytes: number;
  maxContext: number;
};

export type LoadedModel = {
  identifier: string; // the name the chat endpoint uses
  key: string;
  contextLength: number;
  vision: boolean; // it can see images
};

/** What to load a model with. Anything left out uses LM Studio's own default. */
export type LoadOptions = {
  contextLength?: number;
  gpuOffload?: number; // 0 to 1
  keepInMemory?: boolean; // off unless true (LM Studio's own default is on)
};

export type MemoryEstimate = {
  totalBytes: number;
  vramBytes: number;
  contextBytes: number;
  passesGuardrails: boolean;
  confidence: 'high' | 'low';
};

export const MIN_CONTEXT = 512;
export const CONTEXT_SLIDER_MAX = 1000;

/** Log-scaled slider position (0..1000) so common sizes (2K–32K) stay easy to pick even on 128K+ models. */
export function contextToSlider(ctx: number, max: number): number {
  if (max <= MIN_CONTEXT) return 0;
  const clamped = Math.min(max, Math.max(MIN_CONTEXT, ctx));
  return Math.round((CONTEXT_SLIDER_MAX * Math.log(clamped / MIN_CONTEXT)) / Math.log(max / MIN_CONTEXT));
}

export function sliderToContext(pos: number, max: number): number {
  if (pos <= 0 || max <= MIN_CONTEXT) return MIN_CONTEXT;
  if (pos >= CONTEXT_SLIDER_MAX) return max;
  const raw = MIN_CONTEXT * Math.pow(max / MIN_CONTEXT, pos / CONTEXT_SLIDER_MAX);
  const step = raw < 4096 ? 512 : raw < 16384 ? 1024 : raw < 65536 ? 2048 : 4096;
  return Math.min(max, Math.max(MIN_CONTEXT, Math.round(raw / step) * step));
}

export function formatMemoryBytes(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(gb >= 10 ? 1 : 2)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

function buildLoadConfig(options: LoadOptions) {
  const config: { contextLength?: number; gpu?: { ratio: number }; keepModelInMemory: boolean } = {
    keepModelInMemory: options.keepInMemory === true,
  };
  if (options.contextLength) config.contextLength = options.contextLength;
  if (options.gpuOffload !== undefined) config.gpu = { ratio: options.gpuOffload };
  return config;
}

/** Downloaded chat models (embedding models are not included). */
export function listChatModels(baseUrl = DEFAULT_URL): Promise<ModelOption[]> {
  return sdk(async (c) => {
    const models = await c.system.listDownloadedModels('llm');
    return models.map((m) => ({
      key: m.modelKey,
      name: m.displayName,
      sizeBytes: m.sizeBytes,
      maxContext: m.maxContextLength,
    }));
  }, baseUrl);
}

export function listLoaded(baseUrl = DEFAULT_URL): Promise<LoadedModel[]> {
  return sdk(async (c) => {
    const loaded = await c.llm.listLoaded();
    return Promise.all(
      loaded.map(async (m) => ({
        identifier: m.identifier,
        key: m.modelKey,
        contextLength: await m.getContextLength(),
        vision: m.vision,
      })),
    );
  }, baseUrl);
}

/** Unloads whatever is loaded, then loads `key`. `onProgress` gets 0 to 1. Aborting `signal` stops the load. */
export function swapModel(
  key: string,
  options: LoadOptions,
  onProgress: (progress: number) => void,
  signal?: AbortSignal,
  baseUrl = DEFAULT_URL,
): Promise<void> {
  return sdk(async (c) => {
    for (const model of await c.llm.listLoaded()) await model.unload();
    await c.llm.load(key, { config: buildLoadConfig(options), onProgress, signal });
  }, baseUrl);
}

/** Asks LM Studio how much memory the model would need with these load settings, and whether it fits. */
export async function estimateModelMemory(key: string, options: LoadOptions, baseUrl = DEFAULT_URL): Promise<MemoryEstimate | null> {
  try {
    return await sdk(async (c) => {
      const res = await c.llm.estimateResourcesUsage(key, buildLoadConfig(options));
      return {
        totalBytes: res.memory.totalBytes,
        vramBytes: res.memory.totalVramBytes,
        contextBytes: res.memory.contextBytes,
        passesGuardrails: res.passesGuardrails,
        confidence: res.memory.confidence,
      };
    }, baseUrl);
  } catch {
    return null; // older LM Studio or disconnected: skip the estimate silently
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Makes sure no model is left loaded or half-loaded, e.g. after a cancelled or failed load.
 * LM Studio takes a few seconds to wind a cancelled load down, so this keeps unloading whatever
 * it still lists until the list is empty. Returns false if that didn't happen in time.
 */
export async function ensureNothingLoaded(timeoutMs = 45000, baseUrl = DEFAULT_URL): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const loaded = await sdk((c) => c.llm.listLoaded(), baseUrl);
      if (loaded.length === 0) return true;
      // An unload can hang on a model that is mid-wind-down, so don't wait on one for long.
      await Promise.all(loaded.map((m) => Promise.race([m.unload().catch(() => {}), pause(5000)])));
    } catch {
      // LM Studio didn't answer; try again.
    }
    await pause(500);
  }
  return false;
}

/**
 * Returns a function that counts tokens the way the loaded model does.
 * Counts are remembered. If the model isn't loaded, or LM Studio can't be asked, it gives a rough estimate
 * (not remembered, so the real count is tried again next time).
 *
 * This never uses `client.llm.model(identifier)`: that loads the model when it isn't loaded, which could
 * load a second model (for example while another one is being switched to). It counts with the handle of
 * the model that is loaded right now; once that model is unloaded the handle just fails.
 */
export function tokenCounter(identifier: string, baseUrl = DEFAULT_URL): (text: string) => Promise<number> {
  const cache = new Map<string, number>();
  let handle: Promise<LLM | undefined> | null = null; // shared by counts made at the same time
  return async (text) => {
    const known = cache.get(text);
    if (known !== undefined) return known;
    handle ??= sdk(async (c) => (await c.llm.listLoaded()).find((m) => m.identifier === identifier), baseUrl);
    try {
      const model = await handle;
      if (model) {
        const count = await model.countTokens(text);
        cache.set(text, count);
        return count;
      }
    } catch {
      // LM Studio didn't answer, or the model was unloaded.
    }
    handle = null; // look for the model again next time
    return Math.ceil(text.length / 3);
  };
}
