import { DatabaseSync } from 'node:sqlite';
import { DB_PATH } from './config.js';

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id                 TEXT PRIMARY KEY,
    email              TEXT UNIQUE,
    password_hash      TEXT,
    display_name       TEXT NOT NULL,
    avatar_hue         INTEGER NOT NULL DEFAULT 200,
    is_guest           INTEGER NOT NULL DEFAULT 0,
    public_key         TEXT,
    sealed_private_key TEXT,
    last_seen_at       INTEGER NOT NULL DEFAULT 0,
    created_at         INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rooms (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    kind            TEXT NOT NULL DEFAULT 'group',
    invite_code     TEXT NOT NULL UNIQUE,
    passphrase_hash TEXT,
    created_by      TEXT,
    created_at      INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS members (
    room_id      TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role         TEXT NOT NULL DEFAULT 'member',
    joined_at    INTEGER NOT NULL,
    last_read_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (room_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS files (
    id          TEXT PRIMARY KEY,
    room_id     TEXT NOT NULL,
    uploader_id TEXT NOT NULL,
    name        TEXT NOT NULL,
    mime        TEXT NOT NULL,
    size        INTEGER NOT NULL,
    path        TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id         TEXT PRIMARY KEY,
    room_id    TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    sender_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type       TEXT NOT NULL DEFAULT 'text',
    body       TEXT,
    file_id    TEXT,
    reply_to   TEXT,
    client_id  TEXT,
    created_at INTEGER NOT NULL,
    edited_at  INTEGER,
    deleted    INTEGER NOT NULL DEFAULT 0
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client
    ON messages(room_id, client_id) WHERE client_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_messages_room
    ON messages(room_id, created_at);

  CREATE TABLE IF NOT EXISTS reactions (
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji      TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id, emoji)
  );

  CREATE TABLE IF NOT EXISTS room_keys (
    room_id     TEXT NOT NULL,
    user_id     TEXT NOT NULL,
    wrapped_key TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (room_id, user_id)
  );
`);

/* Lightweight migrations for databases created before encryption. */
const userColumns = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
if (!userColumns.includes('public_key')) {
  db.exec('ALTER TABLE users ADD COLUMN public_key TEXT');
}
if (!userColumns.includes('sealed_private_key')) {
  db.exec('ALTER TABLE users ADD COLUMN sealed_private_key TEXT');
}
if (!userColumns.includes('last_seen_at')) {
  db.exec('ALTER TABLE users ADD COLUMN last_seen_at INTEGER NOT NULL DEFAULT 0');
}

// A permanent row so system notices ("Maya joined") satisfy the sender FK.
db.prepare(
  `INSERT OR IGNORE INTO users (id, email, password_hash, display_name, avatar_hue, is_guest, created_at)
   VALUES ('system', NULL, NULL, 'Knot', 210, 1, ?)`,
).run(Date.now());

/* ---------- serializers ---------- */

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

/* ---------- queries ---------- */

export const q = {
  userById: () => db.prepare('SELECT * FROM users WHERE id = ?'),
  userByEmail: () => db.prepare('SELECT * FROM users WHERE email = ?'),
  roomById: () => db.prepare('SELECT * FROM rooms WHERE id = ?'),
  roomByCode: () => db.prepare('SELECT * FROM rooms WHERE invite_code = ?'),
  membership: () => db.prepare('SELECT * FROM members WHERE room_id = ? AND user_id = ?'),
  membersOf: () => db.prepare(`
    SELECT m.role, m.joined_at, m.last_read_at, u.*
    FROM members m JOIN users u ON u.id = m.user_id
    WHERE m.room_id = ?
    ORDER BY m.joined_at ASC
  `),
  roomsOf: () => db.prepare(`
    SELECT r.*, m.last_read_at, m.role
    FROM members m JOIN rooms r ON r.id = m.room_id
    WHERE m.user_id = ?
    ORDER BY r.created_at DESC
  `),
  lastMessage: () => db.prepare(`
    SELECT * FROM messages WHERE room_id = ? AND deleted = 0
    ORDER BY created_at DESC LIMIT 1
  `),
  messageById: () => db.prepare('SELECT * FROM messages WHERE id = ?'),
  fileById: () => db.prepare('SELECT * FROM files WHERE id = ?'),
};

/* ---------- hydration ---------- */

const senderStmt = () => db.prepare('SELECT * FROM users WHERE id = ?');
const fileStmt = () => db.prepare('SELECT * FROM files WHERE id = ?');
const reactionsStmt = () => db.prepare('SELECT user_id, emoji FROM reactions WHERE message_id = ?');

export function hydrateMessage(row, { withReply = true } = {}) {
  if (!row) return null;
  const sender = senderStmt().get(row.sender_id);
  const file = row.file_id ? fileStmt().get(row.file_id) : null;

  const reactionRows = reactionsStmt().all(row.id);
  const grouped = new Map();
  for (const r of reactionRows) {
    if (!grouped.has(r.emoji)) grouped.set(r.emoji, []);
    grouped.get(r.emoji).push(r.user_id);
  }

  let replyTo = null;
  if (withReply && row.reply_to) {
    const parent = q.messageById().get(row.reply_to);
    if (parent) {
      const parentSender = senderStmt().get(parent.sender_id);
      replyTo = {
        id: parent.id,
        senderName: parentSender ? parentSender.display_name : 'Unknown',
        type: parent.type,
        body: parent.deleted ? '' : parent.body,
        deleted: !!parent.deleted,
      };
    }
  }

  return {
    id: row.id,
    roomId: row.room_id,
    clientId: row.client_id || null,
    type: row.type,
    body: row.deleted ? '' : row.body,
    file: row.deleted ? null : publicFile(file),
    replyTo,
    sender: publicUser(sender),
    createdAt: row.created_at,
    editedAt: row.edited_at || null,
    deleted: !!row.deleted,
    reactions: [...grouped.entries()].map(([emoji, users]) => ({
      emoji,
      count: users.length,
      userIds: users,
    })),
  };
}

export function hydrateRoom(row, viewerId) {
  const members = q.membersOf().all(row.id);
  const last = q.lastMessage().get(row.id);
  const keyHolders = new Set(
    db.prepare('SELECT user_id FROM room_keys WHERE room_id = ?').all(row.id).map((r) => r.user_id),
  );
  const unread = db
    .prepare(
      `SELECT COUNT(*) AS n FROM messages
       WHERE room_id = ? AND created_at > ? AND sender_id <> ? AND deleted = 0`,
    )
    .get(row.id, row.last_read_at || 0, viewerId).n;

  const other = members.find((m) => m.id !== viewerId);
  const name =
    row.kind === 'direct' && other ? other.display_name : row.name;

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
    lastMessage: last ? hydrateMessage(last, { withReply: false }) : null,
    unread,
    lastReadAt: row.last_read_at || 0,
  };
}

export function touchRead(roomId, userId, at) {
  db.prepare(
    `UPDATE members SET last_read_at = ?
     WHERE room_id = ? AND user_id = ? AND last_read_at < ?`,
  ).run(at, roomId, userId, at);
}
