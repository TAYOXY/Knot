import { useMemo, useState } from 'react';
import { EMOJI_CATEGORIES } from '../lib/emoji';
import { cx } from '../lib/utils';

const RECENT_KEY = 'knot.recentEmoji';

function readRecent() {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
  } catch {
    return [];
  }
}

export default function EmojiPicker({ onPick, className = '', columns = 8 }) {
  const [recent, setRecent] = useState(readRecent);
  const [active, setActive] = useState(recent.length ? 'recent' : 'smileys');

  const categories = useMemo(() => {
    if (!recent.length) return EMOJI_CATEGORIES;
    return [
      { id: 'recent', label: 'Recent', icon: '🕘', emojis: recent },
      ...EMOJI_CATEGORIES,
    ];
  }, [recent]);

  const current = categories.find((c) => c.id === active) || categories[0];

  const pick = (emoji) => {
    const next = [emoji, ...recent.filter((e) => e !== emoji)].slice(0, 32);
    setRecent(next);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
    onPick(emoji);
  };

  return (
    <div
      className={cx(
        'flex w-[320px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-white/10 bg-ink-800/95 shadow-2xl shadow-black/60 backdrop-blur-xl',
        className,
      )}
    >
      <div className="flex gap-0.5 overflow-x-auto border-b border-white/6 px-1.5 py-1.5 no-scrollbar">
        {categories.map((category) => (
          <button
            key={category.id}
            type="button"
            onClick={() => setActive(category.id)}
            className={cx(
              'grid h-8 w-8 shrink-0 place-items-center rounded-lg text-base transition emoji',
              active === category.id ? 'bg-white/10' : 'opacity-55 hover:opacity-100',
            )}
            title={category.label}
            aria-label={category.label}
          >
            {category.icon}
          </button>
        ))}
      </div>
      <div
        className="grid max-h-[236px] gap-0.5 overflow-y-auto p-2"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      >
        {current.emojis.map((emoji, index) => (
          <button
            key={`${emoji}-${index}`}
            type="button"
            onClick={() => pick(emoji)}
            className="grid aspect-square place-items-center rounded-lg text-[22px] leading-none transition hover:bg-white/10 active:scale-90 emoji"
            aria-label={`Insert ${emoji}`}
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}
