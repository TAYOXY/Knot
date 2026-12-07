import { useEffect, useRef, useState } from 'react';
import { QUICK_REACTIONS } from '../lib/emoji';
import { downloadDecrypted, useDecryptedUrl } from '../lib/media';
import {
  cx,
  fileKind,
  formatBytes,
  formatTime,
  isEmojiOnly,
  linkify,
  previewText,
} from '../lib/utils';
import Avatar from './Avatar';
import AudioPlayer from './AudioPlayer';
import Icon from './Icon';

function TextBody({ text, mine }) {
  const parts = linkify(text);
  return (
    <p className="whitespace-pre-wrap break-words text-[14.5px] leading-relaxed">
      {parts.map((part, index) =>
        part.type === 'link' ? (
          <a
            key={index}
            href={part.href}
            target="_blank"
            rel="noreferrer noopener"
            className={cx(
              'underline decoration-1 underline-offset-2',
              mine ? 'text-ink-950/90 decoration-ink-950/40' : 'text-mint-300 decoration-mint-400/40',
            )}
          >
            {part.value}
          </a>
        ) : (
          <span key={index}>{part.value}</span>
        ),
      )}
    </p>
  );
}

const KIND_META = {
  pdf: { icon: 'file', tint: 'text-rose-300 bg-rose-400/10' },
  doc: { icon: 'file', tint: 'text-sky-300 bg-sky-400/10' },
  sheet: { icon: 'file', tint: 'text-emerald-300 bg-emerald-400/10' },
  slides: { icon: 'file', tint: 'text-amber-300 bg-amber-400/10' },
  archive: { icon: 'archive', tint: 'text-violet-300 bg-violet-400/10' },
  file: { icon: 'file', tint: 'text-mist-300 bg-white/8' },
};

function FileCard({ file, mine }) {
  const kind = fileKind(file.mime, file.name);
  const meta = KIND_META[kind] || KIND_META.file;
  return (
    <a
      href={file.url}
      download={file.name}
      className={cx(
        'flex min-w-[210px] max-w-[300px] items-center gap-3 rounded-xl px-2.5 py-2 transition',
        mine ? 'bg-ink-950/10 hover:bg-ink-950/15' : 'bg-white/5 hover:bg-white/10',
      )}
    >
      <span className={cx('grid h-10 w-10 shrink-0 place-items-center rounded-lg', meta.tint)}>
        <Icon name={meta.icon} size={19} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{file.name}</span>
        <span className={cx('block text-[11px]', mine ? 'text-ink-950/60' : 'text-mist-500')}>
          {formatBytes(file.size)} · tap to open
        </span>
      </span>
      <span className={cx('shrink-0', mine ? 'text-ink-950/50' : 'text-mist-500')}>
        <Icon name="download" size={17} />
      </span>
    </a>
  );
}

/** Fetch, decrypt and render an attachment's contents. */
function Decrypted({ file, roomKey, mine, compact = false, children }) {
  const { url, error } = useDecryptedUrl(file, roomKey);
  if (error) {
    return (
      <div
        className={cx(
          'flex items-center gap-2 px-3.5 py-2.5 text-xs',
          mine ? 'text-ink-950/70' : 'text-rose-300',
        )}
      >
        <Icon name="lock" size={13} /> {error}
      </div>
    );
  }
  if (!url) {
    return (
      <div
        className={cx(
          'flex items-center justify-center px-6',
          compact ? 'h-28 w-48' : 'h-40 w-56',
        )}
      >
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-mint-400 border-t-transparent" />
      </div>
    );
  }
  return children(url);
}

export default function MessageBubble({
  message,
  mine,
  me,
  roomKey,
  showAvatar = false,
  showName = false,
  readByAll = false,
  canDelete = false,
  onReply,
  onReact,
  onDelete,
  onEdit,
  onRetry,
  onOpenImage,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [reactOpen, setReactOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen && !reactOpen) return undefined;
    const onDown = (event) => {
      if (!menuRef.current?.contains(event.target)) {
        setMenuOpen(false);
        setReactOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [menuOpen, reactOpen]);

  if (message.type === 'system') {
    return (
      <div className="flex justify-center px-4 py-1.5">
        <span className="rounded-full bg-white/5 px-3 py-1 text-[11px] font-medium text-mist-500">
          {message.body}
        </span>
      </div>
    );
  }

  const file = message.file;
  const emojiOnly =
    (message.type === 'text' || message.type === 'emoji') && isEmojiOnly(message.body || '');
  const isSticker = message.type === 'sticker';
  const isMedia = message.type === 'image' || message.type === 'video';
  const hasBubble = !isSticker && !emojiOnly;
  const failed = message.failed;
  const pending = message.pending && !failed;

  const bubbleClass = mine
    ? 'bg-[linear-gradient(135deg,#4be6b4_0%,#43d3c7_55%,#36c3ee_100%)] text-ink-950'
    : 'bg-ink-750 text-mist-100 border border-white/5';

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(message.body || '');
    } catch {
      /* ignore */
    }
    setMenuOpen(false);
  };

  const myReaction = (emoji) =>
    message.reactions?.some((r) => r.emoji === emoji && r.userIds?.includes(me?.id));

  return (
    <div
      className={cx(
        'group relative flex w-full gap-2 px-3 sm:px-5',
        mine ? 'justify-end' : 'justify-start',
        showAvatar ? 'mt-3' : 'mt-0.5',
      )}
    >
      {!mine ? (
        <div className="w-8 shrink-0 self-end">
          {showAvatar ? (
            <Avatar
              name={message.sender?.displayName}
              hue={message.sender?.avatarHue}
              size={32}
              rounded="rounded-xl"
            />
          ) : null}
        </div>
      ) : null}

      <div
        className={cx(
          'flex min-w-0 max-w-[min(84%,40rem)] flex-col',
          mine ? 'items-end' : 'items-start',
        )}
      >
        {showName && !mine ? (
          <span className="mb-1 pl-1 text-[11.5px] font-semibold text-mist-400">
            {message.sender?.displayName}
          </span>
        ) : null}

        <div className="relative max-w-full">
          {/* hover actions + popovers share one ref so clicking an item
              doesn't count as an outside click and unmount the menu */}
          <div ref={menuRef} className="contents">
            <div
              className={cx(
                'absolute -top-4 z-20 flex items-center gap-0.5 rounded-full border border-white/10 bg-ink-800/95 p-0.5 opacity-0 shadow-xl shadow-black/40 backdrop-blur transition group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100',
                mine ? 'right-2' : 'left-2',
              )}
            >
            <button
              type="button"
              className="icon-btn h-7 w-7 rounded-full"
              onClick={() => {
                setReactOpen((v) => !v);
                setMenuOpen(false);
              }}
              aria-label="React"
            >
              <Icon name="smile" size={15} />
            </button>
            <button
              type="button"
              className="icon-btn h-7 w-7 rounded-full"
              onClick={() => onReply?.(message)}
              aria-label="Reply"
            >
              <Icon name="reply" size={15} />
            </button>
            <button
              type="button"
              className="icon-btn h-7 w-7 rounded-full"
              onClick={() => {
                setMenuOpen((v) => !v);
                setReactOpen(false);
              }}
              aria-label="More actions"
            >
              <Icon name="more" size={15} />
            </button>
          </div>

          {reactOpen ? (
            <div
              className={cx(
                'absolute -top-12 z-30 flex gap-0.5 rounded-full border border-white/10 bg-ink-800/95 px-1.5 py-1 shadow-xl backdrop-blur',
                mine ? 'right-2' : 'left-2',
              )}
            >
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    onReact?.(message, emoji);
                    setReactOpen(false);
                  }}
                  className="grid h-7 w-7 place-items-center rounded-full text-lg transition hover:scale-125 emoji"
                  aria-label={`React ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          ) : null}

          {menuOpen ? (
            <div
              className={cx(
                'absolute top-2 z-30 min-w-[168px] overflow-hidden rounded-xl border border-white/10 bg-ink-800/98 py-1 shadow-2xl backdrop-blur',
                mine ? 'right-2' : 'left-2',
              )}
            >
              {message.body && !message.deleted ? (
                <button
                  type="button"
                  onClick={copyText}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-mist-200 hover:bg-white/6"
                >
                  <Icon name="copy" size={15} /> Copy text
                </button>
              ) : null}
              {file && !message.locked ? (
                <button
                  type="button"
                  onClick={async () => {
                    setMenuOpen(false);
                    try {
                      await downloadDecrypted(file, roomKey);
                    } catch {
                      /* ignore */
                    }
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-mist-200 hover:bg-white/6"
                >
                  <Icon name="download" size={15} /> Download
                </button>
              ) : null}
              {mine && !message.deleted && (message.type === 'text' || message.type === 'emoji') ? (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onEdit?.(message);
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-mist-200 hover:bg-white/6"
                >
                  <Icon name="edit" size={15} /> Edit
                </button>
              ) : null}
              {!message.deleted && (mine || canDelete) ? (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onDelete?.(message);
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-rose-300 hover:bg-rose-500/10"
                >
                  <Icon name="trash" size={15} /> Delete
                </button>
              ) : null}
            </div>
          ) : null}
          </div>

          {/* the message itself */}
          {message.deleted ? (
            <div className={cx('bubble-shadow overflow-hidden rounded-2xl', bubbleClass)}>
              <div className="flex items-center gap-2 px-3.5 py-2 text-sm italic opacity-60">
                <Icon name="trash" size={14} /> Message deleted
              </div>
            </div>
          ) : message.locked ? (
            <div className={cx('bubble-shadow overflow-hidden rounded-2xl', bubbleClass)}>
              <div className="flex items-center gap-2 px-3.5 py-2.5 text-[13px] italic opacity-70">
                <Icon name="lock" size={14} /> Encrypted — waiting for this chat's key
              </div>
            </div>
          ) : isSticker && file ? (
            <Decrypted file={file} roomKey={roomKey} mine={mine} compact>
              {(src) => (
                <button
                  type="button"
                  onClick={() => onOpenImage?.(src, file.name)}
                  className="block p-0.5 transition hover:scale-[1.03]"
                >
                  <img
                    src={src}
                    alt="Sticker"
                    className="h-36 w-36 object-contain drop-shadow-[0_10px_20px_rgba(0,0,0,0.45)] sm:h-40 sm:w-40"
                    loading="lazy"
                  />
                </button>
              )}
            </Decrypted>
          ) : emojiOnly ? (
            <div className="select-none px-1 py-0.5 text-[42px] leading-tight emoji">{message.body}</div>
          ) : (
            <div
              className={cx(
                'bubble-shadow overflow-hidden',
                hasBubble ? 'rounded-2xl' : '',
                bubbleClass,
              )}
            >
              {message.deleted ? (
                <div className="flex items-center gap-2 px-3.5 py-2 text-sm italic opacity-60">
                  <Icon name="trash" size={14} /> Message deleted
                </div>
              ) : (
                <>
                  {message.replyTo ? (
                    <div
                      className={cx(
                        'mx-2 mt-2 flex flex-col gap-0.5 rounded-lg border-l-2 px-2.5 py-1.5',
                        mine
                          ? 'border-ink-950/40 bg-ink-950/10'
                          : 'border-mint-400/70 bg-black/25',
                      )}
                    >
                      <span
                        className={cx(
                          'text-[11px] font-semibold',
                          mine ? 'text-ink-950/80' : 'text-mint-300',
                        )}
                      >
                        {message.replyTo.senderName}
                      </span>
                      <span
                        className={cx(
                          'truncate text-xs',
                          mine ? 'text-ink-950/60' : 'text-mist-400',
                        )}
                      >
                        {previewText(message.replyTo)}
                      </span>
                    </div>
                  ) : null}

                  {message.type === 'image' && file ? (
                    <Decrypted file={file} roomKey={roomKey} mine={mine} compact>
                      {(src) => (
                        <button
                          type="button"
                          onClick={() => onOpenImage?.(src, file.name)}
                          className="block"
                        >
                          <img
                            src={src}
                            alt={file.name}
                            className="max-h-[320px] w-auto max-w-full object-cover"
                            loading="lazy"
                          />
                        </button>
                      )}
                    </Decrypted>
                  ) : null}

                  {message.type === 'video' && file ? (
                    <Decrypted file={file} roomKey={roomKey} mine={mine} compact>
                      {(src) => (
                        <video
                          src={src}
                          controls
                          playsInline
                          preload="metadata"
                          className={cx(
                            'max-h-[340px] w-full bg-black',
                            message.body ? '' : 'rounded-b-2xl',
                          )}
                        />
                      )}
                    </Decrypted>
                  ) : null}

                  {message.type === 'audio' && file ? (
                    <Decrypted file={file} roomKey={roomKey} mine={mine} compact>
                      {(src) => (
                        <div className="px-2 py-2">
                          <AudioPlayer src={src} mine={mine} />
                        </div>
                      )}
                    </Decrypted>
                  ) : null}

                  {message.type === 'file' && file ? (
                    <Decrypted file={file} roomKey={roomKey} mine={mine} compact>
                      {(src) => (
                        <div className="p-1.5">
                          <FileCard file={{ ...file, url: src }} mine={mine} />
                        </div>
                      )}
                    </Decrypted>
                  ) : null}

                  {message.body && !isMedia ? (
                    <div className={cx(isSticker ? '' : 'px-3.5 py-2')}>
                      <TextBody text={message.body} mine={mine} />
                    </div>
                  ) : null}

                  {message.body && isMedia ? (
                    <div className="px-3 py-1.5">
                      <TextBody text={message.body} mine={mine} />
                    </div>
                  ) : null}
                </>
              )}
            </div>
          )}

          {/* reactions */}
          {message.reactions?.length ? (
            <div className={cx('mt-1 flex flex-wrap gap-1', mine ? 'justify-end' : '')}>
              {message.reactions.map((reaction) => {
                const active = reaction.userIds?.includes(me?.id);
                return (
                  <button
                    key={reaction.emoji}
                    type="button"
                    onClick={() => onReact?.(message, reaction.emoji)}
                    className={cx(
                      'flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[12px] transition',
                      active
                        ? 'border-mint-400/60 bg-mint-400/15 text-mint-200'
                        : 'border-white/10 bg-white/5 text-mist-300 hover:bg-white/10',
                    )}
                  >
                    <span className="emoji text-[13px] leading-none">{reaction.emoji}</span>
                    <span className="tabular-nums">{reaction.count}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* meta */}
        <div
          className={cx(
            'mt-1 flex items-center gap-1 px-1 text-[10.5px] text-mist-600',
            mine ? 'flex-row-reverse' : '',
          )}
        >
          <span>{formatTime(message.createdAt)}</span>
          {message.editedAt ? <span>· edited</span> : null}
          {failed ? (
            <button
              type="button"
              onClick={() => onRetry?.(message)}
              className="font-medium text-rose-400 hover:underline"
            >
              tap to retry
            </button>
          ) : pending ? (
            <span className="text-mist-500">· sending…</span>
          ) : mine ? (
            <span
              className={readByAll ? 'text-mint-400' : 'text-mist-500'}
              title={readByAll ? 'Read' : 'Sent'}
            >
              <Icon name={readByAll ? 'checkCheck' : 'check'} size={13} strokeWidth={2.4} />
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
