import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { getRoomKey } from '../lib/keys';
import { cx } from '../lib/utils';
import Icon from './Icon';
import Modal from './Modal';

export default function InviteModal({ open, onClose, room, isOwner, notify, onChange }) {
  const [copied, setCopied] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState(null);

  useEffect(() => {
    if (open) {
      setCopied(false);
      setPassphrase('');
      setEmail('');
      setNote(null);
      setBusy('');
    }
  }, [open, room?.id]);

  if (!room) return null;
  const roomKey = getRoomKey(room.id);
  const link = `${window.location.origin}/join/${room.inviteCode}${roomKey ? `#k=${roomKey}` : ''}`;
  const shareText = `Join me on Knot — "${room.name}". No phone number needed, just this link: ${link}`;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      const area = document.createElement('textarea');
      area.value = link;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Knot', text: shareText });
        return;
      } catch {
        /* user cancelled */
      }
    }
    copyLink();
  };

  const rotate = async () => {
    if (!window.confirm('Create a new link? The old link stops working immediately.')) return;
    setBusy('rotate');
    try {
      await api.post(`/rooms/${room.id}/invite/rotate`, {});
      await onChange?.();
      setNote({ tone: 'ok', text: 'New link created. Share it with the people you want.' });
    } catch (err) {
      notify?.(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const savePassphrase = async (event) => {
    event.preventDefault();
    setBusy('pass');
    try {
      await api.post(`/rooms/${room.id}/passphrase`, { passphrase });
      await onChange?.();
      setNote({
        tone: 'ok',
        text: passphrase
          ? 'Passphrase saved. Anyone opening the link now needs it.'
          : 'Passphrase removed. The link alone is enough to join.',
      });
      setPassphrase('');
    } catch (err) {
      notify?.(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const addByEmail = async (event) => {
    event.preventDefault();
    if (!email.trim()) return;
    setBusy('email');
    try {
      await api.post(`/rooms/${room.id}/members`, { email: email.trim() });
      await onChange?.();
      setNote({ tone: 'ok', text: `${email.trim()} was added to this chat.` });
      setEmail('');
    } catch (err) {
      setNote({ tone: 'bad', text: err.message });
    } finally {
      setBusy('');
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Invite people"
      subtitle="Anyone with this link can join — no phone number, no SIM."
      size="md"
    >
      <div className="space-y-5">
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-mist-500">
            Your invite link
          </label>
          <div className="flex items-stretch gap-2">
            <div className="min-w-0 flex-1 truncate rounded-xl border border-white/10 bg-ink-900 px-3 py-2.5 font-mono text-[12.5px] text-mint-200">
              {link}
            </div>
            <button type="button" className="btn-ghost shrink-0 px-3" onClick={copyLink}>
              <Icon name={copied ? 'check' : 'copy'} size={16} />
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn-ghost px-3 py-2 text-xs" onClick={share}>
              <Icon name="share" size={14} /> Share…
            </button>
            <a
              className="btn-ghost px-3 py-2 text-xs"
              href={`mailto:?subject=${encodeURIComponent('Join me on Knot')}&body=${encodeURIComponent(shareText)}`}
            >
              <Icon name="mail" size={14} /> Send by email
            </a>
            <button type="button" className="btn-ghost px-3 py-2 text-xs" onClick={rotate} disabled={!isOwner || busy === 'rotate'}>
              <Icon name="refresh" size={14} /> New link
            </button>
          </div>
          <p className="mt-2 flex items-center gap-1.5 text-[11.5px] text-mist-500">
            <Icon name="shield" size={13} />
            {roomKey
              ? 'The link carries the chat’s encryption key. Share it only with people you trust.'
              : 'This device does not have the chat key yet, so the link cannot carry it.'}
          </p>
        </div>

        <div className="divider" />

        <form onSubmit={addByEmail} className="space-y-2">
          <label className="block text-xs font-semibold uppercase tracking-wide text-mist-500" htmlFor="invite-email">
            Add someone by email
          </label>
          <div className="flex gap-2">
            <input
              id="invite-email"
              type="email"
              className="field"
              placeholder="friend@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={!isOwner}
            />
            <button type="submit" className="btn-primary shrink-0" disabled={!isOwner || busy === 'email'}>
              Add
            </button>
          </div>
          <p className="text-[11.5px] text-mist-500">
            Works instantly if they already have a Knot account. Otherwise send them the link.
          </p>
        </form>

        <form onSubmit={savePassphrase} className="space-y-2">
          <label className="block text-xs font-semibold uppercase tracking-wide text-mist-500" htmlFor="invite-pass">
            Passphrase {room.hasPassphrase ? '(change or remove)' : '(optional)'}
          </label>
          <div className="flex gap-2">
            <input
              id="invite-pass"
              type="text"
              className="field"
              placeholder={room.hasPassphrase ? 'Enter a new passphrase, or leave empty to remove' : 'e.g. blue-lantern-42'}
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
              disabled={!isOwner}
            />
            <button type="submit" className="btn-ghost shrink-0" disabled={!isOwner || busy === 'pass'}>
              Save
            </button>
          </div>
          <p className="text-[11.5px] text-mist-500">
            A passphrase keeps the link private if it ever gets forwarded. Share it separately.
          </p>
        </form>

        {note ? (
          <div
            className={cx(
              'rounded-xl border px-3 py-2 text-xs',
              note.tone === 'bad'
                ? 'border-rose-400/30 bg-rose-500/10 text-rose-200'
                : 'border-mint-400/25 bg-mint-400/10 text-mint-200',
            )}
          >
            {note.text}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
