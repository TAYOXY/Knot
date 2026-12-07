import { useEffect, useState } from 'react';
import { useAuth } from '../state/AuthContext';
import Avatar from './Avatar';
import Icon from './Icon';
import Modal from './Modal';

export default function ProfileModal({ open, onClose }) {
  const { user, updateProfile, upgradeAccount, logout } = useAuth();
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [hue, setHue] = useState(user?.avatarHue ?? 200);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);

  useEffect(() => {
    if (!open) return;
    setDisplayName(user?.displayName || '');
    setHue(user?.avatarHue ?? 200);
    setEmail('');
    setPassword('');
    setMessage(null);
  }, [open, user?.id]);

  const saveProfile = async (event) => {
    event.preventDefault();
    setBusy('profile');
    try {
      await updateProfile({ displayName: displayName.trim() || user.displayName, avatarHue: hue });
      setMessage({ tone: 'ok', text: 'Profile saved.' });
    } catch (err) {
      setMessage({ tone: 'bad', text: err.message });
    } finally {
      setBusy('');
    }
  };

  const secure = async (event) => {
    event.preventDefault();
    setBusy('secure');
    try {
      await upgradeAccount({ email: email.trim(), password });
      setPassword('');
      setEmail('');
      setMessage({ tone: 'ok', text: 'Account secured. You can sign in with email now.' });
    } catch (err) {
      setMessage({ tone: 'bad', text: err.message });
    } finally {
      setBusy('');
    }
  };

  if (!user) return null;

  return (
    <Modal open={open} onClose={onClose} title="Your profile" size="md">
      <div className="space-y-5">
        <div className="flex items-center gap-3.5">
          <Avatar name={displayName || user.displayName} hue={hue} size={56} rounded="rounded-2xl" />
          <div className="min-w-0">
            <div className="truncate text-base font-semibold text-mist-50">{user.displayName}</div>
            <div className="text-xs text-mist-500">
              {user.isGuest ? 'Guest account · link only' : user.email}
            </div>
          </div>
        </div>

        <form onSubmit={saveProfile} className="space-y-3">
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-mist-500" htmlFor="profile-name">
              Display name
            </label>
            <input
              id="profile-name"
              className="field"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              maxLength={40}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-mist-500" htmlFor="profile-hue">
              Avatar colour
            </label>
            <input
              id="profile-hue"
              type="range"
              min={0}
              max={359}
              value={hue}
              onChange={(event) => setHue(Number(event.target.value))}
              className="w-full accent-mint-400"
            />
          </div>
          <button type="submit" className="btn-ghost w-full" disabled={busy === 'profile'}>
            Save profile
          </button>
        </form>

        {user.isGuest ? (
          <>
            <div className="divider" />
            <form onSubmit={secure} className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-mist-100">Secure this account</h3>
                <p className="mt-1 text-[11.5px] leading-relaxed text-mist-500">
                  Guests are tied to this browser. Add an email and password so you can sign in from any
                  device — still no phone number.
                </p>
              </div>
              <input
                type="email"
                className="field"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="email"
              />
              <input
                type="password"
                className="field"
                placeholder="Password (8+ characters)"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
              />
              <button type="submit" className="btn-primary w-full" disabled={busy === 'secure'}>
                <Icon name="shield" size={16} /> Add email &amp; password
              </button>
            </form>
          </>
        ) : null}

        {message ? (
          <div
            className={
              message.tone === 'bad'
                ? 'rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200'
                : 'rounded-xl border border-mint-400/25 bg-mint-400/10 px-3 py-2 text-xs text-mint-200'
            }
          >
            {message.text}
          </div>
        ) : null}

        <div className="divider" />

        <div className="flex items-center justify-between gap-3">
          <p className="text-[11.5px] text-mist-600">
            Knot works offline. Messages you send without a connection are queued.
          </p>
          <button
            type="button"
            className="btn-ghost shrink-0 text-rose-300 hover:bg-rose-500/10"
            onClick={logout}
          >
            <Icon name="logout" size={16} /> Sign out
          </button>
        </div>
      </div>
    </Modal>
  );
}
