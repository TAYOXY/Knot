/*
 * Knot on Cloudflare Workers.
 *
 * Hono routes + D1 for SQL + KV for encrypted attachments + one Durable Object
 * for realtime. The JSON shapes are identical to the Node server so the web
 * client does not care which backend it talks to.
 */
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  COOKIE_NAME,
  TOKEN_TTL_SEC,
  cleanName,
  hashSecret,
  hueFor,
  id,
  inviteCode,
  isEmail,
  now,
  signToken,
  verifySecret,
  verifyToken,
} from './security.js';
import {
  broadcastMessage,
  broadcastMessageUpdate,
  emitToRoom,
  emitToUser,
  getFileById,
  getMembership,
  getMessageById,
  getRoomByCode,
  getRoomById,
  getUserByEmail,
  getUserById,
  hydrateMessage,
  hydrateRoom,
  listMessages,
  listMembers,
  listRoomsFor,
  publicFile,
  publicUser,
  touchRead,
} from './store.js';

export { RoomHub } from './realtime.js';

const app = new Hono();

const TEXT_TYPES = new Set(['text', 'emoji']);
const FILE_TYPES = new Set(['sticker', 'image', 'video', 'audio', 'file']);
const ALL_TYPES = new Set([...TEXT_TYPES, ...FILE_TYPES, 'system']);
const MAX_UPLOAD_BYTES = 21 * 1024 * 1024; // KV values cap at 25 MiB.

const CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self' ws: wss:",
  "font-src 'self' data:",
  "frame-ancestors 'none'",
].join('; ');

function secret(env) {
  if (!env.JWT_SECRET) throw new Error('JWT_SECRET is not configured');
  return env.JWT_SECRET;
}

/* ---------------- middleware ---------------- */

app.use('*', async (c, next) => {
  await next();
  if (c.res.status === 101) return; // WebSocket upgrade stays untouched.
  const headers = new Headers(c.res.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Permissions-Policy', 'camera=(), geolocation=()');
  c.res = new Response(c.res.body, {
    status: c.res.status,
    statusText: c.res.statusText,
    headers,
  });
});

app.use('/api/*', async (c, next) => {
  const header = c.req.header('Authorization') || '';
  const token = header.startsWith('Bearer ')
    ? header.slice(7).trim()
    : getCookie(c, COOKIE_NAME) || null;
  if (token) {
    const payload = await verifyToken(secret(c.env), token);
    if (payload) {
      const user = await getUserById(c.env.DB, payload.sub);
      if (user) c.set('user', user);
    }
  }
  await next();
});

function requireUser(c) {
  const user = c.get('user');
  if (!user) {
    const err = new Error('Not signed in');
    err.status = 401;
    throw err;
  }
  return user;
}

function bad(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function keyMaterial(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= max ? value : null;
}

async function sessionFor(env, c, user) {
  const token = await signToken(secret(env), { sub: user.id });
  setCookie(c, COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: true,
    path: '/',
    maxAge: TOKEN_TTL_SEC,
  });
  return { token, user: publicUser(user, { withEmail: true }) };
}

async function isMember(db, roomId, userId) {
  return !!(await getMembership(db, roomId, userId));
}

async function systemMessage(env, roomId, text) {
  const message = {
    id: id(),
    room_id: roomId,
    sender_id: 'system',
    type: 'system',
    body: text,
    created_at: now(),
    client_id: null,
    file_id: null,
    reply_to: null,
    edited_at: null,
    deleted: 0,
  };
  await env.DB.prepare(
    `INSERT INTO messages (id, room_id, sender_id, type, body, created_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, 0)`,
  )
    .bind(message.id, message.room_id, message.sender_id, message.type, message.body, message.created_at)
    .run();
  const hydrated = await hydrateMessage(env.DB, message, { withReply: false });
  await emitToRoom(env, roomId, 'message:new', { message: hydrated });
  return hydrated;
}

async function joinRoom(env, room, user) {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO members (room_id, user_id, role, joined_at, last_read_at)
     VALUES (?, ?, 'member', ?, 0)`,
  )
    .bind(room.id, user.id, now())
    .run();
  await emitToUser(env, user.id, 'room:new', { roomId: room.id });
  await emitToUser(env, user.id, 'rooms:changed', {});
  await emitToRoom(env, room.id, 'rooms:changed', { roomId: room.id });
  return systemMessage(env, room.id, `${user.display_name} joined`);
}

/* ---------------- health ---------------- */

app.get('/api/health', (c) => c.json({ ok: true, name: 'knot', time: Date.now() }));

/* ---------------- auth ---------------- */

app.post('/api/auth/register', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const displayName = cleanName(body.displayName);
  const publicKey = keyMaterial(body.publicKey, 4000);
  const sealedPrivateKey = keyMaterial(body.sealedPrivateKey, 8000);

  if (!isEmail(email)) throw bad('Enter a valid email address.');
  if (password.length < 8) throw bad('Use at least 8 characters for your password.');
  if (!displayName) throw bad('Pick a display name.');
  if (await getUserByEmail(c.env.DB, email)) {
    throw bad('That email already has an account. Sign in instead.', 409);
  }

  const user = {
    id: id(),
    email,
    password_hash: await hashSecret(password),
    display_name: displayName,
    avatar_hue: hueFor(email),
    is_guest: 0,
    public_key: publicKey,
    sealed_private_key: sealedPrivateKey,
    created_at: now(),
  };

  await c.env.DB.prepare(
    `INSERT INTO users
       (id, email, password_hash, display_name, avatar_hue, is_guest, public_key, sealed_private_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      user.id,
      user.email,
      user.password_hash,
      user.display_name,
      user.avatar_hue,
      user.is_guest,
      user.public_key,
      user.sealed_private_key,
      user.created_at,
    )
    .run();

  return c.json(await sessionFor(c.env, c, user), 201);
});

app.post('/api/auth/login', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const user = isEmail(email) ? await getUserByEmail(c.env.DB, email) : null;
  if (!user || !(await verifySecret(password, user.password_hash))) {
    throw bad('Email or password is incorrect.', 401);
  }
  return c.json(await sessionFor(c.env, c, user));
});

app.post('/api/auth/logout', (c) => {
  deleteCookie(c, COOKIE_NAME, { path: '/' });
  return c.json({ ok: true });
});

app.get('/api/auth/me', async (c) => {
  const user = requireUser(c);
  const header = c.req.header('Authorization') || '';
  if (header.startsWith('Bearer ')) {
    setCookie(c, COOKIE_NAME, header.slice(7).trim(), {
      httpOnly: true,
      sameSite: 'Lax',
      secure: true,
      path: '/',
      maxAge: TOKEN_TTL_SEC,
    });
  }
  return c.json({ user: publicUser(user, { withEmail: true }) });
});

app.patch('/api/auth/me', async (c) => {
  const user = requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const displayName = cleanName(body.displayName, user.display_name);
  const rawHue = Number(body.avatarHue);
  const avatarHue = Number.isFinite(rawHue)
    ? ((Math.round(rawHue) % 360) + 360) % 360
    : user.avatar_hue;
  await c.env.DB.prepare('UPDATE users SET display_name = ?, avatar_hue = ? WHERE id = ?')
    .bind(displayName, avatarHue, user.id)
    .run();
  const fresh = await getUserById(c.env.DB, user.id);
  return c.json({ user: publicUser(fresh, { withEmail: true }) });
});

app.post('/api/auth/upgrade', async (c) => {
  const user = requireUser(c);
  if (!user.is_guest) throw bad('This account is already secured.');
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const publicKey = keyMaterial(body.publicKey, 4000) || user.public_key;
  const sealedPrivateKey =
    keyMaterial(body.sealedPrivateKey, 8000) || user.sealed_private_key;

  if (!isEmail(email)) throw bad('Enter a valid email address.');
  if (password.length < 8) throw bad('Use at least 8 characters for your password.');
  if (await getUserByEmail(c.env.DB, email)) {
    throw bad('That email is already used by another account.', 409);
  }

  await c.env.DB.prepare(
    `UPDATE users SET email = ?, password_hash = ?, is_guest = 0,
       public_key = ?, sealed_private_key = ? WHERE id = ?`,
  )
    .bind(email, await hashSecret(password), publicKey, sealedPrivateKey, user.id)
    .run();

  const fresh = await getUserById(c.env.DB, user.id);
  return c.json({ user: publicUser(fresh, { withEmail: true }) });
});

/* ---------------- encryption identity ---------------- */

app.get('/api/auth/identity', (c) => {
  const user = requireUser(c);
  return c.json({
    publicKey: user.public_key || null,
    privateKey: user.sealed_private_key || null,
  });
});

app.put('/api/auth/identity', async (c) => {
  const user = requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const publicKey = keyMaterial(body.publicKey, 4000) || user.public_key || null;
  const sealedPrivateKey =
    keyMaterial(body.privateKey, 8000) ||
    keyMaterial(body.sealedPrivateKey, 8000) ||
    user.sealed_private_key ||
    null;

  await c.env.DB.prepare('UPDATE users SET public_key = ?, sealed_private_key = ? WHERE id = ?')
    .bind(publicKey, sealedPrivateKey, user.id)
    .run();
  return c.json({ ok: true, publicKey });
});

/* ---------------- rooms ---------------- */

app.get('/api/rooms', async (c) => {
  const user = requireUser(c);
  const rows = await listRoomsFor(c.env.DB, user.id);
  const rooms = await Promise.all(rows.map((row) => hydrateRoom(c.env.DB, row, user.id)));
  rooms.sort((a, b) => {
    const aTime = a.lastMessage?.createdAt || a.createdAt;
    const bTime = b.lastMessage?.createdAt || b.createdAt;
    return bTime - aTime;
  });
  return c.json({ rooms });
});

app.post('/api/rooms', async (c) => {
  const user = requireUser(c);
  const body = await c.req.json().catch(() => ({}));
  const kind = body.kind === 'direct' ? 'direct' : 'group';
  const name = cleanName(body.name, kind === 'direct' ? 'Direct chat' : 'New group');
  const passphrase = body.passphrase ? String(body.passphrase) : '';

  const room = {
    id: id(),
    name,
    kind,
    invite_code: inviteCode(),
    passphrase_hash: passphrase ? await hashSecret(passphrase) : null,
    created_by: user.id,
    created_at: now(),
  };

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO rooms (id, name, kind, invite_code, passphrase_hash, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      room.id,
      room.name,
      room.kind,
      room.invite_code,
      room.passphrase_hash,
      room.created_by,
      room.created_at,
    ),
    c.env.DB.prepare(
      `INSERT INTO members (room_id, user_id, role, joined_at, last_read_at)
       VALUES (?, ?, 'owner', ?, ?)`,
    ).bind(room.id, user.id, room.created_at, room.created_at),
  ]);

  const hydrated = await hydrateRoom(
    c.env.DB,
    { ...room, role: 'owner', last_read_at: room.created_at },
    user.id,
  );
  return c.json({ room: hydrated }, 201);
});

app.get('/api/rooms/:id', async (c) => {
  const user = requireUser(c);
  const membership = await getMembership(c.env.DB, c.req.param('id'), user.id);
  if (!membership) throw bad('Chat not found', 404);
  const room = await getRoomById(c.env.DB, c.req.param('id'));
  return c.json({ room: await hydrateRoom(c.env.DB, { ...room, ...membership }, user.id) });
});

/* ---------------- room keys ---------------- */

app.get('/api/rooms/:id/key', async (c) => {
  const user = requireUser(c);
  if (!(await isMember(c.env.DB, c.req.param('id'), user.id))) {
    throw bad('Chat not found', 404);
  }
  const row = await c.env.DB.prepare(
    'SELECT wrapped_key FROM room_keys WHERE room_id = ? AND user_id = ?',
  )
    .bind(c.req.param('id'), user.id)
    .first();
  return c.json({ wrapped: row?.wrapped_key || null });
});

app.put('/api/rooms/:id/key', async (c) => {
  const user = requireUser(c);
  if (!(await isMember(c.env.DB, c.req.param('id'), user.id))) {
    throw bad('Chat not found', 404);
  }
  const body = await c.req.json().catch(() => ({}));
  const wrapped = typeof body.wrapped === 'string' ? body.wrapped.slice(0, 8000) : '';
  if (!wrapped) throw bad('Missing key');

  await c.env.DB.prepare(
    `INSERT INTO room_keys (room_id, user_id, wrapped_key, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(room_id, user_id) DO UPDATE SET wrapped_key = excluded.wrapped_key`,
  )
    .bind(c.req.param('id'), user.id, wrapped, now())
    .run();
  return c.json({ ok: true });
});

app.put('/api/rooms/:id/keys/:userId', async (c) => {
  const user = requireUser(c);
  const roomId = c.req.param('id');
  if (!(await isMember(c.env.DB, roomId, user.id))) throw bad('Chat not found', 404);
  if (!(await isMember(c.env.DB, roomId, c.req.param('userId')))) {
    throw bad('That person is not in this chat', 404);
  }
  const body = await c.req.json().catch(() => ({}));
  const wrapped = typeof body.wrapped === 'string' ? body.wrapped.slice(0, 8000) : '';
  if (!wrapped) throw bad('Missing key');

  const result = await c.env.DB.prepare(
    `INSERT OR IGNORE INTO room_keys (room_id, user_id, wrapped_key, created_at)
     VALUES (?, ?, ?, ?)`,
  )
    .bind(roomId, c.req.param('userId'), wrapped, now())
    .run();
  return c.json({ ok: true, stored: (result.meta?.changes || 0) > 0 });
});

/* ---------------- room management ---------------- */

app.patch('/api/rooms/:id', async (c) => {
  const user = requireUser(c);
  const membership = await getMembership(c.env.DB, c.req.param('id'), user.id);
  if (!membership) throw bad('Chat not found', 404);
  if (membership.role !== 'owner') throw bad('Only the owner can do that', 403);
  const body = await c.req.json().catch(() => ({}));
  const room = await getRoomById(c.env.DB, c.req.param('id'));
  const name = cleanName(body.name, room.name);
  await c.env.DB.prepare('UPDATE rooms SET name = ? WHERE id = ?').bind(name, room.id).run();
  await emitToRoom(c.env, room.id, 'rooms:changed', { roomId: room.id });
  return c.json({
    room: await hydrateRoom(
      c.env.DB,
      { ...(await getRoomById(c.env.DB, room.id)), ...membership },
      user.id,
    ),
  });
});

app.post('/api/rooms/:id/invite/rotate', async (c) => {
  const user = requireUser(c);
  const membership = await getMembership(c.env.DB, c.req.param('id'), user.id);
  if (!membership) throw bad('Chat not found', 404);
  if (membership.role !== 'owner') throw bad('Only the owner can do that', 403);
  const code = inviteCode();
  await c.env.DB.prepare('UPDATE rooms SET invite_code = ? WHERE id = ?')
    .bind(code, c.req.param('id'))
    .run();
  return c.json({ inviteCode: code });
});

app.post('/api/rooms/:id/passphrase', async (c) => {
  const user = requireUser(c);
  const membership = await getMembership(c.env.DB, c.req.param('id'), user.id);
  if (!membership) throw bad('Chat not found', 404);
  if (membership.role !== 'owner') throw bad('Only the owner can do that', 403);
  const body = await c.req.json().catch(() => ({}));
  const passphrase = body.passphrase ? String(body.passphrase) : '';
  await c.env.DB.prepare('UPDATE rooms SET passphrase_hash = ? WHERE id = ?')
    .bind(passphrase ? await hashSecret(passphrase) : null, c.req.param('id'))
    .run();
  return c.json({ hasPassphrase: !!passphrase });
});

app.post('/api/rooms/:id/members', async (c) => {
  const user = requireUser(c);
  const membership = await getMembership(c.env.DB, c.req.param('id'), user.id);
  if (!membership) throw bad('Chat not found', 404);
  if (membership.role !== 'owner') throw bad('Only the owner can add people', 403);

  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  const target = await getUserByEmail(c.env.DB, email);
  if (!target) {
    throw bad(
      'Nobody has a Knot account with that email yet. Share the invite link instead.',
      404,
    );
  }

  const room = await getRoomById(c.env.DB, c.req.param('id'));
  if (!(await isMember(c.env.DB, room.id, target.id))) {
    if (room.kind === 'direct' && (await listMembers(c.env.DB, room.id)).length >= 2) {
      throw bad('A direct chat only fits two people.');
    }
    await joinRoom(c.env, room, target);
  }
  return c.json({
    room: await hydrateRoom(c.env.DB, { ...room, ...membership }, user.id),
  });
});

app.post('/api/rooms/:id/leave', async (c) => {
  const user = requireUser(c);
  const membership = await getMembership(c.env.DB, c.req.param('id'), user.id);
  if (!membership) throw bad('Chat not found', 404);

  const room = await getRoomById(c.env.DB, c.req.param('id'));
  await c.env.DB.prepare('DELETE FROM members WHERE room_id = ? AND user_id = ?')
    .bind(c.req.param('id'), user.id)
    .run();
  const remaining = await listMembers(c.env.DB, c.req.param('id'));

  if (remaining.length === 0) {
    await dropRoom(c.env, room.id);
  } else if (membership.role === 'owner') {
    await c.env.DB.prepare('UPDATE members SET role = ? WHERE room_id = ? AND user_id = ?')
      .bind('owner', c.req.param('id'), remaining[0].id)
      .run();
  }

  await emitToUser(c.env, user.id, 'rooms:changed', {});
  await emitToRoom(c.env, c.req.param('id'), 'rooms:changed', { roomId: c.req.param('id') });
  if (remaining.length > 0) {
    await systemMessage(c.env, c.req.param('id'), `${user.display_name} left`);
  }
  return c.json({ ok: true });
});

app.delete('/api/rooms/:id', async (c) => {
  const user = requireUser(c);
  const membership = await getMembership(c.env.DB, c.req.param('id'), user.id);
  if (!membership) throw bad('Chat not found', 404);
  if (membership.role !== 'owner') throw bad('Only the owner can delete this chat', 403);

  const members = await listMembers(c.env.DB, c.req.param('id'));
  await dropRoom(c.env, c.req.param('id'));
  for (const member of members) {
    await emitToUser(c.env, member.id, 'room:deleted', { roomId: c.req.param('id') });
    await emitToUser(c.env, member.id, 'rooms:changed', {});
  }
  return c.json({ ok: true });
});

async function dropRoom(env, roomId) {
  const { results } = await env.DB.prepare('SELECT id FROM files WHERE room_id = ?')
    .bind(roomId)
    .all();
  for (const row of results || []) {
    await env.FILES.delete(row.id).catch(() => {});
  }
  await env.DB.batch([
    env.DB.prepare(
      'DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE room_id = ?)',
    ).bind(roomId),
    env.DB.prepare('DELETE FROM messages WHERE room_id = ?').bind(roomId),
    env.DB.prepare('DELETE FROM files WHERE room_id = ?').bind(roomId),
    env.DB.prepare('DELETE FROM room_keys WHERE room_id = ?').bind(roomId),
    env.DB.prepare('DELETE FROM members WHERE room_id = ?').bind(roomId),
    env.DB.prepare('DELETE FROM rooms WHERE id = ?').bind(roomId),
  ]);
}

/* ---------------- invite links ---------------- */

app.get('/api/invite/:code', async (c) => {
  const room = await getRoomByCode(c.env.DB, c.req.param('code'));
  if (!room) throw bad('This invite link is not valid any more.', 404);

  const members = await listMembers(c.env.DB, room.id);
  const creator = room.created_by ? await getUserById(c.env.DB, room.created_by) : null;

  return c.json({
    invite: {
      code: room.invite_code,
      roomName: room.kind === 'direct' ? creator?.display_name || 'Direct chat' : room.name,
      kind: room.kind,
      hasPassphrase: !!room.passphrase_hash,
      memberCount: members.length,
      full: room.kind === 'direct' && members.length >= 2,
      members: members.slice(0, 5).map((m) => ({
        displayName: m.display_name,
        avatarHue: m.avatar_hue,
      })),
    },
  });
});

app.post('/api/invite/:code/join', async (c) => {
  const room = await getRoomByCode(c.env.DB, c.req.param('code'));
  if (!room) throw bad('This invite link is not valid any more.', 404);

  const body = await c.req.json().catch(() => ({}));
  const passphrase = String(body.passphrase || '');
  if (room.passphrase_hash && !(await verifySecret(passphrase, room.passphrase_hash))) {
    const err = bad('That passphrase is not right.', 403);
    err.code = 'bad_passphrase';
    throw err;
  }

  const publicKey =
    typeof body.publicKey === 'string' && body.publicKey.length <= 4000 ? body.publicKey : null;

  let user = c.get('user');
  let token = null;

  if (user && (await isMember(c.env.DB, room.id, user.id))) {
    if (publicKey && !user.public_key) {
      await c.env.DB.prepare('UPDATE users SET public_key = ? WHERE id = ?')
        .bind(publicKey, user.id)
        .run();
      user = await getUserById(c.env.DB, user.id);
    }
    const membership = await getMembership(c.env.DB, room.id, user.id);
    return c.json({
      room: await hydrateRoom(c.env.DB, { ...room, ...membership }, user.id),
      user: publicUser(user),
      token: null,
      alreadyMember: true,
    });
  }

  const members = await listMembers(c.env.DB, room.id);
  if (room.kind === 'direct' && members.length >= 2) {
    throw bad('This direct chat already has two people in it.', 403);
  }

  if (!user) {
    const displayName = cleanName(body.displayName);
    if (!displayName) throw bad('Choose a display name to join.');
    const guest = {
      id: id(),
      email: null,
      password_hash: null,
      display_name: displayName,
      avatar_hue: hueFor(displayName),
      is_guest: 1,
      public_key: publicKey,
      sealed_private_key: null,
      created_at: now(),
    };
    await c.env.DB.prepare(
      `INSERT INTO users
         (id, email, password_hash, display_name, avatar_hue, is_guest, public_key, sealed_private_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        guest.id,
        guest.email,
        guest.password_hash,
        guest.display_name,
        guest.avatar_hue,
        guest.is_guest,
        guest.public_key,
        guest.sealed_private_key,
        guest.created_at,
      )
      .run();
    user = guest;
    token = await signToken(secret(c.env), { sub: user.id });
  } else if (publicKey && !user.public_key) {
    await c.env.DB.prepare('UPDATE users SET public_key = ? WHERE id = ?')
      .bind(publicKey, user.id)
      .run();
    user = await getUserById(c.env.DB, user.id);
  }

  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO members (room_id, user_id, role, joined_at, last_read_at)
     VALUES (?, ?, 'member', ?, 0)`,
  )
    .bind(room.id, user.id, now())
    .run();

  await emitToUser(c.env, user.id, 'room:new', { roomId: room.id });
  await emitToUser(c.env, user.id, 'rooms:changed', {});
  await emitToRoom(c.env, room.id, 'rooms:changed', { roomId: room.id });
  await systemMessage(c.env, room.id, `${user.display_name} joined`);

  if (token) {
    setCookie(c, COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: true,
      path: '/',
      maxAge: TOKEN_TTL_SEC,
    });
  }

  const membership = await getMembership(c.env.DB, room.id, user.id);
  return c.json(
    {
      token,
      user: publicUser(user, { withEmail: !token }),
      room: await hydrateRoom(c.env.DB, { ...room, ...membership }, user.id),
    },
    token ? 201 : 200,
  );
});

/* ---------------- messages ---------------- */

app.get('/api/rooms/:id/messages', async (c) => {
  const user = requireUser(c);
  const roomId = c.req.param('id');
  if (!(await isMember(c.env.DB, roomId, user.id))) throw bad('Chat not found', 404);

  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 40, 1), 100);
  const before = Number(c.req.query('before')) || now() + 1;
  const page = await listMessages(c.env.DB, roomId, { limit, before });
  return c.json(page);
});

app.post('/api/rooms/:id/messages', async (c) => {
  const user = requireUser(c);
  const roomId = c.req.param('id');
  if (!(await isMember(c.env.DB, roomId, user.id))) throw bad('Chat not found', 404);

  const body = await c.req.json().catch(() => ({}));
  const requested = ALL_TYPES.has(body.type) ? body.type : 'text';
  const type = requested === 'system' ? 'text' : requested;
  const clientId = body.clientId ? String(body.clientId).slice(0, 80) : null;

  if (clientId) {
    const existing = await c.env.DB.prepare(
      'SELECT * FROM messages WHERE room_id = ? AND client_id = ?',
    )
      .bind(roomId, clientId)
      .first();
    if (existing) {
      return c.json({ message: await hydrateMessage(c.env.DB, existing), duplicate: true });
    }
  }

  const text = typeof body.body === 'string' ? body.body.slice(0, 60000) : '';
  let fileId = null;

  if (FILE_TYPES.has(type)) {
    if (!body.fileId) throw bad('Missing attachment');
    const file = await getFileById(c.env.DB, String(body.fileId));
    if (!file || file.room_id !== roomId || file.uploader_id !== user.id) {
      throw bad('That attachment is not available here');
    }
    fileId = file.id;
  }
  if (!text) throw bad('Message is empty');

  let replyTo = null;
  if (body.replyTo) {
    const parent = await getMessageById(c.env.DB, String(body.replyTo));
    if (parent && parent.room_id === roomId) replyTo = parent.id;
  }

  const message = {
    id: id(),
    room_id: roomId,
    sender_id: user.id,
    type,
    body: text,
    file_id: fileId,
    reply_to: replyTo,
    client_id: clientId,
    created_at: now(),
    edited_at: null,
    deleted: 0,
  };

  await c.env.DB.prepare(
    `INSERT INTO messages
       (id, room_id, sender_id, type, body, file_id, reply_to, client_id, created_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  )
    .bind(
      message.id,
      message.room_id,
      message.sender_id,
      message.type,
      message.body,
      message.file_id,
      message.reply_to,
      message.client_id,
      message.created_at,
    )
    .run();

  await touchRead(c.env.DB, roomId, user.id, message.created_at);
  const hydrated = await hydrateMessage(c.env.DB, message);
  await broadcastMessage(c.env, hydrated);
  return c.json({ message: hydrated }, 201);
});

app.post('/api/messages/:id/react', async (c) => {
  const user = requireUser(c);
  const message = await getMessageById(c.env.DB, c.req.param('id'));
  if (!message || !(await isMember(c.env.DB, message.room_id, user.id))) {
    throw bad('Message not found', 404);
  }

  const body = await c.req.json().catch(() => ({}));
  const emoji = String(body.emoji || '').trim().slice(0, 16);
  if (!emoji) throw bad('Pick an emoji');

  const existing = await c.env.DB.prepare(
    'SELECT 1 AS ok FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
  )
    .bind(message.id, user.id, emoji)
    .first();

  if (existing) {
    await c.env.DB.prepare(
      'DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
    )
      .bind(message.id, user.id, emoji)
      .run();
  } else {
    await c.env.DB.prepare(
      'INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)',
    )
      .bind(message.id, user.id, emoji, now())
      .run();
  }

  const hydrated = await hydrateMessage(c.env.DB, message);
  await broadcastMessageUpdate(c.env, hydrated);
  return c.json({ message: hydrated });
});

app.patch('/api/messages/:id', async (c) => {
  const user = requireUser(c);
  const message = await getMessageById(c.env.DB, c.req.param('id'));
  if (!message || message.deleted) throw bad('Message not found', 404);
  if (message.sender_id !== user.id) throw bad('Not your message', 403);
  if (!TEXT_TYPES.has(message.type)) throw bad('Only text can be edited');

  const body = await c.req.json().catch(() => ({}));
  const text = String(body.body || '').slice(0, 60000);
  if (!text) throw bad('Message is empty');

  await c.env.DB.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?')
    .bind(text, now(), message.id)
    .run();
  const hydrated = await hydrateMessage(c.env.DB, await getMessageById(c.env.DB, message.id));
  await broadcastMessageUpdate(c.env, hydrated);
  return c.json({ message: hydrated });
});

app.delete('/api/messages/:id', async (c) => {
  const user = requireUser(c);
  const message = await getMessageById(c.env.DB, c.req.param('id'));
  if (!message) throw bad('Message not found', 404);
  const membership = await getMembership(c.env.DB, message.room_id, user.id);
  if (!membership) throw bad('Message not found', 404);
  if (message.sender_id !== user.id && membership.role !== 'owner') {
    throw bad('You can only delete your own messages', 403);
  }

  await c.env.DB.prepare('UPDATE messages SET deleted = 1, body = NULL WHERE id = ?')
    .bind(message.id)
    .run();
  const hydrated = await hydrateMessage(c.env.DB, await getMessageById(c.env.DB, message.id));
  await broadcastMessageUpdate(c.env, hydrated);
  return c.json({ message: hydrated });
});

app.post('/api/rooms/:id/read', async (c) => {
  const user = requireUser(c);
  const roomId = c.req.param('id');
  if (!(await isMember(c.env.DB, roomId, user.id))) throw bad('Chat not found', 404);
  const body = await c.req.json().catch(() => ({}));
  const at = Number(body.at) || now();
  await touchRead(c.env.DB, roomId, user.id, at);
  await emitToRoom(c.env, roomId, 'read:update', { roomId, userId: user.id, at });
  return c.json({ ok: true });
});

/* ---------------- attachments ---------------- */

app.post('/api/upload', async (c) => {
  const user = requireUser(c);
  let form;
  try {
    form = await c.req.formData();
  } catch {
    throw bad('No file received');
  }
  const file = form.get('file');
  if (!file || typeof file === 'string') throw bad('No file received');
  if (file.size > MAX_UPLOAD_BYTES) throw bad('Files can be up to 20 MB.', 413);

  const roomId = String(form.get('roomId') || '');
  if (!(await isMember(c.env.DB, roomId, user.id))) {
    throw bad('You are not in that chat', 403);
  }

  const fileId = id();
  const bytes = await file.arrayBuffer();
  await c.env.FILES.put(fileId, bytes);
  const record = {
    id: fileId,
    room_id: roomId,
    uploader_id: user.id,
    name: 'encrypted',
    mime: 'application/octet-stream',
    size: file.size,
    path: fileId,
    created_at: now(),
  };
  await c.env.DB.prepare(
    `INSERT INTO files (id, room_id, uploader_id, name, mime, size, path, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      record.id,
      record.room_id,
      record.uploader_id,
      record.name,
      record.mime,
      record.size,
      record.path,
      record.created_at,
    )
    .run();

  return c.json({ file: publicFile(record) }, 201);
});

app.get('/api/files/:id', async (c) => {
  const user = requireUser(c);
  const file = await getFileById(c.env.DB, c.req.param('id'));
  if (!file) throw bad('File not found', 404);
  if (!(await isMember(c.env.DB, file.room_id, user.id))) {
    throw bad('File not found', 404);
  }

  const object = await c.env.FILES.get(file.id, { type: 'arrayBuffer' });
  if (!object) throw bad('File not found', 404);

  return new Response(object, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=31536000, immutable',
      'Content-Disposition': 'attachment; filename="encrypted.bin"',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
});

/* ---------------- realtime + static ---------------- */

app.get('/ws', (c) =>
  c.env.ROOMS.get(c.env.ROOMS.idFromName('global')).fetch(c.req.raw),
);

app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

app.get('*', async (c) => {
  const url = new URL(c.req.url);
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/ws')) {
    return c.notFound();
  }
  const res = await c.env.ASSETS.fetch(c.req.raw);
  const headers = new Headers(res.headers);
  const type = headers.get('content-type') || '';
  if (type.includes('text/html')) {
    headers.set('Content-Security-Policy', CSP);
    headers.set('Cache-Control', 'no-cache');
  }
  return new Response(res.body, { status: res.status, headers });
});

/* ---------------- errors ---------------- */

app.onError((err, c) => {
  const status = err?.status && err.status >= 400 ? err.status : 500;
  if (status === 500) console.error('[knot-worker]', err);
  return c.json({ error: status === 500 ? 'Something went wrong.' : err.message }, status);
});

/* ---------------- scheduled cleanup ---------------- */

async function cleanupOrphanUploads(env) {
  const cutoff = now() - 1000 * 60 * 60 * 6;
  const { results } = await env.DB.prepare(
    `SELECT f.id FROM files f
     LEFT JOIN messages m ON m.file_id = f.id
     WHERE f.created_at < ? AND m.id IS NULL`,
  )
    .bind(cutoff)
    .all();
  for (const row of results || []) {
    await env.FILES.delete(row.id).catch(() => {});
    await env.DB.prepare('DELETE FROM files WHERE id = ?').bind(row.id).run();
  }
}

export default {
  fetch: app.fetch,
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(cleanupOrphanUploads(env));
  },
};
