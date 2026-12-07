import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../lib/utils';
import Icon from './Icon';

const SIZES = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
  xl: 'sm:max-w-4xl',
};

export default function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  size = 'md',
  closeOnBackdrop = true,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={closeOnBackdrop ? onClose : undefined}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : 'Dialog'}
        className={cx(
          'relative flex max-h-[92dvh] w-full animate-fade-up flex-col overflow-hidden',
          'rounded-t-3xl border border-white/10 bg-ink-850 shadow-2xl shadow-black/60 sm:rounded-3xl',
          SIZES[size],
        )}
      >
        {(title || onClose) && (
          <div className="flex items-start justify-between gap-4 border-b border-white/6 px-5 py-4">
            <div className="min-w-0">
              {title ? <h2 className="truncate text-base font-semibold text-mist-50">{title}</h2> : null}
              {subtitle ? <p className="mt-0.5 text-xs text-mist-500">{subtitle}</p> : null}
            </div>
            <button type="button" className="icon-btn -mr-1 -mt-1" onClick={onClose} aria-label="Close">
              <Icon name="x" size={18} />
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <div className="border-t border-white/6 px-5 py-3.5">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
