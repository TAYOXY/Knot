import { useCallback, useEffect, useRef, useState } from 'react';
import { cx, formatDuration, isEmojiOnly, isImage, isVideo } from '../lib/utils';
import EmojiPicker from './EmojiPicker';
import Icon from './Icon';
import StickerMaker from './StickerMaker';

const MAX_BYTES = 50 * 1024 * 1024;

function kindForFile(file) {
  if (isImage(file.type)) return 'image';
  if (isVideo(file.type)) return 'video';
  if (file.type?.startsWith('audio/')) return 'audio';
  return 'file';
}

export default function Composer({
  roomId,
  replyTo,
  onCancelReply,
  editing,
  onCancelEdit,
  onSaveEdit,
  onSend,
  onUpload,
  sendTyping,
  notify,
}) {
  const [text, setText] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [uploading, setUploading] = useState(null);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [clip, setClip] = useState(null);

  const textareaRef = useRef(null);
  const fileRef = useRef(null);
  const imageRef = useRef(null);
  const attachRef = useRef(null);
  const emojiRef = useRef(null);
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const typingTimer = useRef(null);
  const discardRef = useRef(false);

  const resize = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, []);

  useEffect(() => {
    resize();
  }, [text, resize]);

  useEffect(() => {
    if (!emojiOpen && !attachOpen) return undefined;
    const onDown = (event) => {
      if (emojiRef.current && !emojiRef.current.contains(event.target)) setEmojiOpen(false);
      if (attachRef.current && !attachRef.current.contains(event.target)) setAttachOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [emojiOpen, attachOpen]);

  useEffect(() => {
    setEmojiOpen(false);
    setAttachOpen(false);
    textareaRef.current?.focus();
  }, [roomId]);

  useEffect(() => {
    if (!editing) return;
    setText(editing.body || '');
    textareaRef.current?.focus();
  }, [editing]);

  useEffect(
    () => () => {
      clearTimeout(typingTimer.current);
      clearInterval(timerRef.current);
      streamRef.current?.getTracks?.().forEach((t) => t.stop());
    },
    [],
  );

  const emitTyping = useCallback(
    (value) => {
      if (!sendTyping) return;
      if (!value) {
        sendTyping(roomId, false);
        return;
      }
      sendTyping(roomId, true);
      clearTimeout(typingTimer.current);
      typingTimer.current = setTimeout(() => sendTyping(roomId, false), 1600);
    },
    [roomId, sendTyping],
  );

  const changeText = (value) => {
    setText(value);
    emitTyping(value.trim().length > 0);
  };

  const insertEmoji = (emoji) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const next = `${text.slice(0, start)}${emoji}${text.slice(end)}`;
    setText(next);
    requestAnimationFrame(() => {
      el?.focus();
      const pos = start + emoji.length;
      el?.setSelectionRange(pos, pos);
    });
  };

  const submit = async () => {
    const value = text.trim();
    if (!value) return;

    if (editing) {
      setText('');
      try {
        await onSaveEdit?.(value);
      } catch (err) {
        notify?.(err.message, 'error');
      } finally {
        onCancelEdit?.();
      }
      return;
    }

    setText('');
    emitTyping(false);
    onCancelReply?.();
    try {
      await onSend({
        type: isEmojiOnly(value) ? 'emoji' : 'text',
        body: value,
        replyTo: replyTo || null,
      });
    } catch (err) {
      notify?.(err.message || 'Message was not sent.', 'error');
    }
  };

  const onKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
    if (event.key === 'Escape' && editing) {
      onCancelEdit?.();
      setText('');
    }
  };

  const uploadAndSend = async (file, forcedType) => {
    if (!file) return;
    if (file.size > MAX_BYTES) {
      notify?.(`"${file.name}" is bigger than 50 MB.`, 'error');
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      notify?.('Attachments need a connection. Text messages are queued.', 'error');
      return;
    }
    const localUrl = URL.createObjectURL(file);
    setUploading({ name: file.name, size: file.size });
    try {
      const uploaded = await onUpload(file);
      await onSend({
        type: forcedType || kindForFile(file),
        body: null,
        fileId: uploaded.id,
        file: { ...uploaded, url: localUrl },
        replyTo: replyTo || null,
      });
      onCancelReply?.();
    } catch (err) {
      notify?.(err.message || 'Upload failed.', 'error');
    } finally {
      setUploading(null);
    }
  };

  const handleFiles = (event) => {
    const files = [...(event.target.files || [])];
    event.target.value = '';
    setAttachOpen(false);
    files.forEach((file) => uploadAndSend(file));
  };

  /* ---------- voice notes ---------- */

  const stopTimer = () => {
    clearInterval(timerRef.current);
    timerRef.current = null;
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      notify?.('This browser cannot record audio.', 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const mimeType = candidates.find((type) => window.MediaRecorder?.isTypeSupported?.(type)) || '';
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      discardRef.current = false;
      recorder.ondataavailable = (event) => {
        if (event.data?.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        if (discardRef.current) return;
        const type = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        if (blob.size < 400) return;
        setClip({ blob, mime: type, url: URL.createObjectURL(blob) });
      };

      recorder.start(250);
      recorderRef.current = recorder;
      streamRef.current = stream;
      setSeconds(0);
      setRecording(true);
      timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    } catch {
      notify?.('Allow microphone access to record a voice note.', 'error');
    }
  };

  const stopRecording = () => {
    stopTimer();
    setRecording(false);
    recorderRef.current?.stop();
    recorderRef.current = null;
  };

  const cancelRecording = () => {
    stopTimer();
    discardRef.current = true;
    setRecording(false);
    recorderRef.current?.stop();
    recorderRef.current = null;
    setSeconds(0);
  };

  const sendClip = async () => {
    if (!clip) return;
    const ext = clip.mime.includes('mp4') ? 'm4a' : clip.mime.includes('ogg') ? 'ogg' : 'webm';
    const file = new File([clip.blob], `voice-note.${ext}`, { type: clip.mime });
    const current = clip;
    setClip(null);
    await uploadAndSend(file, 'audio');
    URL.revokeObjectURL(current.url);
  };

  const canSend = text.trim().length > 0;

  return (
    <div className="relative border-t border-white/6 bg-ink-900/85 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur-xl sm:px-4">
      {replyTo && !editing ? (
        <div className="mb-2 flex items-center gap-2 rounded-xl border-l-2 border-mint-400 bg-white/4 px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold text-mint-300">
              Replying to {replyTo.sender?.displayName || 'message'}
            </div>
            <div className="truncate text-xs text-mist-400">
              {replyTo.body || replyTo.file?.name || replyTo.type}
            </div>
          </div>
          <button type="button" className="icon-btn h-7 w-7" onClick={onCancelReply} aria-label="Cancel reply">
            <Icon name="x" size={15} />
          </button>
        </div>
      ) : null}

      {editing ? (
        <div className="mb-2 flex items-center gap-2 rounded-xl border-l-2 border-sky-400 bg-white/4 px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold text-sky-300">Editing message</div>
            <div className="truncate text-xs text-mist-400">{editing.body}</div>
          </div>
          <button
            type="button"
            className="icon-btn h-7 w-7"
            onClick={() => {
              setText('');
              onCancelEdit?.();
            }}
            aria-label="Cancel edit"
          >
            <Icon name="x" size={15} />
          </button>
        </div>
      ) : null}

      {uploading ? (
        <div className="mb-2 flex items-center gap-2 rounded-xl bg-white/4 px-3 py-2 text-xs text-mist-300">
          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-mint-400 border-t-transparent" />
          Uploading <span className="max-w-[180px] truncate font-medium text-mist-100">{uploading.name}</span>…
        </div>
      ) : null}

      {recording ? (
        <div className="mb-2 flex items-center gap-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-70" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-500" />
          </span>
          <span className="text-sm font-medium text-rose-200">Recording {formatDuration(seconds)}</span>
          <div className="ml-auto flex items-center gap-1">
            <button type="button" className="btn-quiet px-2.5 py-1.5 text-xs" onClick={cancelRecording}>
              Cancel
            </button>
            <button
              type="button"
              className="btn bg-rose-500 px-3 py-1.5 text-xs text-white hover:bg-rose-400"
              onClick={stopRecording}
            >
              <Icon name="stop" size={14} /> Stop
            </button>
          </div>
        </div>
      ) : null}

      {clip ? (
        <div className="mb-2 flex items-center gap-2 rounded-xl border border-white/10 bg-white/4 px-2.5 py-2">
          <audio src={clip.url} controls className="h-8 max-w-[190px] flex-1" />
          <button
            type="button"
            className="btn-quiet px-2.5 py-1.5 text-xs"
            onClick={() => {
              URL.revokeObjectURL(clip.url);
              setClip(null);
            }}
          >
            Discard
          </button>
          <button type="button" className="btn-primary px-3 py-1.5 text-xs" onClick={sendClip}>
            <Icon name="send" size={14} /> Send
          </button>
        </div>
      ) : null}

      <div className="flex items-end gap-1">
        <div className="relative" ref={emojiRef}>
          <button
            type="button"
            className={cx('icon-btn', emojiOpen && 'bg-white/10 text-mint-300')}
            onClick={() => {
              setEmojiOpen((v) => !v);
              setAttachOpen(false);
            }}
            aria-label="Emoji"
            aria-expanded={emojiOpen}
          >
            <Icon name="smile" size={21} />
          </button>
          {emojiOpen ? (
            <div className="absolute bottom-full left-0 z-40 mb-2">
              <EmojiPicker onPick={insertEmoji} />
            </div>
          ) : null}
        </div>

        <div className="relative" ref={attachRef}>
          <button
            type="button"
            className={cx('icon-btn', attachOpen && 'bg-white/10 text-mint-300')}
            onClick={() => {
              setAttachOpen((v) => !v);
              setEmojiOpen(false);
            }}
            aria-label="Attach a file"
            aria-expanded={attachOpen}
          >
            <Icon name="paperclip" size={20} />
          </button>
          {attachOpen ? (
            <div className="absolute bottom-full left-0 z-40 mb-2 w-60 overflow-hidden rounded-2xl border border-white/10 bg-ink-800/97 py-1.5 shadow-2xl backdrop-blur-xl">
              <button
                type="button"
                className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm text-mist-200 hover:bg-white/6"
                onClick={() => imageRef.current?.click()}
              >
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-sky-400/12 text-sky-300">
                  <Icon name="image" size={17} />
                </span>
                Photos &amp; videos
              </button>
              <button
                type="button"
                className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm text-mist-200 hover:bg-white/6"
                onClick={() => fileRef.current?.click()}
              >
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-violet-400/12 text-violet-300">
                  <Icon name="file" size={17} />
                </span>
                Document
              </button>
              <button
                type="button"
                className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm text-mist-200 hover:bg-white/6"
                onClick={() => {
                  setAttachOpen(false);
                  setStickerOpen(true);
                }}
              >
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-mint-400/12 text-mint-300">
                  <Icon name="sticker" size={17} />
                </span>
                Make a sticker
              </button>
            </div>
          ) : null}
        </div>

        <input
          ref={imageRef}
          type="file"
          accept="image/*,video/*"
          multiple
          className="hidden"
          onChange={handleFiles}
        />
        <input ref={fileRef} type="file" multiple className="hidden" onChange={handleFiles} />

        <div className="min-w-0 flex-1">
          <textarea
            ref={textareaRef}
            rows={1}
            value={text}
            onChange={(event) => changeText(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={editing ? 'Edit your message…' : 'Write a message…'}
            className="w-full resize-none rounded-2xl border border-white/8 bg-ink-850 px-3.5 py-2.5 text-[14.5px] leading-relaxed text-mist-100 placeholder:text-mist-600 outline-none transition focus:border-mint-400/40 focus:ring-4 focus:ring-mint-400/8"
            style={{ maxHeight: 168 }}
            aria-label="Message"
          />
        </div>

        <button
          type="button"
          className="icon-btn hidden sm:grid"
          onClick={() => setStickerOpen(true)}
          aria-label="Sticker studio"
          title="Sticker studio"
        >
          <Icon name="sparkles" size={20} />
        </button>

        {canSend ? (
          <button
            type="button"
            onClick={submit}
            className="mb-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-950 transition active:scale-95"
            style={{ backgroundImage: 'linear-gradient(135deg,#4be6b4,#38bdf8)' }}
            aria-label={editing ? 'Save changes' : 'Send message'}
          >
            <Icon name={editing ? 'check' : 'send'} size={18} />
          </button>
        ) : (
          <button
            type="button"
            onClick={recording ? stopRecording : startRecording}
            className={cx(
              'mb-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-full transition active:scale-95',
              recording ? 'bg-rose-500 text-white' : 'bg-white/8 text-mist-200 hover:bg-white/14',
            )}
            aria-label={recording ? 'Stop recording' : 'Record voice note'}
          >
            <Icon name={recording ? 'stop' : 'mic'} size={19} />
          </button>
        )}
      </div>

      <StickerMaker
        open={stickerOpen}
        onClose={() => setStickerOpen(false)}
        notify={notify}
        onSend={(file) => uploadAndSend(file, 'sticker')}
      />
    </div>
  );
}
