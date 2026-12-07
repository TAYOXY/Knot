import { useEffect, useRef, useState } from 'react';
import { cx } from '../lib/utils';
import EmojiPicker from './EmojiPicker';
import Icon from './Icon';
import Modal from './Modal';

const SIZE = 512;

function wrapLines(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
    if (lines.length === 2) break;
  }
  if (line && lines.length < 2) lines.push(line);
  return lines;
}

export default function StickerMaker({ open, onClose, onSend, notify }) {
  const canvasRef = useRef(null);
  const [tab, setTab] = useState('emoji');
  const [emoji, setEmoji] = useState('😄');
  const [caption, setCaption] = useState('');
  const [source, setSource] = useState(null);
  const [outline, setOutline] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, SIZE, SIZE);

    const drawCaption = () => {
      const text = caption.trim();
      if (!text) return;
      ctx.font = '700 46px Inter, "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lines = wrapLines(ctx, text, SIZE - 70);
      const startY = SIZE - 74 - (lines.length - 1) * 52;
      lines.forEach((line, index) => {
        const y = startY + index * 52;
        ctx.lineJoin = 'round';
        ctx.lineWidth = 14;
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.strokeText(line, SIZE / 2, y);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(line, SIZE / 2, y);
      });
    };

    if (tab === 'photo' && source?.img) {
      const img = source.img;
      const scale = Math.max(SIZE / img.width, SIZE / img.height);
      const width = img.width * scale;
      const height = img.height * scale;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect?.(6, 6, SIZE - 12, SIZE - 12, 64);
      if (!ctx.roundRect) ctx.rect(6, 6, SIZE - 12, SIZE - 12);
      ctx.clip();
      ctx.drawImage(img, (SIZE - width) / 2, (SIZE - height) / 2, width, height);
      ctx.restore();
      if (outline) {
        ctx.beginPath();
        ctx.roundRect?.(10, 10, SIZE - 20, SIZE - 20, 60);
        ctx.lineWidth = 16;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
      drawCaption();
      return;
    }

    ctx.font =
      '290px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Twemoji Mozilla", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.28)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 10;
    ctx.fillText(emoji, SIZE / 2, caption.trim() ? 210 : 250);
    ctx.restore();
    drawCaption();
  }, [open, tab, emoji, caption, source, outline]);

  const pickImage = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setSource({ url, img });
      setTab('photo');
    };
    img.onerror = () => notify?.('That image could not be read.', 'error');
    img.src = url;
    event.target.value = '';
  };

  const send = () => {
    const canvas = canvasRef.current;
    if (!canvas || sending) return;
    setSending(true);
    canvas.toBlob(
      async (blob) => {
        try {
          const file = new File([blob], 'sticker.png', { type: 'image/png' });
          await onSend(file);
          onClose?.();
          setCaption('');
          setSource(null);
          setTab('emoji');
        } catch (err) {
          notify?.(err.message || 'Could not send the sticker.', 'error');
        } finally {
          setSending(false);
        }
      },
      'image/png',
      1,
    );
  };

  const download = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = 'knot-sticker.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Sticker studio"
      subtitle="Make it once, send it forever."
      size="lg"
      footer={
        <div className="flex items-center justify-between gap-3">
          <button type="button" className="btn-quiet text-xs" onClick={download}>
            <Icon name="download" size={15} /> Save PNG
          </button>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn-primary" onClick={send} disabled={sending}>
              <Icon name="send" size={16} />
              {sending ? 'Sending…' : 'Send sticker'}
            </button>
          </div>
        </div>
      }
    >
      <div className="grid gap-5 sm:grid-cols-[1fr_1fr]">
        <div className="flex flex-col items-center gap-3">
          <div
            className="grid w-full place-items-center rounded-2xl border border-white/8 p-3"
            style={{
              backgroundImage:
                'linear-gradient(45deg, rgba(255,255,255,.045) 25%, transparent 25%, transparent 75%, rgba(255,255,255,.045) 75%), linear-gradient(45deg, rgba(255,255,255,.045) 25%, transparent 25%, transparent 75%, rgba(255,255,255,.045) 75%)',
              backgroundSize: '18px 18px',
              backgroundPosition: '0 0, 9px 9px',
            }}
          >
            <canvas
              ref={canvasRef}
              width={SIZE}
              height={SIZE}
              className="w-full max-w-[260px] rounded-xl"
            />
          </div>
          <p className="text-center text-[11px] text-mist-600">
            Transparent PNG · 512 × 512 · shows on any chat
          </p>
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex gap-1 rounded-xl bg-white/5 p-1">
            {[
              { id: 'emoji', label: 'Emoji', icon: '😊' },
              { id: 'photo', label: 'From photo', icon: '🖼' },
            ].map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => setTab(option.id)}
                className={cx(
                  'flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition',
                  tab === option.id
                    ? 'bg-ink-700 text-mist-50 shadow-sm'
                    : 'text-mist-400 hover:text-mist-200',
                )}
              >
                <span className="emoji text-sm">{option.icon}</span>
                {option.label}
              </button>
            ))}
          </div>

          {tab === 'emoji' ? (
            <div className="relative">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPickerOpen((v) => !v)}
                  className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-white/10 bg-ink-800 text-2xl transition hover:bg-ink-700 emoji"
                  aria-label="Choose emoji"
                >
                  {emoji}
                </button>
                <input
                  className="field"
                  value={emoji}
                  onChange={(event) => {
                    const value = [...event.target.value].slice(0, 4).join('');
                    setEmoji(value || '🙂');
                  }}
                  placeholder="Or type an emoji"
                  aria-label="Sticker emoji"
                />
              </div>
              {pickerOpen ? (
                <div className="absolute left-0 top-14 z-30">
                  <EmojiPicker
                    onPick={(value) => {
                      setEmoji(value);
                      setPickerOpen(false);
                    }}
                  />
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 bg-white/3 px-4 py-6 text-sm text-mist-300 transition hover:border-mint-400/40 hover:bg-white/5">
                <Icon name="image" size={18} />
                {source ? 'Choose another photo' : 'Choose a photo'}
                <input type="file" accept="image/*" className="hidden" onChange={pickImage} />
              </label>
              <label className="flex items-center gap-2 text-xs text-mist-400">
                <input
                  type="checkbox"
                  checked={outline}
                  onChange={(event) => setOutline(event.target.checked)}
                  className="h-4 w-4 accent-mint-400"
                />
                White sticker outline
              </label>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-mist-400" htmlFor="sticker-caption">
              Caption <span className="text-mist-600">(optional)</span>
            </label>
            <input
              id="sticker-caption"
              className="field"
              value={caption}
              maxLength={40}
              onChange={(event) => setCaption(event.target.value)}
              placeholder="say it with words"
            />
          </div>

          <div className="mt-auto rounded-xl bg-white/4 p-3 text-[11.5px] leading-relaxed text-mist-500">
            Tip: emoji stickers need no photo at all. Pick a face, add a caption, hit send.
          </div>
        </div>
      </div>
    </Modal>
  );
}
