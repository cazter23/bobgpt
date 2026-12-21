import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { checkServer, listAvailableModels, offlineMessage, type ServerStatus } from './backend';
import { DEFAULT_SETTINGS, defaultServerUrl, normalizeLocalUrl, type Colour, type Settings, type Style } from './settings';
import { swatchBackground } from './theme';
import { CODE_FONTS, TEXT_FONTS, TEXT_FONT_GROUPS, loadAllFonts, type CodeFont, type TextFont } from './fonts';
import { CloseIcon } from './icons';
import { useDialogFocus } from './useDialogFocus';

type Tab = 'look' | 'text' | 'general';

const TABS: [Tab, string][] = [
  ['look', 'Look'],
  ['text', 'Text'],
  ['general', 'General'],
];

const SWATCHES: [Colour, string][] = [
  ['default', 'Twilight'],
  ['ocean', 'Ocean'],
  ['sunset', 'Sunset'],
  ['forest', 'Forest'],
  ['rose', 'Rose'],
  ['ember', 'Ember'],
  ['graphite', 'Graphite'],
  ['plain', 'Plain'],
];

const STYLE_CHOICES: [Style, string][] = [
  ['default', 'Default'],
  ['grid', 'Dot Grid'],
  ['brutalist', 'Brutalist'],
  ['frosted', 'Frosted'],
  ['neon', 'Neon'],
];

type Props = {
  settings: Settings;
  onChange: (settings: Settings) => void;
  onClose: () => void;
  chatCount: number; // saved chats
  storageBytes: number; // approximate bytes used in localStorage for chats
  onExport: () => Promise<void>; // save a backup file (with the chats' images)
  onImport: (file: File) => Promise<string>; // add a backup file's chats; says what happened, or throws
  onDeleteAll: () => void;
  busy: boolean; // a reply is being written
};

function formatStorageSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** A row of buttons where exactly one is chosen. */
function Segmented<T extends string>({
  value,
  options,
  onChange,
  disabled = false,
}: {
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="segmented" role="group">
      {options.map(([v, label]) => (
        <button key={v} aria-pressed={value === v} onClick={() => onChange(v)} disabled={disabled}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** Preferences for the whole app (not for one chat or model). Slides in from the left. */
export default function PreferencesPanel({ settings, onChange, onClose, chatCount, storageBytes, onExport, onImport, onDeleteAll, busy }: Props) {
  const [tab, setTab] = useState<Tab>('look');
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [dataNote, setDataNote] = useState<string | null>(null);
  const [serverUrlDraft, setServerUrlDraft] = useState(settings.serverUrl);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ status: ServerStatus; text: string } | null>(null);
  const testSeq = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  useDialogFocus(panelRef);

  useEffect(() => {
    // Don't overwrite what is being typed when it already matches the saved URL (e.g. a partial valid port).
    setServerUrlDraft((draft) => (normalizeLocalUrl(draft) === settings.serverUrl ? draft : settings.serverUrl));
  }, [settings.serverUrl]);

  // A result is only about the backend and URL it was tested with, so clear and invalidate any in-flight check when either changes.
  useEffect(() => {
    testSeq.current++;
    setTesting(false);
    setTestResult(null);
  }, [settings.backend, serverUrlDraft]);

  const serverUrlValid = normalizeLocalUrl(serverUrlDraft) !== null;
  const corsHint =
    settings.backend === 'lmstudio'
      ? "Enable CORS in LM Studio's server settings (default port 1234)."
      : settings.backend === 'ollama'
        ? 'Allow CORS in Ollama by setting OLLAMA_ORIGINS=* (default port 11434).'
        : 'Make sure your local server is running with CORS enabled (default port 8080).';

  function chooseBackend(backend: Settings['backend']) {
    const serverUrl = defaultServerUrl(backend);
    setServerUrlDraft(serverUrl);
    set({ backend, serverUrl, selectedModel: '' });
  }

  function changeServerUrl(raw: string) {
    setServerUrlDraft(raw);
    const normalized = normalizeLocalUrl(raw);
    if (normalized) set({ serverUrl: normalized });
  }

  async function testConnection() {
    const normalized = normalizeLocalUrl(serverUrlDraft);
    if (!normalized) return;
    const seq = ++testSeq.current;
    const backend = settings.backend;
    setTesting(true);
    setTestResult(null);
    try {
      const check = await checkServer(backend, normalized, settings.selectedModel);
      if (seq !== testSeq.current) return;
      if (check.status === 'offline') {
        setTestResult({ status: 'offline', text: offlineMessage(backend, normalized) });
      } else if (check.status === 'no-model' || !check.id) {
        setTestResult({ status: 'no-model', text: 'Connected, but no models are loaded.' });
      } else if (backend === 'lmstudio') {
        setTestResult({ status: 'ready', text: `Connected · ${check.id}` });
      } else {
        const models = await listAvailableModels(backend, normalized);
        if (seq !== testSeq.current) return;
        const n = models.length;
        setTestResult({ status: 'ready', text: `Connected · ${n} ${n === 1 ? 'model' : 'models'} available` });
      }
    } catch {
      if (seq === testSeq.current) setTestResult({ status: 'offline', text: offlineMessage(backend, normalized) });
    } finally {
      if (seq === testSeq.current) setTesting(false);
    }
  }

  async function restore(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ''; // so choosing the same file again still works
    if (!file) return;
    try {
      setDataNote(await onImport(file));
    } catch (err) {
      setDataNote(err instanceof Error ? err.message : "Couldn't read that file.");
    }
  }

  // Only pull in the extra font stylesheets once the user opens the Text tab.
  useEffect(() => {
    if (tab === 'text') loadAllFonts();
  }, [tab]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const set = (patch: Partial<Settings>) => onChange({ ...settings, ...patch });
  const appearanceChanged =
    settings.theme !== DEFAULT_SETTINGS.theme ||
    settings.style !== DEFAULT_SETTINGS.style ||
    settings.colour !== DEFAULT_SETTINGS.colour ||
    settings.customColour !== DEFAULT_SETTINGS.customColour ||
    settings.textFont !== DEFAULT_SETTINGS.textFont ||
    settings.codeFont !== DEFAULT_SETTINGS.codeFont ||
    settings.textSize !== DEFAULT_SETTINGS.textSize ||
    settings.lineSpacing !== DEFAULT_SETTINGS.lineSpacing;

  function resetAppearance() {
    set({
      theme: DEFAULT_SETTINGS.theme,
      style: DEFAULT_SETTINGS.style,
      colour: DEFAULT_SETTINGS.colour,
      customColour: DEFAULT_SETTINGS.customColour,
      textFont: DEFAULT_SETTINGS.textFont,
      codeFont: DEFAULT_SETTINGS.codeFont,
      textSize: DEFAULT_SETTINGS.textSize,
      lineSpacing: DEFAULT_SETTINGS.lineSpacing,
    });
  }

  return (
    <div className="settings-overlay from-left" onMouseDown={onClose}>
      <aside
        ref={panelRef}
        tabIndex={-1}
        className="settings-panel left"
        role="dialog"
        aria-modal="true"
        aria-label="Preferences"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="settings-header">
          <h2>Preferences</h2>
          <button className="topbar-button" aria-label="Close preferences" title="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>

        <div className="prefs-tabs" role="tablist" aria-label="Preference sections">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="settings-body" role="tabpanel" aria-label={TABS.find(([id]) => id === tab)?.[1]}>
          {tab === 'look' && (
            <>
              <div className="field">
                <span className="field-label">Theme</span>
                <Segmented
                  value={settings.theme}
                  onChange={(theme) => set({ theme })}
                  options={[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]}
                />
              </div>

              <div className="field">
                <span className="field-label">Style</span>
                <div className="style-grid" role="group" aria-label="Style">
                  {STYLE_CHOICES.map(([value, label]) => (
                    <button
                      key={value}
                      className="style-card"
                      aria-pressed={settings.style === value}
                      onClick={() => set({ style: value })}
                    >
                      <span className={`style-preview style-preview-${value}`} aria-hidden="true" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <span className="field-label">Colour</span>
                <div className="swatches" role="group" aria-label="Colour">
                  {SWATCHES.map(([value, label]) => (
                    <button
                      key={value}
                      className="swatch"
                      style={{ background: swatchBackground(value, settings.customColour) }}
                      aria-pressed={settings.colour === value}
                      aria-label={label}
                      title={label}
                      onClick={() => set({ colour: value })}
                    />
                  ))}
                  <label
                    className="swatch custom"
                    style={{ background: swatchBackground('custom', settings.customColour) }}
                    aria-pressed={settings.colour === 'custom'}
                    title="Pick your own colour"
                  >
                    <input
                      type="color"
                      aria-label="Custom colour"
                      value={settings.customColour}
                      onChange={(e) => set({ colour: 'custom', customColour: e.target.value })}
                    />
                  </label>
                </div>
                <span className="hint">{settings.colour === 'custom' ? 'Custom' : SWATCHES.find(([v]) => v === settings.colour)?.[1]}</span>
              </div>

              <div className="prefs-reset">
                <button className="secondary-button" onClick={resetAppearance} disabled={!appearanceChanged}>
                  Reset appearance
                </button>
              </div>
            </>
          )}

          {tab === 'text' && (
            <>
              <div className="text-preview" aria-label="Text preview">
                <span className="text-preview-label">Preview</span>
                <p>
                  Local models run right on your machine—fast, private, and offline. Tune <code>temperature</code> anytime.
                </p>
              </div>

              <div className="field">
                <span className="field-label">Text font</span>
                <select
                  className="font-select"
                  aria-label="Text font"
                  value={settings.textFont}
                  style={{ fontFamily: TEXT_FONTS.find((f) => f.id === settings.textFont)?.stack }}
                  onChange={(e) => set({ textFont: e.target.value as TextFont })}
                >
                  {TEXT_FONT_GROUPS.map((group) => (
                    <optgroup key={group} label={group}>
                      {TEXT_FONTS.filter((f) => f.group === group).map((f) => (
                        <option key={f.id} value={f.id} style={{ fontFamily: f.stack }}>
                          {f.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>

              <div className="field">
                <span className="field-label">Code font</span>
                <select
                  className="font-select"
                  aria-label="Code font"
                  value={settings.codeFont}
                  style={{ fontFamily: CODE_FONTS.find((f) => f.id === settings.codeFont)?.stack }}
                  onChange={(e) => set({ codeFont: e.target.value as CodeFont })}
                >
                  {CODE_FONTS.map((f) => (
                    <option key={f.id} value={f.id} style={{ fontFamily: f.stack }}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <span className="field-label">Text size</span>
                <Segmented
                  value={settings.textSize}
                  onChange={(textSize) => set({ textSize })}
                  options={[['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']]}
                />
              </div>

              <div className="field">
                <span className="field-label">Line spacing</span>
                <Segmented
                  value={settings.lineSpacing}
                  onChange={(lineSpacing) => set({ lineSpacing })}
                  options={[['compact', 'Compact'], ['normal', 'Normal'], ['relaxed', 'Relaxed']]}
                />
              </div>
            </>
          )}

          {tab === 'general' && (
            <>
              <h3 className="settings-section">Chat display</h3>

              <div className="field">
                <span className="field-label">Thinking (reasoning models)</span>
                <Segmented
                  value={settings.thinking}
                  onChange={(thinking) => set({ thinking })}
                  options={[['collapsed', 'Collapsed'], ['open', 'Open'], ['hidden', 'Hidden']]}
                />
              </div>

              <label className="choice">
                <input type="checkbox" checked={settings.showContext} onChange={(e) => set({ showContext: e.target.checked })} />
                <span>
                  Show context dial <span className="hint">How full the model's memory is, in the top bar</span>
                </span>
              </label>

              <label className="choice">
                <input type="checkbox" checked={settings.showSpeed} onChange={(e) => set({ showSpeed: e.target.checked })} />
                <span>
                  Show speed under replies <span className="hint">Tokens per second</span>
                </span>
              </label>

              <hr />
              <h3 className="settings-section">Behaviour</h3>

              <label className="choice">
                <input type="checkbox" checked={settings.ctrlEnterToSend} onChange={(e) => set({ ctrlEnterToSend: e.target.checked })} />
                <span>
                  Ctrl+Enter to send <span className="hint">Enter then adds a new line</span>
                </span>
              </label>

              <label className="choice">
                <input type="checkbox" checked={settings.autoTitle} onChange={(e) => set({ autoTitle: e.target.checked })} />
                <span>
                  Let the model name chats{' '}
                  <span className="hint">Uses the loaded model for a few seconds after the first reply</span>
                </span>
              </label>

              <hr />
              <h3 className="settings-section">Local server</h3>

              <div className="field">
                <span className="field-label">Backend</span>
                <Segmented
                  value={settings.backend}
                  onChange={chooseBackend}
                  disabled={busy}
                  options={[
                    ['lmstudio', 'LM Studio'],
                    ['ollama', 'Ollama'],
                    ['openai', 'OpenAI-compatible'],
                  ]}
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="server-url-input">
                  Server URL
                </label>
                <input
                  id="server-url-input"
                  type="text"
                  inputMode="url"
                  value={serverUrlDraft}
                  placeholder={defaultServerUrl(settings.backend)}
                  onChange={(e) => changeServerUrl(e.target.value)}
                  aria-invalid={!serverUrlValid}
                  disabled={busy}
                />
                <div className="server-test">
                  <button
                    className="secondary-button"
                    onClick={testConnection}
                    disabled={!serverUrlValid || busy || testing}
                  >
                    {testing ? 'Testing…' : 'Test connection'}
                  </button>
                  {testResult && (
                    <span className="server-test-status" role="status">
                      <span className={`dot ${testResult.status}`} />
                      {testResult.text}
                    </span>
                  )}
                </div>
                {!serverUrlValid && (
                  <span className="hint">Only local URLs are allowed: http://localhost:&lt;port&gt; or http://127.0.0.1:&lt;port&gt;.</span>
                )}
                <span className="hint">{corsHint}</span>
              </div>

              <hr />
              <h3 className="settings-section">Your data</h3>
              <p className="hint data-summary">
                {chatCount === 0
                  ? 'No saved chats yet.'
                  : `${chatCount} saved ${chatCount === 1 ? 'chat' : 'chats'} · ${formatStorageSize(storageBytes)}`}
              </p>

              <div className="data-actions">
                <button
                  className="secondary-button"
                  onClick={() => onExport().catch(() => setDataNote("Couldn't read the chats' images, so no backup was saved."))}
                  disabled={chatCount === 0}
                >
                  Back up chats
                </button>
                <button className="secondary-button" onClick={() => fileInput.current?.click()} disabled={busy}>
                  Restore from backup
                </button>
                <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={restore} />
              </div>
              {dataNote && <p className="hint">{dataNote}</p>}

              {confirmingDelete ? (
                <div className="confirm-inline">
                  <p>
                    Delete {chatCount === 1 ? 'your saved chat' : `all ${chatCount} saved chats`} and every folder? This can't be undone.
                  </p>
                  <div className="data-actions">
                    <button className="secondary-button" onClick={() => setConfirmingDelete(false)}>
                      Cancel
                    </button>
                    <button
                      className="secondary-button danger"
                      onClick={() => {
                        onDeleteAll();
                        setConfirmingDelete(false);
                        setDataNote('All chats deleted.');
                      }}
                    >
                      Delete everything
                    </button>
                  </div>
                </div>
              ) : (
                <div className="data-actions">
                  <button
                    className="secondary-button danger"
                    onClick={() => {
                      setDataNote(null);
                      setConfirmingDelete(true);
                    }}
                    disabled={busy || chatCount === 0}
                  >
                    Delete all chats…
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
