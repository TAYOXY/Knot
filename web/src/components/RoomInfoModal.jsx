import { useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../state/AuthContext';
import { useChat } from '../state/ChatContext';
import { cx, formatLastSeen } from '../lib/utils';
import Avatar from './Avatar';
import Icon from './Icon';
import InviteModal from './InviteModal';
import Modal from './Modal';

export default function RoomInfoModal({ open, onClose, room, onLeave }) {
  const { user } = useAuth();
  const { refreshRooms, notify, isOnlineIn } = useChat();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [name, setName] = useState(room?.name || '');
  const [busy, setBusy] = useState(false);

  if (!room) return null;
  const isOwner = room.role === 'owner';
  const isDirect = room.kind === 'direct';

  const rename = async () => {
    if (!name.trim() || name.trim() === room.name) return;
    setBusy(true);
    try {
      await api.patch(`/rooms/${room.id}`, { name: name.trim() });
      await refreshRooms();
      notify('Chat renamed.');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm('Delete this chat for everyone? This cannot be undone.')) return;
    try {
      await api.del(`/rooms/${room.id}`);
      await refreshRooms();
      onClose?.();
      onLeave?.();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const leave = async () => {
    if (!window.confirm('Leave this chat?')) return;
    try {
      await api.post(`/rooms/${room.id}/leave`, {});
      await refreshRooms();
      onClose?.();
      onLeave?.();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  return (
    <>
      <Modal open={open} onClose={onClose} title="Chat details" size="md">
        <div className="space-y-5">
          <div className="flex items-center gap-3.5">
            <Avatar name={room.name} hue={room.id.charCodeAt(0) * 7} size={56} rounded="rounded-2xl" />
            <div className="min-w-0">
              <div className="truncate text-lg font-semibold text-mist-50">{room.name}</div>
              <div className="text-xs text-mist-500">
                {isDirect ? 'Direct chat' : 'Group chat'} · {room.members.length}{' '}
                {room.members.length === 1 ? 'member' : 'members'}
              </div>
            </div>
          </div>

          {isOwner && !isDirect ? (
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-mist-500" htmlFor="room-name">
                Chat name
              </label>
              <div className="flex gap-2">
                <input
                  id="room-name"
                  className="field"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={40}
                />
                <button type="button" className="btn-ghost shrink-0" onClick={rename} disabled={busy}>
                  Save
                </button>
              </div>
            </div>
          ) : null}

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-mist-500">People</span>
              <button type="button" className="text-xs font-semibold text-mint-300 hover:underline" onClick={() => setInviteOpen(true)}>
                Invite
              </button>
            </div>
            <ul className="space-y-1">
              {room.members.map((member) => (
                <li key={member.id} className="flex items-center gap-3 rounded-xl px-1 py-1.5">
                  <Avatar name={member.displayName} hue={member.avatarHue} size={34} rounded="rounded-xl" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-mist-100">
                        {member.displayName}
                        {member.id === user?.id ? ' (you)' : ''}
                      </span>
                      {member.role === 'owner' ? (
                        <span className="rounded-full bg-mint-400/12 px-1.5 py-0.5 text-[10px] font-semibold text-mint-300">
                          owner
                        </span>
                      ) : null}
                    </div>
                    <div className="text-[11px] text-mist-600">
                      {isOnlineIn(room.id, member.id)
                        ? 'Online now'
                        : member.lastSeenAt
                          ? formatLastSeen(member.lastSeenAt)
                          : member.isGuest
                            ? 'Guest'
                            : 'Member'}
                    </div>
                  </div>
                  {member.id === user?.id ? (
                    <span className="h-2 w-2 rounded-full bg-mint-400" />
                  ) : isOnlineIn(room.id, member.id) ? (
                    <span className="h-2 w-2 rounded-full bg-mint-400" />
                  ) : null}
                </li>
              ))}
            </ul>
          </div>

          <div className="divider" />

          <div className={cx('flex flex-col gap-2 sm:flex-row', isOwner ? 'sm:justify-between' : 'sm:justify-end')}>
            <button type="button" className="btn-ghost text-rose-300 hover:bg-rose-500/10" onClick={leave}>
              Leave chat
            </button>
            {isOwner ? (
              <button type="button" className="btn-ghost text-rose-300 hover:bg-rose-500/10" onClick={remove}>
                <Icon name="trash" size={15} /> Delete for everyone
              </button>
            ) : null}
          </div>
        </div>
      </Modal>

      <InviteModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        room={room}
        isOwner={isOwner}
        notify={notify}
        onChange={refreshRooms}
      />
    </>
  );
}
