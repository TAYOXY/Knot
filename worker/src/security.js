/*
 * WebCrypto helpers shared by the Worker, the Durable Object and the Node
 * server format. Everything here runs with the standard `crypto.subtle` API so
 * the Worker does not need any Node compatibility layer.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const TOKEN_TTL_SEC = 60 * 60 * 24 * 30;
export const COOKIE_NAME = 'knot_token';
// Cloudflare's WebCrypto rejects PBKDF2 above 100_000 iterations.
export const PBKDF2_ITERATIONS = 100000;

/* ---------------- encoding ---------------- */

export function toB64Url(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i += 0x8000) {
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromB64Url(value) {
  const normal = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = normal + '='.repeat((4 - (normal.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export const id = () => crypto.randomUUID();

const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export function inviteCode(length = 10) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = '';
  for (let i = 0; i < length; i += 1) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

/* ---------------- passwords ---------------- */

async function pbkdf2(password, salt, iterations, length = 32) {
  const base = await crypto.subtle.importKey(
    'raw',
    encoder.encode(String(password)),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    length * 8,
  );
  return new Uint8Array(bits);
}

export async function hashSecret(secret) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(secret, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toB64Url(salt)}$${toB64Url(hash)}`;
}

export async function verifySecret(secret, stored) {
  if (!stored) return false;
  const parts = String(stored).split('$');
  if (parts[0] !== 'pbkdf2') return false;

  const iterations = Number(parts[1]);
  if (!iterations || !parts[2] || !parts[3]) return false;
  try {
    const salt = fromB64Url(parts[2]);
    const expected = fromB64Url(parts[3]);
    const actual = await pbkdf2(secret, salt, iterations, expected.length);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i += 1) diff |= actual[i] ^ expected[i];
    return diff === 0;
  } catch {
    return false;
  }
}

/* ---------------- tokens ---------------- */

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function signToken(secret, payload) {
  const now = Math.floor(Date.now() / 1000);
  const header = toB64Url(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = toB64Url(
    encoder.encode(JSON.stringify({ ...payload, iat: now, exp: now + TOKEN_TTL_SEC })),
  );
  const data = `${header}.${body}`;
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(data));
  return `${data}.${toB64Url(signature)}`;
}

export async function verifyToken(secret, token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const data = `${parts[0]}.${parts[1]}`;
  try {
    const valid = await crypto.subtle.verify(
      'HMAC',
      await hmacKey(secret),
      fromB64Url(parts[2]),
      encoder.encode(data),
    );
    if (!valid) return null;
    const payload = JSON.parse(decoder.decode(fromB64Url(parts[1])));
    if (!payload || !payload.sub) return null;
    if (payload.exp && payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

/* ---------------- misc ---------------- */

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

export const now = () => Date.now();
