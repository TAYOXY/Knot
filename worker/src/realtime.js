/*
 * Realtime hub as a Durable Object.
 *
 * One instance keeps every WebSocket in the app. That is enough for Knot's
 * scale (and makes presence and fan-out trivial); it speaks the same
 * `{ event, data }` protocol as `server/src/realtime.js`.
 */
import { verifyToken } from './security.js';

export class RoomHub {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sockets = new Set();
    this.byUser = new Map(); // userId -> Set<WebSocket>
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected a WebSocket', { status: 426 });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.accept(server, url.searchParams.get('token'));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/broadcast' && request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch {
        return new Response('Bad JSON', { status: 400 });
      }
      this.broadcast(body);
      return new Response('ok');
    }

    return new Response('Not found', { status: 404 });
  }

  accept(ws, queryToken) {
    ws.accept();
    ws.rooms = new Set();
    ws.user = null;
    this.sockets.add(ws);

    const authTimer = setTimeout(() => {
      if (!ws.user) {
        try {
          ws.close(4401, 'unauthorized');
        } catch {
          /* already closed */
        }
      }
    }, 10000);

    ws.addEventListener('message', (event) => {
      this.onMessage(ws, event.data).catch(() => {
        /* ignore malformed input */
      });
    });
    ws.addEventListener('close', () => {
      clearTimeout(authTimer);
      this.detach(ws).catch(() => {});
    });
    ws.addEventListener('error', () => {
      clearTimeout(authTimer);
      this.detach(ws).catch(() => {});
    });

    if (queryToken) {
      this.attach(ws, queryToken).then((ok) => {
        if (ok) clearTimeout(authTimer);
      });
    }
  }

  send(ws, event, data) {
    try {
      ws.send(JSON.stringify({ event, data }));
    } catch {
      /* socket went away */
    }
  }

  broadcast({ scope, roomId, userId, event, data, except }) {
    if (scope === 'user') {
      for (const ws of this.byUser.get(userId) || []) {
        if (ws !== except) this.send(ws, event, data);
      }
      return;
    }
    for (const ws of this.sockets) {
      if (ws === except || !ws.user || !ws.rooms?.has(roomId)) continue;
      this.send(ws, event, data);
    }
  }

  async attach(ws, token) {
    if (ws.user) return true;
    const payload = await verifyToken(this.env.JWT_SECRET, token);
    if (!payload) return false;
    const user = await this.env.DB.prepare('SELECT * FROM users WHERE id = ?')
      .bind(payload.sub)
      .first();
    if (!user) return false;

    ws.user = user;
    const rows = await this.env.DB.prepare('SELECT room_id FROM members WHERE user_id = ?')
      .bind(user.id)
      .all();
    ws.rooms = new Set((rows.results || []).map((r) => r.room_id));

    if (!this.byUser.has(user.id)) this.byUser.set(user.id, new Set());
    this.byUser.get(user.id).add(ws);

    const onlineAt = Date.now();
    try {
      await this.env.DB.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?')
        .bind(onlineAt, user.id)
        .run();
    } catch {
      /* presence still works if the timestamp write fails */
    }
    user.last_seen_at = onlineAt;

    // Who else is online *and* in the same rooms?
    const presence = {};
    const online = [...this.byUser.keys()].filter(
      (uid) => uid !== user.id && (this.byUser.get(uid)?.size || 0) > 0,
    );
    if (online.length && ws.rooms.size) {
      const roomMarks = [...ws.rooms].map(() => '?').join(',');
      const userMarks = online.map(() => '?').join(',');
      const { results } = await this.env.DB.prepare(
        `SELECT room_id, user_id FROM members
         WHERE room_id IN (${roomMarks}) AND user_id IN (${userMarks})`,
      )
        .bind(...ws.rooms, ...online)
        .all();
      for (const roomId of ws.rooms) presence[roomId] = [];
      for (const row of results || []) presence[row.room_id].push(row.user_id);
    } else {
      for (const roomId of ws.rooms) presence[roomId] = [];
    }

    this.send(ws, 'ready', { userId: user.id });
    this.send(ws, 'presence:init', { presence });

    for (const roomId of ws.rooms) {
      this.broadcast({
        scope: 'room',
        roomId,
        except: ws,
        event: 'presence:update',
        data: { roomId, userId: user.id, online: true, name: user.display_name },
      });
    }
    return true;
  }

  async detach(ws) {
    if (!ws.user) {
      this.sockets.delete(ws);
      return;
    }
    const user = ws.user;
    ws.user = null;
    const set = this.byUser.get(user.id);
    if (set) {
      set.delete(ws);
      if (set.size === 0) {
        this.byUser.delete(user.id);
        const lastSeenAt = Date.now();
        try {
          await this.env.DB.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?')
            .bind(lastSeenAt, user.id)
            .run();
        } catch {
          /* the last-seen write must not block cleanup */
        }
        for (const roomId of ws.rooms || []) {
          this.broadcast({
            scope: 'room',
            roomId,
            event: 'presence:update',
            data: {
              roomId,
              userId: user.id,
              online: false,
              name: user.display_name,
              lastSeenAt,
            },
          });
        }
      }
    }
    this.sockets.delete(ws);
  }

  async onMessage(ws, raw) {
    let frame;
    try {
      frame = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    if (!frame || typeof frame.event !== 'string') return;

    if (frame.event === 'auth') {
      if (ws.user) return;
      const ok = await this.attach(ws, frame.data?.token);
      if (!ok) {
        try {
          ws.close(4401, 'unauthorized');
        } catch {
          /* ignore */
        }
      }
      return;
    }

    if (!ws.user) return;
    const user = ws.user;
    const data = frame.data || {};
    const roomId = String(data.roomId || '');
    if (!roomId) return;

    const membership = await this.env.DB.prepare(
      'SELECT 1 AS ok FROM members WHERE room_id = ? AND user_id = ?',
    )
      .bind(roomId, user.id)
      .first();
    if (!membership) return;

    if (frame.event === 'typing') {
      this.broadcast({
        scope: 'room',
        roomId,
        except: ws,
        event: 'typing',
        data: { roomId, userId: user.id, name: user.display_name, typing: !!data.typing },
      });
      return;
    }

    if (frame.event === 'room:join') {
      ws.rooms.add(roomId);
      for (const uid of this.byUser.keys()) {
        if (uid === user.id || !(this.byUser.get(uid)?.size)) continue;
        const other = await this.env.DB.prepare(
          'SELECT 1 AS ok FROM members WHERE room_id = ? AND user_id = ?',
        )
          .bind(roomId, uid)
          .first();
        if (other) this.send(ws, 'presence:update', { roomId, userId: uid, online: true });
      }
      this.broadcast({
        scope: 'room',
        roomId,
        except: ws,
        event: 'presence:update',
        data: { roomId, userId: user.id, online: true, name: user.display_name },
      });
      return;
    }

    if (frame.event === 'message:read') {
      const at = Number(data.at || Date.now());
      await this.env.DB.prepare(
        `UPDATE members SET last_read_at = ?
         WHERE room_id = ? AND user_id = ? AND last_read_at < ?`,
      )
        .bind(at, roomId, user.id, at)
        .run();
      this.broadcast({
        scope: 'room',
        roomId,
        except: ws,
        event: 'read:update',
        data: { roomId, userId: user.id, at },
      });
    }
  }
}
