/*
 * Key management: room keys, identity keys, and sharing them with members.
 *
 * Room keys are cached in localStorage so the app keeps working offline and
 * after a reload. Wrapped copies on the server let a user recover their keys
 * on another device, and let other members hand a key to someone who joined
 * by email.
 */
import { api } from './api';
import {
  generateIdentity,
  generateRoomKey,
  openWithPassword,
  sealWithPassword,
  takeStashedInviteKey,
  unwrapRoomKey,
  wrapRoomKey,
} from './crypto';

const IDENTITY_PREFIX = 'knot.identity.';
const ROOMKEY_PREFIX = 'knot.roomkeys.';

let currentUserId = null;
let identity = null;
let roomKeys = {};
const sharedTo = new Set();
const pendingKeys = new Map();
const listeners = new Set();

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked */
  }
}

export function onKeysChanged(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* ignore listeners */
    }
  }
}

/* ------------------------------------------------------------------ */
/* state                                                               */
/* ------------------------------------------------------------------ */

export function initKeys(user) {
  if (!user?.id) {
    currentUserId = null;
    identity = null;
    roomKeys = {};
    return;
  }
  if (currentUserId !== user.id) {
    roomKeys = readJson(`${ROOMKEY_PREFIX}${user.id}`, {}) || {};
    sharedTo.clear();
  }
  currentUserId = user.id;
  identity = readJson(`${IDENTITY_PREFIX}${user.id}`, null);
}

export const currentUser = () => currentUserId;
export const getIdentity = () => identity;
export const hasIdentity = () => !!identity?.privateKey;

export function saveIdentity(userId, value) {
  if (!userId || !value?.privateKey) return;
  writeJson(`${IDENTITY_PREFIX}${userId}`, value);
  if (currentUserId === userId) identity = value;
}

export function forgetKeys(userId) {
  if (!userId) return;
  try {
    localStorage.removeItem(`${IDENTITY_PREFIX}${userId}`);
    localStorage.removeItem(`${ROOMKEY_PREFIX}${userId}`);
  } catch {
    /* ignore */
  }
  if (currentUserId === userId) {
    currentUserId = null;
    identity = null;
    roomKeys = {};
    sharedTo.clear();
    emit();
  }
}

/* ------------------------------------------------------------------ */
/* room keys                                                           */
/* ------------------------------------------------------------------ */

export function getRoomKey(roomId) {
  return roomId ? roomKeys[roomId] || null : null;
}

export function setRoomKey(roomId, key) {
  if (!roomId || !key || roomKeys[roomId] === key) return;
  roomKeys = { ...roomKeys, [roomId]: key };
  if (currentUserId) writeJson(`${ROOMKEY_PREFIX}${currentUserId}`, roomKeys);
  emit();
}

export function listLocalRoomKeys() {
  return { ...roomKeys };
}

/** Fetch and unwrap our copy of a room key from the server. */
export function ensureRoomKey(roomId) {
  if (!roomId) return Promise.resolve(null);
  if (roomKeys[roomId]) return Promise.resolve(roomKeys[roomId]);
  if (pendingKeys.has(roomId)) return pendingKeys.get(roomId);
  const promise = (async () => {
    if (!identity?.privateKey) return null;
    try {
      const data = await api.get(`/rooms/${roomId}/key`);
      if (!data?.wrapped) return null;
      const key = await unwrapRoomKey(data.wrapped, identity.privateKey, roomId);
      if (key) setRoomKey(roomId, key);
      return key;
    } catch {
      return null;
    }
  })().finally(() => pendingKeys.delete(roomId));
  pendingKeys.set(roomId, promise);
  return promise;
}

/** Wrap a key for a member and upload it. Returns true if something changed. */
export async function uploadKeyFor(roomId, key, member) {
  if (!roomId || !key || !identity?.privateKey || !member?.id) return false;
  if (member.id !== currentUserId && !member.publicKey) return false;
  const publicKey = member.id === currentUserId ? identity.publicKey : member.publicKey;
  if (!publicKey) return false;
  const marker = `${roomId}:${member.id}`;
  if (sharedTo.has(marker)) return false;
  try {
    const wrapped = await wrapRoomKey(key, identity.privateKey, publicKey, roomId);
    if (member.id === currentUserId) {
      await api.put(`/rooms/${roomId}/key`, { wrapped });
    } else {
      await api.put(`/rooms/${roomId}/keys/${member.id}`, { wrapped });
    }
    sharedTo.add(marker);
    return true;
  } catch {
    return false;
  }
}

/**
 * Make sure every member of every room has a wrapped copy of the key.
 * Only members whose public key we know and who do not have a copy yet
 * are considered.
 */
export async function shareRoomKeys(rooms) {
  if (!identity?.privateKey) return;
  for (const room of rooms || []) {
    let key = getRoomKey(room.id);
    if (!key) key = await ensureRoomKey(room.id);
    if (!key) continue;
    for (const member of room.members || []) {
      if (member.id === currentUserId) {
        await uploadKeyFor(room.id, key, { id: currentUserId });
      } else if (!member.hasKey && member.publicKey) {
        await uploadKeyFor(room.id, key, member);
      }
    }
  }
}

/** Create a room key, remember it and upload our wrapped copy. */
export async function createRoomKey(roomId) {
  const key = generateRoomKey();
  setRoomKey(roomId, key);
  if (identity?.privateKey) {
    await uploadKeyFor(roomId, key, { id: currentUserId });
  }
  return key;
}

/** Add the key that arrived in an invite link and make it recoverable. */
export async function acceptInviteKey(roomId, key) {
  if (!roomId || !key) return null;
  setRoomKey(roomId, key);
  if (identity?.privateKey) {
    await uploadKeyFor(roomId, key, { id: currentUserId });
  }
  return key;
}

/** Read and consume any key stashed from `#k=` on the join page. */
export async function acceptStashedInviteKey(code, roomId) {
  const key = takeStashedInviteKey(code);
  if (!key) return null;
  return acceptInviteKey(roomId, key);
}

/* ------------------------------------------------------------------ */
/* identity lifecycle                                                  */
/* ------------------------------------------------------------------ */

/** Generate an identity and seal its private half with a password. */
export async function createSealedIdentity(password) {
  const generated = await generateIdentity();
  const sealed = await sealWithPassword({ privateKey: generated.privateKey }, password);
  return { ...generated, sealed };
}

/** A guest identity, kept only in this browser. */
export async function createGuestIdentity() {
  return generateIdentity();
}

/** Seal the current identity for an account upgrade. */
export async function sealCurrentIdentity(password) {
  if (!identity?.privateKey) throw new Error('No encryption identity on this device');
  return {
    publicKey: identity.publicKey,
    sealed: await sealWithPassword({ privateKey: identity.privateKey }, password),
  };
}

/**
 * Recover the account identity after a password login.
 * The private key is sealed with the password, so only this device can open it.
 */
export async function unlockIdentity(user, password) {
  if (!user?.id || !password) return null;
  const data = await api.get('/auth/identity');
  const local = readJson(`${IDENTITY_PREFIX}${user.id}`, null);

  let publicKey = data?.publicKey || local?.publicKey || null;
  let privateKey = local?.privateKey || null;

  if (data?.privateKey) {
    const opened = await openWithPassword(data.privateKey, password);
    if (!opened?.privateKey) {
      throw new Error(
        'Your encryption key could not be unlocked with that password. Use the password you signed up with.',
      );
    }
    privateKey = opened.privateKey;
    publicKey = data.publicKey || publicKey;
  }

  if (!privateKey) {
    // First sign-in on this device: mint an identity for the account.
    const generated = await generateIdentity();
    privateKey = generated.privateKey;
    publicKey = generated.publicKey;
    await api.put('/auth/identity', {
      publicKey,
      privateKey: await sealWithPassword({ privateKey }, password),
    });
  } else if (!data?.privateKey) {
    // Local key exists but the account has no recoverable copy yet.
    await api.put('/auth/identity', {
      publicKey,
      privateKey: await sealWithPassword({ privateKey }, password),
    });
  }

  saveIdentity(user.id, { publicKey, privateKey });
  initKeys(user);
  return identity;
}

/**
 * Guests have no password, so the public half is uploaded and the private half
 * stays in this browser. This also lets existing members wrap room keys for us.
 */
export async function publishGuestIdentity(user, generated) {
  saveIdentity(user.id, generated);
  initKeys(user);
  try {
    await api.put('/auth/identity', { publicKey: generated.publicKey });
  } catch {
    /* the local key still works for this browser */
  }
}

/** Remember an identity created during registration. */
export function rememberIdentity(user, generated) {
  saveIdentity(user.id, { publicKey: generated.publicKey, privateKey: generated.privateKey });
  initKeys(user);
}
