import { Fragment, memo, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react';
import type { Chat, Folder, SidebarSize } from './storage';
import { downloadChatMarkdown } from './export';
import { ChevronIcon, CloseIcon, DownloadIcon, EditIcon, FolderIcon, FolderPlusIcon, PinIcon, PlusIcon, SearchIcon, SlidersIcon, TrashIcon } from './icons';
import { searchChats, searchTerms, splitMatches } from './search';
import RowMenu, { type MenuItem } from './RowMenu';
import ConfirmDialog from './ConfirmDialog';

const WIDTHS: Record<SidebarSize, number> = { hidden: 0, medium: 240, large: 320 };
const DAY_MS = 86_400_000;

/** Group unfiled chats by recency (Today, Yesterday, Previous 7 days, Older), keeping each group's existing order. */
function groupByDate(chats: Chat[], now = Date.now()): { label: string; chats: Chat[] }[] {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const today = startOfToday.getTime();
  const yesterday = today - DAY_MS;
  const week = today - 7 * DAY_MS;
  const buckets: { label: string; chats: Chat[] }[] = [
    { label: 'Today', chats: [] },
    { label: 'Yesterday', chats: [] },
    { label: 'Previous 7 days', chats: [] },
    { label: 'Older', chats: [] },
  ];
  for (const chat of chats) {
    const t = chat.updatedAt;
    if (t >= today) buckets[0].chats.push(chat);
    else if (t >= yesterday) buckets[1].chats.push(chat);
    else if (t >= week) buckets[2].chats.push(chat);
    else buckets[3].chats.push(chat);
  }
  return buckets.filter((b) => b.chats.length > 0);
}

/** Which of the three sizes a dragged width is closest to. */
function snap(width: number): SidebarSize {
  if (width < 120) return 'hidden';
  return width < 280 ? 'medium' : 'large';
}

type Props = {
  chats: Chat[];
  folders: Folder[];
  activeId: string | null;
  writingId: string | null; // the chat a reply is being written in (it can't be deleted meanwhile)
  locked: boolean; // an incognito chat is being written: it can't be left
  size: SidebarSize;
  onSize: (size: SidebarSize) => void;
  onNew: () => void;
  onOpen: (id: string, query?: string) => void; // query: the search that found it, so the chat can scroll to the match
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onNewFolder: () => string; // returns the new folder's id
  onRenameFolder: (id: string, name: string) => void;
  onToggleFolder: (id: string) => void;
  onDeleteFolder: (id: string) => void;
  onNewChatInFolder: (id: string) => void; // an empty new chat that will be saved in this folder
  onMoveChat: (chatId: string, folderId: string | null) => void;
  onTogglePin: (chatId: string) => void;
  onOpenPreferences: () => void;
  focusSearch: number; // goes up when Ctrl+K is pressed
};

export default memo(function Sidebar(props: Props) {
  const { chats, folders, activeId, locked, size, onSize } = props;
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [draggedChat, setDraggedChat] = useState<string | null>(null); // a chat being dragged to a folder
  const [dropOver, setDropOver] = useState<string | null>(null); // 'root' or a folder id, for highlighting
  const [newFolderId, setNewFolderId] = useState<string | null>(null); // opens straight into renaming
  const dragging = dragWidth !== null;
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const searching = searchTerms(query).length > 0;
  // Only searched again when the chats or the words change (not each time the page redraws, e.g. while a reply streams).
  const hits = useMemo(() => (searching ? searchChats(chats, query) : []), [chats, query, searching]);

  useEffect(() => {
    if (!props.focusSearch) return;
    searchRef.current?.focus();
    searchRef.current?.select();
  }, [props.focusSearch]);

  // Drag the edge: the panel follows the pointer, then snaps to hidden, medium or large on release.
  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragWidth(WIDTHS[size]);
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    const left = e.currentTarget.parentElement!.getBoundingClientRect().left;
    setDragWidth(Math.min(WIDTHS.large, Math.max(0, e.clientX - left)));
  }
  function onPointerUp() {
    if (dragWidth === null) return;
    onSize(snap(dragWidth));
    setDragWidth(null);
  }

  // Dropping a chat on a folder puts it in that folder; dropping on the empty list takes it out of any folder.
  function dropTarget(folderId: string | null) {
    const key = folderId ?? 'root';
    return {
      onDragOver: (e: DragEvent) => {
        if (!draggedChat) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        setDropOver(key);
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOver((cur) => (cur === key ? null : cur));
      },
      onDrop: (e: DragEvent) => {
        if (!draggedChat) return;
        e.preventDefault();
        e.stopPropagation();
        props.onMoveChat(draggedChat, folderId);
        setDraggedChat(null);
        setDropOver(null);
      },
    };
  }

  const folderIds = new Set(folders.map((f) => f.id));
  const pinnedChats = chats.filter((c) => c.pinned === true);
  const unpinnedChats = chats.filter((c) => c.pinned !== true);
  const unfiled = unpinnedChats.filter((c) => !c.folderId || !folderIds.has(c.folderId));
  const dateGroups = groupByDate(unfiled);

  function chatRow(chat: Chat) {
    const currentFolderId = chat.folderId && folderIds.has(chat.folderId) ? chat.folderId : null;
    return (
      <ChatRow
        key={chat.id}
        chat={chat}
        folders={folders}
        currentFolderId={currentFolderId}
        active={chat.id === activeId}
        locked={locked}
        writing={chat.id === props.writingId}
        dragged={chat.id === draggedChat}
        onOpen={() => props.onOpen(chat.id)}
        onRename={(title) => props.onRename(chat.id, title)}
        onMove={(folderId) => props.onMoveChat(chat.id, folderId)}
        onTogglePin={() => props.onTogglePin(chat.id)}
        onDelete={() => props.onDelete(chat.id)}
        onDragStart={() => setDraggedChat(chat.id)}
        onDragEnd={() => {
          setDraggedChat(null);
          setDropOver(null);
        }}
      />
    );
  }

  return (
    <>
      <aside
        className={`sidebar${dragging ? ' dragging' : ''}`}
        style={{ width: dragWidth ?? WIDTHS[size] }}
        aria-hidden={size === 'hidden' && !dragging}
        inert={size === 'hidden' && !dragging}
      >
        <div className="sidebar-inner">
          <div className="sidebar-top">
            <button className="new-chat" onClick={props.onNew} disabled={locked} title="New chat">
              <PlusIcon />
              <span>New chat</span>
            </button>
            <button
              className="new-folder"
              title="New folder"
              onClick={() => setNewFolderId(props.onNewFolder())}
            >
              <FolderPlusIcon />
              <span>New folder</span>
            </button>
          </div>

          <div className="search">
            <SearchIcon />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                // Marked as handled only when there was something to clear, so an empty box leaves Esc to stop a reply.
                if (e.key === 'Escape' && query) {
                  e.preventDefault();
                  setQuery('');
                }
              }}
              placeholder="Search chats"
              aria-label="Search chats"
              title="Search chats"
            />
            {query && (
              <button className="search-clear" aria-label="Clear search" title="Clear search" onClick={() => setQuery('')}>
                <CloseIcon />
              </button>
            )}
          </div>

          {searching ? (
            <SearchResults
              hits={hits}
              folders={folders}
              query={query}
              activeId={activeId}
              locked={locked}
              onOpen={(id) => props.onOpen(id, query)}
            />
          ) : (
            <ul
              className={`chat-list${locked ? ' locked' : ''}${dropOver === 'root' ? ' drop-over' : ''}`}
              {...dropTarget(null)}
            >
              {pinnedChats.length > 0 && (
                <>
                  <li className="sidebar-label" aria-hidden="true">Pinned</li>
                  {pinnedChats.map(chatRow)}
                </>
              )}
              {folders.length > 0 && <li className="sidebar-label" aria-hidden="true">Folders</li>}
              {folders.map((folder) => {
                const folderChats = unpinnedChats.filter((c) => c.folderId === folder.id);
                return (
                  <li key={folder.id} className={`folder${dropOver === folder.id ? ' drop-over' : ''}`} {...dropTarget(folder.id)}>
                    <FolderHeader
                      folder={folder}
                      count={folderChats.length}
                      startRenaming={folder.id === newFolderId}
                      onToggle={() => props.onToggleFolder(folder.id)}
                      onRename={(name) => props.onRenameFolder(folder.id, name)}
                      onDelete={() => props.onDeleteFolder(folder.id)}
                      onNewChat={() => props.onNewChatInFolder(folder.id)}
                      newChatDisabled={locked}
                    />
                    {!folder.collapsed && (
                      <ul className="folder-chats">
                        {folderChats.length > 0 ? (
                          folderChats.map(chatRow)
                        ) : (
                          <li className="folder-empty">Empty — drop a chat or click +</li>
                        )}
                      </ul>
                    )}
                  </li>
                );
              })}
              {dateGroups.map((group) => (
                <Fragment key={group.label}>
                  <li className="sidebar-label" aria-hidden="true">{group.label}</li>
                  {group.chats.map(chatRow)}
                </Fragment>
              ))}
              {folders.length === 0 && unfiled.length === 0 && pinnedChats.length === 0 && (
                <li className="sidebar-empty">No saved chats yet</li>
              )}
            </ul>
          )}

          <div className="sidebar-footer">
            <button className="sidebar-prefs" onClick={props.onOpenPreferences} title="Preferences">
              <SlidersIcon />
              <span>Preferences</span>
            </button>
          </div>
        </div>
      </aside>
      <div
        className={`resizer${dragging ? ' dragging' : ''}`}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onLostPointerCapture={() => setDragWidth(null)}
      />
    </>
  );
});

/** Rename-in-place for a row: Enter saves, Escape cancels, clicking away saves. */
function useRename(current: string, onSave: (value: string) => void, label: string, startOpen = false) {
  const [renaming, setRenaming] = useState(startOpen);
  const [draft, setDraft] = useState(startOpen ? current : '');
  const finished = useRef(false); // stops Enter/Escape and the following blur from both firing

  function start() {
    finished.current = false;
    setDraft(current);
    setRenaming(true);
  }

  function finish(save: boolean) {
    if (finished.current) return;
    finished.current = true;
    if (save && draft.trim()) onSave(draft.trim());
    setRenaming(false);
  }

  const inputProps = {
    className: 'rename-input',
    value: draft,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter' && !e.nativeEvent.isComposing) finish(true);
      else if (e.key === 'Escape') {
        e.preventDefault(); // handled here, so it doesn't also stop a reply
        finish(false);
      }
    },
    onBlur: () => finish(true),
    onFocus: (e: { currentTarget: HTMLInputElement }) => e.currentTarget.select(),
    'aria-label': label,
    autoFocus: true,
  };

  return { renaming, start, inputProps };
}

/**
 * A row's ⋯ menu: New chat in folder (folders only), Rename, Export as Markdown (chats only) and Delete. Delete first
 * asks in a panel in the middle of the window. `deleteDisabled` (the chat a reply is being written in) turns off Delete.
 */
function RowActions(props: {
  name: string; // the chat's or folder's name
  kind: 'chat' | 'folder';
  onRename: () => void;
  onExport?: () => void;
  onTogglePin?: () => void;
  pinned?: boolean;
  onNewChat?: () => void; // folders: start a new chat inside it
  newChatDisabled?: boolean; // while an incognito chat is being written, as the New chat button is
  moveItems?: MenuItem[]; // chats: move into/out of folders
  onDelete: () => void;
  deleteDisabled?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);

  const items: MenuItem[] = [
    ...(props.onNewChat ? [{ label: 'New chat in folder', icon: <PlusIcon />, onSelect: props.onNewChat, disabled: props.newChatDisabled }] : []),
    { label: 'Rename', icon: <EditIcon />, onSelect: props.onRename },
    ...(props.onTogglePin
      ? [{ label: props.pinned ? 'Unpin' : 'Pin', icon: <PinIcon />, onSelect: props.onTogglePin }]
      : []),
    ...(props.onExport ? [{ label: 'Export as Markdown', icon: <DownloadIcon />, onSelect: props.onExport }] : []),
    ...(props.moveItems ?? []),
    // returnFocus: back to ⋯, so that's where the focus goes again if the panel is cancelled
    { label: 'Delete', icon: <TrashIcon />, onSelect: () => setConfirming(true), disabled: props.deleteDisabled, danger: true, returnFocus: true },
  ];

  return (
    <>
      <RowMenu items={items} label={`Options for ${props.kind} "${props.name}"`} keepShown={confirming} />
      {confirming && (
        <ConfirmDialog
          icon={<TrashIcon />}
          danger
          title={props.kind === 'chat' ? 'Delete chat?' : 'Delete folder?'}
          confirmLabel="Delete"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            props.onDelete();
          }}
        >
          {props.kind === 'chat' ? (
            <>
              <span className="confirm-name">{props.name}</span> will be deleted for good. This can't be undone.
            </>
          ) : (
            <>
              <span className="confirm-name">{props.name}</span> will be deleted. The chats inside go back to the main list.
            </>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

type RowProps = {
  chat: Chat;
  folders: Folder[];
  currentFolderId: string | null;
  active: boolean;
  locked: boolean;
  writing: boolean; // a reply is being written in this chat
  dragged: boolean;
  onOpen: () => void;
  onRename: (title: string) => void;
  onMove: (folderId: string | null) => void;
  onTogglePin: () => void;
  onDelete: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
};

function ChatRow({ chat, folders, currentFolderId, active, locked, writing, dragged, onOpen, onRename, onMove, onTogglePin, onDelete, onDragStart, onDragEnd }: RowProps) {
  const rename = useRename(chat.title, onRename, 'Chat name');

  const otherFolders = folders.filter((f) => f.id !== currentFolderId);
  const subItems: MenuItem[] = [];
  if (currentFolderId) {
    subItems.push({
      id: 'move-root',
      label: 'Remove from folder',
      icon: <CloseIcon />,
      onSelect: () => onMove(null),
      returnFocus: true,
    });
  }
  otherFolders.forEach((folder, i) => {
    subItems.push({
      id: `move-${folder.id}`,
      label: folder.name,
      icon: <FolderIcon />,
      dividerBefore: currentFolderId !== null && i === 0,
      onSelect: () => onMove(folder.id),
      returnFocus: true,
    });
  });

  const moveItems: MenuItem[] =
    subItems.length > 0
      ? [
          {
            id: 'move-to-folder',
            label: 'Move to folder',
            icon: <FolderIcon />,
            dividerBefore: true,
            disabled: locked,
            children: subItems,
          },
        ]
      : [];

  return (
    <li
      className={`chat-row${active ? ' active' : ''}${writing ? ' writing' : ''}${dragged ? ' dragged' : ''}`}
      draggable={!locked && !rename.renaming}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', chat.id);
        e.dataTransfer.effectAllowed = 'move';
        onDragStart();
      }}
      onDragEnd={onDragEnd}
    >
      {rename.renaming ? (
        <input {...rename.inputProps} />
      ) : (
        <button className="chat-title" onClick={onOpen} disabled={locked} title={chat.title}>
          {chat.title}
          {writing && <span className="writing-dot" role="img" aria-label="Writing a reply" title="Writing a reply" />}
        </button>
      )}
      {chat.pinned === true && !rename.renaming && (
        <span className="chat-pin" aria-hidden="true" title="Pinned">
          <PinIcon />
        </span>
      )}
      {!rename.renaming && (
        <RowActions
          name={chat.title}
          kind="chat"
          onRename={rename.start}
          onTogglePin={onTogglePin}
          pinned={chat.pinned === true}
          onExport={() => downloadChatMarkdown(chat)}
          moveItems={moveItems}
          onDelete={onDelete}
          deleteDisabled={locked || writing}
        />
      )}
    </li>
  );
}

type FolderHeaderProps = {
  folder: Folder;
  count: number;
  startRenaming: boolean;
  onToggle: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  onNewChat: () => void;
  newChatDisabled: boolean;
};

function FolderHeader({ folder, count, startRenaming, onToggle, onRename, onDelete, onNewChat, newChatDisabled }: FolderHeaderProps) {
  const rename = useRename(folder.name, onRename, 'Folder name', startRenaming);

  return (
    <div className={`folder-header${folder.collapsed ? '' : ' open'}`}>
      {rename.renaming ? (
        <input {...rename.inputProps} />
      ) : (
        <button className="folder-title" onClick={onToggle} aria-expanded={!folder.collapsed} title={folder.name}>
          <span className="chevron">
            <ChevronIcon />
          </span>
          <FolderIcon />
          <span className="folder-name">{folder.name}</span>
          <span className="folder-count" aria-hidden="true">{count}</span>
        </button>
      )}
      {!rename.renaming && (
        <>
          <button
            className="row-action"
            aria-label={`New chat in ${folder.name}`}
            title="New chat in folder"
            onClick={onNewChat}
            disabled={newChatDisabled}
          >
            <PlusIcon />
          </button>
          <RowActions name={folder.name} kind="folder" onRename={rename.start} onDelete={onDelete} onNewChat={onNewChat} newChatDisabled={newChatDisabled} />
        </>
      )}
    </div>
  );
}

/** What the sidebar shows while you're searching: matching chats with a snippet of the match. */
function SearchResults(props: {
  hits: ReturnType<typeof searchChats>;
  folders: Folder[];
  query: string;
  activeId: string | null;
  locked: boolean;
  onOpen: (id: string) => void;
}) {
  const terms = searchTerms(props.query);
  const marked = (text: string) =>
    splitMatches(text, terms).map((part, i) => (part.match ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>));

  if (props.hits.length === 0) return <p className="search-empty">No chats match.</p>;

  return (
    <ul className={`chat-list search-results${props.locked ? ' locked' : ''}`}>
      {props.hits.map(({ chat, snippet }) => {
        const folder = props.folders.find((f) => f.id === chat.folderId);
        return (
          <li key={chat.id}>
            <button
              className={`search-result${chat.id === props.activeId ? ' active' : ''}`}
              onClick={() => props.onOpen(chat.id)}
              disabled={props.locked}
            >
              <span className="search-title">{marked(chat.title)}</span>
              {snippet && <span className="search-snippet">{marked(snippet)}</span>}
              {folder && <span className="search-folder">{folder.name}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
