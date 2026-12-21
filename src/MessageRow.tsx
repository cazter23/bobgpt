// One message in the chat: your bubble, or a reply with its thinking and Markdown. (The edit box is in App.tsx.)
//
// Wrapped in memo, so a row is only drawn again when something it shows changes. While a reply streams, only
// that last row changes; without memo every earlier reply's Markdown would be parsed again many times a second.
import { memo } from 'react';
import type { ChatMessage } from './api';
import CopyButton from './CopyButton';
import { MessageImages } from './ImageThumbs';
import Markdown from './Markdown';
import { EditIcon, FileIcon, ForkIcon, RegenerateIcon, TrashIcon } from './icons';
import type { ThinkingView } from './settings';

export type RowAction = 'regenerate' | 'edit' | 'delete' | 'fork';

type Props = {
  message: ChatMessage;
  index: number;
  generating: boolean; // a reply is being written (the buttons are hidden meanwhile)
  streaming: boolean; // this is that reply
  canRegenerate: boolean; // there is one of your messages at or before this one
  canFork?: boolean; // false in incognito chats, which must never be written to storage
  thinkingView: ThinkingView;
  showSpeed: boolean;
  onAction: (action: RowAction, index: number) => void; // must stay the same function, or memo can't skip the row
};

function MessageRow({ message: m, index, generating, streaming, canRegenerate, canFork = false, thinkingView, showSpeed, onAction }: Props) {
  // The same order on both sides: Copy, Edit (your messages only), Fork, Regenerate, Delete.
  const actions = (
    <div className={`actions${generating ? ' hidden' : ''}`}>
      <CopyButton text={m.content} />
      {m.role === 'user' && (
        <button aria-label="Edit" title="Edit" onClick={() => onAction('edit', index)}>
          <EditIcon />
        </button>
      )}
      {canFork && (
        <button aria-label="Fork chat" title="Fork chat from here" onClick={() => onAction('fork', index)}>
          <ForkIcon />
        </button>
      )}
      {canRegenerate && (
        <button aria-label="Regenerate" title="Regenerate" onClick={() => onAction('regenerate', index)}>
          <RegenerateIcon />
        </button>
      )}
      <button aria-label="Delete" title="Delete this message" onClick={() => onAction('delete', index)}>
        <TrashIcon />
      </button>
    </div>
  );

  if (m.role === 'user') {
    return (
      <div className="msg user" data-msg-index={index}>
        <div className="bubble">
          {m.images?.length ? <MessageImages ids={m.images} withText={!!m.content} /> : null}
          {m.files?.length ? (
            <div className="msg-files">
              {m.files.map((file, i) => (
                <span key={`${file.name}-${i}`} className="file-chip" title={file.name}>
                  <FileIcon />
                  <span className="file-chip-name">{file.name}</span>
                </span>
              ))}
            </div>
          ) : null}
          {m.content}
        </div>
        {actions}
      </div>
    );
  }

  return (
    <div className={`msg assistant${streaming ? ' streaming' : ''}`} data-msg-index={index}>
      {m.trimmed && <p className="trim-note">Earlier messages were left out to fit the context.</p>}
      {m.thinking && thinkingView !== 'hidden' && (
        <details className="thinking" key={thinkingView} open={thinkingView === 'open'}>
          <summary>
            {m.thoughtSeconds === undefined ? 'Thinking…' : `Thought for ${Math.max(1, Math.round(m.thoughtSeconds))}s`}
          </summary>
          <div className="thinking-text">{m.thinking}</div>
        </details>
      )}
      <div className="content">
        <Markdown text={m.content} streaming={streaming} />
      </div>
      {showSpeed && m.tokensPerSecond && <p className="msg-meta">{m.tokensPerSecond} tok/s</p>}
      {actions}
    </div>
  );
}

export default memo(MessageRow);
