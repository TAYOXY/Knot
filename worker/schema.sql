-- Knot schema for Cloudflare D1.
-- Apply with: npx wrangler d1 execute knot --remote --file=worker/schema.sql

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

-- System notices ("Maya joined") need a sender row for the foreign key.
INSERT OR IGNORE INTO users
  (id, email, password_hash, display_name, avatar_hue, is_guest, created_at)
VALUES
  ('system', NULL, NULL, 'Knot', 210, 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000);
