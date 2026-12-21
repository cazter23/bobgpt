import { describe, expect, it, vi } from 'vitest';
import {
  checkServer,
  ejectRemoteModel,
  getModelInfo,
  listAvailableModels,
  listModelsErrorMessage,
  makeTokenCounter,
  offlineMessage,
} from '../src/backend';
import { defaultServerUrl, normalizeLocalUrl } from '../src/settings';

const OLLAMA = 'http://127.0.0.1:11434';
const OPENAI = 'http://127.0.0.1:8080';

type FetchCall = { url: string; init?: RequestInit; body?: any };

function fakeFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
      return handler(url, init);
    }),
  );
  return calls;
}

describe('normalizeLocalUrl', () => {
  it('accepts http URLs on localhost and 127.0.0.1 and strips trailing slashes', () => {
    expect(normalizeLocalUrl('http://localhost:11434')).toBe('http://localhost:11434');
    expect(normalizeLocalUrl('http://127.0.0.1:1234/')).toBe('http://127.0.0.1:1234');
    expect(normalizeLocalUrl('http://127.0.0.1:8080///')).toBe('http://127.0.0.1:8080');
    expect(normalizeLocalUrl('http://LOCALHOST:8080')).toBe('http://localhost:8080');
  });

  it('rejects https, non-local hosts, LAN addresses and malformed URLs', () => {
    expect(normalizeLocalUrl('https://localhost:1234')).toBeNull();
    expect(normalizeLocalUrl('http://example.com:1234')).toBeNull();
    expect(normalizeLocalUrl('http://localhost.evil.com:1234')).toBeNull();
    expect(normalizeLocalUrl('http://192.168.1.5:8080')).toBeNull();
    expect(normalizeLocalUrl('http://10.0.0.2:11434')).toBeNull();
    expect(normalizeLocalUrl('ws://127.0.0.1:1234')).toBeNull();
    expect(normalizeLocalUrl('not a url')).toBeNull();
  });

  it('has a default URL for every backend', () => {
    expect(defaultServerUrl('lmstudio')).toBe('http://127.0.0.1:1234');
    expect(defaultServerUrl('ollama')).toBe('http://127.0.0.1:11434');
    expect(defaultServerUrl('openai')).toBe('http://127.0.0.1:8080');
  });
});

describe('offlineMessage', () => {
  it('names the right server and how to allow CORS', () => {
    expect(offlineMessage('lmstudio', 'http://127.0.0.1:1234')).toMatch(/LM Studio/);
    expect(offlineMessage('lmstudio', 'http://127.0.0.1:1234')).toMatch(/CORS/i);
    expect(offlineMessage('ollama', OLLAMA)).toBe(
      `Can't reach Ollama at ${OLLAMA}. Is Ollama running with CORS enabled (OLLAMA_ORIGINS=*)?`,
    );
    expect(offlineMessage('openai', OPENAI)).toBe(
      `Can't reach the local server at ${OPENAI}. Is it running with CORS enabled?`,
    );
  });

  it('mentions a custom LM Studio URL instead of the default port', () => {
    const defaultUrl = 'http://127.0.0.1:1234';
    const customUrl = 'http://127.0.0.1:4321';
    expect(offlineMessage('lmstudio', defaultUrl)).toBe(
      "Can't reach LM Studio. Is its server running on port 1234 with CORS enabled?",
    );
    expect(offlineMessage('lmstudio', customUrl)).toBe(
      `Can't reach LM Studio at ${customUrl}. Is its server running there with CORS enabled?`,
    );
  });
});

describe('listModelsErrorMessage', () => {
  it('names the backend that could not list models', () => {
    expect(listModelsErrorMessage('lmstudio')).toBe("Couldn't get the model list. Is LM Studio's server running?");
    expect(listModelsErrorMessage('ollama')).toBe("Couldn't get the model list. Is Ollama running?");
    expect(listModelsErrorMessage('openai')).toBe("Couldn't get the model list. Is your local server running?");
  });
});

describe('Ollama', () => {
  const tags = {
    models: [
      { name: 'qwen3:8b', model: 'qwen3:8b', size: 5_000_000_000 },
      { name: 'llama3:latest', model: 'llama3:latest', size: 1234 },
    ],
  };

  it('lists models and picks the selected one, or the first available', async () => {
    const calls = fakeFetch((url) => {
      if (url === `${OLLAMA}/api/tags`) return Response.json(tags);
      return new Response('not found', { status: 404 });
    });

    expect(await checkServer('ollama', OLLAMA, '')).toEqual({ id: 'qwen3:8b', status: 'ready' });
    expect(await checkServer('ollama', OLLAMA, 'llama3:latest')).toEqual({ id: 'llama3:latest', status: 'ready' });
    expect(await checkServer('ollama', OLLAMA, 'gone')).toEqual({ id: 'qwen3:8b', status: 'ready' });
    expect(await listAvailableModels('ollama', OLLAMA)).toEqual([
      { key: 'qwen3:8b', name: 'qwen3:8b', sizeBytes: 5_000_000_000 },
      { key: 'llama3:latest', name: 'llama3:latest', sizeBytes: 1234 },
    ]);
    expect(calls.every((c) => c.url === `${OLLAMA}/api/tags`)).toBe(true);
  });

  it('reports no-model when there are no models, and offline when unreachable', async () => {
    fakeFetch(() => Response.json({ models: [] }));
    expect(await checkServer('ollama', OLLAMA, '')).toEqual({ id: null, status: 'no-model' });

    fakeFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await checkServer('ollama', OLLAMA, '')).toEqual({ id: null, status: 'offline' });
  });

  it('reads context length and vision from /api/show', async () => {
    const calls = fakeFetch((url) => {
      if (url === `${OLLAMA}/api/show`) {
        return Response.json({
          model_info: { 'llama.context_length': 32768, 'general.architecture': 'llama' },
          capabilities: ['completion', 'vision'],
        });
      }
      return new Response('not found', { status: 404 });
    });

    expect(await getModelInfo('ollama', OLLAMA, 'qwen3:8b')).toEqual({ contextLength: 32768, vision: true });
    expect(calls[0].body).toEqual({ model: 'qwen3:8b' });

    fakeFetch(() => Response.json({ model_info: {}, projector_info: {} }));
    expect(await getModelInfo('ollama', OLLAMA, 'vision-only')).toEqual({ contextLength: 0, vision: true });

    fakeFetch(() => Response.json({ model_info: { 'llama.context_length': 4096 }, capabilities: ['completion'] }));
    expect(await getModelInfo('ollama', OLLAMA, 'text-only')).toEqual({ contextLength: 4096, vision: false });
  });

  it('unloads a model with keep_alive: 0', async () => {
    const calls = fakeFetch(() => Response.json({ done: true }));
    await expect(ejectRemoteModel('ollama', OLLAMA, 'qwen3:8b')).resolves.toBe(true);
    expect(calls[0].url).toBe(`${OLLAMA}/api/generate`);
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].body).toEqual({ model: 'qwen3:8b', keep_alive: 0 });
  });
});

describe('OpenAI-compatible', () => {
  const list = { data: [{ id: 'first-model' }, { id: 'second-model' }] };

  it('lists models from /v1/models and picks the selected one, or the first available', async () => {
    const calls = fakeFetch((url) => {
      if (url === `${OPENAI}/v1/models`) return Response.json(list);
      return new Response('not found', { status: 404 });
    });

    expect(await checkServer('openai', OPENAI, '')).toEqual({ id: 'first-model', status: 'ready' });
    expect(await checkServer('openai', OPENAI, 'second-model')).toEqual({ id: 'second-model', status: 'ready' });
    expect(await checkServer('openai', OPENAI, 'gone')).toEqual({ id: 'first-model', status: 'ready' });
    expect(await listAvailableModels('openai', OPENAI)).toEqual([
      { key: 'first-model', name: 'first-model' },
      { key: 'second-model', name: 'second-model' },
    ]);
    expect(calls.every((c) => c.url === `${OPENAI}/v1/models`)).toBe(true);
  });

  it('reports no-model when empty and offline when unreachable', async () => {
    fakeFetch(() => Response.json({ data: [] }));
    expect(await checkServer('openai', OPENAI, '')).toEqual({ id: null, status: 'no-model' });
    fakeFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await checkServer('openai', OPENAI, '')).toEqual({ id: null, status: 'offline' });
  });

  it('has unknown context length and allows images', async () => {
    const calls = fakeFetch(() => new Response('unexpected', { status: 500 }));
    expect(await getModelInfo('openai', OPENAI, 'first-model')).toEqual({ contextLength: 0, vision: true });
    expect(calls).toHaveLength(0);
  });

  it('has a no-op eject', async () => {
    const calls = fakeFetch(() => new Response('unexpected', { status: 500 }));
    await expect(ejectRemoteModel('openai', OPENAI, 'first-model')).resolves.toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe('makeTokenCounter', () => {
  it('uses a rough estimate for Ollama / OpenAI-compatible servers', async () => {
    const count = makeTokenCounter('openai', OPENAI, 'first-model');
    expect(await count('hello')).toBe(2);
    expect(await count('')).toBe(0);
  });
});
