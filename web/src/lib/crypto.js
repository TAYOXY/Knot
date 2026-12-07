/*
 * Knot end-to-end encryption.
 *
 * - Every room has a random 256-bit key. The key lives only in the invite
 *   link fragment, in each member's browser, and (wrapped) on the server.
 * - Message bodies and attachments are AES-GCM encrypted in the browser.
 *   The server only ever stores ciphertext.
 * - Each account has a P-256 ECDH identity key. Room keys are wrapped for a
 *   member with an ECDH-derived key, so a member can receive a room key
 *   without it travelling through the server in the clear.
 * - Email accounts keep their private identity key sealed with their password
 *   (PBKDF2 + AES-GCM), so signing in on a new device recovers the keys.
 *
 * This module is intentionally dependency-free and uses WebCrypto only.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/* ------------------------------------------------------------------ */
/* encoding                                                            */
/* ------------------------------------------------------------------ */

export function toB64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < view.length; i += chunk) {
    binary += String.fromCharCode(...view.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromB64(value) {
  if (!value) return new Uint8Array();
  const normal = String(value).replace(/-/g, '+').replace(/_/g, '/');
  const padded = normal + '='.repeat((4 - (normal.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export function randomBytes(size) {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return bytes;
}

export async function sha256B64(value) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(value)));
  return toB64(digest);
}

/* ------------------------------------------------------------------ */
/* room keys                                                           */
/* ------------------------------------------------------------------ */

const AES_GCM = { name: 'AES-GCM', length: 256 };
const KEY_CACHE = new Map();

function aesKey(roomKeyB64, usage) {
  const id = `${roomKeyB64}:${usage}`;
  const cached = KEY_CACHE.get(id);
  if (cached) return cached;
  const promise = (async () => {
    const raw = fromB64(roomKeyB64);
    if (raw.length !== 32) throw new Error('Invalid room key');
    return crypto.subtle.importKey('raw', raw, AES_GCM, false, [usage]);
  })();
  KEY_CACHE.set(id, promise);
  return promise;
}

/** A fresh 256-bit room key, base64url encoded. */
export function generateRoomKey() {
  return toB64(randomBytes(32));
}

export function isValidRoomKey(value) {
  try {
    return fromB64(value).length === 32;
  } catch {
    return false;
  }
}

/** Encrypt a string. The result is safe to store in the database. */
export async function encryptText(roomKeyB64, text) {
  const key = await aesKey(roomKeyB64, 'encrypt');
  const iv = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(String(text ?? '')),
  );
  return JSON.stringify({ v: 1, iv: toB64(iv), ct: toB64(ciphertext) });
}

/** Decrypt a string. Returns null when the key is wrong or data is invalid. */
export async function decryptText(roomKeyB64, payload) {
  if (!roomKeyB64 || !payload) return null;
  let parsed;
  try {
    parsed = typeof payload === 'string' ? JSON.parse(payload) : payload;
  } catch {
    return null;
  }
  if (!parsed || parsed.v !== 1 || !parsed.iv || !parsed.ct) return null;
  try {
    const key = await aesKey(roomKeyB64, 'decrypt');
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(parsed.iv) },
      key,
      fromB64(parsed.ct),
    );
    return decoder.decode(plaintext);
  } catch {
    return null;
  }
}

/** Encrypt raw bytes. Layout: 12-byte IV followed by the ciphertext. */
export async function encryptBytes(roomKeyB64, data) {
  const key = await aesKey(roomKeyB64, 'encrypt');
  const iv = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
  const out = new Uint8Array(iv.length + ciphertext.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ciphertext), iv.length);
  return out;
}

/** Decrypt bytes produced by encryptBytes. Throws when the key is wrong. */
export async function decryptBytes(roomKeyB64, data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length < 13) throw new Error('Attachment is too short');
  const key = await aesKey(roomKeyB64, 'decrypt');
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.subarray(0, 12) },
    key,
    bytes.subarray(12),
  );
  return new Uint8Array(plaintext);
}

/* ------------------------------------------------------------------ */
/* identity keys (ECDH P-256)                                          */
/* ------------------------------------------------------------------ */

const ECDH = { name: 'ECDH', namedCurve: 'P-256' };

function cleanPublicJwk(jwk) {
  return JSON.stringify({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y });
}

/** Generate a new identity. Both values are JSON-encoded JWKs. */
export async function generateIdentity() {
  const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const publicKey = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateKey = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey: cleanPublicJwk(publicKey), privateKey: JSON.stringify(privateKey) };
}

function importPrivate(jwk) {
  const parsed = typeof jwk === 'string' ? JSON.parse(jwk) : jwk;
  return crypto.subtle.importKey('jwk', parsed, ECDH, false, ['deriveBits']);
}

function importPublic(jwk) {
  const parsed = typeof jwk === 'string' ? JSON.parse(jwk) : jwk;
  return crypto.subtle.importKey('jwk', parsed, ECDH, false, []);
}

async function wrappingKey(secretBits, roomId) {
  const hkdf = await crypto.subtle.importKey('raw', secretBits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode('knot-room-key-v1'),
      info: encoder.encode(`room:${roomId}`),
    },
    hkdf,
    AES_GCM,
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Wrap a room key for `recipientPublicKey`.
 * Returns a JSON envelope that can be stored on the server.
 */
export async function wrapRoomKey(roomKeyB64, myPrivateKey, recipientPublicKey, roomId) {
  if (!myPrivateKey || !recipientPublicKey) throw new Error('Missing identity key');
  const [privateKey, publicKey] = await Promise.all([
    importPrivate(myPrivateKey),
    importPublic(recipientPublicKey),
  ]);
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256);
  const key = await wrappingKey(secret, roomId);
  const iv = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    fromB64(roomKeyB64),
  );
  // A P-256 private JWK also carries x/y, so we can publish our public half
  // without exporting the (non-extractable) imported key.
  const myJwk = typeof myPrivateKey === 'string' ? JSON.parse(myPrivateKey) : myPrivateKey;
  return JSON.stringify({
    v: 1,
    from: { kty: 'EC', crv: 'P-256', x: myJwk.x, y: myJwk.y },
    iv: toB64(iv),
    ct: toB64(ciphertext),
  });
}

/**
 * Unwrap a room key addressed to us. Returns null when it is not for our key.
 */
export async function unwrapRoomKey(envelope, myPrivateKey, roomId) {
  if (!envelope || !myPrivateKey) return null;
  let parsed;
  try {
    parsed = typeof envelope === 'string' ? JSON.parse(envelope) : envelope;
  } catch {
    return null;
  }
  if (!parsed || parsed.v !== 1 || !parsed.from || !parsed.iv || !parsed.ct) return null;
  try {
    const [privateKey, publicKey] = await Promise.all([
      importPrivate(myPrivateKey),
      importPublic(parsed.from),
    ]);
    const secret = await crypto.subtle.deriveBits(
      { name: 'ECDH', public: publicKey },
      privateKey,
      256,
    );
    const key = await wrappingKey(secret, roomId);
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(parsed.iv) },
      key,
      fromB64(parsed.ct),
    );
    return toB64(plaintext);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* password sealed secrets                                             */
/* ------------------------------------------------------------------ */

const PBKDF2_ITERATIONS = 310000;

async function passwordKey(password, salt, usage) {
  const base = await crypto.subtle.importKey(
    'raw',
    encoder.encode(String(password)),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    base,
    AES_GCM,
    false,
    [usage],
  );
}

/** Seal an object with a password. The server stores the result verbatim. */
export async function sealWithPassword(value, password) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await passwordKey(password, salt, 'encrypt');
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(JSON.stringify(value)),
  );
  return JSON.stringify({
    v: 1,
    iter: PBKDF2_ITERATIONS,
    salt: toB64(salt),
    iv: toB64(iv),
    ct: toB64(ciphertext),
  });
}

/** Open a password-sealed object. Returns null on a wrong password / bad data. */
export async function openWithPassword(blob, password) {
  if (!blob || !password) return null;
  let parsed;
  try {
    parsed = typeof blob === 'string' ? JSON.parse(blob) : blob;
  } catch {
    return null;
  }
  if (!parsed || parsed.v !== 1 || !parsed.salt || !parsed.iv || !parsed.ct) return null;
  try {
    const key = await passwordKey(password, fromB64(parsed.salt), 'decrypt');
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(parsed.iv) },
      key,
      fromB64(parsed.ct),
    );
    return JSON.parse(decoder.decode(plaintext));
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* invite links                                                        */
/* ------------------------------------------------------------------ */

/** Read the key from `#k=...` without ever sending it to the server. */
export function readInviteKeyFromHash(hash = '') {
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const key = params.get('k');
  return isValidRoomKey(key) ? key : null;
}

/** Store an invite key so it survives the login/join round trip. */
export function stashInviteKey(code, key) {
  try {
    sessionStorage.setItem(`knot.invitekey.${code}`, key);
  } catch {
    /* private mode */
  }
}

export function takeStashedInviteKey(code) {
  try {
    const key = sessionStorage.getItem(`knot.invitekey.${code}`);
    sessionStorage.removeItem(`knot.invitekey.${code}`);
    return isValidRoomKey(key) ? key : null;
  } catch {
    return null;
  }
}
