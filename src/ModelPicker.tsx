import { useEffect, useRef, useState } from 'react';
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
import { AlertIcon, CheckIcon, ChevronDownIcon, EjectIcon, SpinnerIcon, TrashIcon } from './icons';
import { listAvailableModels, offlineMessage } from './backend';
import type { Backend, ModelLoadSettings, Settings } from './settings';

type Props = {
  dot: string; // status dot colour class: ready, no-model, offline, checking
  label: string; // the loaded model's name, or what's wrong
  mono: boolean; // true when the label is a model name
  loading: { name: string; progress: number; stopping?: boolean; message?: string } | null;
  disabled: boolean; // a reply is being written
  currentId: string | null; // what the top bar says is loaded
  backend: Backend;
  serverUrl: string;
  modelSettings: Settings['models']; // each model's remembered load settings
  onSelect: (model: ModelOption, options: ModelLoadSettings) => void;
  onChooseModel: (id: string) => void; // pick a model on a non-LM-Studio backend right away
  onCancel: () => void; // stop a load in progress
  onEject: (name: string, id: string) => void; // unload the loaded model
};

type PickerModel = {
  key: string;
  name: string;
  sizeBytes?: number;
  maxContext?: number;
};

type Choices = { models: PickerModel[]; loaded: LoadedModel[] };

/** The model name in the top bar. Click it to pick a different downloaded model. */
export default function ModelPicker({ dot, label, mono, loading,
  disabled,
  currentId,
  backend,
  serverUrl,
  modelSettings,
  onSelect,
  onChooseModel,
  onCancel,
  onEject,
}: Props) {
  const [open, setOpen] = useState(false);
  // Choosing a model first asks how to load it. These hold that step.
  const [pending, setPending] = useState<ModelOption | null>(null);
  const [contextDraft, setContextDraft] = useState('');
  const [gpuDraft, setGpuDraft] = useState<number | undefined>(undefined); // 0 to 1; undefined = LM Studio's default
  const [keepDraft, setKeepDraft] = useState(false); // keep the model in memory
  const [estimate, setEstimate] = useState<MemoryEstimate | null>(null);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Fetch the list fresh each time it opens, so new downloads and outside changes show up.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setChoices(null);
    setProblem(null);
    setPending(null);
    if (backend === 'lmstudio') {
      Promise.all([listChatModels(serverUrl), listLoaded(serverUrl)])
        .then(([models, loaded]) => !cancelled && setChoices({ models, loaded }))
        .catch(() => !cancelled && setProblem("Couldn't get the model list. Is LM Studio's server running?"));
    } else {
      listAvailableModels(backend, serverUrl)
        .then((models) => !cancelled && setChoices({ models, loaded: [] }))
        .catch(() => !cancelled && setProblem(offlineMessage(backend, serverUrl)));
    }
    return () => {
      cancelled = true;
    };
  }, [open, backend, serverUrl]);

  // Close on a click outside, or Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); // handled here, so it doesn't also stop a reply
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Ask LM Studio how much memory this model would need with the chosen settings (debounced while sliding).
  useEffect(() => {
    if (!pending) {
      setEstimate(null);
      return;
    }
    let cancelled = false;
    const typed = Number(contextDraft);
    const contextLength =
      contextDraft.trim() && typed > 0 ? Math.min(pending.maxContext, Math.max(MIN_CONTEXT, Math.floor(typed))) : undefined;
    const timer = window.setTimeout(() => {
      estimateModelMemory(pending.key, { contextLength, gpuOffload: gpuDraft, keepInMemory: keepDraft }, serverUrl).then((res) => {
        if (!cancelled) setEstimate(res);
      });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pending, contextDraft, gpuDraft, keepDraft, serverUrl]);

  const locked = disabled || !!loading;

  function startLoadStep(model: PickerModel) {
    if (model.maxContext === undefined) return;
    const saved = modelSettings[model.key] ?? {};
    setContextDraft(saved.contextLength ? String(saved.contextLength) : '');
    setGpuDraft(saved.gpuOffload);
    setKeepDraft(saved.keepInMemory === true);
    setPending({ key: model.key, name: model.name, sizeBytes: model.sizeBytes ?? 0, maxContext: model.maxContext });
  }

  function confirmLoad() {
    if (!pending) return;
    const typed = Number(contextDraft);
    const contextLength =
      contextDraft.trim() && typed > 0 ? Math.min(pending.maxContext, Math.max(MIN_CONTEXT, Math.floor(typed))) : undefined;
    const model = pending;
    setOpen(false);
    onSelect(model, { contextLength, gpuOffload: gpuDraft, keepInMemory: keepDraft });
  }

  return (
    <div className="picker" ref={wrapRef}>
      <button
        className="picker-button"
        onClick={() => setOpen((o) => !o)}
        disabled={locked}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={disabled ? 'Wait for the reply to finish' : 'Change model'}
      >
        {loading ? <SpinnerIcon /> : <span className={`dot ${dot}`} />}
        <span className={mono && !loading ? 'model' : undefined}>
          {loading
            ? loading.message
              ? loading.message
              : loading.stopping
              ? `Stopping the load of ${loading.name}…`
              : `Loading ${loading.name}… ${Math.round(loading.progress * 100)}%`
            : label}
        </span>
        {!loading && <ChevronDownIcon />}
      </button>

      {loading && !loading.stopping && (
        <button className="topbar-button" aria-label="Stop loading" title="Stop loading" onClick={onCancel}>
          <TrashIcon />
        </button>
      )}

      {open && (
        <div className="popover" role={pending ? 'dialog' : 'listbox'}>
          {pending && (
            <div className="load-step">
              <h3 className="load-title">Load {pending.name}</h3>

              <div className="field">
                <label className="field-label" htmlFor="load-context-input">
                  Context length <span className="field-value">max {pending.maxContext.toLocaleString()}</span>
                </label>
                {pending.maxContext > MIN_CONTEXT && (
                  <input
                    type="range"
                    aria-label="Context length slider"
                    min={0}
                    max={CONTEXT_SLIDER_MAX}
                    step={1}
                    value={contextToSlider(
                      contextDraft.trim() && Number(contextDraft) > 0 ? Number(contextDraft) : Math.min(pending.maxContext, 4096),
                      pending.maxContext,
                    )}
                    onChange={(e) => setContextDraft(String(sliderToContext(Number(e.target.value), pending.maxContext)))}
                  />
                )}
                <input
                  id="load-context-input"
                  type="number"
                  min={MIN_CONTEXT}
                  max={pending.maxContext}
                  step={1024}
                  value={contextDraft}
                  placeholder="LM Studio's default"
                  onChange={(e) => setContextDraft(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && confirmLoad()}
                  autoFocus
                />
                <span className="hint">
                  {estimate
                    ? `Est. ${formatMemoryBytes(estimate.totalBytes)} (${formatMemoryBytes(estimate.contextBytes)} context)`
                    : 'A larger context uses more memory.'}
                </span>
                {contextDraft.trim() !== '' && (
                  <button className="link-button" onClick={() => setContextDraft('')}>
                    Use LM Studio's default
                  </button>
                )}
              </div>

              <label className="field">
                <span className="field-label">
                  GPU offload{' '}
                  <span className="field-value">
                    {gpuDraft === undefined ? 'Default' : gpuDraft >= 1 ? 'Max' : `${Math.round(gpuDraft * 100)}%`}
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round((gpuDraft ?? 1) * 100)}
                  onChange={(e) => setGpuDraft(Number(e.target.value) / 100)}
                />
                {gpuDraft !== undefined && (
                  <button className="link-button" onClick={() => setGpuDraft(undefined)}>
                    Use LM Studio's default
                  </button>
                )}
              </label>

              <label className="choice">
                <input type="checkbox" checked={keepDraft} onChange={(e) => setKeepDraft(e.target.checked)} />
                <span>
                  Keep model in memory <span className="hint">Reserves memory for the whole model. Off lets your computer swap it out.</span>
                </span>
              </label>

              {estimate && !estimate.passesGuardrails && (
                <div className="memory-warn" role="alert">
                  <AlertIcon />
                  <span>
                    <strong>May not fit in memory</strong> — estimated {formatMemoryBytes(estimate.totalBytes)} exceeds LM Studio's memory limit
                    for this machine. Try lowering context length or GPU offload.
                  </span>
                </div>
              )}

              <div className="load-actions">
                <button className="link-button" onClick={() => setPending(null)}>
                  Back
                </button>
                <button className="reload-button" onClick={confirmLoad}>
                  Load
                </button>
              </div>
            </div>
          )}

          {!pending && problem && <p className="popover-note">{problem}</p>}
          {!pending && !problem && !choices && <p className="popover-note">Loading models…</p>}
          {!pending && choices?.models.length === 0 && (
            <p className="popover-note">{backend === 'lmstudio' ? 'No downloaded models found.' : 'No models found.'}</p>
          )}
          {!pending && choices?.models.map((m) => {
            // Tick only the model the top bar names. (While a model is still loading, the SDK already lists it.)
            const isLoaded =
              backend === 'lmstudio'
                ? !!currentId && choices.loaded.some((l) => l.identifier === currentId && l.key === m.key)
                : !!currentId && currentId === m.key;
            return (
              <div key={m.key} className="popover-row">
                <button
                  className="popover-item"
                  role="option"
                  aria-selected={isLoaded}
                  onClick={() => {
                    if (isLoaded) setOpen(false);
                    else if (backend === 'lmstudio') startLoadStep(m);
                    else {
                      setOpen(false);
                      onChooseModel(m.key);
                    }
                  }}
                >
                  <span className="popover-check">{isLoaded && <CheckIcon />}</span>
                  <span className="popover-name">{m.name}</span>
                  {m.sizeBytes !== undefined && <span className="popover-size">{formatMemoryBytes(m.sizeBytes)}</span>}
                </button>
                {isLoaded && (backend === 'lmstudio' || backend === 'ollama') && (
                  <button
                    className="eject-button"
                    aria-label="Eject"
                    title="Eject model"
                    onClick={() => {
                      setOpen(false);
                      onEject(m.name, m.key);
                    }}
                  >
                    <EjectIcon />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
