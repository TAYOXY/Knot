import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon';
import { cx, formatDuration } from '../lib/utils';

export default function AudioPlayer({ src, mine = false, duration = 0 }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [total, setTotal] = useState(duration || 0);

  const bars = useMemo(
    () =>
      Array.from({ length: 34 }, (_, i) => {
        const wave = Math.sin(i * 0.9) * 0.35 + Math.sin(i * 0.31 + 1.4) * 0.3;
        return 0.28 + Math.abs(wave) * 0.72;
      }),
    [],
  );

  useEffect(() => {
    setPlaying(false);
    setCurrent(0);
  }, [src]);

  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
    } else {
      try {
        await audio.play();
      } catch {
        /* blocked */
      }
    }
  };

  const seek = (event) => {
    const audio = audioRef.current;
    if (!audio || !total) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
    audio.currentTime = ratio * total;
    setCurrent(ratio * total);
  };

  const progress = total ? current / total : 0;

  return (
    <div className="flex min-w-[196px] items-center gap-3">
      <button
        type="button"
        onClick={toggle}
        className={cx(
          'grid h-10 w-10 shrink-0 place-items-center rounded-full transition active:scale-95',
          mine ? 'bg-ink-950/20 text-ink-950 hover:bg-ink-950/30' : 'bg-white/10 text-mist-100 hover:bg-white/15',
        )}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
      >
        <Icon name={playing ? 'pause' : 'play'} size={16} />
      </button>

      <div className="min-w-0 flex-1">
        <div
          className="flex h-9 cursor-pointer items-center gap-[2px]"
          onClick={seek}
          role="slider"
          aria-label="Seek"
          aria-valuenow={Math.round(progress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          tabIndex={0}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {bars.map((height, i) => {
            const filled = i / bars.length <= progress;
            return (
              <span
                key={i}
                className={cx(
                  'w-[2.5px] shrink-0 rounded-full transition-colors',
                  filled
                    ? mine
                      ? 'bg-ink-950/80'
                      : 'bg-mint-400'
                    : mine
                      ? 'bg-ink-950/30'
                      : 'bg-white/25',
                )}
                style={{ height: `${Math.round(height * 100)}%` }}
              />
            );
          })}
        </div>
      </div>

      <span
        className={cx(
          'shrink-0 text-[11px] font-medium tabular-nums',
          mine ? 'text-ink-950/70' : 'text-mist-400',
        )}
      >
        {formatDuration(playing ? current : total)}
      </span>

      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
        }}
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          if (Number.isFinite(event.currentTarget.duration)) setTotal(event.currentTarget.duration);
        }}
        className="hidden"
      />
    </div>
  );
}
