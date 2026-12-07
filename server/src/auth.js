import { COOKIE_NAME, SECURE_COOKIES, TOKEN_TTL_SEC } from './config.js';
import { db, publicUser } from './db.js';
import { parseCookies, signToken, verifyToken } from './util.js';

export function readToken(req) {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7).trim();
  return parseCookies(req.headers.cookie)[COOKIE_NAME] || null;
}

export function attachUser(req, _res, next) {
  const token = readToken(req);
  const payload = token ? verifyToken(token) : null;
  if (payload) {
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub);
    if (row) req.user = row;
  }
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not signed in' });
  next();
}

export function setAuthCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: SECURE_COOKIES,
    maxAge: TOKEN_TTL_SEC * 1000,
    path: '/',
  });
}

export function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

export function sessionResponse(user) {
  const token = signToken({ sub: user.id });
  return { token, user: publicUser(user, { withEmail: true }) };
}
