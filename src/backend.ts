// Adapters for the local AI servers BobGPT can talk to: LM Studio, Ollama, and generic OpenAI-compatible servers.
// Everything that differs between them lives here, so the rest of the app stays backend-agnostic.
import { getLoadedModel } from './api';
import { ensureNothingLoaded, listChatModels, listLoaded, tokenCounter } from './lmstudio';
import type { Backend } from './settings';

export type ServerStatus = 'ready' | 'no-model' | 'offline';

export type ServerCheck = {
  id: string | null;
  status: ServerStatus;
};

export type AvailableModel = {
  key: string;
  name: string;
  sizeBytes?: number;
};

export type ModelInfo = {
  contextLength: number;
  vision: boolean;
};

export function backendLabel(backend: Backend): string {
  if (backend === 'ollama') return 'Ollama';
  if (backend === 'openai') return 'local server';
  return 'LM Studio';
}

export function offlineMessage(backend: Backend, serverUrl: string): string {
  if (backend === 'ollama') {
    return `Can't reach Ollama at ${serverUrl}. Is Ollama running with CORS enabled (OLLAMA_ORIGINS=*)?`;
  }
  if (backend === 'openai') return `Can't reach the local server at ${serverUrl}. Is it running with CORS enabled?`;
  if (serverUrl !== 'http://127.0.0.1:1234') {
    return `Can't reach LM Studio at ${serverUrl}. Is its server running there with CORS enabled?`;
  }
  return "Can't reach LM Studio. Is its server running on port 1234 with CORS enabled?";
}

export function listModelsErrorMessage(backend: Backend): string {
  if (backend === 'ollama') return "Couldn't get the model list. Is Ollama running?";
  if (backend === 'openai') return "Couldn't get the model list. Is your local server running?";
  return "Couldn't get the model list. Is LM Studio's server running?";
}

export function noModelMessage(backend: Backend): string {
  if (backend === 'ollama') return 'No model is available in Ollama. Pull or load a model there, then try again.';
  if (backend === 'openai') return 'No model is available on the local server. Load a model there, then try again.';
  return 'No model is loaded in LM Studio. Load one there, then try again.';
}

export function ejectFailureMessage(backend: Backend, serverUrl: string): string {
  if (backend === 'ollama') return `Couldn't unload the model from Ollama at ${serverUrl}. Check Ollama.`;
  return "Couldn't confirm that LM Studio finished unloading. Check LM Studio.";
}

export function statusText(backend: Backend, status: 'checking' | 'no-model' | 'offline'): string {
  if (backend === 'lmstudio') {
    if (status === 'checking') return 'Connecting to LM Studio…';
    if (status === 'no-model') return 'No model loaded in LM Studio';
    return "Can't reach LM Studio";
  }
  if (backend === 'ollama') {
    if (status === 'checking') return 'Connecting to Ollama…';
    if (status === 'no-model') return 'No models found in Ollama';
    return "Can't reach Ollama";
  }
  if (status === 'checking') return 'Connecting to local server…';
  if (status === 'no-model') return 'No models found on the local server';
  return "Can't reach local server";
}

type JsonRecord = Record<string, any>;

async function requestJson(url: string, init?: RequestInit): Promise<any> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
}

function ollamaModelName(model: JsonRecord): string | null {
  if (typeof model?.name === 'string' && model.name) return model.name;
  if (typeof model?.model === 'string' && model.model) return model.model;
  return null;
}

async function ollamaModels(serverUrl: string): Promise<AvailableModel[]> {
  const data = await requestJson(`${serverUrl}/api/tags`);
  const models: JsonRecord[] = Array.isArray(data?.models) ? data.models : [];
  return models.flatMap((m) => {
    const name = ollamaModelName(m);
    if (!name) return [];
    return [{ key: name, name, ...(typeof m.size === 'number' ? { sizeBytes: m.size } : {}) }];
  });
}

async function openAiModels(serverUrl: string): Promise<AvailableModel[]> {
  const data = await requestJson(`${serverUrl}/v1/models`);
  const models: JsonRecord[] = Array.isArray(data?.data) ? data.data : [];
  return models.flatMap((m) => {
    if (typeof m?.id !== 'string' || !m.id) return [];
    return [{ key: m.id, name: m.id }];
  });
}

export async function checkServer(backend: Backend, serverUrl: string, selectedModel: string): Promise<ServerCheck> {
  try {
    if (backend === 'lmstudio') {
      const id = await getLoadedModel(serverUrl);
      return { id, status: id ? 'ready' : 'no-model' };
    }
    const models = backend === 'ollama' ? await ollamaModels(serverUrl) : await openAiModels(serverUrl);
    const ids = models.map((m) => m.key);
    const id = selectedModel && ids.includes(selectedModel) ? selectedModel : ids[0] ?? null;
    return { id, status: id ? 'ready' : 'no-model' };
  } catch {
    return { id: null, status: 'offline' };
  }
}

export async function listAvailableModels(backend: Backend, serverUrl: string): Promise<AvailableModel[]> {
  if (backend === 'lmstudio') {
    const models = await listChatModels(serverUrl);
    return models.map((m) => ({ key: m.key, name: m.name, sizeBytes: m.sizeBytes }));
  }
  return backend === 'ollama' ? ollamaModels(serverUrl) : openAiModels(serverUrl);
}

export async function getModelInfo(backend: Backend, serverUrl: string, modelId: string): Promise<ModelInfo> {
  if (backend === 'lmstudio') {
    try {
      const model = (await listLoaded(serverUrl)).find((m) => m.identifier === modelId);
      return { contextLength: model?.contextLength ?? 0, vision: !!model?.vision };
    } catch {
      return { contextLength: 0, vision: false };
    }
  }
  if (backend === 'openai') return { contextLength: 0, vision: true };

  try {
    const data = await requestJson(`${serverUrl}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelId }),
    });
    const modelInfo: JsonRecord = data?.model_info && typeof data.model_info === 'object' ? data.model_info : {};
    let contextLength = 0;
    for (const [key, value] of Object.entries(modelInfo)) {
      if ((key.endsWith('.context_length') || key === 'context_length') && typeof value === 'number' && Number.isFinite(value)) {
        contextLength = value;
        break;
      }
    }
    const capabilities: unknown = data?.capabilities;
    const vision = Boolean((Array.isArray(capabilities) && capabilities.includes('vision')) || data?.projector_info);
    return { contextLength, vision };
  } catch {
    return { contextLength: 0, vision: false };
  }
}

/** Unloads the model. Returns false when the server didn't confirm the unload. */
export async function ejectRemoteModel(backend: Backend, serverUrl: string, modelId: string): Promise<boolean> {
  if (backend === 'lmstudio') return ensureNothingLoaded(45000, serverUrl);
  if (backend === 'openai') return true;
  try {
    const res = await fetch(`${serverUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelId, keep_alive: 0 }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function makeTokenCounter(backend: Backend, serverUrl: string, modelId: string): (text: string) => Promise<number> {
  if (backend === 'lmstudio') return tokenCounter(modelId, serverUrl);
  return (text) => Promise.resolve(Math.ceil(text.length / 3));
}
