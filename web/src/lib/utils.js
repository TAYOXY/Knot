export const cx = (...parts) => parts.filter(Boolean).join(' ');

export function initials(name = '?') {
  const words = String(name).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

export function avatarGradient(hue = 200) {
  const h = ((Number(hue) || 0) + 360) % 360;
  return `linear-gradient(135deg, hsl(${h} 64% 58%), hsl(${(h + 42) % 360} 70% 44%))`;
}

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const fullDateFmt = new Intl.DateTimeFormat(undefined, {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});

export const formatTime = (ts) => timeFmt.format(new Date(ts));
export const formatDate = (ts) => dateFmt.format(new Date(ts));
export const formatFullDate = (ts) => fullDateFmt.format(new Date(ts));

export function formatLastSeen(ts) {
  const value = Number(ts) || 0;
  if (!value) return 'Last seen recently';
  const now = Date.now();
  const diff = Math.max(0, now - value);
  if (diff < 60_000) return 'Last seen just now';

  const today = startOfDay(now);
  const day = startOfDay(value);
  if (day === today) {
    if (diff < 3_600_000) return `Last seen ${Math.floor(diff / 60_000)}m ago`;
    return `Last seen today at ${formatTime(value)}`;
  }
  if (today - day === 86_400_000) return `Last seen yesterday at ${formatTime(value)}`;
  if (today - day < 7 * 86_400_000) {
    const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(new Date(value));
    return `Last seen ${weekday} at ${formatTime(value)}`;
  }
  return `Last seen ${formatDate(value)}`;
}

export function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function dayLabel(ts) {
  const today = startOfDay(Date.now());
  const day = startOfDay(ts);
  const diff = Math.round((today - day) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(new Date(ts));
  return formatDate(ts);
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = n / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[i]}`;
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return `${m}:${String(rest).padStart(2, '0')}`;
}

const URL_RE = /((?:https?:\/\/|www\.)[^\s<>"']+)/gi;

export function linkify(text = '') {
  const parts = [];
  let last = 0;
  let match;
  URL_RE.lastIndex = 0;
  while ((match = URL_RE.exec(text))) {
    if (match.index > last) parts.push({ type: 'text', value: text.slice(last, match.index) });
    const raw = match[0].replace(/[.,!?;:)\]]+$/, '');
    const trailing = match[0].slice(raw.length);
    parts.push({
      type: 'link',
      value: raw,
      href: raw.startsWith('http') ? raw : `https://${raw}`,
    });
    if (trailing) parts.push({ type: 'text', value: trailing });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ type: 'text', value: text.slice(last) });
  return parts;
}

const graphemes = (text) =>
  typeof Intl !== 'undefined' && Intl.Segmenter
    ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((s) => s.segment)
    : [...text];

export function isEmojiOnly(text = '') {
  const stripped = text.replace(/[\s\u200d\ufe0f]/gu, '');
  if (!stripped) return false;
  const onlyEmoji = /^[\p{Extended_Pictographic}\p{Emoji_Component}\p{Regional_Indicator}]+$/u.test(
    stripped,
  );
  return onlyEmoji && graphemes(stripped).length <= 6;
}

export const isImage = (mime = '') => mime.startsWith('image/');
export const isVideo = (mime = '') => mime.startsWith('video/');
export const isAudio = (mime = '') => mime.startsWith('audio/');

export function fileKind(mime = '', name = '') {
  if (isImage(mime)) return 'image';
  if (isVideo(mime)) return 'video';
  if (isAudio(mime)) return 'audio';
  const ext = name.split('.').pop()?.toLowerCase();
  if (['pdf'].includes(ext)) return 'pdf';
  if (['doc', 'docx', 'odt', 'rtf'].includes(ext)) return 'doc';
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return 'sheet';
  if (['ppt', 'pptx', 'odp'].includes(ext)) return 'slides';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return 'archive';
  return 'file';
}

export function previewText(message) {
  if (!message) return 'No messages yet';
  if (message.deleted) return 'Message deleted';
  if (message.locked) return 'Encrypted message';
  switch (message.type) {
    case 'sticker':
      return 'Sticker';
    case 'image':
      return 'Photo';
    case 'video':
      return 'Video';
    case 'audio':
      return 'Voice message';
    case 'file':
      return message.file?.name || 'Document';
    case 'system':
      return message.body || '';
    default:
      return message.body || '';
  }
}

export function debounce(fn, ms = 250) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export const uid = () =>
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
