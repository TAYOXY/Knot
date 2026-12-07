import { Link } from 'react-router-dom';
import Icon from './Icon';
import Logo from './Logo';

export default function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="relative flex min-h-dvh w-full items-center justify-center overflow-hidden bg-ink-950 px-4 py-10">
      <div
        className="pointer-events-none absolute inset-0 opacity-70"
        style={{
          background:
            'radial-gradient(60% 50% at 20% 0%, rgba(63,224,173,.16), transparent 60%), radial-gradient(50% 45% at 90% 20%, rgba(56,189,248,.12), transparent 60%)',
        }}
      />
      <div className="relative w-full max-w-[400px]">
        <Link to="/" className="mb-8 flex items-center gap-2.5">
          <Logo size={36} />
          <span className="text-lg font-bold tracking-tight text-mist-50">Knot</span>
          <span className="ml-auto flex items-center gap-1 text-[11px] font-medium text-mist-500">
            <Icon name="arrowLeft" size={13} /> Home
          </span>
        </Link>

        <div className="animate-fade-up rounded-3xl border border-white/8 bg-ink-850/80 p-6 shadow-2xl shadow-black/40 backdrop-blur-xl sm:p-7">
          <h1 className="text-xl font-bold tracking-tight text-mist-50">{title}</h1>
          {subtitle ? <p className="mt-1.5 text-[13px] leading-relaxed text-mist-500">{subtitle}</p> : null}
          <div className="mt-6">{children}</div>
        </div>

        {footer ? <div className="mt-5 text-center text-[13px] text-mist-500">{footer}</div> : null}

        <p className="mt-8 text-center text-[11px] leading-relaxed text-mist-600">
          No phone numbers. No SIM cards. Just a link.
        </p>
      </div>
    </div>
  );
}
