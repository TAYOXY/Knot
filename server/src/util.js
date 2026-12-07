import crypto from 'node:crypto';
import { JWT_SECRET, TOKEN_TTL_SEC } from './config.js';

const b64 = (value) => Buffer.from(value).toString('base64url');

/* ---------- ids ---------- */

export const id = () => crypto.randomUUID();

const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export function inviteCode(length = 10) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

/* ---------- passwords ---------- */

export const PBKDF2_ITERATIONS = 120000;

export function hashSecret(secret) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.pbkdf2Sync(String(secret), salt, PBKDF2_ITERATIONS, 32, 'sha256');
  return `pbkdf2$${PBKDF2_ITERATIONS}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function verifySecret(secret, stored) {
  if (!stored) return false;
  const parts = String(stored).split('$');

  if (parts[0] === 'pbkdf2') {
    const iterations = Number(parts[1]);
    if (!iterations || !parts[2] || !parts[3]) return false;
    try {
      const salt = Buffer.from(parts[2], 'base64url');
      const expected = Buffer.from(parts[3], 'base64url');
      const actual = crypto.pbkdf2Sync(String(secret), salt, iterations, expected.length, 'sha256');
      return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
    } catch {
      return false;
    }
  }

  // Older local databases used scrypt. Keep verifying them.
  if (parts[0] === 'scrypt' && parts[1] && parts[2]) {
    try {
      const salt = Buffer.from(parts[1], 'base64url');
      const expected = Buffer.from(parts[2], 'base64url');
      const actual = crypto.scryptSync(String(secret), salt, expected.length);
      return crypto.timingSafeEqual(actual, expected);
    } catch {
      return false;
    }
  }

  return false;
}

/* ---------- tokens ---------- */

export function signToken(payload) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(JSON.stringify({ ...payload, iat: now, exp: now + TOKEN_TTL_SEC }));
  const data = `${header}.${body}`;
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const data = `${parts[0]}.${parts[1]}`;
  const expected = crypto.createHmac('sha256', JWT_SECRET).update(data).digest('base64url');
  const given = Buffer.from(parts[2]);
  const want = Buffer.from(expected);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || !payload.sub) return null;
  if (payload.exp && payload.exp * 1000 < Date.now()) return null;
  return payload;
}

/* ---------- misc ---------- */

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      out[key] = part.slice(idx + 1).trim();
    }
  }
  return out;
}

export const isEmail = (value) =>
  typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);

export function cleanName(value, fallback = '') {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return name || fallback;
}

export function hueFor(seed) {
  const text = String(seed || '');
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return hash % 360;
}

export function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export const now = () => Date.now();
