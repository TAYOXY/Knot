import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { MAX_UPLOAD_BYTES, UPLOAD_DIR } from '../config.js';
import { db, publicFile, q } from '../db.js';
import { requireAuth } from '../auth.js';
import { id, now } from '../util.js';

/*
 * Attachments are end-to-end encrypted by the browser before they get here, so
 * the server only ever sees opaque bytes. Names, MIME types and captions live
 * inside the encrypted message body, not in this table.
 */

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, _file, cb) => cb(null, `${id()}.tmp`),
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
});

const router = Router();

router.post('/upload', requireAuth, (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) return next(err);
    if (!req.file) return res.status(400).json({ error: 'No file received' });

    const roomId = String(req.body?.roomId || '');
    if (!q.membership().get(roomId, req.user.id)) {
      fs.unlink(req.file.path, () => {});
      return res.status(403).json({ error: 'You are not in that chat' });
    }

    const finalName = `${id()}.bin`;
    const finalPath = path.join(UPLOAD_DIR, finalName);
    fs.renameSync(req.file.path, finalPath);

    const record = {
      id: path.basename(finalName, '.bin'),
      room_id: roomId,
      uploader_id: req.user.id,
      name: 'encrypted',
      mime: 'application/octet-stream',
      size: req.file.size,
      path: finalName,
      created_at: now(),
    };

    db.prepare(
      `INSERT INTO files (id, room_id, uploader_id, name, mime, size, path, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      record.id,
      record.room_id,
      record.uploader_id,
      record.name,
      record.mime,
      record.size,
      record.path,
      record.created_at,
    );

    res.status(201).json({ file: publicFile(record) });
  });
});

router.get('/files/:id', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Not signed in' });
  const file = q.fileById().get(req.params.id);
  if (!file) return res.status(404).json({ error: 'File not found' });
  if (!q.membership().get(file.room_id, req.user.id)) {
    return res.status(404).json({ error: 'File not found' });
  }

  const abs = path.join(UPLOAD_DIR, file.path);
  if (!abs.startsWith(UPLOAD_DIR) || !fs.existsSync(abs)) {
    return res.status(404).json({ error: 'File not found' });
  }

  const headers = {
    'Content-Type': 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=31536000, immutable',
    'Content-Disposition': 'attachment; filename="encrypted.bin"',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  };

  res.sendFile(abs, { headers, dotfiles: 'deny' }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});

/**
 * Remove uploads that were abandoned before ever being sent (a cancelled
 * sticker, an audio clip the user threw away, ...).
 */
export function cleanupOrphanUploads() {
  const cutoff = now() - 1000 * 60 * 60 * 6;
  const rows = db.prepare('SELECT id, path, created_at FROM files WHERE created_at < ?').all(cutoff);
  for (const row of rows) {
    const used = db.prepare('SELECT 1 FROM messages WHERE file_id = ?').get(row.id);
    if (used) continue;
    try {
      fs.unlinkSync(path.join(UPLOAD_DIR, row.path));
    } catch {
      /* already gone */
    }
    db.prepare('DELETE FROM files WHERE id = ?').run(row.id);
  }
}

export default router;
