import { useEffect, useRef, useState } from 'react';
import { useDialogFocus } from './useDialogFocus';
import {
  CONTEXT_SLIDER_MAX,
  MIN_CONTEXT,
  contextToSlider,
  estimateModelMemory,
  formatMemoryBytes,
  listChatModels,
  listLoaded,
  sliderToContext,
  type LoadedModel,
  type MemoryEstimate,
  type ModelOption,
} from './lmstudio';
import type { Backend, ModelLoadSettings, OverflowPolicy, Settings } from './settings';
import { AlertIcon, CloseIcon } from './icons';

type Props = {
  settings: Settings;
  backend: Backend;
  onChange: (settings: Settings) => void;
  onClose: () => void;
  onReload: (key: string, name: string, options: ModelLoadSettings) => void;
  currentId: string | null; // the loaded model shown in the top bar
  busy: boolean; // a model is loading or a reply is being written
  version: number; // goes up after each model load, so the panel re-reads what's loaded
};

type Current = { model: ModelOption; loaded: LoadedModel };

/** The model & chat settings panel that slides in from the right. */
export default function SettingsPanel({
  settings,
  backend,
  onChange,
  onClose,
  onReload,
  currentId,
  busy,
  version,
}: Props) {
  const [current, setCurrent] = useState<Current | null | undefined>(undefined); // undefined = still looking
  const [gpuTouched, setGpuTouched] = useState(false);
  const [estimate, setEstimate] = useState<MemoryEstimate | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  useDialogFocus(panelRef);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Find out which model is loaded, and how.
  useEffect(() => {
    if (backend !== 'lmstudio') {
      setCurrent(null);
      return;
    }
    let cancelled = false;
    setGpuTouched(false);
    Promise.all([listChatModels(settings.serverUrl), listLoaded(settings.serverUrl)])
      .then(([models, loaded]) => {
        if (cancelled) return;
        const active = (currentId ? loaded.find((l) => l.identifier === currentId) : undefined) ?? loaded[0];
        const model = active && models.find((m) => m.key === active.key);
        setCurrent(active && model ? { model, loaded: active } : null);
      })
      .catch(() => !cancelled && setCurrent(null));
    return () => {
      cancelled = true;
    };
  }, [version, currentId, backend, settings.serverUrl]);

  const set = (patch: Partial<Settings>) => onChange({ ...settings, ...patch });
  const setModel = (key: string, patch: Partial<ModelLoadSettings>) =>
    set({ models: { ...settings.models, [key]: { ...settings.models[key], ...patch } } });

  const key = current?.model.key;
  const saved: ModelLoadSettings = (key && settings.models[key]) || {};
  const wantedContext = saved.contextLength ?? current?.loaded.contextLength ?? 0;
  const contextChanged = !!current && wantedContext !== current.loaded.contextLength;
  const gpuPercent = Math.round((saved.gpuOffload ?? 1) * 100);

  // Ask LM Studio how much memory these settings would need (debounced while sliding).
  useEffect(() => {
    if (!current || !wantedContext) {
      setEstimate(null);
      return;
    }
    let cancelled = false;
    const clamped = Math.min(current.model.maxContext, Math.max(MIN_CONTEXT, wantedContext));
    const timer = window.setTimeout(() => {
      estimateModelMemory(
        current.model.key,
        {
          contextLength: clamped,
          gpuOffload: saved.gpuOffload,
          keepInMemory: saved.keepInMemory,
        },
        settings.serverUrl,
      ).then((res) => {
        if (!cancelled) setEstimate(res);
      });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [current, wantedContext, saved.gpuOffload, saved.keepInMemory, settings.serverUrl]);

  function reload() {
    if (!current) return;
    const maxContext = current.model.maxContext;
    const contextLength = Math.min(maxContext, Math.max(MIN_CONTEXT, wantedContext));
    const options = { ...saved, contextLength };
    setModel(current.model.key, { contextLength });
    onReload(current.model.key, current.model.name, options);
  }

  return (
    <div className="settings-overlay" onMouseDown={onClose}>
      <aside
        ref={panelRef}
        tabIndex={-1}
        className="settings-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Model settings"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="settings-header">
          <h2>Model settings</h2>
          <button className="topbar-button" aria-label="Close model settings" title="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>

        <div className="settings-body">
          <label className="field">
            <span className="field-label">System prompt</span>
            <textarea
              value={settings.systemPrompt}
              onChange={(e) => set({ systemPrompt: e.target.value })}
              placeholder="Instructions the model follows in every chat"
              rows={4}
            />
          </label>

          <label className="field">
            <span className="field-label">
              Temperature <span className="field-value">{settings.temperature.toFixed(2)}</span>
            </span>
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              value={settings.temperature}
              onChange={(e) => set({ temperature: Number(e.target.value) })}
            />
          </label>

          <label className="field">
            <span className="field-label">Max response length (tokens)</span>
            <input
              type="number"
              min={1}
              value={settings.maxTokens ?? ''}
              placeholder="No limit"
              onChange={(e) => set({ maxTokens: e.target.value && Number(e.target.value) > 0 ? Math.floor(Number(e.target.value)) : null })}
            />
          </label>

          <fieldset className="field">
            <legend className="field-label">Context overflow</legend>
            {(
              [
                ['keep-start', 'Truncate middle', 'Keeps the start and the newest messages'],
                ['drop-oldest', 'Rolling window', 'Drops the oldest messages'],
                ['stop', 'Stop at limit', 'Sends nothing once the chat is full'],
              ] as [OverflowPolicy, string, string][]
            ).map(([value, title, hint]) => (
              <label key={value} className="choice">
                <input type="radio" name="overflow" checked={settings.overflow === value} onChange={() => set({ overflow: value })} />
                <span>
                  {title} <span className="hint">{hint}</span>
                </span>
              </label>
            ))}
          </fieldset>

          <hr />

          {backend === 'lmstudio' ? (
            <>
              {current === undefined && <p className="hint">Checking the loaded model…</p>}
              {current === null && <p className="hint">No model is loaded, or LM Studio can't be reached. Load one to change its settings.</p>}
              {current && (
                <>
                  <h3 className="model-heading">{current.model.name}</h3>
                  <p className="hint">Changing these reloads the model.</p>

                  <div className="field">
                    <label className="field-label" htmlFor="context-length-input">
                      Context length <span className="field-value">max {current.model.maxContext.toLocaleString()}</span>
                    </label>
                    {current.model.maxContext > MIN_CONTEXT && (
                      <input
                        type="range"
                        aria-label="Context length slider"
                        min={0}
                        max={CONTEXT_SLIDER_MAX}
                        step={1}
                        value={contextToSlider(wantedContext, current.model.maxContext)}
                        onChange={(e) =>
                          setModel(current.model.key, {
                            contextLength: sliderToContext(Number(e.target.value), current.model.maxContext),
                          })
                        }
                        disabled={busy}
                      />
                    )}
                    <input
                      id="context-length-input"
                      type="number"
                      min={MIN_CONTEXT}
                      max={current.model.maxContext}
                      step={1024}
                      value={wantedContext}
                      onChange={(e) => setModel(current.model.key, { contextLength: Number(e.target.value) || undefined })}
                      disabled={busy}
                    />
                    <span className="hint">
                      Loaded with {current.loaded.contextLength.toLocaleString()}
                      {estimate && ` · Est. ${formatMemoryBytes(estimate.totalBytes)} (${formatMemoryBytes(estimate.contextBytes)} context)`}
                    </span>
                  </div>

                  <label className="field">
                    <span className="field-label">
                      GPU offload{' '}
                      <span className="field-value">
                        {saved.gpuOffload === undefined ? 'Default' : gpuPercent === 100 ? 'Max' : `${gpuPercent}%`}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={gpuPercent}
                      onChange={(e) => {
                        setGpuTouched(true);
                        setModel(current.model.key, { gpuOffload: Number(e.target.value) / 100 });
                      }}
                      disabled={busy}
                    />
                    {saved.gpuOffload !== undefined && (
                      <button
                        className="link-button"
                        onClick={() => {
                          setGpuTouched(true);
                          setModel(current.model.key, { gpuOffload: undefined });
                        }}
                        disabled={busy}
                      >
                        Use LM Studio's default
                      </button>
                    )}
                  </label>

                  <label className="choice">
                    <input
                      type="checkbox"
                      checked={saved.keepInMemory === true}
                      onChange={(e) => {
                        setGpuTouched(true);
                        setModel(current.model.key, { keepInMemory: e.target.checked });
                      }}
                      disabled={busy}
                    />
                    <span>
                      Keep model in memory <span className="hint">Reserves memory for the whole model. Off lets your computer swap it out.</span>
                    </span>
                  </label>

                  {estimate && !estimate.passesGuardrails && (
                    <div className="memory-warn" role="alert">
                      <AlertIcon />
                      <span>
                        <strong>May not fit in memory</strong> — estimated {formatMemoryBytes(estimate.totalBytes)} exceeds LM Studio's memory limit for
                        this machine. Try lowering context length or GPU offload.
                      </span>
                    </div>
                  )}

                  {(contextChanged || gpuTouched) && (
                    <button className="reload-button" onClick={reload} disabled={busy}>
                      Reload model
                    </button>
                  )}
                </>
              )}
            </>
          ) : (
            <p className="hint">Model loading and hardware settings are managed by Ollama / your local server.</p>
          )}
        </div>
      </aside>
    </div>
  );
}
