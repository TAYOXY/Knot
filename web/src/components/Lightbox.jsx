import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';

export default function Lightbox({ open, onClose, src, name }) {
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

  if (!open || !src) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div className="absolute right-4 top-4 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
        <a
          href={src}
          download={name || 'knot-image.png'}
          className="icon-btn bg-white/10 text-white hover:bg-white/20"
          aria-label="Download"
        >
          <Icon name="download" size={18} />
        </a>
        <button
          type="button"
          className="icon-btn bg-white/10 text-white hover:bg-white/20"
          onClick={onClose}
          aria-label="Close"
        >
          <Icon name="x" size={18} />
        </button>
      </div>
      <img
        src={src}
        alt={name || 'Image'}
        className="max-h-[90vh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      />
    </div>,
    document.body,
  );
}
