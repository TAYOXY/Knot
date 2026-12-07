/*
 * Native WebSocket client.
 *
 * It mirrors the small part of the Socket.IO API this app used
 * (`.on`, `.emit`, `.io.on`, `.connected`), but talks the plain
 * `{ event, data }` protocol understood by both the Node server and the
 * Cloudflare Durable Object.
 */
export function createSocket(token) {
  const listeners = new Map();
  const ioListeners = new Map();
  const queue = [];
  let ws = null;
  let manual = false;
  let ready = false;
  let attempts = 0;
  let reconnectTimer = null;

  const local = (event, payload) => {
    for (const handler of listeners.get(event) || []) {
      try {
        handler(payload);
      } catch {
        /* listener errors are not fatal */
      }
    }
  };

  const ioLocal = (event, payload) => {
    for (const handler of ioListeners.get(event) || []) {
      try {
        handler(payload);
      } catch {
        /* ignore */
      }
    }
  };

  const rawSend = (frame) => {
    try {
      ws?.send(JSON.stringify(frame));
    } catch {
      /* closing */
    }
  };

  const socket = {
    connected: false,
    io: {
      on(event, handler) {
        if (!ioListeners.has(event)) ioListeners.set(event, new Set());
        ioListeners.get(event).add(handler);
        return socket.io;
      },
    },
    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(handler);
      return socket;
    },
    off(event, handler) {
      listeners.get(event)?.delete(handler);
      return socket;
    },
    emit(event, data) {
      if (ready) rawSend({ event, data });
      else if (queue.length < 200) queue.push({ event, data });
    },
    disconnect() {
      manual = true;
      clearTimeout(reconnectTimer);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
      socket.connected = false;
    },
    removeAllListeners() {
      listeners.clear();
      ioListeners.clear();
      queue.length = 0;
    },
  };

  function schedule() {
    attempts += 1;
    ioLocal('reconnect_attempt', attempts);
    reconnectTimer = setTimeout(connect, Math.min(600 * attempts, 5000));
  }

  function connect() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${window.location.host}/ws`);

    ws.onopen = () => {
      attempts = 0;
      rawSend({ event: 'auth', data: { token } });
    };

    ws.onmessage = (event) => {
      let frame;
      try {
        frame = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!frame || typeof frame.event !== 'string') return;

      if (frame.event === 'ready') {
        ready = true;
        socket.connected = true;
        for (const item of queue.splice(0)) rawSend(item);
        local('connect');
        return;
      }
      local(frame.event, frame.data);
    };

    ws.onclose = () => {
      const wasReady = ready;
      ready = false;
      socket.connected = false;
      if (wasReady) local('disconnect');
      if (!manual) schedule();
    };

    ws.onerror = () => {
      local('connect_error', new Error('socket error'));
    };
  }

  connect();
  return socket;
}
