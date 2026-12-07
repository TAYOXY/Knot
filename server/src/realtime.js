import { WebSocketServer } from 'ws';
import { COOKIE_NAME } from './config.js';
import { db, q } from './db.js';
import { parseCookies, verifyToken } from './util.js';

/*
 * Native WebSocket realtime. The same tiny frame protocol ({event, data}) is
 * used by the Cloudflare Durable Object, so the browser client is identical in
 * both deployments.
 */

let wss = null;
const socketsByUser = new Map(); // userId -> Set<ws>
const allSockets = new Set();

export const getIO = () => wss;
export const isOnline = (userId) => (socketsByUser.get(userId)?.size || 0) > 0;

function send(ws, event, data) {
  if (ws.readyState === 1) {
    try {
      ws.send(JSON.stringify({ event, data }));
    } catch {
      /* socket went away */
    }
  }
}

function broadcastRoom(roomId, event, data, except = null) {
  for (const ws of allSockets) {
    if (ws === except || !ws.user || !ws.rooms?.has(roomId)) continue;
    send(ws, event, data);
  }
}

function broadcastUser(userId, event, data) {
  for (const ws of socketsByUser.get(userId) || []) send(ws, event, data);
}

export const emitToRoom = (roomId, event, payload) => broadcastRoom(roomId, event, payload);
export const emitToUser = (userId, event, payload) => broadcastUser(userId, event, payload);

function roomsForUser(userId) {
  return db.prepare('SELECT room_id FROM members WHERE user_id = ?').all(userId).map((r) => r.room_id);
}

function touchLastSeen(userId, at = Date.now()) {
  db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(at, userId);
}

function attach(ws, user) {
  ws.user = user;
  ws.rooms = new Set(roomsForUser(user.id));
  if (!socketsByUser.has(user.id)) socketsByUser.set(user.id, new Set());
  socketsByUser.get(user.id).add(ws);
  allSockets.add(ws);
  touchLastSeen(user.id);

  const presence = {};
  for (const roomId of ws.rooms) {
    presence[roomId] = [...socketsByUser.keys()].filter(
      (uid) => uid !== user.id && isOnline(uid) && !!q.membership().get(roomId, uid),
    );
  }
  send(ws, 'ready', { userId: user.id });
  send(ws, 'presence:init', { presence });

  for (const roomId of ws.rooms) {
    broadcastRoom(
      roomId,
      'presence:update',
      { roomId, userId: user.id, online: true, name: user.display_name },
      ws,
    );
  }
}

function detach(ws) {
  if (!ws.user) return;
  const user = ws.user;
  const set = socketsByUser.get(user.id);
  if (set) {
    set.delete(ws);
    if (set.size === 0) {
      socketsByUser.delete(user.id);
      const lastSeenAt = Date.now();
      touchLastSeen(user.id, lastSeenAt);
      for (const roomId of ws.rooms || []) {
        broadcastRoom(roomId, 'presence:update', {
          roomId,
          userId: user.id,
          online: false,
          name: user.display_name,
          lastSeenAt,
        });
      }
    }
  }
  allSockets.delete(ws);
  ws.user = null;
}

export function initRealtime(httpServer) {
  wss = new WebSocketServer({ noServer: true, maxPayload: 1e6 });

  httpServer.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return socket.destroy();
    }
    if (url.pathname !== '/ws') return socket.destroy();

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
      const token =
        url.searchParams.get('token') || parseCookies(req.headers.cookie || '')[COOKIE_NAME];
      const ready = token ? attachFromToken(ws, token) : false;
      if (!ready) {
        // Allow a first-frame auth instead of a query token.
        ws.authTimer = setTimeout(() => {
          if (!ws.user) ws.close(4401, 'unauthorized');
        }, 10000);
      }
    });
  });

  wss.on('connection', (ws) => {
    ws.rooms = new Set();

    ws.on('message', (raw) => {
      let frame;
      try {
        frame = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!frame || typeof frame.event !== 'string') return;

      if (frame.event === 'auth') {
        if (ws.user) return;
        clearTimeout(ws.authTimer);
        const ok = attachFromToken(ws, frame.data?.token);
        if (!ok) ws.close(4401, 'unauthorized');
        return;
      }

      if (!ws.user) return;
      const user = ws.user;
      const data = frame.data || {};

      if (frame.event === 'typing') {
        const roomId = String(data.roomId || '');
        if (!roomId || !q.membership().get(roomId, user.id)) return;
        broadcastRoom(
          roomId,
          'typing',
          { roomId, userId: user.id, name: user.display_name, typing: !!data.typing },
          ws,
        );
        return;
      }

      if (frame.event === 'room:join') {
        const roomId = String(data.roomId || '');
        if (!roomId || !q.membership().get(roomId, user.id)) return;
        ws.rooms.add(roomId);
        for (const uid of socketsByUser.keys()) {
          if (uid !== user.id && isOnline(uid) && q.membership().get(roomId, uid)) {
            send(ws, 'presence:update', { roomId, userId: uid, online: true });
          }
        }
        broadcastRoom(
          roomId,
          'presence:update',
          { roomId, userId: user.id, online: true, name: user.display_name },
          ws,
        );
        return;
      }

      if (frame.event === 'message:read') {
        const roomId = String(data.roomId || '');
        const at = Number(data.at || Date.now());
        if (!roomId || !q.membership().get(roomId, user.id)) return;
        db.prepare(
          `UPDATE members SET last_read_at = ?
           WHERE room_id = ? AND user_id = ? AND last_read_at < ?`,
        ).run(at, roomId, user.id, at);
        broadcastRoom(roomId, 'read:update', { roomId, userId: user.id, at }, ws);
      }
    });

    ws.on('close', () => {
      clearTimeout(ws.authTimer);
      detach(ws);
    });
    ws.on('error', () => {
      clearTimeout(ws.authTimer);
      detach(ws);
    });
  });

  return wss;
}

function attachFromToken(ws, token) {
  const payload = verifyToken(token);
  if (!payload) return false;
  const user = q.userById().get(payload.sub);
  if (!user) return false;
  attach(ws, user);
  return true;
}

/** Re-broadcast a freshly hydrated message to a room. */
export function broadcastMessage(message) {
  emitToRoom(message.roomId, 'message:new', { message });
}

export function broadcastMessageUpdate(message) {
  emitToRoom(message.roomId, 'message:update', { message });
}
