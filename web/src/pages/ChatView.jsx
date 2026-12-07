import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../state/AuthContext';
import { useChat } from '../state/ChatContext';
import { cx, dayLabel, formatLastSeen, startOfDay } from '../lib/utils';
import Avatar from '../components/Avatar';
import Composer from '../components/Composer';
import Icon from '../components/Icon';
import InviteModal from '../components/InviteModal';
import Lightbox from '../components/Lightbox';
import MessageBubble from '../components/MessageBubble';
import RoomInfoModal from '../components/RoomInfoModal';

export default function ChatView() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const {
    rooms,
    roomsReady,
    messages,
    roomMeta,
    typing,
    loadMessages,
    loadOlder,
    setActiveRoom,
    markRead,
    sendMessage,
    uploadFile,
    sendTyping,
    toggleReaction,
    editMessage,
    deleteMessage,
    retryMessage,
    refreshRooms,
    notify,
    isOnlineIn,
    getRoomKey,
  } = useChat();

  const room = rooms.find((r) => r.id === roomId);
  const list = messages[roomId] || [];
  const meta = roomMeta[roomId] || {};

  const [replyTo, setReplyTo] = useState(null);
  const [editing, setEditing] = useState(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  const [showJump, setShowJump] = useState(false);
  const [, setClockTick] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setClockTick((tick) => tick + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  const scrollRef = useRef(null);
  const atBottomRef = useRef(true);
  const prependRef = useRef(null);

  const typingUsers = useMemo(
    () =>
      Object.entries(typing[roomId] || {})
        .filter(([id]) => id !== user?.id)
        .map(([, value]) => value),
    [typing, roomId, user?.id],
  );

  const others = useMemo(
    () => (room?.members || []).filter((member) => member.id !== user?.id),
    [room?.members, user?.id],
  );

  useEffect(() => {
    if (!roomId) return undefined;
    setActiveRoom(roomId);
    loadMessages(roomId);
    setReplyTo(null);
    setEditing(null);
    return () => setActiveRoom(null);
  }, [roomId, setActiveRoom, loadMessages]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && roomId) markRead(roomId);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [roomId, markRead]);

  const scrollToBottom = (smooth = false) => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTo({ top: element.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    atBottomRef.current = true;
    setShowJump(false);
  };

  useEffect(() => {
    scrollToBottom(false);
    setReplyTo(null);
    setEditing(null);
  }, [roomId]);

  useEffect(() => {
    if (atBottomRef.current) scrollToBottom(true);
  }, [list.length, typingUsers.length]);

  useEffect(() => {
    const element = scrollRef.current;
    if (prependRef.current == null || !element) return;
    element.scrollTop = element.scrollHeight - prependRef.current;
    prependRef.current = null;
  }, [list.length]);

  const onScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    const bottom = distance < 130;
    atBottomRef.current = bottom;
    setShowJump(distance > 420);

    if (element.scrollTop < 60 && meta.hasMore && !meta.loadingOlder) {
      prependRef.current = element.scrollHeight - element.scrollTop;
      loadOlder(roomId);
    }
  };

  const handleSend = async (payload) => {
    await sendMessage({ roomId, ...payload });
  };

  const onOpenImage = (url, name) => setLightbox({ url, name });

  if (!room) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-4 px-8 text-center">
        {!roomsReady ? (
          <span className="h-8 w-8 animate-spin rounded-full border-2 border-mint-400 border-t-transparent" />
        ) : (
          <>
            <span className="grid h-14 w-14 place-items-center rounded-2xl bg-white/5 text-mist-400">
              <Icon name="users" size={24} />
            </span>
            <div>
              <p className="text-base font-semibold text-mist-100">This chat is not here</p>
              <p className="mt-1 text-sm text-mist-500">
                It may have been deleted, or you left it.
              </p>
            </div>
            <button type="button" className="btn-primary" onClick={() => navigate('/app')}>
              Back to chats
            </button>
          </>
        )}
      </div>
    );
  }

  const direct = room.kind === 'direct';
  const other = direct ? others[0] : null;
  const otherOnline = other ? isOnlineIn(room.id, other.id) : false;
  const onlineCount = room.members.filter((member) => isOnlineIn(room.id, member.id)).length;
  const canModerate = room.role === 'owner';

  const subtitle = typingUsers.length
    ? `${typingUsers[0].name} is typing…`
    : direct
      ? otherOnline
        ? 'Online now'
        : other?.lastSeenAt
          ? formatLastSeen(other.lastSeenAt)
          : 'Offline'
      : `${room.members.length} ${room.members.length === 1 ? 'member' : 'members'} · ${onlineCount} online`;

  let lastDay = null;

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-ink-900">
      <header className="z-20 flex items-center gap-2.5 border-b border-white/6 bg-ink-900/90 px-2 py-2 backdrop-blur-xl sm:px-4 sm:py-2.5">
        <button
          type="button"
          className="icon-btn md:hidden"
          onClick={() => navigate('/app')}
          aria-label="Back to chats"
        >
          <Icon name="chevronLeft" size={20} />
        </button>

        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          onClick={() => setInfoOpen(true)}
        >
          <Avatar
            name={room.name}
            hue={other?.avatarHue ?? ((room.id.charCodeAt(0) * 9) % 360)}
            size={40}
            rounded="rounded-xl"
            online={direct ? otherOnline : false}
          />
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold text-mist-50">{room.name}</div>
            <div
              className={cx(
                'truncate text-[11.5px]',
                typingUsers.length ? 'text-mint-300' : direct && otherOnline ? 'text-mint-300' : 'text-mist-500',
              )}
            >
              {subtitle}
            </div>
          </div>
        </button>

        <button
          type="button"
          className="btn-ghost hidden items-center gap-1.5 px-3 py-2 text-xs sm:inline-flex"
          onClick={() => setInviteOpen(true)}
        >
          <Icon name="link" size={15} /> Invite
        </button>
        <button
          type="button"
          className="icon-btn sm:hidden"
          onClick={() => setInviteOpen(true)}
          aria-label="Invite people"
        >
          <Icon name="link" size={19} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setInfoOpen(true)}
          aria-label="Chat details"
        >
          <Icon name="info" size={19} />
        </button>
      </header>

      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="surface-grain absolute inset-0 overflow-y-auto"
        >
          <div className="mx-auto flex w-full max-w-4xl flex-col pb-5 pt-3">
            {meta.hasMore ? (
              <div className="flex justify-center pb-2 pt-1">
                <button
                  type="button"
                  className="chip hover:bg-white/10"
                  onClick={() => {
                    const element = scrollRef.current;
                    prependRef.current = element ? element.scrollHeight - element.scrollTop : null;
                    loadOlder(roomId);
                  }}
                  disabled={meta.loadingOlder}
                >
                  {meta.loadingOlder ? 'Loading…' : 'Load earlier messages'}
                </button>
              </div>
            ) : null}

            {room.members.length === 1 ? (
              <div className="mx-4 mb-3 mt-2 rounded-2xl border border-mint-400/25 bg-mint-400/8 p-4">
                <div className="flex items-start gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-mint-400/15 text-mint-300">
                    <Icon name="link" size={18} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-mint-100">
                      {direct ? 'Send this link to your person' : 'Nobody else is here yet'}
                    </p>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-mint-200/70">
                      They open the link, pick a name, and land right here. No phone number, no app
                      store.
                    </p>
                    <button
                      type="button"
                      className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-mint-400 px-3 py-1.5 text-xs font-bold text-ink-950"
                      onClick={() => setInviteOpen(true)}
                    >
                      <Icon name="share" size={13} /> Get the invite link
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {list.length === 0 && !meta.loading ? (
              <div className="flex flex-col items-center gap-3 px-8 py-14 text-center">
                <Avatar name={room.name} hue={other?.avatarHue ?? 180} size={64} rounded="rounded-3xl" />
                <div>
                  <p className="text-base font-semibold text-mist-100">{room.name}</p>
                  <p className="mt-1 max-w-xs text-sm leading-relaxed text-mist-500">
                    This is the very beginning. Say hi with a message, a sticker, or a voice note.
                  </p>
                </div>
              </div>
            ) : null}

            {list.map((message, index) => {
              const previous = list[index - 1];
              const day = startOfDay(message.createdAt);
              const newDay = lastDay !== day;
              lastDay = day;

              const gap = previous ? message.createdAt - previous.createdAt : Infinity;
              const differentSender = !previous || previous.sender?.id !== message.sender?.id;
              const showAvatar =
                newDay || differentSender || gap > 5 * 60 * 1000 || previous?.type === 'system';
              const showName =
                !direct && showAvatar && message.sender?.id !== user?.id && message.type !== 'system';

              const mine = message.sender?.id === user?.id;
              const readByAll =
                mine &&
                others.length > 0 &&
                others.every((member) => (member.lastReadAt || 0) >= message.createdAt);

              return (
                <Fragment key={message.id}>
                  {newDay ? (
                    <div className="sticky top-1 z-10 my-3 flex justify-center px-4">
                      <span className="rounded-full border border-white/6 bg-ink-800/80 px-3 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-mist-500 backdrop-blur">
                        {dayLabel(message.createdAt)}
                      </span>
                    </div>
                  ) : null}
                  <MessageBubble
                    message={message}
                    mine={mine}
                    me={user}
                    roomKey={getRoomKey(room.id)}
                    showAvatar={showAvatar}
                    showName={showName}
                    readByAll={readByAll}
                    canDelete={canModerate}
                    onReply={setReplyTo}
                    onReact={toggleReaction}
                    onDelete={deleteMessage}
                    onEdit={setEditing}
                    onRetry={retryMessage}
                    onOpenImage={onOpenImage}
                  />
                </Fragment>
              );
            })}

            {typingUsers.length ? (
              <div className="mt-2 flex items-center gap-2 px-3 sm:px-5">
                <div className="flex h-8 items-center gap-1 rounded-2xl rounded-bl-md border border-white/5 bg-ink-750 px-3">
                  <span className="typing-dot h-1.5 w-1.5 rounded-full bg-mist-400" />
                  <span className="typing-dot h-1.5 w-1.5 rounded-full bg-mist-400" />
                  <span className="typing-dot h-1.5 w-1.5 rounded-full bg-mist-400" />
                </div>
              </div>
            ) : null}

            <div className="h-1" />
          </div>
        </div>

        {showJump ? (
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="absolute bottom-4 right-4 z-20 flex items-center gap-1.5 rounded-full border border-white/10 bg-ink-800/95 px-3 py-2 text-[11.5px] font-semibold text-mist-200 shadow-xl backdrop-blur transition hover:bg-ink-700"
          >
            <Icon name="arrowDown" size={14} /> Latest
          </button>
        ) : null}
      </div>

      <Composer
        roomId={room.id}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        editing={editing}
        onCancelEdit={() => setEditing(null)}
        onSaveEdit={(body) => editMessage(editing, body)}
        onSend={handleSend}
        onUpload={(file) => uploadFile(file, room.id)}
        sendTyping={sendTyping}
        notify={notify}
      />

      <InviteModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        room={room}
        isOwner={room.role === 'owner'}
        notify={notify}
        onChange={refreshRooms}
      />
      <RoomInfoModal
        open={infoOpen}
        onClose={() => setInfoOpen(false)}
        room={room}
        onLeave={() => navigate('/app')}
      />
      <Lightbox
        open={!!lightbox}
        src={lightbox?.url}
        name={lightbox?.name}
        onClose={() => setLightbox(null)}
      />
    </div>
  );
}
