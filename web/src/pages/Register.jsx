import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AuthLayout from '../components/AuthLayout';
import Icon from '../components/Icon';
import { useAuth } from '../state/AuthContext';

export default function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await register({ displayName: displayName.trim(), email: email.trim(), password });
      navigate('/app', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Create your account"
      subtitle="An email and a password. That is it — no phone number, ever."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-mint-300 hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-3.5">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-mist-400" htmlFor="register-name">
            Display name
          </label>
          <input
            id="register-name"
            className="field"
            autoFocus
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder="What people will see"
            maxLength={40}
            required
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-mist-400" htmlFor="register-email">
            Email
          </label>
          <input
            id="register-email"
            type="email"
            className="field"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            required
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-mist-400" htmlFor="register-password">
            Password
          </label>
          <input
            id="register-password"
            type="password"
            className="field"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="8 characters or more"
            minLength={8}
            required
          />
        </div>

        {error ? (
          <p className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </p>
        ) : null}

        <button type="submit" className="btn-primary w-full" disabled={busy}>
          <Icon name="sparkles" size={16} />
          {busy ? 'Creating…' : 'Create account'}
        </button>
      </form>

      <p className="mt-4 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-mist-500">
        <Icon name="shield" size={13} className="mt-0.5 shrink-0" />
        Your email is only used to sign in. No verification codes, no SIM, no contact uploads.
      </p>
    </AuthLayout>
  );
}
