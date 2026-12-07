import { useOutletContext } from 'react-router-dom';
import { useAuth } from '../state/AuthContext';
import { useChat } from '../state/ChatContext';
import Icon from '../components/Icon';
import Logo from '../components/Logo';

export default function EmptyChat() {
  const { openNewChat } = useOutletContext() || {};
  const { user } = useAuth();
  const { rooms, unreadTotal } = useChat();

  return (
    <div className="surface-grain relative flex h-full w-full flex-col items-center justify-center overflow-hidden px-6 text-center">
      <div className="relative flex max-w-md flex-col items-center">
        <Logo size={64} />

        <h1 className="mt-6 text-2xl font-bold tracking-tight text-mist-50 sm:text-3xl">
          Hey {user?.displayName?.split(' ')[0] || 'there'}.
        </h1>
        <p className="mt-2 text-[15px] leading-relaxed text-mist-400">
          Pick a chat on the left, or start a new one and send the link to someone. That link is their
          way in — no phone number, no SIM, no app store.
        </p>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5">
          <button type="button" className="btn-primary" onClick={openNewChat}>
            <Icon name="plus" size={17} /> Start a chat
          </button>
          <span className="chip px-3 py-2 text-xs">
            <Icon name="link" size={15} />
            {rooms.length} {rooms.length === 1 ? 'chat' : 'chats'}
            {unreadTotal ? ` · ${unreadTotal} unread` : ''}
          </span>
        </div>

        <div className="mt-10 grid w-full grid-cols-3 gap-2.5">
          {[
            { icon: 'sticker', label: 'Stickers' },
            { icon: 'mic', label: 'Voice notes' },
            { icon: 'file', label: 'Files & video' },
          ].map((item) => (
            <div
              key={item.label}
              className="flex flex-col items-center gap-2 rounded-2xl border border-white/6 bg-white/3 px-2 py-4"
            >
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/6 text-mint-300">
                <Icon name={item.icon} size={18} />
              </span>
              <span className="text-[11px] font-medium text-mist-400">{item.label}</span>
            </div>
          ))}
        </div>

        <p className="mt-8 flex items-center gap-1.5 text-[11px] text-mist-600">
          <Icon name="shield" size={12} />
          Private by default · works offline · your data stays on your server
        </p>
      </div>
    </div>
  );
}
