import { Router } from 'express';
import { db, publicUser, q } from '../db.js';
import { cleanName, hashSecret, hueFor, isEmail, verifySecret, id, now } from '../util.js';
import {
  requireAuth,
  setAuthCookie,
  clearAuthCookie,
  readToken,
  sessionResponse,
} from '../auth.js';

const router = Router();

router.post('/register', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const displayName = cleanName(req.body?.displayName);

  if (!isEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (password.length < 8)
    return res.status(400).json({ error: 'Use at least 8 characters for your password.' });
  if (!displayName) return res.status(400).json({ error: 'Pick a display name.' });
  if (q.userByEmail().get(email))
    return res.status(409).json({ error: 'That email already has an account. Sign in instead.' });

  const user = {
    id: id(),
    email,
    password_hash: hashSecret(password),
    display_name: displayName,
    avatar_hue: hueFor(email),
    is_guest: 0,
    created_at: now(),
  };

  db.prepare(
    `INSERT INTO users (id, email, password_hash, display_name, avatar_hue, is_guest, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    user.id,
    user.email,
    user.password_hash,
    user.display_name,
    user.avatar_hue,
    user.is_guest,
    user.created_at,
  );

  const session = sessionResponse(user);
  setAuthCookie(res, session.token);
  res.status(201).json(session);
});

router.post('/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const user = isEmail(email) ? q.userByEmail().get(email) : null;

  if (!user || !verifySecret(password, user.password_hash))
    return res.status(401).json({ error: 'Email or password is incorrect.' });

  const session = sessionResponse(user);
  setAuthCookie(res, session.token);
  res.json(session);
});

router.post('/logout', (_req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => {
  const token = readToken(req);
  if (token) setAuthCookie(res, token);
  res.json({ user: publicUser(req.user, { withEmail: true }) });
});

router.patch('/me', requireAuth, (req, res) => {
  const displayName = cleanName(req.body?.displayName, req.user.display_name);
  const rawHue = Number(req.body?.avatarHue);
  const avatarHue = Number.isFinite(rawHue) ? ((Math.round(rawHue) % 360) + 360) % 360 : req.user.avatar_hue;

  db.prepare('UPDATE users SET display_name = ?, avatar_hue = ? WHERE id = ?').run(
    displayName,
    avatarHue,
    req.user.id,
  );
  const user = q.userById().get(req.user.id);
  res.json({ user: publicUser(user, { withEmail: true }) });
});

/** Guests can claim their identity with an email + password later. */
router.post('/upgrade', requireAuth, (req, res) => {
  if (!req.user.is_guest) return res.status(400).json({ error: 'This account is already secured.' });

  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!isEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (password.length < 8)
    return res.status(400).json({ error: 'Use at least 8 characters for your password.' });
  if (q.userByEmail().get(email))
    return res.status(409).json({ error: 'That email is already used by another account.' });

  db.prepare(
    'UPDATE users SET email = ?, password_hash = ?, is_guest = 0 WHERE id = ?',
  ).run(email, hashSecret(password), req.user.id);

  res.json({ user: publicUser(q.userById().get(req.user.id), { withEmail: true }) });
});

export default router;
