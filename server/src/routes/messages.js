import { Router } from 'express';
import { db, hydrateMessage, q, touchRead } from '../db.js';
import { requireAuth } from '../auth.js';
import { broadcastMessage, broadcastMessageUpdate, emitToRoom } from '../realtime.js';
import { id, now } from '../util.js';

const router = Router();

const TEXT_TYPES = new Set(['text', 'emoji']);
const FILE_TYPES = new Set(['sticker', 'image', 'video', 'audio', 'file']);
const ALL_TYPES = new Set([...TEXT_TYPES, ...FILE_TYPES, 'system']);

function memberOr404(roomId, userId, res) {
  const membership = q.membership().get(roomId, userId);
  if (!membership) {
    res.status(404).json({ error: 'Chat not found' });
    return null;
  }
  return membership;
}

/* ---------------- history ---------------- */

router.get('/rooms/:id/messages', requireAuth, (req, res) => {
  if (!memberOr404(req.params.id, req.user.id, res)) return;

  const limit = Math.min(Math.max(Number(req.query.limit) || 40, 1), 100);
  const before = Number(req.query.before) || now() + 1;

  const rows = db
    .prepare(
      `SELECT * FROM messages
       WHERE room_id = ? AND created_at < ?
       ORDER BY created_at DESC LIMIT ?`,
    )
    .all(req.params.id, before, limit + 1);

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  res.json({
    messages: page.map((row) => hydrateMessage(row)),
    hasMore,
  });
});

/* ---------------- send ---------------- */

router.post('/rooms/:id/messages', requireAuth, (req, res) => {
  if (!memberOr404(req.params.id, req.user.id, res)) return;

  const body = req.body || {};
  const requested = ALL_TYPES.has(body.type) ? body.type : 'text';
  const type = requested === 'system' ? 'text' : requested;
  const clientId = body.clientId ? String(body.clientId).slice(0, 80) : null;

  if (clientId) {
    const existing = db
      .prepare('SELECT * FROM messages WHERE room_id = ? AND client_id = ?')
      .get(req.params.id, clientId);
    if (existing) return res.json({ message: hydrateMessage(existing), duplicate: true });
  }

  const text = typeof body.body === 'string' ? body.body.slice(0, 8000) : '';
  let fileId = null;

  if (FILE_TYPES.has(type)) {
    if (!body.fileId) return res.status(400).json({ error: 'Missing attachment' });
    const file = q.fileById().get(String(body.fileId));
    if (!file || file.room_id !== req.params.id || file.uploader_id !== req.user.id) {
      return res.status(400).json({ error: 'That attachment is not available here' });
    }
    fileId = file.id;
  } else if (!text.trim()) {
    return res.status(400).json({ error: 'Message is empty' });
  }

  let replyTo = null;
  if (body.replyTo) {
    const parent = q.messageById().get(String(body.replyTo));
    if (parent && parent.room_id === req.params.id) replyTo = parent.id;
  }

  const message = {
    id: id(),
    room_id: req.params.id,
    sender_id: req.user.id,
    type,
    body: type === 'system' ? null : text,
    file_id: fileId,
    reply_to: replyTo,
    client_id: clientId,
    created_at: now(),
    edited_at: null,
    deleted: 0,
  };

  db.prepare(
    `INSERT INTO messages
       (id, room_id, sender_id, type, body, file_id, reply_to, client_id, created_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  ).run(
    message.id,
    message.room_id,
    message.sender_id,
    message.type,
    message.body,
    message.file_id,
    message.reply_to,
    message.client_id,
    message.created_at,
  );

  touchRead(req.params.id, req.user.id, message.created_at);
  const hydrated = hydrateMessage(message);
  broadcastMessage(hydrated);
  res.status(201).json({ message: hydrated });
});

/* ---------------- reactions ---------------- */

router.post('/messages/:id/react', requireAuth, (req, res) => {
  const message = q.messageById().get(req.params.id);
  if (!message) return res.status(404).json({ error: 'Message not found' });
  if (!q.membership().get(message.room_id, req.user.id)) {
    return res.status(404).json({ error: 'Message not found' });
  }

  const emoji = String(req.body?.emoji || '').trim().slice(0, 16);
  if (!emoji) return res.status(400).json({ error: 'Pick an emoji' });

  const existing = db
    .prepare('SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
    .get(message.id, req.user.id, emoji);

  if (existing) {
    db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(
      message.id,
      req.user.id,
      emoji,
    );
  } else {
    db.prepare(
      'INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)',
    ).run(message.id, req.user.id, emoji, now());
  }

  const hydrated = hydrateMessage(message);
  broadcastMessageUpdate(hydrated);
  res.json({ message: hydrated });
});

/* ---------------- edit ---------------- */

router.patch('/messages/:id', requireAuth, (req, res) => {
  const message = q.messageById().get(req.params.id);
  if (!message || message.deleted) return res.status(404).json({ error: 'Message not found' });
  if (message.sender_id !== req.user.id) return res.status(403).json({ error: 'Not your message' });
  if (!TEXT_TYPES.has(message.type)) return res.status(400).json({ error: 'Only text can be edited' });

  const text = String(req.body?.body || '').slice(0, 8000);
  if (!text.trim()) return res.status(400).json({ error: 'Message is empty' });

  db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(text, now(), message.id);
  const hydrated = hydrateMessage(q.messageById().get(message.id));
  broadcastMessageUpdate(hydrated);
  res.json({ message: hydrated });
});

/* ---------------- delete ---------------- */

router.delete('/messages/:id', requireAuth, (req, res) => {
  const message = q.messageById().get(req.params.id);
  if (!message) return res.status(404).json({ error: 'Message not found' });

  const membership = q.membership().get(message.room_id, req.user.id);
  if (!membership) return res.status(404).json({ error: 'Message not found' });
  if (message.sender_id !== req.user.id && membership.role !== 'owner') {
    return res.status(403).json({ error: 'You can only delete your own messages' });
  }

  db.prepare('UPDATE messages SET deleted = 1, body = NULL WHERE id = ?').run(message.id);
  const hydrated = hydrateMessage(q.messageById().get(message.id));
  broadcastMessageUpdate(hydrated);
  res.json({ message: hydrated });
});

/* ---------------- read receipts ---------------- */

router.post('/rooms/:id/read', requireAuth, (req, res) => {
  if (!memberOr404(req.params.id, req.user.id, res)) return;
  const at = Number(req.body?.at) || now();
  touchRead(req.params.id, req.user.id, at);
  emitToRoom(req.params.id, 'read:update', { roomId: req.params.id, userId: req.user.id, at });
  res.json({ ok: true });
});

export default router;
