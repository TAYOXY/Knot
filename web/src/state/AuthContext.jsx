import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken } from '../lib/api';
import {
  createSealedIdentity,
  createGuestIdentity,
  initKeys,
  publishGuestIdentity,
  rememberIdentity,
  sealCurrentIdentity,
  unlockIdentity,
} from '../lib/keys';

const AuthCtx = createContext(null);

const USER_KEY = 'knot.user';

function readCachedUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveCachedUser(user) {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch {
    /* private mode */
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => (getToken() ? readCachedUser() : null));
  const [token, setTokenState] = useState(() => getToken());
  const [ready, setReady] = useState(false);

  const applySession = useCallback((session) => {
    if (!session) return;
    if (session.token) {
      setToken(session.token);
      setTokenState(session.token);
    }
    if (session.user) {
      setUser(session.user);
      saveCachedUser(session.user);
      initKeys(session.user);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const cached = getToken() ? readCachedUser() : null;
    if (cached?.id) initKeys(cached);
    if (!getToken()) {
      setReady(true);
      return () => {
        alive = false;
      };
    }
    api
      .get('/auth/me')
      .then((data) => {
        if (!alive) return;
        setUser(data.user);
        saveCachedUser(data.user);
        initKeys(data.user);
      })
      .catch((err) => {
        if (!alive) return;
        // Offline (status 0): keep the cached profile so the app still opens.
        if (err?.status === 0) return;
        setToken(null);
        setTokenState(null);
        setUser(null);
        saveCachedUser(null);
        initKeys(null);
      })
      .finally(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const onUnauthorized = () => {
      setToken(null);
      setTokenState(null);
      setUser(null);
      saveCachedUser(null);
      initKeys(null);
    };
    window.addEventListener('knot:unauthorized', onUnauthorized);
    return () => window.removeEventListener('knot:unauthorized', onUnauthorized);
  }, []);

  const login = useCallback(
    async (email, password) => {
      const session = await api.post('/auth/login', { email, password });
      applySession(session);
      try {
        await unlockIdentity(session.user, password);
      } catch (err) {
        // The account is usable, but message history needs the right password.
        console.warn('Knot: encryption keys could not be unlocked.', err);
      }
      return session.user;
    },
    [applySession],
  );

  const register = useCallback(
    async ({ email, password, displayName }) => {
      const identity = await createSealedIdentity(password);
      const session = await api.post('/auth/register', {
        email,
        password,
        displayName,
        publicKey: identity.publicKey,
        sealedPrivateKey: identity.sealed,
      });
      applySession(session);
      rememberIdentity(session.user, identity);
      return session.user;
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      /* offline is fine */
    }
    setToken(null);
    setTokenState(null);
    setUser(null);
    saveCachedUser(null);
    initKeys(null);
  }, []);

  const joinAsGuest = useCallback(
    async ({ code, displayName, passphrase }) => {
      const identity = await createGuestIdentity();
      const session = await api.post(`/invite/${code}/join`, {
        displayName,
        passphrase,
        publicKey: identity.publicKey,
      });
      applySession(session);
      await publishGuestIdentity(session.user, identity);
      return session;
    },
    [applySession],
  );

  const updateProfile = useCallback(async (patch) => {
    const data = await api.patch('/auth/me', patch);
    setUser(data.user);
    saveCachedUser(data.user);
    return data.user;
  }, []);

  const upgradeAccount = useCallback(async ({ email, password }) => {
    let identity;
    try {
      identity = await sealCurrentIdentity(password);
    } catch {
      identity = await createSealedIdentity(password);
    }
    const data = await api.post('/auth/upgrade', {
      email,
      password,
      publicKey: identity.publicKey,
      sealedPrivateKey: identity.sealed,
    });
    if (identity.privateKey) rememberIdentity(data.user, identity);
    else initKeys(data.user);
    setUser(data.user);
    saveCachedUser(data.user);
    return data.user;
  }, []);

  const value = useMemo(
    () => ({
      user,
      token,
      ready,
      login,
      register,
      logout,
      joinAsGuest,
      updateProfile,
      upgradeAccount,
      refresh: () => api.get('/auth/me').then((d) => setUser(d.user)),
    }),
    [user, token, ready, login, register, logout, joinAsGuest, updateProfile, upgradeAccount],
  );

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
