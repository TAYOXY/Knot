import { Server } from 'socket.io';
import { COOKIE_NAME } from './config.js';
import { db, q, hydrateMessage } from './db.js';
import { parseCookies, verifyToken } from './util.js';

let io = null;
const socketsByUser = new Map(); // userId -> Set<socketId>

export const getIO = () => io;
export const emitToRoom = (roomId, event, payload) => {
  io?.to(`room:${roomId}`).emit(event, payload);
};
export const emitToUser = (userId, event, payload) => {
  io?.to(`user:${userId}`).emit(event, payload);
};

export const isOnline = (userId) => (socketsByUser.get(userId)?.size || 0) > 0;

function roomsForUser(userId) {
  return db.prepare('SELECT room_id FROM members WHERE user_id = ?').all(userId).map((r) => r.room_id);
}

export function initRealtime(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: true, credentials: true },
    maxHttpBufferSize: 1e6,
  });

  io.use((socket, next) => {
    const token =
      socket.handshake.auth?.token || parseCookies(socket.handshake.headers.cookie)[COOKIE_NAME];
    const payload = verifyToken(token);
    if (!payload) return next(new Error('unauthorized'));
    const user = q.userById().get(payload.sub);
    if (!user) return next(new Error('unauthorized'));
    socket.data.user = user;
    return next();
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    socket.join(`user:${user.id}`);

    if (!socketsByUser.has(user.id)) socketsByUser.set(user.id, new Set());
    socketsByUser.get(user.id).add(socket.id);

    const roomIds = roomsForUser(user.id);
    const presence = {};
    for (const roomId of roomIds) {
      socket.join(`room:${roomId}`);
      presence[roomId] = [...socketsByUser.keys()].filter((uid) => {
        if (!isOnline(uid) || uid === user.id) return false;
        return !!q.membership().get(roomId, uid);
      });
    }
    socket.emit('presence:init', { presence });

    for (const roomId of roomIds) {
      socket.to(`room:${roomId}`).emit('presence:update', {
        roomId,
        userId: user.id,
        online: true,
        name: user.display_name,
      });
    }

    socket.on('typing', (payload = {}) => {
      const roomId = String(payload.roomId || '');
      if (!roomId || !q.membership().get(roomId, user.id)) return;
      socket.to(`room:${roomId}`).emit('typing', {
        roomId,
        userId: user.id,
        name: user.display_name,
        typing: !!payload.typing,
      });
    });

    socket.on('room:join', (payload = {}) => {
      const roomId = String(payload.roomId || '');
      if (!roomId || !q.membership().get(roomId, user.id)) return;
      socket.join(`room:${roomId}`);

      for (const uid of socketsByUser.keys()) {
        if (uid !== user.id && isOnline(uid) && q.membership().get(roomId, uid)) {
          socket.emit('presence:update', { roomId, userId: uid, online: true });
        }
      }
      socket.to(`room:${roomId}`).emit('presence:update', {
        roomId,
        userId: user.id,
        online: true,
        name: user.display_name,
      });
    });

    socket.on('message:read', (payload = {}) => {
      const roomId = String(payload.roomId || '');
      const at = Number(payload.at || Date.now());
      if (!roomId || !q.membership().get(roomId, user.id)) return;
      db.prepare(
        `UPDATE members SET last_read_at = ?
         WHERE room_id = ? AND user_id = ? AND last_read_at < ?`,
      ).run(at, roomId, user.id, at);
      socket.to(`room:${roomId}`).emit('read:update', {
        roomId,
        userId: user.id,
        at,
      });
    });

    socket.on('disconnect', () => {
      const set = socketsByUser.get(user.id);
      if (set) {
        set.delete(socket.id);
        if (set.size === 0) {
          socketsByUser.delete(user.id);
          for (const roomId of roomIds) {
            io.to(`room:${roomId}`).emit('presence:update', {
              roomId,
              userId: user.id,
              online: false,
              name: user.display_name,
            });
          }
        }
      }
    });
  });

  return io;
}

/** Re-broadcast a freshly hydrated message to a room. */
export function broadcastMessage(message) {
  emitToRoom(message.roomId, 'message:new', { message });
}

export function broadcastMessageUpdate(message) {
  emitToRoom(message.roomId, 'message:update', { message });
}

export { hydrateMessage };
