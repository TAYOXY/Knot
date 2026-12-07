/*
 * D1 data access and JSON serialisation for the Worker.
 *
 * The shapes match `server/src/db.js` exactly so the same web client (and the
 * same tests) work against either backend.
 */

export function publicUser(row, { withEmail = false, withKeys = false } = {}) {
  if (!row) return null;
  const user = {
    id: row.id,
    displayName: row.display_name,
    avatarHue: row.avatar_hue,
    isGuest: !!row.is_guest,
    email: withEmail ? row.email || null : null,
    lastSeenAt: row.last_seen_at || 0,
  };
  if (withKeys) user.publicKey = row.public_key || null;
  return user;
}

export function publicFile(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    mime: row.mime,
    size: row.size,
    url: `/api/files/${row.id}`,
  };
}

/* ---------------- user / room lookups ---------------- */

export const getUserById = (db, userId) =>
  db.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();

export const getUserByEmail = (db, email) =>
  db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();

export const getRoomById = (db, roomId) =>
  db.prepare('SELECT * FROM rooms WHERE id = ?').bind(roomId).first();

export const getRoomByCode = (db, code) =>
  db.prepare('SELECT * FROM rooms WHERE invite_code = ?').bind(code).first();

export const getMembership = (db, roomId, userId) =>
  db.prepare('SELECT * FROM members WHERE room_id = ? AND user_id = ?').bind(roomId, userId).first();

export const getMessageById = (db, messageId) =>
  db.prepare('SELECT * FROM messages WHERE id = ?').bind(messageId).first();

export const getFileById = (db, fileId) =>
  db.prepare('SELECT * FROM files WHERE id = ?').bind(fileId).first();

export const listMembers = (db, roomId) =>
  db
    .prepare(
      `SELECT m.role, m.joined_at, m.last_read_at, u.*
       FROM members m JOIN users u ON u.id = m.user_id
       WHERE m.room_id = ?
       ORDER BY m.joined_at ASC`,
    )
    .bind(roomId)
    .all()
    .then((r) => r.results || []);

export const listRoomsFor = (db, userId) =>
  db
    .prepare(
      `SELECT r.*, m.last_read_at, m.role
       FROM members m JOIN rooms r ON r.id = m.room_id
       WHERE m.user_id = ?
       ORDER BY r.created_at DESC`,
    )
    .bind(userId)
    .all()
    .then((r) => r.results || []);

export const listRoomIdsFor = (db, userId) =>
  db
    .prepare('SELECT room_id FROM members WHERE user_id = ?')
    .bind(userId)
    .all()
    .then((r) => (r.results || []).map((row) => row.room_id));

/* ---------------- message hydration ---------------- */

const MESSAGE_COLUMNS = `
  m.*,
  u.id AS s_id, u.display_name AS s_name, u.avatar_hue AS s_hue, u.is_guest AS s_guest,
  f.id AS f_id, f.name AS f_name, f.mime AS f_mime, f.size AS f_size
`;

const MESSAGE_FROM = `
  FROM messages m
  LEFT JOIN users u ON u.id = m.sender_id
  LEFT JOIN files f ON f.id = m.file_id
`;

function senderFromRow(row) {
  if (!row.s_id) return null;
  return {
    id: row.s_id,
    displayName: row.s_name,
    avatarHue: row.s_hue,
    isGuest: !!row.s_guest,
    email: null,
  };
}

function fileFromRow(row) {
  if (!row.f_id) return null;
  return {
    id: row.f_id,
    name: row.f_name,
    mime: row.f_mime,
    size: row.f_size,
    url: `/api/files/${row.f_id}`,
  };
}

function groupReactions(rows, messageId) {
  const grouped = new Map();
  for (const row of rows || []) {
    if (row.message_id !== messageId) continue;
    if (!grouped.has(row.emoji)) grouped.set(row.emoji, []);
    grouped.get(row.emoji).push(row.user_id);
  }
  return [...grouped.entries()].map(([emoji, users]) => ({
    emoji,
    count: users.length,
    userIds: users,
  }));
}

function publicMessage(row, { reactions = [], replyTo = null } = {}) {
  return {
    id: row.id,
    roomId: row.room_id,
    clientId: row.client_id || null,
    type: row.type,
    body: row.deleted ? '' : row.body,
    file: row.deleted ? null : fileFromRow(row),
    replyTo,
    sender: senderFromRow(row),
    createdAt: row.created_at,
    editedAt: row.edited_at || null,
    deleted: !!row.deleted,
    reactions,
  };
}

/** Reaction rows for a set of message ids, in one query. */
async function reactionsFor(db, ids) {
  if (!ids.length) return new Map();
  const marks = ids.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT message_id, user_id, emoji FROM reactions WHERE message_id IN (${marks})`)
    .bind(...ids)
    .all();
  const map = new Map();
  for (const row of results || []) {
    if (!map.has(row.message_id)) map.set(row.message_id, []);
    map.get(row.message_id).push(row);
  }
  return map;
}

/** Parent messages (with their sender) for a set of reply ids. */
async function parentsFor(db, ids) {
  if (!ids.length) return new Map();
  const marks = ids.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT ${MESSAGE_COLUMNS} ${MESSAGE_FROM} WHERE m.id IN (${marks})`,
    )
    .bind(...ids)
    .all();
  const map = new Map();
  for (const row of results || []) map.set(row.id, row);
  return map;
}

function replyFromParent(parent) {
  if (!parent) return null;
  return {
    id: parent.id,
    senderName: parent.s_name || 'Unknown',
    type: parent.type,
    body: parent.deleted ? '' : parent.body,
    deleted: !!parent.deleted,
  };
}

const selectMessageRows = async (db, rows, { withReply = true } = {}) => {
  const ids = rows.map((row) => row.id);
  const replies = rows.map((row) => row.reply_to).filter(Boolean);
  const [reactions, parents] = await Promise.all([
    reactionsFor(db, ids),
    withReply ? parentsFor(db, [...new Set(replies)]) : Promise.resolve(new Map()),
  ]);
  return rows.map((row) =>
    publicMessage(row, {
      reactions: groupReactions(reactions.get(row.id), row.id),
      replyTo: withReply && row.reply_to ? replyFromParent(parents.get(row.reply_to)) : null,
    }),
  );
};

export async function hydrateMessage(db, row, { withReply = true } = {}) {
  if (!row) return null;
  let full = row;
  if (row.s_id === undefined) {
    full = await db
      .prepare(`SELECT ${MESSAGE_COLUMNS} ${MESSAGE_FROM} WHERE m.id = ?`)
      .bind(row.id)
      .first();
    if (!full) return null;
  }
  const [message] = await selectMessageRows(db, [full], { withReply });
  return message;
}

export async function listMessages(db, roomId, { limit = 40, before = Date.now() + 1 } = {}) {
  const { results } = await db
    .prepare(
      `SELECT ${MESSAGE_COLUMNS} ${MESSAGE_FROM}
       WHERE m.room_id = ? AND m.created_at < ?
       ORDER BY m.created_at DESC LIMIT ?`,
    )
    .bind(roomId, before, limit + 1)
    .all();
  const rows = results || [];
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  return { messages: await selectMessageRows(db, page), hasMore };
}

async function lastMessageFor(db, roomId) {
  const row = await db
    .prepare(
      `SELECT ${MESSAGE_COLUMNS} ${MESSAGE_FROM}
       WHERE m.room_id = ? AND m.deleted = 0
       ORDER BY m.created_at DESC LIMIT 1`,
    )
    .bind(roomId)
    .first();
  if (!row) return null;
  const [message] = await selectMessageRows(db, [row], { withReply: false });
  return message;
}

/* ---------------- room hydration ---------------- */

export async function hydrateRoom(db, row, viewerId) {
  if (!row) return null;
  const [members, keyRows, last, unreadRow] = await Promise.all([
    listMembers(db, row.id),
    db
      .prepare('SELECT user_id FROM room_keys WHERE room_id = ?')
      .bind(row.id)
      .all()
      .then((r) => r.results || []),
    lastMessageFor(db, row.id),
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM messages
         WHERE room_id = ? AND created_at > ? AND sender_id <> ? AND deleted = 0`,
      )
      .bind(row.id, row.last_read_at || 0, viewerId)
      .first(),
  ]);

  const keyHolders = new Set(keyRows.map((r) => r.user_id));
  const other = members.find((m) => m.id !== viewerId);
  const name = row.kind === 'direct' && other ? other.display_name : row.name;

  return {
    id: row.id,
    name,
    kind: row.kind,
    inviteCode: row.invite_code,
    hasPassphrase: !!row.passphrase_hash,
    createdAt: row.created_at,
    role: row.role || 'member',
    members: members.map((m) => ({
      ...publicUser(m, { withKeys: true }),
      hasKey: keyHolders.has(m.id),
      role: m.role,
      lastReadAt: m.last_read_at,
      joinedAt: m.joined_at,
    })),
    lastMessage: last,
    unread: unreadRow?.n || 0,
    lastReadAt: row.last_read_at || 0,
  };
}

export async function touchRead(db, roomId, userId, at) {
  await db
    .prepare(
      `UPDATE members SET last_read_at = ?
       WHERE room_id = ? AND user_id = ? AND last_read_at < ?`,
    )
    .bind(at, roomId, userId, at)
    .run();
}

/* ---------------- realtime bridge ---------------- */

/**
 * One Durable Object instance holds every socket. The suffix is bumped when a
 * deployed release must start a fresh instance instead of reusing a warm one.
 */
export const HUB_NAME = 'global-v3';

export function getHub(env) {
  return env.ROOMS.get(env.ROOMS.idFromName(HUB_NAME));
}

async function post(env, body) {
  try {
    await getHub(env).fetch('https://hub.internal/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    /* nobody listening is fine */
  }
}

export const emitToRoom = (env, roomId, event, data) =>
  post(env, { scope: 'room', roomId, event, data });

export const emitToUser = (env, userId, event, data) =>
  post(env, { scope: 'user', userId, event, data });

export const broadcastMessage = (env, message) =>
  emitToRoom(env, message.roomId, 'message:new', { message });

export const broadcastMessageUpdate = (env, message) =>
  emitToRoom(env, message.roomId, 'message:update', { message });
