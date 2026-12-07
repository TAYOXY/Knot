import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { UPLOAD_DIR } from '../config.js';
import { db, hydrateRoom, hydrateMessage, publicUser, q } from '../db.js';
import { requireAuth, setAuthCookie } from '../auth.js';
import { emitToRoom, emitToUser } from '../realtime.js';
import {
  cleanName,
  hashSecret,
  hueFor,
  id,
  inviteCode,
  now,
  signToken,
  verifySecret,
} from '../util.js';

const router = Router();

const isMember = (roomId, userId) => !!q.membership().get(roomId, userId);

function systemMessage(roomId, text) {
  const message = {
    id: id(),
    room_id: roomId,
    sender_id: 'system',
    type: 'system',
    body: text,
    created_at: now(),
  };
  db.prepare(
    `INSERT INTO messages (id, room_id, sender_id, type, body, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(message.id, message.room_id, message.sender_id, message.type, message.body, message.created_at);
  const hydrated = hydrateMessage(
    { ...message, client_id: null, file_id: null, reply_to: null, edited_at: null, deleted: 0 },
    { withReply: false },
  );
  emitToRoom(roomId, 'message:new', { message: hydrated });
  return hydrated;
}

function joinRoom(room, user) {
  db.prepare(
    'INSERT OR IGNORE INTO members (room_id, user_id, role, joined_at, last_read_at) VALUES (?, ?, ?, ?, 0)',
  ).run(room.id, user.id, 'member', now());
  emitToUser(user.id, 'room:new', { roomId: room.id });
  emitToUser(user.id, 'rooms:changed', {});
  emitToRoom(room.id, 'rooms:changed', { roomId: room.id });
  return systemMessage(room.id, `${user.display_name} joined`);
}

/* ---------------- room list ---------------- */

router.get('/rooms', requireAuth, (req, res) => {
  const rows = q.roomsOf().all(req.user.id);
  const rooms = rows.map((row) => hydrateRoom(row, req.user.id));
  rooms.sort((a, b) => {
    const aTime = a.lastMessage?.createdAt || a.createdAt;
    const bTime = b.lastMessage?.createdAt || b.createdAt;
    return bTime - aTime;
  });
  res.json({ rooms });
});

/* ---------------- create ---------------- */

router.post('/rooms', requireAuth, (req, res) => {
  const kind = req.body?.kind === 'direct' ? 'direct' : 'group';
  const name = cleanName(req.body?.name, kind === 'direct' ? 'Direct chat' : 'New group');
  const passphrase = req.body?.passphrase ? String(req.body.passphrase) : '';

  const room = {
    id: id(),
    name,
    kind,
    invite_code: inviteCode(),
    passphrase_hash: passphrase ? hashSecret(passphrase) : null,
    created_by: req.user.id,
    created_at: now(),
  };

  db.prepare(
    `INSERT INTO rooms (id, name, kind, invite_code, passphrase_hash, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    room.id,
    room.name,
    room.kind,
    room.invite_code,
    room.passphrase_hash,
    room.created_by,
    room.created_at,
  );
  db.prepare(
    'INSERT INTO members (room_id, user_id, role, joined_at, last_read_at) VALUES (?, ?, ?, ?, ?)',
  ).run(room.id, req.user.id, 'owner', room.created_at, room.created_at);

  const full = q.roomById().get(room.id);
  const hydrated = hydrateRoom({ ...full, role: 'owner', last_read_at: room.created_at }, req.user.id);
  res.status(201).json({ room: hydrated });
});

/* ---------------- single room ---------------- */

router.get('/rooms/:id', requireAuth, (req, res) => {
  const membership = q.membership().get(req.params.id, req.user.id);
  if (!membership) return res.status(404).json({ error: 'Chat not found' });
  const room = q.roomById().get(req.params.id);
  res.json({ room: hydrateRoom({ ...room, ...membership }, req.user.id) });
});

/* ---------------- room encryption keys ---------------- */

/** Our own copy of the room key, wrapped for our identity key. */
router.get('/rooms/:id/key', requireAuth, (req, res) => {
  if (!isMember(req.params.id, req.user.id)) {
    return res.status(404).json({ error: 'Chat not found' });
  }
  const row = db
    .prepare('SELECT wrapped_key FROM room_keys WHERE room_id = ? AND user_id = ?')
    .get(req.params.id, req.user.id);
  res.json({ wrapped: row?.wrapped_key || null });
});

/** Store the copy of the room key that only we can open. */
router.put('/rooms/:id/key', requireAuth, (req, res) => {
  if (!isMember(req.params.id, req.user.id)) {
    return res.status(404).json({ error: 'Chat not found' });
  }
  const wrapped = typeof req.body?.wrapped === 'string' ? req.body.wrapped.slice(0, 8000) : '';
  if (!wrapped) return res.status(400).json({ error: 'Missing key' });

  db.prepare(
    `INSERT INTO room_keys (room_id, user_id, wrapped_key, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(room_id, user_id) DO UPDATE SET wrapped_key = excluded.wrapped_key`,
  ).run(req.params.id, req.user.id, wrapped, now());
  res.json({ ok: true });
});

/** Hand a wrapped room key to another member (it is still opaque to us). */
router.put('/rooms/:id/keys/:userId', requireAuth, (req, res) => {
  if (!isMember(req.params.id, req.user.id)) {
    return res.status(404).json({ error: 'Chat not found' });
  }
  if (!isMember(req.params.id, req.params.userId)) {
    return res.status(404).json({ error: 'That person is not in this chat' });
  }
  const wrapped = typeof req.body?.wrapped === 'string' ? req.body.wrapped.slice(0, 8000) : '';
  if (!wrapped) return res.status(400).json({ error: 'Missing key' });

  // Never overwrite: everyone's copy should be the same room key, so the
  // first delivery wins and later members cannot swap it out.
  const inserted = db
    .prepare(
      `INSERT OR IGNORE INTO room_keys (room_id, user_id, wrapped_key, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(req.params.id, req.params.userId, wrapped, now());
  res.json({ ok: true, stored: inserted.changes > 0 });
});

router.patch('/rooms/:id', requireAuth, (req, res) => {
  const membership = q.membership().get(req.params.id, req.user.id);
  if (!membership) return res.status(404).json({ error: 'Chat not found' });
  if (membership.role !== 'owner') return res.status(403).json({ error: 'Only the owner can do that' });

  const room = q.roomById().get(req.params.id);
  const name = cleanName(req.body?.name, room.name);
  db.prepare('UPDATE rooms SET name = ? WHERE id = ?').run(name, room.id);
  emitToRoom(room.id, 'rooms:changed', { roomId: room.id });
  res.json({ room: hydrateRoom({ ...q.roomById().get(room.id), ...membership }, req.user.id) });
});

router.post('/rooms/:id/invite/rotate', requireAuth, (req, res) => {
  const membership = q.membership().get(req.params.id, req.user.id);
  if (!membership) return res.status(404).json({ error: 'Chat not found' });
  if (membership.role !== 'owner') return res.status(403).json({ error: 'Only the owner can do that' });

  const code = inviteCode();
  db.prepare('UPDATE rooms SET invite_code = ? WHERE id = ?').run(code, req.params.id);
  res.json({ inviteCode: code });
});

router.post('/rooms/:id/passphrase', requireAuth, (req, res) => {
  const membership = q.membership().get(req.params.id, req.user.id);
  if (!membership) return res.status(404).json({ error: 'Chat not found' });
  if (membership.role !== 'owner') return res.status(403).json({ error: 'Only the owner can do that' });
  const passphrase = req.body?.passphrase ? String(req.body.passphrase) : '';
  db.prepare('UPDATE rooms SET passphrase_hash = ? WHERE id = ?').run(
    passphrase ? hashSecret(passphrase) : null,
    req.params.id,
  );
  res.json({ hasPassphrase: !!passphrase });
});

/* ---------------- add by email ---------------- */

router.post('/rooms/:id/members', requireAuth, (req, res) => {
  const membership = q.membership().get(req.params.id, req.user.id);
  if (!membership) return res.status(404).json({ error: 'Chat not found' });
  if (membership.role !== 'owner') return res.status(403).json({ error: 'Only the owner can add people' });

  const email = String(req.body?.email || '').trim().toLowerCase();
  const user = q.userByEmail().get(email);
  if (!user) {
    return res.status(404).json({
      error: 'Nobody has a Knot account with that email yet. Share the invite link instead.',
      code: 'no_account',
    });
  }

  const room = q.roomById().get(req.params.id);
  if (!isMember(room.id, user.id)) {
    if (room.kind === 'direct' && q.membersOf().all(room.id).length >= 2) {
      return res.status(400).json({ error: 'A direct chat only fits two people.' });
    }
    joinRoom(room, user);
  }
  res.json({ room: hydrateRoom({ ...room, ...membership }, req.user.id) });
});

/* ---------------- leave / delete ---------------- */

router.post('/rooms/:id/leave', requireAuth, (req, res) => {
  const membership = q.membership().get(req.params.id, req.user.id);
  if (!membership) return res.status(404).json({ error: 'Chat not found' });

  const room = q.roomById().get(req.params.id);
  db.prepare('DELETE FROM members WHERE room_id = ? AND user_id = ?').run(req.params.id, req.user.id);
  const remaining = q.membersOf().all(req.params.id);

  if (remaining.length === 0) {
    dropRoom(room.id);
  } else if (membership.role === 'owner') {
    db.prepare('UPDATE members SET role = ? WHERE room_id = ? AND user_id = ?').run(
      'owner',
      req.params.id,
      remaining[0].id,
    );
  }

  emitToUser(req.user.id, 'rooms:changed', {});
  emitToRoom(req.params.id, 'rooms:changed', { roomId: req.params.id });
  if (remaining.length > 0) systemMessage(req.params.id, `${req.user.display_name} left`);
  res.json({ ok: true });
});

router.delete('/rooms/:id', requireAuth, (req, res) => {
  const membership = q.membership().get(req.params.id, req.user.id);
  if (!membership) return res.status(404).json({ error: 'Chat not found' });
  if (membership.role !== 'owner') return res.status(403).json({ error: 'Only the owner can delete this chat' });

  const members = q.membersOf().all(req.params.id);
  dropRoom(req.params.id);
  for (const m of members) {
    emitToUser(m.id, 'room:deleted', { roomId: req.params.id });
    emitToUser(m.id, 'rooms:changed', {});
  }
  res.json({ ok: true });
});

function dropRoom(roomId) {
  const files = db.prepare('SELECT path FROM files WHERE room_id = ?').all(roomId);
  for (const f of files) {
    try {
      fs.unlinkSync(path.join(UPLOAD_DIR, f.path));
    } catch {
      /* already gone */
    }
  }
  db.prepare('DELETE FROM rooms WHERE id = ?').run(roomId);
}

/* ---------------- invite links (public) ---------------- */

router.get('/invite/:code', (req, res) => {
  const room = q.roomByCode().get(req.params.code);
  if (!room) return res.status(404).json({ error: 'This invite link is not valid any more.' });

  const members = q.membersOf().all(room.id);
  const creator = db.prepare('SELECT display_name FROM users WHERE id = ?').get(room.created_by);

  res.json({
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

router.post('/invite/:code/join', (req, res) => {
  const room = q.roomByCode().get(req.params.code);
  if (!room) return res.status(404).json({ error: 'This invite link is not valid any more.' });

  const passphrase = String(req.body?.passphrase || '');
  if (room.passphrase_hash && !verifySecret(passphrase, room.passphrase_hash)) {
    return res.status(403).json({ error: 'That passphrase is not right.', code: 'bad_passphrase' });
  }

  const publicKey =
    typeof req.body?.publicKey === 'string' && req.body.publicKey.length <= 4000
      ? req.body.publicKey
      : null;

  let user = req.user;
  let token = null;

  if (user && isMember(room.id, user.id)) {
    if (publicKey && !user.public_key) {
      db.prepare('UPDATE users SET public_key = ? WHERE id = ?').run(publicKey, user.id);
      user = q.userById().get(user.id);
    }
    return res.json({
      room: hydrateRoom({ ...room, ...q.membership().get(room.id, user.id) }, user.id),
      user: publicUser(user),
      token: null,
      alreadyMember: true,
    });
  }

  const members = q.membersOf().all(room.id);
  if (room.kind === 'direct' && members.length >= 2) {
    return res.status(403).json({ error: 'This direct chat already has two people in it.' });
  }

  if (!user) {
    const displayName = cleanName(req.body?.displayName);
    if (!displayName) return res.status(400).json({ error: 'Choose a display name to join.' });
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
    db.prepare(
      `INSERT INTO users
         (id, email, password_hash, display_name, avatar_hue, is_guest, public_key, sealed_private_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      guest.id,
      guest.email,
      guest.password_hash,
      guest.display_name,
      guest.avatar_hue,
      guest.is_guest,
      guest.public_key,
      guest.sealed_private_key,
      guest.created_at,
    );
    user = guest;
    token = signToken({ sub: user.id });
  } else if (publicKey && !user.public_key) {
    db.prepare('UPDATE users SET public_key = ? WHERE id = ?').run(publicKey, user.id);
    user = q.userById().get(user.id);
  }

  db.prepare(
    'INSERT OR IGNORE INTO members (room_id, user_id, role, joined_at, last_read_at) VALUES (?, ?, ?, ?, ?)',
  ).run(room.id, user.id, 'member', now(), 0);

  emitToUser(user.id, 'room:new', { roomId: room.id });
  emitToUser(user.id, 'rooms:changed', {});
  emitToRoom(room.id, 'rooms:changed', { roomId: room.id });
  systemMessage(room.id, `${user.display_name} joined`);

  if (token) setAuthCookie(res, token);

  res.status(token ? 201 : 200).json({
    token,
    user: publicUser(user, { withEmail: !token }),
    room: hydrateRoom({ ...room, ...q.membership().get(room.id, user.id) }, user.id),
  });
});

export default router;
