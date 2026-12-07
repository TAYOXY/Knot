import { avatarGradient, cx, initials } from '../lib/utils';

export default function Avatar({
  name = '?',
  hue = 200,
  size = 40,
  online = false,
  rounded = 'rounded-2xl',
  className = '',
  ring = false,
  children,
}) {
  return (
    <div
      className={cx('relative shrink-0', className)}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <div
        className={cx(
          'grid h-full w-full place-items-center overflow-hidden font-semibold text-ink-950',
          rounded,
          ring && 'ring-2 ring-ink-900',
        )}
        style={{ background: avatarGradient(hue), fontSize: size * 0.38 }}
      >
        {children || <span className="select-none leading-none">{initials(name)}</span>}
      </div>
      {online ? (
        <span
          className="absolute -bottom-0.5 -right-0.5 rounded-full bg-mint-400 ring-2 ring-ink-900"
          style={{ width: Math.max(10, size * 0.26), height: Math.max(10, size * 0.26) }}
        />
      ) : null}
    </div>
  );
}
