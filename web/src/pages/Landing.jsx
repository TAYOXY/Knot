import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Avatar from '../components/Avatar';
import Icon from '../components/Icon';
import Logo from '../components/Logo';
import { useAuth } from '../state/AuthContext';

function Incoming({ children }) {
  return (
    <div className="flex items-end gap-2">
      <div className="h-6 w-6 shrink-0 rounded-lg" style={{ background: 'linear-gradient(135deg,hsl(28 70% 58%),hsl(350 70% 48%))' }} />
      <div className="max-w-[78%] rounded-2xl rounded-bl-md border border-white/5 bg-ink-750 px-3 py-2 text-[12.5px] leading-snug text-mist-200">
        {children}
      </div>
    </div>
  );
}

function Outgoing({ children }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[78%] rounded-2xl rounded-br-md bg-[linear-gradient(135deg,#4be6b4,#38bdf8)] px-3 py-2 text-[12.5px] font-medium leading-snug text-ink-950">
        {children}
      </div>
    </div>
  );
}

function ChatPreview() {
  return (
    <div className="relative mx-auto w-full max-w-[400px]">
      <div className="absolute -inset-8 rounded-[3rem] bg-mint-400/10 blur-3xl" />
      <div className="relative overflow-hidden rounded-[30px] border border-white/10 bg-ink-900 shadow-[0_40px_100px_-40px_rgba(0,0,0,0.9)]">
        <div className="flex items-center gap-2.5 border-b border-white/6 px-4 py-3">
          <Avatar name="Maya" hue={28} size={34} rounded="rounded-xl" online />
          <div className="leading-tight">
            <div className="text-[13px] font-semibold text-mist-50">Maya</div>
            <div className="text-[10px] font-medium text-mint-300">online now</div>
          </div>
          <span className="chip ml-auto">
            <Icon name="link" size={11} /> link chat
          </span>
        </div>

        <div className="surface-grain space-y-2.5 px-3.5 py-4">
          <Incoming>no phone number, no sim… this feels illegal 😄</Incoming>
          <Outgoing>right? just a link. that's the whole signup.</Outgoing>
          <div className="flex justify-end">
            <div className="select-none px-1 text-[44px] leading-none emoji">🎉</div>
          </div>
          <div className="flex justify-end">
            <div className="flex w-[70%] items-center gap-2 rounded-2xl rounded-br-md bg-[linear-gradient(135deg,#4be6b4,#38bdf8)] px-2.5 py-2">
              <span className="grid h-6 w-6 place-items-center rounded-full bg-ink-950/20 text-ink-950">
                <Icon name="play" size={11} />
              </span>
              <span className="flex flex-1 items-center gap-[2px]">
                {[6, 12, 8, 16, 11, 18, 7, 14, 9, 16, 6, 12, 18, 8, 13, 7, 15, 9, 12, 6].map((h, i) => (
                  <span
                    key={i}
                    className="w-[2.5px] rounded-full bg-ink-950/55"
                    style={{ height: h + 6 }}
                  />
                ))}
              </span>
              <span className="text-[9.5px] font-bold text-ink-950/70">0:12</span>
            </div>
          </div>
          <Incoming>
            <span className="flex items-center gap-2">
              <span className="grid h-7 w-7 place-items-center rounded-lg bg-violet-400/15 text-violet-300">
                <Icon name="file" size={14} />
              </span>
              <span className="leading-tight">
                <span className="block text-[11.5px] font-semibold text-mist-100">itinerary.pdf</span>
                <span className="block text-[9.5px] text-mist-500">248 KB · tap to open</span>
              </span>
            </span>
          </Incoming>
        </div>

        <div className="flex items-center gap-2 border-t border-white/6 bg-ink-900 px-3 py-2.5">
          <span className="grid h-7 w-7 place-items-center rounded-full bg-white/5 text-mist-500">
            <Icon name="smile" size={14} />
          </span>
          <div className="flex-1 rounded-full border border-white/8 bg-ink-850 px-3 py-1.5 text-[11px] text-mist-600">
            Write a message…
          </div>
          <span
            className="grid h-8 w-8 place-items-center rounded-full text-ink-950"
            style={{ background: 'linear-gradient(135deg,#4be6b4,#38bdf8)' }}
          >
            <Icon name="send" size={14} />
          </span>
        </div>
      </div>
    </div>
  );
}

const FEATURES = [
  {
    icon: 'link',
    title: 'No SIM. No number.',
    body: 'Identity is a link plus a name. Optionally add a passphrase so only the right people get in.',
  },
  {
    icon: 'sparkles',
    title: 'Stickers you make',
    body: 'Pick an emoji or a photo, add a caption, and save it as a transparent sticker for later.',
  },
  {
    icon: 'mic',
    title: 'Voice notes',
    body: 'Press once, talk, send. Recorded right in the browser and stored with your chat.',
  },
  {
    icon: 'file',
    title: 'Every kind of file',
    body: 'Photos, videos, documents, PDFs, audio — up to 50 MB each, with inline previews.',
  },
  {
    icon: 'offline',
    title: 'Works offline',
    body: 'History is cached on your device. Text you send without a connection queues up and delivers itself.',
  },
  {
    icon: 'shield',
    title: 'Yours to host',
    body: 'Runs on your own machine or a small server. No ads, no contact uploads, no phone book.',
  },
];

const STEPS = [
  { n: '1', title: 'Create a chat', body: 'Group or one-on-one — both work the same way.' },
  { n: '2', title: 'Send the link', body: 'Email it, paste it, or hand someone a QR of it. Anything works.' },
  { n: '3', title: 'They pick a name', body: 'No install, no number, no waiting for a code. They are in.' },
];

export default function Landing() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [invite, setInvite] = useState('');

  const joinWithLink = (event) => {
    event.preventDefault();
    const value = invite.trim();
    if (!value) return;
    const match = value.match(/join\/([a-z0-9]+)/i);
    navigate(`/join/${match ? match[1] : value}`);
  };

  return (
    <div className="relative min-h-dvh overflow-hidden bg-ink-950">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[680px] opacity-80"
        style={{
          background:
            'radial-gradient(55% 45% at 18% 0%, rgba(63,224,173,.16), transparent 62%), radial-gradient(45% 40% at 88% 8%, rgba(56,189,248,.13), transparent 62%)',
        }}
      />

      <header className="relative z-10 mx-auto flex max-w-6xl items-center gap-3 px-5 py-4">
        <Link to="/" className="flex items-center gap-2.5">
          <Logo size={34} />
          <span className="text-[17px] font-bold tracking-tight text-mist-50">Knot</span>
        </Link>
        <nav className="ml-auto flex items-center gap-1.5">
          {user ? (
            <Link to="/app" className="btn-primary px-4 py-2 text-xs">
              Open chats <Icon name="arrowLeft" size={14} className="rotate-180" />
            </Link>
          ) : (
            <>
              <Link to="/login" className="btn-quiet px-3 py-2 text-xs">
                Sign in
              </Link>
              <Link to="/register" className="btn-primary px-4 py-2 text-xs">
                Create account
              </Link>
            </>
          )}
        </nav>
      </header>

      <main className="relative z-10 mx-auto max-w-6xl px-5">
        <section className="grid items-center gap-14 pb-16 pt-10 lg:grid-cols-[1.05fr_.95fr] lg:gap-10 lg:pb-24 lg:pt-16">
          <div className="animate-fade-up">
            <span className="chip border-mint-400/25 bg-mint-400/8 text-mint-200">
              <span className="h-1.5 w-1.5 rounded-full bg-mint-400" />
              No phone number · No SIM · No app store
            </span>

            <h1 className="mt-5 text-[38px] font-black leading-[1.04] tracking-[-0.03em] text-mist-50 sm:text-5xl lg:text-[58px]">
              Chat with anyone.
              <br />
              <span className="bg-[linear-gradient(100deg,#6ff0c8,#38bdf8)] bg-clip-text text-transparent">
                Just send a link.
              </span>
            </h1>

            <p className="mt-5 max-w-[30rem] text-[15px] leading-relaxed text-mist-400 sm:text-base">
              Knot is a private messenger for people who cannot — or would rather not — use a phone
              number. Make a chat, share its link, and talk with emoji, stickers, voice notes, photos,
              videos and documents.
            </p>

            <div className="mt-7 flex flex-col gap-2.5 sm:flex-row sm:items-center">
              {user ? (
                <Link to="/app" className="btn-primary px-5 py-3">
                  <Icon name="users" size={17} /> Go to your chats
                </Link>
              ) : (
                <Link to="/register" className="btn-primary px-5 py-3">
                  <Icon name="sparkles" size={17} /> Create your account
                </Link>
              )}

              <form
                onSubmit={joinWithLink}
                className="flex items-center gap-1.5 rounded-2xl border border-white/10 bg-ink-850/90 p-1.5 backdrop-blur"
              >
                <Icon name="link" size={16} className="ml-1.5 shrink-0 text-mist-600" />
                <input
                  value={invite}
                  onChange={(event) => setInvite(event.target.value)}
                  placeholder="Paste an invite link"
                  className="min-w-0 flex-1 bg-transparent px-1 text-[13px] text-mist-100 placeholder:text-mist-600 outline-none"
                  aria-label="Invite link"
                />
                <button type="submit" className="btn-ghost shrink-0 px-3 py-2 text-xs">
                  Join
                </button>
              </form>
            </div>

            <ul className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-[11.5px] text-mist-500">
              {['Free & open', 'No ads ever', 'Installable as an app', 'Works offline'].map((item) => (
                <li key={item} className="flex items-center gap-1.5">
                  <Icon name="check" size={13} className="text-mint-400" />
                  {item}
                </li>
              ))}
            </ul>
          </div>

          <div className="animate-fade-up [animation-delay:120ms]">
            <ChatPreview />
          </div>
        </section>

        <section className="grid gap-3 pb-16 sm:grid-cols-2 lg:grid-cols-3 lg:pb-24">
          {FEATURES.map((feature) => (
            <div
              key={feature.title}
              className="group rounded-2xl border border-white/7 bg-white/[0.025] p-5 transition hover:border-mint-400/25 hover:bg-white/[0.04]"
            >
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/5 text-mint-300 transition group-hover:bg-mint-400/12">
                <Icon name={feature.icon} size={19} />
              </span>
              <h3 className="mt-3.5 text-[15px] font-semibold text-mist-100">{feature.title}</h3>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-mist-500">{feature.body}</p>
            </div>
          ))}
        </section>

        <section className="pb-20">
          <div className="rounded-3xl border border-white/8 bg-white/[0.025] p-6 sm:p-9">
            <h2 className="text-xl font-bold tracking-tight text-mist-50 sm:text-2xl">
              Three steps. No phone book involved.
            </h2>
            <div className="mt-6 grid gap-5 sm:grid-cols-3">
              {STEPS.map((step) => (
                <div key={step.n} className="flex gap-3.5">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-mint-400/12 text-sm font-bold text-mint-300">
                    {step.n}
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-mist-100">{step.title}</h3>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-mist-500">{step.body}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-white/6">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-5 py-6 text-[11.5px] text-mist-600 sm:flex-row">
          <span className="flex items-center gap-2">
            <Logo size={20} /> Knot — a chat app that only needs a link.
          </span>
          <span className="flex items-center gap-1.5">
            <Icon name="lock" size={12} /> Your messages stay on your server.
          </span>
        </div>
      </footer>
    </div>
  );
}
