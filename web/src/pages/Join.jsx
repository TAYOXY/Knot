import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import Avatar from '../components/Avatar';
import Icon from '../components/Icon';
import Logo from '../components/Logo';
import { api } from '../lib/api';
import { readInviteKeyFromHash, stashInviteKey } from '../lib/crypto';
import { acceptStashedInviteKey } from '../lib/keys';
import { useAuth } from '../state/AuthContext';

export default function Join() {
  const { code } = useParams();
  const { user, ready, joinAsGuest } = useAuth();
  const navigate = useNavigate();

  const [state, setState] = useState('loading');
  const [invite, setInvite] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [displayName, setDisplayName] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

  useEffect(() => {
    let alive = true;
    api
      .get(`/invite/${code}`)
      .then((data) => {
        if (!alive) return;
        setInvite(data.invite);
        setState('ready');
      })
      .catch((err) => {
        if (!alive) return;
        setLoadError(err.message);
        setState('error');
      });
    return () => {
      alive = false;
    };
  }, [code]);

  // The room key arrives in the URL fragment, which never reaches the server.
  // Keep it for the join round trip, then scrub it from the address bar.
  useEffect(() => {
    const key = readInviteKeyFromHash(window.location.hash);
    if (key) stashInviteKey(code, key);
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, [code]);

  const submit = async (event) => {
    event.preventDefault();
    setFormError(null);
    setBusy(true);
    try {
      const session = await joinAsGuest({
        code,
        displayName: displayName.trim(),
        passphrase,
      });
      if (session?.room?.id) {
        await acceptStashedInviteKey(code, session.room.id);
        navigate(`/app/${session.room.id}`, { replace: true });
      } else {
        navigate('/app', { replace: true });
      }
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-ink-950 px-4 py-10">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(50% 40% at 50% 0%, rgba(63,224,173,.14), transparent 65%), radial-gradient(40% 35% at 85% 90%, rgba(56,189,248,.1), transparent 60%)',
        }}
      />

      <div className="relative w-full max-w-[430px]">
        <Link to="/" className="mb-6 flex items-center justify-center gap-2.5">
          <Logo size={32} />
          <span className="text-[17px] font-bold tracking-tight text-mist-50">Knot</span>
        </Link>

        <div className="animate-fade-up rounded-3xl border border-white/8 bg-ink-850/85 p-6 shadow-2xl shadow-black/50 backdrop-blur-xl sm:p-7">
          {state === 'loading' ? (
            <div className="flex flex-col items-center gap-4 py-10">
              <span className="h-8 w-8 animate-spin rounded-full border-2 border-mint-400 border-t-transparent" />
              <p className="text-sm text-mist-500">Opening the invite…</p>
            </div>
          ) : state === 'error' ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-500/10 text-rose-300">
                <Icon name="link" size={22} />
              </span>
              <h1 className="text-lg font-bold text-mist-50">Link not valid</h1>
              <p className="max-w-xs text-sm leading-relaxed text-mist-400">{loadError}</p>
              <Link to="/" className="btn-ghost mt-2">
                Back home
              </Link>
            </div>
          ) : invite.full && !user ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-white/5 text-mist-300">
                <Icon name="users" size={22} />
              </span>
              <h1 className="text-lg font-bold text-mist-50">This chat is already full</h1>
              <p className="max-w-xs text-sm leading-relaxed text-mist-400">
                A one-on-one chat only fits two people, and both seats are taken. Ask them to start a
                new chat for you.
              </p>
              <Link to="/" className="btn-ghost mt-2">
                Back home
              </Link>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2.5">
                <Avatar name={invite.roomName} hue={code.charCodeAt(0) * 9} size={46} rounded="rounded-2xl" />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-mint-400">
                    You are invited to
                  </p>
                  <h1 className="truncate text-lg font-bold text-mist-50">{invite.roomName}</h1>
                </div>
              </div>

              <div className="mt-4 flex items-center gap-2 rounded-xl border border-white/6 bg-white/3 px-3 py-2">
                <div className="flex -space-x-2">
                  {(invite.members.length ? invite.members : [{ displayName: invite.roomName }]).map(
                    (member, index) => (
                      <Avatar
                        key={index}
                        name={member.displayName}
                        hue={member.avatarHue ?? 190 + index * 30}
                        size={24}
                        rounded="rounded-lg"
                        ring
                      />
                    ),
                  )}
                </div>
                <span className="text-[11.5px] text-mist-400">
                  {invite.memberCount} {invite.memberCount === 1 ? 'person' : 'people'} inside
                </span>
                {invite.hasPassphrase ? (
                  <span className="chip ml-auto">
                    <Icon name="lock" size={11} /> passphrase
                  </span>
                ) : (
                  <span className="chip ml-auto">
                    <Icon name="link" size={11} /> link only
                  </span>
                )}
              </div>

              <form onSubmit={submit} className="mt-5 space-y-3.5">
                {ready && user ? (
                  <div className="flex items-center gap-2.5 rounded-xl border border-white/8 bg-white/4 px-3 py-2.5">
                    <Avatar name={user.displayName} hue={user.avatarHue} size={30} rounded="rounded-xl" />
                    <div className="min-w-0 text-[12.5px]">
                      <span className="text-mist-500">Joining as </span>
                      <span className="font-semibold text-mist-100">{user.displayName}</span>
                    </div>
                    <Link to="/login" className="ml-auto text-[11px] font-semibold text-mint-300 hover:underline">
                      Switch
                    </Link>
                  </div>
                ) : (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-mist-400" htmlFor="join-name">
                      Pick a display name
                    </label>
                    <input
                      id="join-name"
                      className="field"
                      value={displayName}
                      onChange={(event) => setDisplayName(event.target.value)}
                      placeholder="e.g. Sam"
                      maxLength={40}
                      autoFocus
                      required
                    />
                  </div>
                )}

                {invite.hasPassphrase ? (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-mist-400" htmlFor="join-pass">
                      Passphrase
                    </label>
                    <input
                      id="join-pass"
                      className="field"
                      value={passphrase}
                      onChange={(event) => setPassphrase(event.target.value)}
                      placeholder="The phrase you were told"
                      required
                    />
                  </div>
                ) : null}

                {formError ? (
                  <p className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                    {formError}
                  </p>
                ) : null}

                <button type="submit" className="btn-primary w-full" disabled={busy || !invite}>
                  <Icon name="arrowLeft" size={16} className="rotate-180" />
                  {busy ? 'Joining…' : `Join ${invite.roomName}`}
                </button>
              </form>

              <p className="mt-4 text-center text-[11px] leading-relaxed text-mist-600">
                No phone number, no verification code. Just a name — you can secure this account with an
                email later if you want.
              </p>
            </>
          )}
        </div>

        <p className="mt-6 text-center text-[11px] text-mist-600">
          Link chats only · {new Date().getFullYear()} Knot
        </p>
      </div>
    </div>
  );
}
