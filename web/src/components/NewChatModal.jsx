import { useState } from 'react';
import { useChat } from '../state/ChatContext';
import { cx } from '../lib/utils';
import Icon from './Icon';
import Modal from './Modal';

export default function NewChatModal({ open, onClose, onCreated }) {
  const { createRoom, notify } = useChat();
  const [kind, setKind] = useState('group');
  const [name, setName] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const room = await createRoom({
        name: name.trim() || (kind === 'direct' ? 'Direct chat' : 'New group'),
        kind,
        passphrase: passphrase.trim(),
      });
      setName('');
      setPassphrase('');
      setKind('group');
      onClose?.();
      onCreated?.(room);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Start a chat"
      subtitle="You will get a link to share. That is the whole signup."
      size="md"
    >
      <form onSubmit={submit} className="space-y-5">
        <div className="grid grid-cols-2 gap-2">
          {[
            { id: 'group', label: 'Group', hint: 'Many people, one link', icon: 'users' },
            { id: 'direct', label: 'One-on-one', hint: 'Just you and one other', icon: 'user' },
          ].map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setKind(option.id)}
              className={cx(
                'flex flex-col items-start gap-2 rounded-2xl border p-3.5 text-left transition',
                kind === option.id
                  ? 'border-mint-400/50 bg-mint-400/8'
                  : 'border-white/10 bg-white/3 hover:bg-white/5',
              )}
            >
              <span
                className={cx(
                  'grid h-8 w-8 place-items-center rounded-lg',
                  kind === option.id ? 'bg-mint-400/15 text-mint-300' : 'bg-white/6 text-mist-400',
                )}
              >
                <Icon name={option.icon} size={17} />
              </span>
              <span>
                <span className="block text-sm font-semibold text-mist-100">{option.label}</span>
                <span className="block text-[11px] text-mist-500">{option.hint}</span>
              </span>
            </button>
          ))}
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-mist-500" htmlFor="new-chat-name">
            {kind === 'direct' ? 'Chat name (only you see it)' : 'Group name'}
          </label>
          <input
            id="new-chat-name"
            className="field"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={kind === 'direct' ? 'e.g. Sam from work' : 'e.g. Cousins'}
            maxLength={40}
            autoFocus
          />
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-mist-500" htmlFor="new-chat-pass">
            Passphrase <span className="normal-case text-mist-600">(optional)</span>
          </label>
          <input
            id="new-chat-pass"
            className="field"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
            placeholder="Add one for extra privacy"
            maxLength={120}
          />
          <p className="mt-1.5 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-mist-500">
            <Icon name="lock" size={13} className="mt-0.5 shrink-0" />
            With a passphrase, the link alone is not enough — people also need the phrase you tell them
            separately.
          </p>
        </div>

        <button type="submit" className="btn-primary w-full" disabled={busy}>
          <Icon name="plus" size={16} />
          {busy ? 'Creating…' : 'Create chat'}
        </button>
      </form>
    </Modal>
  );
}
