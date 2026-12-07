import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../state/AuthContext';
import { useChat } from '../state/ChatContext';
import { cx, formatDate, formatTime, previewText } from '../lib/utils';
import Avatar from './Avatar';
import Icon from './Icon';
import Logo from './Logo';
import ProfileModal from './ProfileModal';

function timeLabel(ts) {
  if (!ts) return '';
  const now = new Date();
  const then = new Date(ts);
  const sameDay = now.toDateString() === then.toDateString();
  if (sameDay) return formatTime(ts);
  const diff = (now.setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 86400000;
  if (diff < 7) return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(then);
  return formatDate(ts);
}

function RoomRow({ room, active, user, onClick, isOnlineIn }) {
  const last = room.lastMessage;
  const mine = last?.sender?.id === user?.id;
  const other = room.kind === 'direct' ? room.members.find((m) => m.id !== user?.id) : null;
  const online = other ? isOnlineIn(room.id, other.id) : false;

  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'group relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left transition',
        active ? 'bg-white/8' : 'hover:bg-white/4',
      )}
    >
      <Avatar
        name={room.name}
        hue={other?.avatarHue ?? ((room.id.charCodeAt(0) * 9) % 360)}
        size={46}
        rounded="rounded-2xl"
        online={online}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className={cx('truncate text-[14px] font-semibold', active ? 'text-mist-50' : 'text-mist-100')}>
            {room.name}
          </span>
          <span className="shrink-0 text-[10.5px] text-mist-600">
            {timeLabel(last?.createdAt || room.createdAt)}
          </span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1 text-[12.5px] text-mist-500">
            {last?.deleted ? (
              <span className="italic">Message deleted</span>
            ) : (
              <>
                {mine && !last?.deleted ? (
                  <Icon name="check" size={12} className="shrink-0 text-mist-500" />
                ) : null}
                <span className="truncate">
                  {mine ? 'You: ' : ''}
                  {previewText(last)}
                </span>
              </>
            )}
          </span>
          {room.unread > 0 ? (
            <span className="grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full bg-mint-400 px-1 text-[10.5px] font-bold text-ink-950">
              {room.unread > 99 ? '99+' : room.unread}
            </span>
          ) : null}
        </div>
      </div>
    </button>
  );
}

export default function Sidebar({ activeRoomId, onNewChat }) {
  const { user } = useAuth();
  const { rooms, roomsReady, status, isOnlineIn } = useChat();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [profileOpen, setProfileOpen] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rooms;
    return rooms.filter(
      (room) =>
        room.name.toLowerCase().includes(q) ||
        room.members.some((m) => m.displayName.toLowerCase().includes(q)),
    );
  }, [rooms, query]);

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex items-center gap-2 px-3 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-4">
        <Logo size={34} />
        <div className="mr-auto leading-tight">
          <div className="text-[16px] font-bold tracking-tight text-mist-50">Knot</div>
          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-mist-600">
            link chat
          </div>
        </div>
        <button
          type="button"
          className="icon-btn bg-white/5 hover:bg-white/10"
          onClick={onNewChat}
          aria-label="Start a new chat"
          title="Start a new chat"
        >
          <Icon name="plus" size={19} />
        </button>
      </div>

      <div className="px-3 pb-2 sm:px-4">
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mist-600">
            <Icon name="search" size={16} />
          </span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search chats"
            className="w-full rounded-xl border border-white/8 bg-ink-850 py-2 pl-9 pr-3 text-[13px] text-mist-100 placeholder:text-mist-600 outline-none transition focus:border-mint-400/40 focus:ring-4 focus:ring-mint-400/8"
            aria-label="Search chats"
          />
        </div>
      </div>

      {status !== 'online' ? (
        <div className="mx-3 mb-2 flex items-center gap-2 rounded-xl border border-amber-300/20 bg-amber-400/8 px-2.5 py-1.5 text-[11px] font-medium text-amber-200 sm:mx-4">
          <Icon name="offline" size={14} />
          {status === 'connecting' ? 'Reconnecting…' : 'Offline — text is queued'}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 sm:px-3">
        {!roomsReady ? (
          <div className="space-y-2 px-1 pt-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center gap-3 rounded-2xl px-2 py-2.5">
                <div className="h-[46px] w-[46px] animate-pulse rounded-2xl bg-white/5" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-1/3 animate-pulse rounded bg-white/5" />
                  <div className="h-2.5 w-2/3 animate-pulse rounded bg-white/4" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-white/5 text-mist-400">
              <Icon name={query ? 'search' : 'users'} size={22} />
            </span>
            <div>
              <p className="text-sm font-semibold text-mist-200">
                {query ? 'Nothing matches that' : 'No chats yet'}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-mist-500">
                {query
                  ? 'Try a different name.'
                  : 'Start a chat and share the link with someone — no phone number needed.'}
              </p>
            </div>
            {!query ? (
              <button type="button" className="btn-primary mt-1" onClick={onNewChat}>
                <Icon name="plus" size={15} /> Start a chat
              </button>
            ) : null}
          </div>
        ) : (
          <div className="space-y-0.5">
            {filtered.map((room) => (
              <RoomRow
                key={room.id}
                room={room}
                active={room.id === activeRoomId}
                user={user}
                isOnlineIn={isOnlineIn}
                onClick={() => navigate(`/app/${room.id}`)}
              />
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-white/6 px-2 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-3">
        <button
          type="button"
          onClick={() => setProfileOpen(true)}
          className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left transition hover:bg-white/5"
        >
          <Avatar name={user?.displayName} hue={user?.avatarHue} size={38} rounded="rounded-xl" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[13px] font-semibold text-mist-100">{user?.displayName}</span>
              {user?.isGuest ? (
                <span className="rounded-full bg-white/8 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-mist-400">
                  guest
                </span>
              ) : null}
            </div>
            <div className="truncate text-[11px] text-mist-600">
              {user?.isGuest ? 'Secure this account in profile' : user?.email}
            </div>
          </div>
          <span className="text-mist-600">
            <Icon name="settings" size={17} />
          </span>
        </button>
      </div>

      <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
    </div>
  );
}
