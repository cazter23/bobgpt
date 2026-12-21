import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { generateTitle, streamChat, ServerUnreachableError, type ChatMessage } from './api';
import { ensureNothingLoaded, swapModel, type ModelOption } from './lmstudio';
import {
  checkServer,
  ejectFailureMessage,
  ejectRemoteModel,
  getModelInfo,
  makeTokenCounter,
  noModelMessage,
  offlineMessage,
  statusText,
} from './backend';
import ModelPicker from './ModelPicker';
import ContextDial from './ContextDial';
import SettingsPanel from './SettingsPanel';
import PreferencesPanel from './PreferencesPanel';
import { SETTINGS_KEY, loadSettings, saveSettings, type ModelLoadSettings, type Settings } from './settings';
import { ContextError, NoVisionError, conversationTokens, fitToContext, tidyForModel, withoutImages } from './trim';
import { addImage, forgetImages, getImages, imageIdsIn, pruneImages, shrinkImage, storeImageData, storeImages } from './images';
import { isTextFile, readTextFile, TEXT_FILE_ACCEPT, type AttachedFile } from './files';
import { AttachmentThumb, MessageImages } from './ImageThumbs';
import MessageRow, { type RowAction } from './MessageRow';
import { splitThinking } from './thinking';
import { downloadBackup, readBackup } from './backup';
import { firstMatchIndex, searchTerms } from './search';
import { chatsInSidebarOrder } from './order';
import { applyAppearance, applyFonts, followSystemTheme } from './theme';
import {
  AlertIcon,
  ArrowDownIcon,
  CloseIcon,
  ComposeIcon,
  FileIcon,
  GearIcon,
  GhostIcon,
  PlusIcon,
  SendIcon,
  SidebarIcon,
  SlidersIcon,
  StopIcon,
} from './icons';
import Sidebar from './Sidebar';
import ConfirmDialog from './ConfirmDialog';
import CopyButton from './CopyButton';
import {
  CHATS_KEY,
  FOLDERS_KEY,
  loadChats,
  loadFolders,
  loadSidebarSize,
  saveChats,
  saveFolders,
  saveSidebarSize,
  savedChatsUnreadable,
  titleFrom,
  UNNAMED_CHAT,
  type Chat,
  type Folder,
} from './storage';

type Status = 'checking' | 'ready' | 'no-model' | 'offline';

/** A short line shown above the input box on an empty chat. */
function pickGreeting(): string {
  const hour = new Date().getHours();
  const timeOfDay = hour < 5 ? 'Up late?' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const options = [
    timeOfDay,
    'What can I help with?',
    "What's on your mind?",
    'Where should we start?',
    'Ask me anything',
    'Running on your PC, not the cloud',
    'Your GPU says hi (and is a little warm)',
    "Go on, I'm all tokens",
    'No subscription required',
    "I'd say I'm all ears, but I'm mostly matrices",
    'Nobody else is listening in here',
    'Thinking cap: on',
  ];
  return options[Math.floor(Math.random() * options.length)];
}

const NO_VISION = "The loaded model can't see images. Load a vision model to attach them.";

/** One of your messages, with its images and files (if any). An edited message keeps its `id`. */
function userMessage(
  text: string,
  images: string[],
  id: string = crypto.randomUUID(),
  files: { name: string; content: string }[] = [],
): ChatMessage {
  return {
    id,
    role: 'user',
    content: text,
    ...(images.length ? { images } : {}),
    ...(files.length ? { files } : {}),
  };
}

/** True while files (not, say, a chat from the sidebar) are being dragged. */
const draggingFiles = (e: { dataTransfer: DataTransfer | null }) => !!e.dataTransfer?.types.includes('Files');

/** True when the chat is scrolled to (or within a few lines of) its newest message. */
const nearBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 60;

/**
 * Waits for `promise`, but gives up after `ms` (throwing an Error with `timeoutMessage`) or as soon as `signal`
 * is aborted (throwing its reason). For calls that could otherwise hang: LM Studio's SDK socket and IndexedDB.
 */
function within<T>(promise: Promise<T>, ms: number, timeoutMessage: string, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const settle = (finish: () => void) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      finish();
    };
    const onAbort = () => settle(() => reject(signal!.reason));
    const timer = setTimeout(() => settle(() => reject(new Error(timeoutMessage))), ms);
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort);
    promise.then(
      (value) => settle(() => resolve(value)),
      (e) => settle(() => reject(e)),
    );
  });
}

/** Makes a textarea grow with its content (up to the max-height set in CSS). */
function useAutoGrow(ref: React.RefObject<HTMLTextAreaElement | null>, value: string, active = true) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    el.style.height = '';
    if (el.value) el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`; // + borders
  }, [ref, value, active]);
}

/** Enter submits and Shift+Enter adds a new line; or, if `ctrlToSend`, Ctrl+Enter submits and Enter adds a new line. */
function enterToSubmit(submit: () => void, ctrlToSend: boolean) {
  return (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    const submits = ctrlToSend ? e.ctrlKey || e.metaKey : !e.shiftKey;
    if (submits) {
      e.preventDefault();
      submit();
    }
  };
}

export default function App() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('checking');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editText, setEditText] = useState('');
  const [greeting] = useState(pickGreeting);
  const [chats, setChats] = useState<Chat[]>(loadChats);
  const [folders, setFolders] = useState<Folder[]>(loadFolders);
  const [activeId, setActiveId] = useState<string | null>(null); // null = a new chat that isn't saved yet
  const [sidebarSize, setSidebarSize] = useState(loadSidebarSize);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false); // the gear: chat and model settings
  const [prefsOpen, setPrefsOpen] = useState(false); // the bottom-left icon: appearance, behaviour, your data

  function openPreferences() {
    setSettingsOpen(false);
    setPrefsOpen(true);
  }
  const [loading, setLoading] = useState<{ name: string; progress: number; stopping?: boolean; message?: string } | null>(null); // a model is being swapped
  const [modelsVersion, setModelsVersion] = useState(0); // goes up after each swap
  const [incognito, setIncognito] = useState(false); // this chat is never saved
  const [leaveAction, setLeaveAction] = useState<(() => void) | null>(null); // waiting for "discard this incognito chat?"
  const [queue, setQueue] = useState<{ id: string; text: string; images: string[]; files: { name: string; content: string }[] }[]>([]); // messages waiting to be sent, one at a time, each after the previous reply
  const [attachments, setAttachments] = useState<string[]>([]); // ids of images waiting in the input box
  const [fileAttachments, setFileAttachments] = useState<AttachedFile[]>([]); // text/code files waiting in the input box
  const [vision, setVision] = useState(false); // the loaded model can see images
  const [dragOver, setDragOver] = useState(false); // files are being dragged over the chat
  const incognitoImages = useRef(new Set<string>()); // images from this incognito chat, held only in memory
  const attachInput = useRef<HTMLInputElement>(null);
  const [searchFocus, setSearchFocus] = useState(0); // goes up on Ctrl+K, to focus the sidebar's search field
  const [jump, setJump] = useState<{ chatId: string; query: string } | null>(null); // scroll to a search match once the chat is open
  const [writingIn, setWritingIn] = useState<string | null>(null); // the chat a reply is being written in (you can look at other chats meanwhile)
  const [queueChat, setQueueChat] = useState<string | null>(null); // the chat the queued messages belong to
  const streamRef = useRef<{ chatId: string; snapshot: () => ChatMessage[] } | null>(null); // the reply being written: its chat, and the chat as it is so far
  const viewId = useRef<string | null>(null); // the saved chat on screen
  const [queueExpanded, setQueueExpanded] = useState(false); // show every queued message, not just the first few
  const [leavingItem, setLeavingItem] = useState<{ id: string; text: string; images: string[]; files: { name: string; content: string }[]; index: number } | null>(null); // a removed row, shrinking away
  const [queuePaused, setQueuePaused] = useState(false); // after Stop or an error, the queue waits for you
  const pendingName = useRef<{ modelId: string; chatId: string; userText: string; replyText: string } | null>(null); // a chat name still to be asked for
  const refreshSeq = useRef(0); // bumps on each model check, so an older answer can't overwrite a newer one

  const [contextSize, setContextSize] = useState(0); // how many tokens the loaded model can hold (0 = unknown)
  const [contextUsed, setContextUsed] = useState(0); // how many this chat uses
  const counters = useRef<Record<string, (text: string) => Promise<number>>>({});

  const abortRef = useRef<AbortController | null>(null);
  const busy = useRef(false); // true from the moment a send starts, so double-clicks can't start two replies
  const loadingRef = useRef(false); // true while a model is being swapped
  const loadAbort = useRef<AbortController | null>(null); // stops that swap
  const scrollRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const editRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottom = useRef(true);
  const lastScrollTop = useRef(0); // to tell which way the chat was scrolled
  const userScroll = useRef<{ at: number; held: boolean; direction: 'up' | 'down' | null }>({ at: 0, held: false, direction: null }); // when and which way you last wheeled, touched, pressed a key or held the mouse on the chat
  const [scrolledUp, setScrolledUp] = useState(false); // shows the "scroll to the newest message" button
  const [retrying, setRetrying] = useState(false); // the error's Retry button is checking for LM Studio

  // A reply may be written in one chat while you look at another. These tell the two apart.
  const viewKey = incognito ? 'incognito' : activeId; // which chat is on screen
  const writingHere = generating && writingIn === viewKey; // the reply being written is in the chat on screen
  const queueHere = queueChat === viewKey; // the queued messages belong to the chat on screen
  const shownQueue = queueHere ? queue : [];

  useAutoGrow(inputRef, input, messages.length === 0);
  useAutoGrow(inputRef, input, messages.length > 0);
  useAutoGrow(editRef, editText, editingIndex !== null);

  // Save chats and the sidebar size whenever they change.
  useEffect(() => {
    if (!saveChats(chats)) setError("Couldn't save your chats: the browser's storage is full or blocked.");
  }, [chats]);
  useEffect(() => {
    if (!saveFolders(folders)) setError("Couldn't save your folders: the browser's storage is full or blocked.");
  }, [folders]);
  useEffect(() => saveSidebarSize(sidebarSize), [sidebarSize]);
  // Images of saved chats are kept in IndexedDB. Once no saved chat uses one (its chat or message was
  // deleted, or an edit cut the chat short) it is deleted too. Also runs on start, to tidy up.
  // Images used by the chats saved in storage are kept as well, as another tab may have chats this one doesn't know of yet.
  // Not if the saved chats couldn't be read: their images are still needed if they're rescued.
  useEffect(() => {
    if (savedChatsUnreadable()) return;
    const timer = setTimeout(() => {
      pruneImages(() => new Set([...imageIdsIn(chats), ...imageIdsIn(loadChats())])).catch(() => {});
    }, 1000);
    return () => clearTimeout(timer);
  }, [chats]);

  // Say so if the saved chats couldn't be read when the app started.
  useEffect(() => {
    const problem = savedChatsUnreadable();
    if (!problem) return;
    setError(
      problem.blocked
        ? "This browser isn't letting the app use its storage, so saved chats can't be shown and new ones won't be saved."
        : problem.copiedTo
        ? `Your saved chats couldn't be read, so the list starts empty. The unreadable data was kept in this browser's storage as "${problem.copiedTo}".`
        : "Your saved chats couldn't be read, and there was no room to keep a copy. Chats won't be saved until that is sorted out, so the old ones aren't overwritten.",
    );
  }, []);

  // Another tab saved its chats, folders or settings: take them on here, so that this tab's next save doesn't
  // overwrite them. Only what really differs is taken on: re-saving something equal would write it again (in this
  // version's format, which another version of the app may not share) and set that tab off in turn, for ever.
  useEffect(() => {
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const onStorage = (e: StorageEvent) => {
      if (e.storageArea !== localStorage) return;
      const all = e.key === null; // the other tab cleared the storage
      if (all || e.key === CHATS_KEY) {
        const fresh = loadChats();
        setChats((prev) => (same(prev, fresh) ? prev : fresh));
        // If the open chat was changed there, show that, unless a reply is being written or a message edited here.
        const open = activeId ? fresh.find((c) => c.id === activeId) : undefined;
        if (open && !busy.current && editingIndex === null) {
          setMessages((prev) => (JSON.stringify(prev) === JSON.stringify(open.messages) ? prev : open.messages));
        }
      }
      if (all || e.key === FOLDERS_KEY) {
        const fresh = loadFolders();
        setFolders((prev) => (same(prev, fresh) ? prev : fresh));
      }
      if (all || e.key === SETTINGS_KEY) {
        const fresh = loadSettings();
        setSettings((prev) => (same(prev, fresh) ? prev : fresh));
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [activeId, editingIndex]);
  useEffect(() => {
    if (!saveSettings(settings)) setError("Couldn't save your settings: the browser's storage is full or blocked.");
  }, [settings]);

  // Theme, style and text size. "System" follows the computer's light/dark setting as it changes.
  useEffect(() => {
    const apply = () =>
      applyAppearance(settings.theme, settings.textSize, settings.colour, settings.customColour, settings.lineSpacing, settings.style, incognito);
    apply();
    if (settings.theme !== 'system') return;
    return followSystemTheme(apply);
  }, [settings.theme, settings.textSize, settings.colour, settings.customColour, settings.lineSpacing, settings.style, incognito]);

  useEffect(() => {
    applyFonts(settings.textFont, settings.codeFont);
  }, [settings.textFont, settings.codeFont]);

  // Get the active model's context length (and whether it can see images) from the configured backend...
  useEffect(() => {
    if (status !== 'ready' || !model) {
      setContextSize(0);
      setVision(false);
      return;
    }
    let cancelled = false;
    getModelInfo(settings.backend, settings.serverUrl, model)
      .then((info) => {
        if (cancelled) return;
        setContextSize(info.contextLength);
        setVision(info.vision);
      })
      .catch(() => {
        if (cancelled) return;
        setContextSize(0);
        setVision(false);
      });
    return () => {
      cancelled = true;
    };
  }, [model, status, modelsVersion, settings.backend, settings.serverUrl]);

  // ...and how much of it this chat uses. Counted by the model's own tokenizer, once a reply has finished
  // (and not while a model is being loaded or ejected, when `model` still names the one on its way out).
  const swapping = !!loading;
  useEffect(() => {
    if (!settings.showContext || !model || !contextSize || generating || swapping) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const count = (counters.current[model] ??= makeTokenCounter(settings.backend, settings.serverUrl, model));
      try {
        // A model that can't see images is sent only the text, so their cost doesn't count then.
        const used = await conversationTokens(tidyForModel(vision ? messages : withoutImages(messages)), settings.systemPrompt, count);
        if (!cancelled) setContextUsed(used);
      } catch {
        /* keep the last number */
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [messages, settings.systemPrompt, settings.showContext, settings.backend, settings.serverUrl, model, contextSize, generating, vision, swapping]);

  // Incognito gets its own colours (see the end of styles.css), so the whole page, not just .app, changes.
  useEffect(() => {
    const root = document.documentElement;
    if (incognito) root.setAttribute('data-incognito', '');
    else root.removeAttribute('data-incognito');
    return () => root.removeAttribute('data-incognito');
  }, [incognito]);

  /** Stores `msgs` as the content of chat `id`, creating the chat (named after its first message) if needed. */
  function commit(id: string, msgs: ChatMessage[]) {
    if (incognito) return; // incognito chats are never saved
    setChats((prev) => {
      const existing = prev.find((c) => c.id === id);
      const chat: Chat = {
        ...existing, // keeps its folder
        id,
        // A chat started from a folder's menu is "Unnamed chat" until you name it; if you haven't, its first message names it.
        title:
          existing && !(existing.messages.length === 0 && existing.title === UNNAMED_CHAT)
            ? existing.title
            : titleFrom(msgs[0].content || msgs[0].files?.[0]?.name || ''),
        messages: msgs,
        updatedAt: Date.now(),
      };
      return [chat, ...prev.filter((c) => c.id !== id)];
    });
  }

  // Ask the configured server which model is active. Called on start, on window focus, and before each reply.
  const refreshModel = useCallback(async (): Promise<{ id: string | null; status: Status }> => {
    const seq = ++refreshSeq.current;
    const result = await checkServer(settings.backend, settings.serverUrl, settings.selectedModel);
    if (seq === refreshSeq.current) {
      setModel(result.id);
      setStatus(result.status);
    }
    return result;
  }, [settings.backend, settings.serverUrl, settings.selectedModel]);

  // Switching backend or server URL invalidates anything counted for the old server.
  useEffect(() => {
    counters.current = {};
  }, [settings.backend, settings.serverUrl]);

  useEffect(() => {
    refreshModel();
    const onFocus = () => {
      if (!busy.current && !loadingRef.current) refreshModel();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshModel]);

  // Keep the newest text in view while streaming, unless the user scrolled up to read.
  // (Also re-checks whether the "scroll to the newest message" button is needed, as the chat may have grown or shrunk.)
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return setScrolledUp(false);
    if (stickToBottom.current) el.scrollTop = el.scrollHeight;
    setScrolledUp(!nearBottom(el));
  }, [messages, error]);

  function scrollToBottom() {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottom.current = true; // and keep following a reply that is still streaming
    userScroll.current = { at: 0, held: false, direction: null }; // the scroll this causes isn't you scrolling up
    el.scrollTop = el.scrollHeight;
    inputRef.current?.focus(); // the button disappears, so focus goes somewhere useful
  }

  // Following the reply: while one is written, the newest text is kept in view, until YOU scroll up. That has to be noticed
  // from what you do, not from how far you've gone: a mouse wheel or touchpad scrolls in many small steps, the first of
  // which is still near the bottom, and the next piece of the reply would snap the page back down and undo the rest.
  // `direction` is what the wheel or key says (null when the input can't say, like a touch or the scroll bar).
  const markUserScroll = (direction: 'up' | 'down' | null = null) => {
    userScroll.current.at = Date.now();
    userScroll.current.direction = direction;
  };
  const stopFollowing = () => {
    stickToBottom.current = false;
  };

  function onChatScroll(e: React.UIEvent<HTMLElement>) {
    const el = e.currentTarget;
    const movedUp = el.scrollTop < lastScrollTop.current;
    lastScrollTop.current = el.scrollTop;
    const near = nearBottom(el);
    const byYou = userScroll.current.held || Date.now() - userScroll.current.at < 700; // a smooth scroll goes on for a moment
    // Which way: your wheel or key says so. Where the page ended up can't, because the reply may have grown it in the
    // same moment, and browsers report several scroll steps as one.
    const direction = (byYou && userScroll.current.direction) || (movedUp ? 'up' : 'down');
    if (!near) stickToBottom.current = false;
    else if (direction === 'down') stickToBottom.current = true; // back at the bottom: follow the reply again
    else if (byYou) stickToBottom.current = false; // you are scrolling up, still near the bottom
    // (Otherwise the page moved up by itself, e.g. a block shrank. That doesn't mean you want to stop following.)
    setScrolledUp(!near);
  }

  // Holding the mouse on the chat (e.g. dragging its scroll bar) counts as scrolling, until it's let go.
  useEffect(() => {
    const release = () => {
      userScroll.current.held = false;
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, []);

  /** The error's Retry button: checks for LM Studio again and, if it's there now, sends what's in the input box. */
  async function retryConnection() {
    setRetrying(true);
    // Takes at least a moment, so "Checking…" can be seen even when the answer is instant.
    const [{ status: now }] = await Promise.all([refreshModel(), new Promise((resolve) => setTimeout(resolve, 400))]);
    setRetrying(false);
    if (now === 'offline') {
      setError(offlineMessage(settings.backend, settings.serverUrl));
      return;
    }
    setError(null);
    if (input.trim() || attachments.length || fileAttachments.length) send(); // a message that failed to send was put back in the box
  }

  /**
   * Replaces the conversation with `history` (which ends with a user message) and streams a new reply.
   * Anything that was after that point is gone for good.
   * Returns false if no reply could be started (nothing changes in that case).
   */
  async function replyTo(history: ChatMessage[]): Promise<boolean> {
    if (busy.current) return false;
    if (loadingRef.current) {
      setError('Wait for the model to finish loading, then try again.');
      return false;
    }
    if (history[history.length - 1]?.role !== 'user') return false; // nothing to answer
    busy.current = true;
    setError(null);

    const { id: currentModel, status: current } = await refreshModel();
    if (!currentModel) {
      setError(current === 'offline' ? offlineMessage(settings.backend, settings.serverUrl) : noModelMessage(settings.backend));
      busy.current = false;
      // Like any error, this pauses the queue. (A message queued meanwhile would otherwise wait for good,
      // as nothing else would tell the queue to try again.) Only Resume starts it again.
      setQueuePaused(true);
      return false;
    }

    // Images go to IndexedDB before the chat that uses them is saved (never for incognito chats).
    // (Not waited on for ever: there's no Stop button yet at this point.)
    if (!incognito) {
      try {
        await within(storeImages(history.flatMap((m) => m.images ?? [])), 15000, 'timeout');
      } catch {
        setError("Couldn't save the images in this browser's storage. They'll still be sent, but may be gone later.");
      }
    }

    // Save the conversation up to here right away (so an edit or regenerate cuts the saved copy too).
    const chatId = activeId ?? crypto.randomUUID();
    if (!incognito) {
      setActiveId(chatId);
      viewId.current = chatId;
    }
    commit(chatId, history);

    setEditingIndex(null);
    const replyId = crypto.randomUUID(); // the same while it streams and once it's saved
    setMessages([...history, { id: replyId, role: 'assistant', content: '' }]);
    setWritingIn(incognito ? 'incognito' : chatId);
    setGenerating(true);
    stickToBottom.current = true;
    setScrolledUp(false);
    stream(currentModel, history, chatId, replyId);
    return true;
  }

  async function stream(currentModel: string, history: ChatMessage[], chatId: string, replyId: string) {
    const controller = new AbortController();
    abortRef.current = controller;
    let reply = '';
    let trimmed = false;
    let failed = false;
    let frame = 0;
    let flushTimer = 0;
    let lastFlush = 0;
    let startedAt = 0; // when the first piece arrived
    let lastAt = 0; // when the latest one did
    const stats = { tokens: 0 };
    let thoughtSeconds: number | undefined;
    /** The reply so far, split into its thinking (if any) and the answer. */
    const view = (streaming: boolean): Partial<Omit<ChatMessage, 'id' | 'role'>> => {
      const { thinking, answer, open } = splitThinking(reply, streaming);
      // Done thinking once the answer starts, or once the reply is over (even if it was stopped mid-thought).
      if (thinking && (!open || !streaming) && thoughtSeconds === undefined) thoughtSeconds = (Date.now() - startedAt) / 1000;
      // Speed only counts once the reply is over, and only if there was enough to measure.
      const seconds = (lastAt - startedAt) / 1000;
      const tokensPerSecond = !streaming && stats.tokens > 1 && seconds > 0.3 ? Math.round((stats.tokens / seconds) * 10) / 10 : undefined;
      return {
        content: answer,
        ...(thinking ? { thinking } : {}),
        ...(thoughtSeconds !== undefined ? { thoughtSeconds } : {}),
        ...(tokensPerSecond ? { tokensPerSecond } : {}),
      };
    };
    /** The chat as it is so far, ending with the reply being written. */
    const soFar = (): ChatMessage[] => [
      ...history,
      { id: replyId, role: 'assistant', content: '', ...view(true), ...(trimmed ? { trimmed } : {}) },
    ];
    // You may have opened another chat meanwhile: the reply carries on, but only its own chat shows it.
    const visible = () => incognito || viewId.current === chatId;
    streamRef.current = { chatId, snapshot: soFar };
    // Re-render at most once every ~50 ms while streaming (immediate on the first piece), keeping long Markdown smooth.
    const STREAM_FLUSH_MS = 50;
    const flush = () => {
      frame = 0;
      lastFlush = Date.now();
      if (visible()) setMessages(soFar());
    };
    const scheduleFlush = () => {
      if (frame || flushTimer) return;
      const wait = lastFlush === 0 ? 0 : Math.max(0, STREAM_FLUSH_MS - (Date.now() - lastFlush));
      if (wait === 0) {
        frame = requestAnimationFrame(flush);
      } else {
        flushTimer = window.setTimeout(() => {
          flushTimer = 0;
          frame = requestAnimationFrame(flush);
        }, wait);
      }
    };

    /** If the chat is too long for the model's context, leaves out older messages (only in what is sent). */
    const fit = async (): Promise<{ messages: ChatMessage[]; trimmed: boolean } | null> => {
      const info = await getModelInfo(settings.backend, settings.serverUrl, currentModel);
      // A model that can't see images gets only the text of earlier messages (the chat keeps its images).
      if (!info.vision && history[history.length - 1].images?.length) throw new NoVisionError();
      const shown = info.vision ? history : withoutImages(history);
      if (!info.contextLength) return { messages: tidyForModel(shown), trimmed: false }; // unknown context: send everything and let the server cope
      const count = (counters.current[currentModel] ??= makeTokenCounter(settings.backend, settings.serverUrl, currentModel));
      const system = settings.systemPrompt.trim() ? (await count(settings.systemPrompt)) + 8 : 0;
      const budget = info.contextLength - (settings.maxTokens ?? 1024) - system - 32;
      return fitToContext(tidyForModel(shown), budget, settings.overflow, count);
    };

    let sent = tidyForModel(history);
    try {
      // Stop works here too, and if LM Studio doesn't answer in time the whole chat is sent and it copes.
      try {
        const fitted = await within(fit(), 15000, "LM Studio didn't answer about the model's context.", controller.signal);
        if (fitted) {
          sent = fitted.messages;
          trimmed = fitted.trimmed;
          if (trimmed && visible()) setMessages(soFar());
        }
      } catch (e) {
        if (e instanceof ContextError || controller.signal.aborted) throw e;
        // Couldn't ask LM Studio about the context: send everything and let it cope.
      }

      const options = { systemPrompt: settings.systemPrompt, temperature: settings.temperature, maxTokens: settings.maxTokens };
      const images = await within(
        getImages(sent.flatMap((m) => m.images ?? [])),
        15000,
        "Couldn't read this chat's images from the browser's storage.",
        controller.signal,
      );
      const serverName =
        settings.backend === 'lmstudio' ? 'LM Studio' : settings.backend === 'ollama' ? 'Ollama' : 'The local server';
      for await (const piece of streamChat(
        currentModel,
        sent,
        images,
        options,
        controller.signal,
        stats,
        settings.serverUrl,
        serverName,
      )) {
        lastAt = Date.now();
        if (!startedAt) startedAt = lastAt;
        reply += piece;
        scheduleFlush();
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        if (e instanceof ServerUnreachableError) {
          setStatus('offline');
          setError(offlineMessage(settings.backend, settings.serverUrl));
        } else {
          setError(e instanceof Error ? e.message : String(e));
        }
        failed = true;
      }
    } finally {
      window.clearTimeout(flushTimer);
      cancelAnimationFrame(frame);
      // Keep whatever arrived; drop the reply if nothing did (or only blank space). Then save it.
      const final = view(false);
      const gotReply = !!(final.content || final.thinking);
      const stopped = controller.signal.aborted;
      const finalMessages: ChatMessage[] = gotReply
        ? [...history, { id: replyId, role: 'assistant', content: '', ...final, ...(trimmed ? { trimmed } : {}) }]
        : history;
      if (visible()) setMessages(finalMessages);
      commit(chatId, finalMessages);
      setGenerating(false);
      setWritingIn(null);
      streamRef.current = null;
      abortRef.current = null;
      busy.current = false;
      if (visible()) inputRef.current?.focus();
      if (!gotReply && !stopped && !failed) setError('The model sent back an empty reply. Try again, or try another model.');
      // Stopping a reply, or an error, pauses the queue instead of sending the next message.
      if (stopped || failed || !gotReply) setQueuePaused(true);

      // After the first reply of a saved chat, let the model write its name (if that's switched on).
      // Not after an error: the model may have been unloaded, and asking it for a name could load it again.
      if (gotReply && !stopped && !failed && !incognito && settings.autoTitle && history.length === 1 && final.content) {
        pendingName.current = {
          modelId: currentModel,
          chatId,
          userText: history[0].content || history[0].files?.[0]?.name || '',
          replyText: final.content,
        };
      }
    }
  }

  /** Asks the model for a short name and applies it, unless the chat has been renamed in the meantime. */
  async function nameChat(modelId: string, chatId: string, userText: string, replyText: string) {
    const title = await generateTitle(modelId, userText, replyText, settings.serverUrl);
    if (!title) return;
    const placeholder = titleFrom(userText);
    setChats((prev) => prev.map((c) => (c.id === chatId && c.title === placeholder ? { ...c, title } : c)));
  }

  async function send() {
    const text = input.trim();
    const images = attachments;
    const files = fileAttachments.map(({ name, content }) => ({ name, content }));
    if (!text && images.length === 0 && files.length === 0) return;
    if (images.length > 0 && !vision) {
      setError(NO_VISION);
      return;
    }
    // While a reply is being written, the message waits in the queue. So it does while the queue is paused with
    // messages in it: it joins the end, so they're answered in the order you wrote them, and the queue stays
    // paused until you choose Resume.
    const queuePausedWithItems = queuePaused && shownQueue.length > 0;
    if (generating && !writingHere) return; // a reply is being written in another chat: this one waits for it
    if (busy.current || queuePausedWithItems) {
      if (busy.current && loadingRef.current) return;
      const item = { id: crypto.randomUUID(), text, images, files };
      setQueue((q) => (queueHere ? [...q, item] : [item]));
      setQueueChat(viewKey);
      setInput('');
      setAttachments([]);
      setFileAttachments([]);
      return;
    }
    setInput(''); // cleared at once, so a quick second Enter can't send or queue it again
    setAttachments([]);
    setFileAttachments([]);
    if (!(await replyTo([...messages, userMessage(text, images, undefined, files)]))) {
      setInput(text);
      setAttachments(images);
      setFileAttachments(fileAttachments);
    }
  }

  /**
   * Reads attached files into the input box: images are shrunk and stored as before (when the model can see them),
   * and text/code files are read as text so every model can use them. They're kept in memory until the message is sent.
   */
  async function attachFiles(files: File[]) {
    if (files.length === 0) return;
    const images = files.filter((f) => f.type.startsWith('image/'));
    const texts = files.filter((f) => !f.type.startsWith('image/') && isTextFile(f));
    const unsupported = files.filter((f) => !f.type.startsWith('image/') && !isTextFile(f));
    setError(null);
    if (images.length > 0 && !vision) setError(NO_VISION);
    if (unsupported.length > 0) {
      setError(
        unsupported.length === 1
          ? `"${unsupported[0].name}" isn't a text or code file.`
          : "Some of those files aren't text or code files.",
      );
    }
    if (images.length > 0 && vision) {
      for (const file of images) {
        try {
          const id = addImage(await shrinkImage(file));
          if (incognito) incognitoImages.current.add(id);
          setAttachments((a) => [...a, id]);
        } catch {
          setError("Couldn't read that image.");
        }
      }
    }
    for (const file of texts) {
      try {
        const attached = await readTextFile(file);
        setFileAttachments((a) => [...a, attached]);
      } catch (e) {
        setError(e instanceof Error ? e.message : `Couldn't read "${file.name}".`);
      }
    }
    inputRef.current?.focus();
  }

  function removeAttachment(id: string) {
    setAttachments((a) => a.filter((x) => x !== id));
    forgetImages([id]);
  }

  function removeFileAttachment(id: string) {
    setFileAttachments((a) => a.filter((x) => x.id !== id));
  }

  // A file dropped outside the chat would make the browser open it (and leave the app), so such drops are ignored.
  useEffect(() => {
    const ignore = (e: globalThis.DragEvent) => {
      if (e.defaultPrevented || !draggingFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
      if (e.type === 'drop') setDragOver(false);
    };
    window.addEventListener('dragover', ignore);
    window.addEventListener('drop', ignore);
    return () => {
      window.removeEventListener('dragover', ignore);
      window.removeEventListener('drop', ignore);
    };
  }, []);

  // Ctrl+K: jump to the search field (opening the sidebar first if it's hidden).
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (sidebarSize === 'hidden') setSidebarSize('medium');
        setSearchFocus((n) => n + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sidebarSize]);

  // Esc stops a reply that is being written, like the Stop button, unless Esc was meant for something else:
  // Settings or Preferences closing, or anything that marks the key as handled (a ⋯ menu, a confirmation
  // panel, the model list, a rename box, or the search box clearing its text).
  useEffect(() => {
    if (!writingHere) return; // looking at another chat: Esc isn't for the reply there
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      if (settingsOpen || prefsOpen || leaveAction) return;
      e.preventDefault();
      abortRef.current?.abort();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [writingHere, settingsOpen, prefsOpen, leaveAction]);

  // After opening a chat from a search result, scroll to the first matching message and flash it.
  useEffect(() => {
    if (!jump || activeId !== jump.chatId || messages.length === 0) return;
    setJump(null);
    const index = firstMatchIndex(messages, searchTerms(jump.query));
    const el = index >= 0 ? scrollRef.current?.querySelector<HTMLElement>(`[data-msg-index="${index}"]`) : null;
    if (!el) return;
    stickToBottom.current = false;
    el.scrollIntoView({ block: 'center' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1800);
  }, [jump, activeId, messages]);

  // The model writes a chat's name only once it has nothing queued to answer, so it never holds up your messages.
  useEffect(() => {
    const p = pendingName.current;
    if (!p || generating || busy.current || (queue.length > 0 && !queuePaused)) return;
    pendingName.current = null;
    if (p.modelId !== model) return; // another model is loaded now, and asking the old one could load it again
    nameChat(p.modelId, p.chatId, p.userText, p.replyText);
  }, [generating, queue, queuePaused]);

  useEffect(() => {
    if (queue.length <= 3) setQueueExpanded(false);
  }, [queue.length]);

  // An empty queue is never paused. (A Stop or an error pauses it even when it's empty, and that pause
  // would otherwise hold up messages queued during the next reply.)
  useEffect(() => {
    if (queue.length === 0 && queuePaused) setQueuePaused(false);
  }, [queue.length, queuePaused]);

  function removeQueued(id: string) {
    const index = queue.findIndex((item) => item.id === id);
    if (index < 0) return;
    setLeavingItem({ ...queue[index], index });
    setQueue((q) => q.filter((item) => item.id !== id));
    forgetImages(queue[index].images); // never sent, so never stored
    setTimeout(() => setLeavingItem((cur) => (cur?.id === id ? null : cur)), 200);
  }

  // Sends the queue one message at a time: the next goes only once the model has finished the previous reply.
  useEffect(() => {
    if (generating || busy.current || queuePaused || queue.length === 0 || loading || !queueHere) return;
    const next = queue[0];
    setQueue((q) => q.slice(1));
    replyTo([...messages, userMessage(next.text, next.images, undefined, next.files)]).then((started) => {
      if (!started) {
        setQueue((q) => [next, ...q]);
        setQueuePaused(true);
      }
    });
  }, [generating, queuePaused, queue, loading, messages, queueHere]);

  /**
   * The message that Regenerate at `index` answers again: that message if it's yours, otherwise your nearest
   * message before it (after a delete, two replies can be next to each other). -1 if there is none, which
   * happens when the chat starts with a reply because your first message was deleted.
   */
  function answerFor(index: number): number {
    for (let i = index; i >= 0; i--) if (messages[i].role === 'user') return i;
    return -1;
  }

  /** On a reply: replace it. On one of your messages: answer it again. Everything after is deleted. */
  function regenerate(index: number) {
    const keepThrough = answerFor(index);
    if (keepThrough >= 0) replyTo(messages.slice(0, keepThrough + 1));
  }

  /** Removes just this one message. If it was the last one, the whole chat goes. */
  function deleteMessage(index: number) {
    if (busy.current || (!activeId && !incognito)) return;
    const remaining = messages.filter((_, i) => i !== index);
    if (incognito) {
      setEditingIndex(null);
      setMessages(remaining);
      return;
    }
    if (!activeId) return;
    if (remaining.length === 0) {
      deleteChat(activeId);
      return;
    }
    setEditingIndex(null);
    setMessages(remaining);
    setChats((prev) => prev.map((c) => (c.id === activeId ? { ...c, messages: remaining } : c)));
  }

  function startEdit(index: number) {
    setEditingIndex(index);
    setEditText(messages[index].content);
  }

  function submitEdit() {
    if (editingIndex === null) return;
    const text = editText.trim();
    const { id, images = [], files = [] } = messages[editingIndex]; // an edit keeps the message's images, files (and its id)
    if (!text && images.length === 0 && files.length === 0) return;
    replyTo([...messages.slice(0, editingIndex), userMessage(text, images, id, files)]);
  }

  /** Unloads the current model and loads another, with its saved context length and GPU offload. */
  async function switchModel(key: string, name: string, options: ModelLoadSettings) {
    if (busy.current || loadingRef.current) return;
    loadingRef.current = true;
    setLoading({ name, progress: 0 });
    setError(null);
    let loaded = false;
    let stopped = false;
    const controller = new AbortController();
    loadAbort.current = controller;
    try {
      // LM Studio stops the load when asked but the SDK call never reports back, so stop waiting on cancel.
      const load = swapModel(
        key,
        options,
        (progress) => {
          if (!stopped) setLoading({ name, progress }); // late updates after a cancel or failure are ignored
        },
        controller.signal,
        settings.serverUrl,
      );
      load.catch(() => {});
      const cancelled = new Promise<never>((_, reject) =>
        controller.signal.addEventListener('abort', () => reject(new Error('Cancelled'))),
      );
      await Promise.race([load, cancelled]);
      loaded = true;
    } catch (e) {
      stopped = true;
      if (!controller.signal.aborted) setError(`Couldn't load ${name}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (!loaded) {
        // A cancelled or failed load must not leave a half-loaded model behind: wait until none is left.
        setLoading({ name, progress: 0, stopping: true });
        if (!(await ensureNothingLoaded(45000, settings.serverUrl))) {
          setError("Couldn't confirm that LM Studio finished stopping the load. Check LM Studio before loading again.");
        }
      }
      // Show what is really loaded now (which may be nothing). LM Studio's status can lag
      // for a moment after a swap, so after a successful load, ask again until it agrees.
      for (let tries = 0; tries < 8; tries++) {
        const { id } = await refreshModel();
        if (!loaded || id === key) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      loadAbort.current = null;
      loadingRef.current = false;
      setLoading(null);
      setModelsVersion((v) => v + 1);
    }
  }

  /** Unloads the active model (on LM Studio, until nothing is left loaded). */
  async function ejectModel(name: string, id: string) {
    if (busy.current || loadingRef.current) return;
    loadingRef.current = true;
    setLoading({ name, progress: 0, stopping: true, message: `Ejecting ${name}…` });
    setError(null);
    try {
      if (!(await ejectRemoteModel(settings.backend, settings.serverUrl, id))) {
        setError(ejectFailureMessage(settings.backend, settings.serverUrl));
      }
    } finally {
      await refreshModel();
      loadingRef.current = false;
      setLoading(null);
      setModelsVersion((v) => v + 1);
    }
  }

  /** Picks a model on Ollama / an OpenAI-compatible server immediately. */
  function chooseModel(id: string) {
    setSettings((s) => ({ ...s, selectedModel: id }));
    setModel(id);
    setStatus('ready');
    setModelsVersion((v) => v + 1);
  }

  /** Loads a model with what was chosen in the picker, and remembers it for next time. */
  function pickModel(m: ModelOption, options: ModelLoadSettings) {
    setSettings((s) => ({ ...s, models: { ...s.models, [m.key]: options } }));
    switchModel(m.key, m.name, options);
  }

  /**
   * Shows chat `id`, or an empty new chat when null. With a `folderId` the new chat is created at once, in that folder,
   * called "Unnamed chat". Works while a reply is being written (it carries on in its own chat), except to leave an
   * incognito chat, which can't be left while it's being written: it would be lost.
   */
  function showChat(id: string | null, query?: string, folderId?: string) {
    if (busy.current && incognito) return;
    // Leaving an incognito chat that has messages throws it away, so ask first.
    if (incognito && messages.length > 0) {
      setLeaveAction(() => () => openChat(id, query, folderId));
      return;
    }
    openChat(id, query, folderId);
  }

  /** Starts a new incognito chat, or leaves incognito if you're already in one. */
  function toggleIncognito() {
    if (busy.current) return;
    if (!incognito) {
      openChat(null);
      setIncognito(true);
    } else if (messages.length > 0) {
      setLeaveAction(() => () => openChat(null));
    } else {
      forgetIncognitoImages(attachments); // images still in the input box stay there
      setIncognito(false);
    }
  }

  /** Lets go of the incognito chat's images (they were only ever in memory), apart from `keep`. */
  function forgetIncognitoImages(keep: string[] = []) {
    const ids = incognitoImages.current;
    for (const id of keep) ids.delete(id);
    forgetImages(ids);
    ids.clear();
  }

  function openChat(id: string | null, query?: string, folderId?: string) {
    setJump(id && query ? { chatId: id, query } : null);
    // A new chat from a folder's menu exists at once, in that folder, so it can be named before anything is sent.
    let target = id;
    if (id === null && folderId && folders.some((f) => f.id === folderId)) {
      const fresh: Chat = { id: crypto.randomUUID(), title: UNNAMED_CHAT, messages: [], updatedAt: Date.now(), folderId };
      target = fresh.id;
      setChats((prev) => [fresh, ...prev]);
      setFolders((prev) => prev.map((f) => (f.id === folderId ? { ...f, collapsed: false } : f))); // so the chat can be seen
    }
    // Leaving a chat that is still empty and unnamed throws it away. (Once you've named it, it stays.)
    const leaving = chats.find((c) => c.id === activeId);
    if (leaving && leaving.id !== target && leaving.messages.length === 0 && leaving.title === UNNAMED_CHAT && !busy.current) {
      setChats((prev) => prev.filter((c) => c.id !== leaving.id));
    }
    // Images waiting in the input box were never stored; they go with the chat being left. So do the queue's,
    // unless a reply is being written (the queue then waits with its chat) or you are going back to the queue's own chat.
    forgetImages(attachments);
    if (!busy.current && target !== queueChat) {
      forgetImages(queue.flatMap((item) => item.images));
      setQueue([]);
      setQueuePaused(false);
      setQueueChat(null);
    }
    if (incognito) forgetIncognitoImages();
    setAttachments([]);
    setFileAttachments([]);
    setIncognito(false);
    setLeaveAction(null);
    setActiveId(target);
    viewId.current = target;
    // Coming back to the chat a reply is being written in shows the reply so far.
    const writing = streamRef.current;
    setMessages(writing && writing.chatId === target ? writing.snapshot() : (chats.find((c) => c.id === target)?.messages ?? []));
    setInput('');
    setError(null);
    setEditingIndex(null);
    stickToBottom.current = true;
    setScrolledUp(false);
  }

  /** Adds the chats and folders from a backup file. Anything already here (same id) is left as it is. */
  async function importChats(file: File): Promise<string> {
    const backup = await readBackup(file); // throws a readable error if it isn't a backup
    const haveChat = new Set(chats.map((c) => c.id));
    const haveFolder = new Set(folders.map((f) => f.id));
    const newChats = backup.chats.filter((c) => !haveChat.has(c.id));
    const newFolders = backup.folders.filter((f) => !haveFolder.has(f.id));
    // The new chats' images are stored before the chats are added, so they're never missing.
    const used = imageIdsIn(newChats);
    try {
      await storeImageData(Object.fromEntries(Object.entries(backup.images).filter(([id]) => used.has(id))));
    } catch {
      throw new Error("Couldn't store the backup's images in this browser, so nothing was restored.");
    }
    setFolders((prev) => [...prev, ...newFolders]);
    setChats((prev) => [...prev, ...newChats].sort((a, b) => b.updatedAt - a.updatedAt));

    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const skipped = backup.chats.length - newChats.length;
    if (newChats.length === 0 && newFolders.length === 0) return `Nothing new: ${plural(skipped, 'chat')} already here.`;
    return (
      `Added ${plural(newChats.length, 'chat')}` +
      (newFolders.length ? ` and ${plural(newFolders.length, 'folder')}` : '') +
      '.' +
      (skipped ? ` ${plural(skipped, 'chat')} already here.` : '')
    );
  }

  /** Deletes every saved chat and folder (an incognito chat on screen is left alone). */
  function deleteAllChats() {
    if (busy.current) return;
    setChats([]);
    setFolders([]);
    if (activeId) openChat(null);
  }

  function renameChat(id: string, title: string) {
    setChats((prev) => prev.map((c) => (c.id === id ? { ...c, title } : c)));
  }

  function deleteChat(id: string) {
    if (busy.current && (incognito || id === writingIn)) return; // not the chat a reply is being written in
    setChats((prev) => prev.filter((c) => c.id !== id));
    if (id === activeId) showChat(null);
  }

  function newFolder(): string {
    const id = crypto.randomUUID();
    setFolders((prev) => [...prev, { id, name: 'New folder', collapsed: false }]);
    return id;
  }

  function renameFolder(id: string, name: string) {
    setFolders((prev) => prev.map((f) => (f.id === id ? { ...f, name } : f)));
  }

  function toggleFolder(id: string) {
    setFolders((prev) => prev.map((f) => (f.id === id ? { ...f, collapsed: !f.collapsed } : f)));
  }

  /** Removes the folder only; its chats go back to the main list. */
  function deleteFolder(id: string) {
    setFolders((prev) => prev.filter((f) => f.id !== id));
    setChats((prev) => prev.map((c) => (c.folderId === id ? { ...c, folderId: null } : c)));
  }

  function moveChat(chatId: string, folderId: string | null) {
    setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, folderId } : c)));
    if (folderId) setFolders((prev) => prev.map((f) => (f.id === folderId ? { ...f, collapsed: false } : f)));
  }

  /** Pins or unpins a chat. Pinning doesn't change when it was last used. */
  function togglePinChat(id: string) {
    setChats((prev) => prev.map((c) => (c.id === id ? { ...c, pinned: c.pinned === true ? undefined : true } : c)));
  }

  /**
   * Starts a new chat with the messages up to `index` (and the model's reply so far), keeping their ids fresh
   * so the two chats don't share message identities. Not in incognito chats, which are never saved.
   */
  function forkChat(index: number) {
    if (busy.current || incognito || messages.length === 0) return;
    const source = chats.find((c) => c.id === activeId);
    if (!source) return;
    const baseTitle = source.title.replace(/\s*\(fork\)$/, '');
    const fork: Chat = {
      id: crypto.randomUUID(),
      title: `${baseTitle} (fork)`,
      messages: messages.slice(0, index + 1).map((m) => ({
        ...m,
        id: crypto.randomUUID(),
        ...(m.images ? { images: [...m.images] } : {}),
        ...(m.files ? { files: m.files.map((f) => ({ ...f })) } : {}),
      })),
      updatedAt: Date.now(),
      ...(source.folderId ? { folderId: source.folderId } : {}),
    };
    setChats((prev) => [fork, ...prev]);
    openChat(fork.id);
    setMessages(fork.messages); // openChat looks the chat up in the old list; this one is new
  }

  // Put the cursor at the end of the text when an edit box opens.
  useEffect(() => {
    const el = editRef.current;
    if (editingIndex === null || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editingIndex]);

  const storageBytes = useMemo(() => (prefsOpen ? new Blob([JSON.stringify(chats)]).size : 0), [prefsOpen, chats]);

  const sendTitle = `Send (${settings.ctrlEnterToSend ? 'Ctrl+Enter' : 'Enter'})`;
  const activeTitle = incognito ? null : chats.find((c) => c.id === activeId)?.title; // shown in the top bar
  const firstUser = messages.findIndex((m) => m.role === 'user'); // replies before it have nothing to regenerate

  /** Alt+Up / Alt+Down: the chat above or below the open one in the sidebar. From a new chat, Down opens the first. */
  function stepChat(direction: -1 | 1) {
    const order = chatsInSidebarOrder(chats, folders);
    const at = order.findIndex((c) => c.id === activeId);
    const next = at < 0 ? (direction === 1 ? 0 : -1) : at + direction;
    if (next >= 0 && next < order.length) showChat(order[next].id);
  }

  /** Alt+C: presses the Copy button of the newest reply, and shows its buttons for a moment so the tick can be seen. */
  function copyLastReply() {
    const replies = scrollRef.current?.querySelectorAll<HTMLElement>('.msg.assistant');
    const last = replies?.[replies.length - 1];
    const copy = last?.querySelector<HTMLButtonElement>('.actions button[aria-label="Copy"]');
    if (!last || !copy) return;
    copy.click();
    last.classList.add('show-actions');
    setTimeout(() => last.classList.remove('show-actions'), 1500);
  }

  // Keyboard shortcuts (Ctrl+K and Esc are above). Alt+letter and Alt+arrows are used because browsers keep most
  // Ctrl+Shift combinations for themselves. The listener never changes; it calls the current version of each action.
  const shortcutActions = useRef({ blocked: false, idle: true, newChat: () => {}, incognito: () => {}, step: (_d: -1 | 1) => {}, copyLast: () => {}, focusInput: () => {} });
  useLayoutEffect(() => {
    shortcutActions.current = {
      blocked: settingsOpen || prefsOpen || !!leaveAction, // a panel or a confirmation is open
      idle: !generating, // while a reply is being written, incognito and copy-newest-reply are switched off, like their buttons
      newChat: () => showChat(null),
      incognito: toggleIncognito,
      step: stepChat,
      copyLast: copyLastReply,
      focusInput: () => inputRef.current?.focus(),
    };
  });
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return;
      const now = shortcutActions.current;
      if (now.blocked) return;

      // "/" jumps to the message box, unless you're typing somewhere (then it's just a slash).
      if (e.key === '/' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
        e.preventDefault();
        now.focusInput();
        return;
      }

      // Alt alone (not AltGr, which also sends Ctrl, and not with Shift or Windows' language switch).
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const actions: Record<string, (() => void) | undefined> = {
        KeyN: now.newChat,
        KeyI: () => now.idle && now.incognito(),
        KeyC: () => now.idle && now.copyLast(),
        ArrowUp: () => now.step(-1),
        ArrowDown: () => now.step(1),
      };
      const action = actions[e.code];
      if (!action) return;
      e.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The sidebar's handlers stay stable so memo(Sidebar) skips re-rendering on every streaming tick.
  const sidebarHandlers = useRef({
    showChat,
    renameChat,
    deleteChat,
    newFolder,
    renameFolder,
    toggleFolder,
    deleteFolder,
    moveChat,
    togglePinChat,
    openPreferences,
  });
  useLayoutEffect(() => {
    sidebarHandlers.current = {
      showChat,
      renameChat,
      deleteChat,
      newFolder,
      renameFolder,
      toggleFolder,
      deleteFolder,
      moveChat,
      togglePinChat,
      openPreferences,
    };
  });
  const onSidebarNew = useCallback(() => sidebarHandlers.current.showChat(null), []);
  const onSidebarOpen = useCallback((id: string, query?: string) => sidebarHandlers.current.showChat(id, query), []);
  const onSidebarRename = useCallback((id: string, title: string) => sidebarHandlers.current.renameChat(id, title), []);
  const onSidebarDelete = useCallback((id: string) => sidebarHandlers.current.deleteChat(id), []);
  const onSidebarNewFolder = useCallback(() => sidebarHandlers.current.newFolder(), []);
  const onSidebarRenameFolder = useCallback((id: string, name: string) => sidebarHandlers.current.renameFolder(id, name), []);
  const onSidebarToggleFolder = useCallback((id: string) => sidebarHandlers.current.toggleFolder(id), []);
  const onSidebarDeleteFolder = useCallback((id: string) => sidebarHandlers.current.deleteFolder(id), []);
  const onSidebarNewChatInFolder = useCallback((folderId: string) => sidebarHandlers.current.showChat(null, undefined, folderId), []);
  const onSidebarMoveChat = useCallback((chatId: string, folderId: string | null) => sidebarHandlers.current.moveChat(chatId, folderId), []);
  const onSidebarTogglePin = useCallback((chatId: string) => sidebarHandlers.current.togglePinChat(chatId), []);
  const onSidebarOpenPreferences = useCallback(() => sidebarHandlers.current.openPreferences(), []);

  // The message rows' buttons all go through one function that never changes, so that MessageRow's memo can
  // skip rows that haven't changed. It calls the current version of each handler.
  const rowHandlers = useRef({ regenerate, startEdit, deleteMessage, forkChat });
  useLayoutEffect(() => {
    rowHandlers.current = { regenerate, startEdit, deleteMessage, forkChat };
  });
  const onRowAction = useCallback((action: RowAction, index: number) => {
    const handlers = rowHandlers.current;
    if (action === 'regenerate') handlers.regenerate(index);
    else if (action === 'edit') handlers.startEdit(index);
    else if (action === 'fork') handlers.forkChat(index);
    else handlers.deleteMessage(index);
  }, []);

  // An error, in a small card. When LM Studio can't be reached it has a Retry button.
  const errorCard = error && (
    <div className="error-card" role="alert">
      <AlertIcon />
      <span className="error-text">{error}</span>
      {status === 'offline' && (
        <button className="small-button" onClick={retryConnection} disabled={retrying}>
          {retrying ? 'Checking…' : 'Retry'}
        </button>
      )}
    </div>
  );

  const composer = (
    <>
      {(shownQueue.length > 0 || leavingItem) && (
        <div className={`queue${queuePaused ? ' paused' : ''}`} aria-label="Queued messages">
          {queuePaused && shownQueue.length > 0 && (
            <div className="queue-head">
              <span className="queue-status">
                <span className="queue-dot" />
                Paused
              </span>
              <span className="queue-actions">
                <button className="small-button" onClick={() => setQueuePaused(false)} disabled={!!loading}>
                  Resume
                </button>
                <button
                  className="small-button"
                  onClick={() => {
                    forgetImages(queue.flatMap((item) => item.images));
                    setQueue([]);
                  }}
                >
                  Clear
                </button>
              </span>
            </div>
          )}
          {(() => {
            const rows: { id: string; text: string; images: string[]; files: { name: string; content: string }[]; leaving?: boolean }[] = shownQueue.map((item) => ({ ...item }));
            const imageCount = (n: number) => (n === 0 ? '' : n === 1 ? '1 image' : `${n} images`);
            const fileCount = (n: number) => (n === 0 ? '' : n === 1 ? '1 file' : `${n} files`);
            if (leavingItem) rows.splice(Math.min(leavingItem.index, rows.length), 0, { ...leavingItem, leaving: true });
            const shown = queueExpanded || rows.length <= 3 ? rows : rows.slice(0, 3);
            return (
              <>
                {shown.map((row, i) => (
                  <div key={row.id} className={`queue-item${i === 0 && !row.leaving ? ' next' : ''}${row.leaving ? ' leaving' : ''}`}>
                    <span className="queue-num">{i + 1}</span>
                    <span className="queue-text" title={row.text}>
                      {[row.text, imageCount(row.images.length), fileCount(row.files.length)].filter(Boolean).join(' · ')}
                    </span>
                    {i === 0 && !row.leaving && !queuePaused && <span className="queue-next">Up next</span>}
                    {!row.leaving && row.text && <CopyButton className="queue-remove" text={row.text} />}
                    {!row.leaving && (
                      <button
                        className="queue-remove"
                        aria-label="Remove from queue"
                        title="Remove from queue"
                        onClick={() => removeQueued(row.id)}
                      >
                        <CloseIcon />
                      </button>
                    )}
                  </div>
                ))}
                {rows.length > 3 && (
                  <button className="queue-more" onClick={() => setQueueExpanded((v) => !v)}>
                    {queueExpanded ? 'Show fewer' : `+${rows.length - 3} more`}
                  </button>
                )}
              </>
            );
          })()}
        </div>
      )}
    <div className={`inputbox${shownQueue.length > 0 ? ' has-queue' : ''}${dragOver ? ' drop-target' : ''}`}>
      {(attachments.length > 0 || fileAttachments.length > 0) && (
        <div className="attachments">
          {attachments.map((id) => (
            <AttachmentThumb key={id} id={id} onRemove={() => removeAttachment(id)} />
          ))}
          {fileAttachments.map((file) => (
            <div key={file.id} className="file-attachment" title={file.name}>
              <FileIcon />
              <span className="file-attachment-name">{file.name}</span>
              <button
                className="attachment-remove"
                aria-label={`Remove ${file.name}`}
                title={`Remove ${file.name}`}
                onClick={() => removeFileAttachment(file.id)}
              >
                <CloseIcon />
              </button>
            </div>
          ))}
        </div>
      )}
      <button
        className="attach-button"
        aria-label="Attach files"
        title={vision ? 'Attach images or text files' : 'Attach text or code files'}
        onClick={() => attachInput.current?.click()}
      >
        <PlusIcon />
      </button>
      <input
        ref={attachInput}
        type="file"
        accept={vision ? `image/*,${TEXT_FILE_ACCEPT}` : TEXT_FILE_ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          attachFiles([...(e.target.files ?? [])]);
          e.target.value = ''; // so choosing the same file again still works
        }}
      />
      <textarea
        ref={inputRef}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={enterToSubmit(send, settings.ctrlEnterToSend)}
        onPaste={(e) => {
          // A pasted image or text/code file is attached; if the clipboard also has plain text (e.g. cells copied from a spreadsheet), the text wins.
          const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/') || isTextFile(f));
          if (files.length === 0 || e.clipboardData.types.includes('text/plain')) return;
          e.preventDefault();
          attachFiles(files);
        }}
        placeholder={
          loading
            ? `Loading ${loading.name}…`
            : generating && !writingHere
              ? 'A reply is being written in another chat…'
              : generating
                ? 'Queue another message…'
                : queuePaused && shownQueue.length > 0
                  ? 'Add to the paused queue…'
                  : 'Message'
        }
        rows={1}
        autoFocus
      />
      {writingHere && !input.trim() && attachments.length === 0 && fileAttachments.length === 0 ? (
        <button className="icon-button" aria-label="Stop" title="Stop (Esc)" onClick={() => abortRef.current?.abort()}>
          <StopIcon />
        </button>
      ) : (
        <button
          className="icon-button"
          aria-label="Send"
          title={
            generating && !writingHere
              ? 'Wait for the reply in the other chat to finish'
              : generating || (queuePaused && shownQueue.length > 0)
                ? sendTitle.replace('Send', 'Queue')
                : sendTitle
          }
          onClick={send}
          // Dimmed while there's nothing to send, so it's clear at a glance whether Enter would do anything.
          disabled={!!loading || (generating && !writingHere) || (!input.trim() && attachments.length === 0 && fileAttachments.length === 0)}
        >
          <SendIcon />
        </button>
      )}
    </div>
    </>
  );

  return (
    <div className={`app${incognito ? ' incognito' : ''}`}>
      <header className="topbar">
        {loading && !loading.stopping && <div className="load-bar" style={{ width: `${Math.round(loading.progress * 100)}%` }} />}
        <span className="topbar-left">
          {sidebarSize === 'hidden' && (
            <button className="topbar-button" aria-label="Show chats" title="Show chats" onClick={() => setSidebarSize('medium')}>
              <SidebarIcon />
            </button>
          )}
          <span className="brand">BobGPT</span>
          {incognito && <span className="incognito-tag">Incognito</span>}
          {activeTitle && (
            <span className="topbar-title" title={activeTitle}>
              {activeTitle}
            </span>
          )}
        </span>
        <span className="topbar-right">
          {settings.showContext && status === 'ready' && contextSize > 0 && (
            <ContextDial used={contextUsed} size={contextSize} overflow={settings.overflow} />
          )}
          <ModelPicker
            dot={status}
            label={status === 'ready' ? (model ?? '') : statusText(settings.backend, status)}
            mono={status === 'ready'}
            loading={loading}
            disabled={generating}
            backend={settings.backend}
            serverUrl={settings.serverUrl}
            modelSettings={settings.models}
            onSelect={pickModel}
            onChooseModel={chooseModel}
            currentId={status === 'ready' ? model : null}
            onCancel={() => loadAbort.current?.abort()}
            onEject={ejectModel}
          />
          <button className="topbar-button" aria-label="Model settings" title="Model settings" onClick={() => {
              setPrefsOpen(false);
              setSettingsOpen(true);
            }}>
            <GearIcon />
          </button>
          <button
            className={`topbar-button${incognito ? ' on' : ''}`}
            aria-label="Incognito chat"
            aria-pressed={incognito}
            title={incognito ? 'Leave incognito (Alt+I)' : 'New incognito chat, not saved (Alt+I)'}
            onClick={toggleIncognito}
            disabled={generating}
          >
            <GhostIcon />
          </button>
          <button
            className="topbar-button"
            aria-label="New chat"
            title="New chat (Alt+N)"
            onClick={() => showChat(null)}
            disabled={generating && incognito}
          >
            <ComposeIcon />
          </button>
        </span>
      </header>

      <div className="body">
        <Sidebar
          chats={chats}
          folders={folders}
          activeId={activeId}
          writingId={writingIn}
          locked={generating && incognito}
          size={sidebarSize}
          onSize={setSidebarSize}
          onNew={onSidebarNew}
          onOpen={onSidebarOpen}
          onRename={onSidebarRename}
          onDelete={onSidebarDelete}
          onNewFolder={onSidebarNewFolder}
          onRenameFolder={onSidebarRenameFolder}
          onToggleFolder={onSidebarToggleFolder}
          onDeleteFolder={onSidebarDeleteFolder}
          onNewChatInFolder={onSidebarNewChatInFolder}
          onMoveChat={onSidebarMoveChat}
          onTogglePin={onSidebarTogglePin}
          onOpenPreferences={onSidebarOpenPreferences}
          focusSearch={searchFocus}
        />
        <div
          className="pane"
          // Images can be dropped anywhere on the chat.
          onDragOver={(e) => {
            if (!draggingFiles(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setDragOver(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
          }}
          onDrop={(e) => {
            if (!draggingFiles(e)) return;
            e.preventDefault();
            setDragOver(false);
            attachFiles([...e.dataTransfer.files]);
          }}
        >
          {messages.length === 0 ? (
            // Empty chat: greeting with the input box in the middle of the window.
            <main className="welcome">
              <div className="column">
                <h1 className="greeting">{incognito ? 'Incognito chat' : greeting}</h1>
                {incognito && <p className="incognito-note">Nothing here is saved. It disappears when you leave.</p>}
                {composer}
                {errorCard}
              </div>
            </main>
          ) : (
            <>
              <main
                className="scroll"
                ref={scrollRef}
                onScroll={onChatScroll}
                onWheel={(e) => {
                  markUserScroll(e.deltaY < 0 ? 'up' : 'down');
                  // Wheeling up stops the following at once, if there is anything above to scroll to.
                  if (e.deltaY < 0 && e.currentTarget.scrollTop > 0) stopFollowing();
                }}
                onTouchStart={() => markUserScroll()}
                onTouchMove={() => markUserScroll()}
                onKeyDown={(e) => {
                  const up = e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home';
                  const down = e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === 'End' || e.key === ' ';
                  markUserScroll(up ? 'up' : down ? 'down' : null);
                  if (up && e.currentTarget.scrollTop > 0) stopFollowing();
                }}
                onPointerDown={(e) => {
                  // The scroll bar is part of this element but outside what it shows (clientWidth).
                  const onScrollBar = e.clientX - e.currentTarget.getBoundingClientRect().left >= e.currentTarget.clientWidth;
                  if (onScrollBar) {
                    userScroll.current.held = true;
                    markUserScroll();
                  }
                }}
              >
                <div className="column">
                  {messages.map((m, i) => {
                    if (m.role === 'user' && i === editingIndex) {
                      return (
                        <div key={m.id} className="msg user editing">
                          {m.images?.length ? <MessageImages ids={m.images} withText={false} /> : null}
                          {m.files?.length ? (
                            <div className="msg-files">
                              {m.files.map((file, j) => (
                                <span key={`${file.name}-${j}`} className="file-chip" title={file.name}>
                                  <FileIcon />
                                  <span className="file-chip-name">{file.name}</span>
                                </span>
                              ))}
                            </div>
                          ) : null}
                          <textarea
                            ref={editRef}
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') setEditingIndex(null);
                              else enterToSubmit(submitEdit, settings.ctrlEnterToSend)(e);
                            }}
                            rows={1}
                          />
                          <div className="edit-buttons">
                            <button onClick={() => setEditingIndex(null)}>Cancel</button>
                            <button
                              className="icon-button"
                              aria-label="Send"
                              title={sendTitle}
                              onClick={submitEdit}
                              disabled={!editText.trim() && !m.images?.length && !m.files?.length}
                            >
                              <SendIcon />
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <MessageRow
                        key={m.id}
                        message={m}
                        index={i}
                        generating={generating}
                        streaming={writingHere && i === messages.length - 1}
                        canRegenerate={firstUser >= 0 && i >= firstUser}
                        canFork={!incognito}
                        thinkingView={settings.thinking}
                        showSpeed={settings.showSpeed}
                        onAction={onRowAction}
                      />
                    );
                  })}
                  {errorCard}
                </div>
              </main>

              <footer className="composer">
                {scrolledUp && (
                  <button
                    className="to-bottom"
                    aria-label="Scroll to the newest message"
                    title="Scroll to the newest message"
                    onClick={scrollToBottom}
                  >
                    <ArrowDownIcon />
                  </button>
                )}
                <div className="column">{composer}</div>
              </footer>
            </>
          )}
        </div>
      </div>

      {settingsOpen && (
        <SettingsPanel
          settings={settings}
          backend={settings.backend}
          onChange={setSettings}
          onClose={() => setSettingsOpen(false)}
          onReload={switchModel}
          currentId={status === 'ready' ? model : null}
          busy={generating || !!loading}
          version={modelsVersion}
        />
      )}

      {prefsOpen && (
        <PreferencesPanel
          settings={settings}
          onChange={setSettings}
          onClose={() => setPrefsOpen(false)}
          chatCount={chats.length}
          storageBytes={storageBytes}
          onExport={() => downloadBackup(chats, folders)}
          onImport={importChats}
          onDeleteAll={deleteAllChats}
          busy={generating}
        />
      )}

      {/* With the sidebar hidden, the preferences button stays reachable in the bottom-left corner. */}
      {sidebarSize === 'hidden' && (
        <button className="topbar-button prefs-floating" aria-label="Preferences" title="Preferences" onClick={openPreferences}>
          <SlidersIcon />
        </button>
      )}

      {leaveAction && (
        <ConfirmDialog
          icon={<GhostIcon />}
          title="Leave incognito chat?"
          cancelLabel="Stay"
          confirmLabel="Discard chat"
          onCancel={() => setLeaveAction(null)}
          onConfirm={leaveAction}
        >
          Nothing in it was saved, so it will be gone for good.
        </ConfirmDialog>
      )}
    </div>
  );
}
