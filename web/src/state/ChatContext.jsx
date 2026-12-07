import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { createSocket } from '../lib/socket';
import { cacheMessages, readCachedMessages } from '../lib/store';
import { uid } from '../lib/utils';
import { useAuth } from './AuthContext';

const ChatCtx = createContext(null);
export const useChat = () => useContext(ChatCtx);

const OUTBOX_PREFIX = 'knot.outbox.';
const ROOMS_PREFIX = 'knot.rooms.';

function readCachedRooms(userId) {
  try {
    const parsed = JSON.parse(localStorage.getItem(`${ROOMS_PREFIX}${userId}`) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeCachedRooms(userId, rooms) {
  try {
    localStorage.setItem(`${ROOMS_PREFIX}${userId}`, JSON.stringify(rooms.slice(0, 60)));
  } catch {
    /* storage full or blocked */
  }
}

function readOutbox(userId) {
  try {
    const parsed = JSON.parse(localStorage.getItem(`${OUTBOX_PREFIX}${userId}`) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeOutbox(userId, list) {
  try {
    localStorage.setItem(`${OUTBOX_PREFIX}${userId}`, JSON.stringify(list.slice(-80)));
  } catch {
    /* storage full or blocked */
  }
}

/** Merge message lists, preferring delivered copies over optimistic ones. */
export function mergeMessages(...lists) {
  const map = new Map();
  for (const list of lists) {
    for (const message of list || []) {
      const key = message.clientId ? `c:${message.clientId}` : `i:${message.id}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, message);
      } else if (existing.pending && !message.pending) {
        map.set(key, message);
      } else if (!existing.pending && message.pending) {
        // keep the delivered version
      } else {
        map.set(key, message);
      }
    }
  }
  return [...map.values()].sort(
    (a, b) => a.createdAt - b.createdAt || String(a.id).localeCompare(String(b.id)),
  );
}

export function ChatProvider({ children }) {
  const { user, token } = useAuth();
  const navigate = useNavigate();

  const [rooms, setRooms] = useState([]);
  const [roomsReady, setRoomsReady] = useState(false);
  const [messages, setMessages] = useState({});
  const [roomMeta, setRoomMeta] = useState({});
  const [presence, setPresence] = useState({});
  const [typing, setTyping] = useState({});
  const [status, setStatus] = useState('connecting');
  const [toast, setToast] = useState(null);

  const socketRef = useRef(null);
  const activeRef = useRef(null);
  const messagesRef = useRef({});
  const userRef = useRef(user);
  const loadedRef = useRef(new Set());
  const fetchingRef = useRef(new Set());
  const typingTimers = useRef({});

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const notify = useCallback((text, tone = 'info') => {
    setToast({ text, tone, id: uid() });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  /* ---------------- rooms ---------------- */

  const refreshRooms = useCallback(async () => {
    try {
      const data = await api.get('/rooms');
      setRooms(data.rooms);
      if (userRef.current?.id) writeCachedRooms(userRef.current.id, data.rooms);
    } catch {
      /* keep whatever we have; offline mode */
    } finally {
      setRoomsReady(true);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    const cached = readCachedRooms(user.id);
    if (cached.length) {
      setRooms((prev) => (prev.length ? prev : cached));
    }
    refreshRooms();
  }, [user?.id, refreshRooms]);

  // Keep the offline room list current as messages arrive and read state moves.
  useEffect(() => {
    if (!user?.id || !rooms.length) return;
    writeCachedRooms(user.id, rooms);
  }, [rooms, user?.id]);

  /* ---------------- read state ---------------- */

  const markRead = useCallback((roomId, at = Date.now()) => {
    setRooms((prev) =>
      prev.map((room) =>
        room.id === roomId
          ? {
              ...room,
              unread: 0,
              lastReadAt: at,
              members: room.members?.map((m) =>
                m.id === userRef.current?.id ? { ...m, lastReadAt: at } : m,
              ),
            }
          : room,
      ),
    );
    const socket = socketRef.current;
    if (socket?.connected) socket.emit('message:read', { roomId, at });
    else api.post(`/rooms/${roomId}/read`, { at }).catch(() => {});
  }, []);

  const setActiveRoom = useCallback(
    (roomId) => {
      activeRef.current = roomId;
      if (roomId) markRead(roomId);
    },
    [markRead],
  );

  /* ---------------- incoming messages ---------------- */

  const applyIncoming = useCallback((message) => {
    if (!message) return;
    const me = userRef.current;
    const isMine = message.sender?.id === me?.id;
    const isActive = activeRef.current === message.roomId;

    setMessages((prev) => {
      const merged = mergeMessages(prev[message.roomId] || [], [message]);
      if (!message.pending) {
        cacheMessages(
          message.roomId,
          merged.filter((m) => !m.pending),
        );
      }
      return { ...prev, [message.roomId]: merged };
    });

    setRooms((prev) => {
      const idx = prev.findIndex((r) => r.id === message.roomId);
      if (idx === -1) return prev;
      const room = prev[idx];
      const updated = {
        ...room,
        lastMessage: message.deleted ? room.lastMessage : message,
        unread: isMine || isActive ? 0 : (room.unread || 0) + 1,
      };
      if (isActive && !isMine) {
        updated.members = room.members?.map((m) =>
          m.id === me?.id ? { ...m, lastReadAt: message.createdAt } : m,
        );
      }
      const next = prev.slice();
      next.splice(idx, 1);
      next.unshift(updated);
      return next;
    });

    if (isActive && !isMine && !message.pending) markRead(message.roomId, message.createdAt);
  }, [markRead]);

  /* ---------------- history ---------------- */

  const loadMessages = useCallback(async (roomId, { force = false } = {}) => {
    if (!roomId) return;
    const already = loadedRef.current.has(roomId);
    if (already && !force) return;
    if (fetchingRef.current.has(roomId)) return;
    fetchingRef.current.add(roomId);

    setRoomMeta((prev) => ({ ...prev, [roomId]: { ...(prev[roomId] || {}), loading: true } }));

    if (!already) {
      const cached = await readCachedMessages(roomId);
      if (cached?.length) {
        setMessages((prev) => (prev[roomId]?.length ? prev : { ...prev, [roomId]: cached }));
      }
    }

    try {
      const data = await api.get(`/rooms/${roomId}/messages?limit=50`);
      setMessages((prev) => {
        const pending = (prev[roomId] || []).filter((m) => m.pending || m.failed);
        const merged = mergeMessages(data.messages, pending);
        cacheMessages(
          roomId,
          merged.filter((m) => !m.pending),
        );
        return { ...prev, [roomId]: merged };
      });
      loadedRef.current.add(roomId);
      setRoomMeta((prev) => ({
        ...prev,
        [roomId]: { loading: false, loaded: true, hasMore: !!data.hasMore },
      }));
    } catch (err) {
      setRoomMeta((prev) => ({
        ...prev,
        [roomId]: {
          ...(prev[roomId] || {}),
          loading: false,
          loaded: prev[roomId]?.loaded || false,
          error: err.status === 0 ? 'offline' : err.message,
        },
      }));
    } finally {
      fetchingRef.current.delete(roomId);
    }
  }, []);

  const loadOlder = useCallback(async (roomId) => {
    const list = messagesRef.current[roomId] || [];
    const first = list.find((m) => !m.pending && !m.failed);
    if (!first) return;
    setRoomMeta((prev) => ({
      ...prev,
      [roomId]: { ...(prev[roomId] || {}), loadingOlder: true },
    }));
    try {
      const data = await api.get(
        `/rooms/${roomId}/messages?limit=40&before=${first.createdAt}`,
      );
      setMessages((prev) => ({
        ...prev,
        [roomId]: mergeMessages(data.messages, prev[roomId] || []),
      }));
      setRoomMeta((prev) => ({
        ...prev,
        [roomId]: { ...(prev[roomId] || {}), loadingOlder: false, hasMore: !!data.hasMore },
      }));
    } catch {
      setRoomMeta((prev) => ({
        ...prev,
        [roomId]: { ...(prev[roomId] || {}), loadingOlder: false },
      }));
    }
  }, []);

  /* ---------------- sending ---------------- */

  const queueForLater = useCallback((roomId, payload, optimistic) => {
    const me = userRef.current;
    if (!me) return;
    const exists = readOutbox(me.id).some((m) => m.clientId === optimistic.clientId);
    if (exists) return;
    writeOutbox(me.id, [
      ...readOutbox(me.id),
      {
        roomId,
        type: payload.type,
        body: payload.body,
        fileId: payload.fileId || null,
        replyTo: payload.replyTo || null,
        clientId: optimistic.clientId,
        createdAt: optimistic.createdAt,
      },
    ]);
  }, []);

  const sendMessage = useCallback(
    async ({ roomId, type = 'text', body = null, file = null, fileId = null, replyTo = null }) => {
      const me = userRef.current;
      const clientId = uid();
      const optimistic = {
        id: `local-${clientId}`,
        clientId,
        roomId,
        type,
        body,
        file: file || null,
        replyTo: replyTo
          ? {
              id: replyTo.id,
              senderName: replyTo.sender?.displayName || 'You',
              type: replyTo.type,
              body: replyTo.body,
            }
          : null,
        sender: me,
        createdAt: Date.now(),
        pending: true,
        failed: false,
        reactions: [],
      };

      setMessages((prev) => ({
        ...prev,
        [roomId]: mergeMessages(prev[roomId] || [], [optimistic]),
      }));
      setRooms((prev) => {
        const idx = prev.findIndex((r) => r.id === roomId);
        if (idx === -1) return prev;
        const next = prev.slice();
        next[idx] = { ...next[idx], lastMessage: optimistic };
        return next;
      });

      const payload = {
        type,
        body,
        fileId: fileId || null,
        replyTo: replyTo?.id || null,
        clientId,
      };

      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (offline || socketRef.current?.connected === false) {
        queueForLater(roomId, payload, optimistic);
        return optimistic;
      }

      try {
        const res = await api.post(`/rooms/${roomId}/messages`, payload);
        setMessages((prev) => ({
          ...prev,
          [roomId]: mergeMessages(prev[roomId] || [], [res.message]),
        }));
        return res.message;
      } catch (err) {
        if (err.status === 0) {
          queueForLater(roomId, payload, optimistic);
          return optimistic;
        }
        setMessages((prev) => ({
          ...prev,
          [roomId]: (prev[roomId] || []).map((m) =>
            m.clientId === clientId
              ? { ...m, pending: false, failed: true, error: err.message }
              : m,
          ),
        }));
        throw err;
      }
    },
    [queueForLater],
  );

  const flushOutbox = useCallback(async () => {
    const me = userRef.current;
    if (!me) return;
    const queued = readOutbox(me.id);
    if (!queued.length) return;

    for (const item of queued) {
      try {
        const res = await api.post(`/rooms/${item.roomId}/messages`, {
          type: item.type,
          body: item.body,
          fileId: item.fileId,
          replyTo: item.replyTo,
          clientId: item.clientId,
        });
        setMessages((prev) => ({
          ...prev,
          [item.roomId]: mergeMessages(prev[item.roomId] || [], [res.message]),
        }));
        writeOutbox(
          me.id,
          readOutbox(me.id).filter((m) => m.clientId !== item.clientId),
        );
      } catch (err) {
        if (err.status === 0) break;
        writeOutbox(
          me.id,
          readOutbox(me.id).filter((m) => m.clientId !== item.clientId),
        );
        setMessages((prev) => ({
          ...prev,
          [item.roomId]: (prev[item.roomId] || []).map((m) =>
            m.clientId === item.clientId
              ? { ...m, pending: false, failed: true, error: err.message }
              : m,
          ),
        }));
      }
    }
  }, []);

  const retryMessage = useCallback(
    async (message) => {
      const me = userRef.current;
      if (!me) return;
      writeOutbox(
        me.id,
        readOutbox(me.id).filter((m) => m.clientId !== message.clientId),
      );
      setMessages((prev) => ({
        ...prev,
        [message.roomId]: (prev[message.roomId] || []).filter(
          (m) => m.clientId !== message.clientId,
        ),
      }));
      await sendMessage({
        roomId: message.roomId,
        type: message.type,
        body: message.body,
        fileId: message.file?.id,
        replyTo: null,
      }).catch(() => {});
    },
    [sendMessage],
  );

  /* ---------------- reactions / edits / deletes ---------------- */

  const toggleReaction = useCallback(async (message, emoji) => {
    try {
      const res = await api.post(`/messages/${message.id}/react`, { emoji });
      setMessages((prev) => ({
        ...prev,
        [message.roomId]: (prev[message.roomId] || []).map((m) =>
          m.id === message.id ? res.message : m,
        ),
      }));
    } catch (err) {
      notify(err.message, 'error');
    }
  }, [notify]);

  const editMessage = useCallback(
    async (message, body) => {
      const res = await api.patch(`/messages/${message.id}`, { body });
      setMessages((prev) => ({
        ...prev,
        [message.roomId]: (prev[message.roomId] || []).map((m) =>
          m.id === message.id ? res.message : m,
        ),
      }));
    },
    [],
  );

  const deleteMessage = useCallback(
    async (message) => {
      try {
        const res = await api.del(`/messages/${message.id}`);
        setMessages((prev) => ({
          ...prev,
          [message.roomId]: (prev[message.roomId] || []).map((m) =>
            m.id === message.id ? res.message : m,
          ),
        }));
      } catch (err) {
        notify(err.message, 'error');
      }
    },
    [notify],
  );

  /* ---------------- uploading ---------------- */

  const uploadFile = useCallback(async (file, roomId) => {
    const form = new FormData();
    form.append('file', file);
    form.append('roomId', roomId);
    const res = await api.upload('/upload', form);
    return res.file;
  }, []);

  /* ---------------- typing ---------------- */

  const sendTyping = useCallback((roomId, isTyping) => {
    socketRef.current?.emit('typing', { roomId, typing: isTyping });
  }, []);

  /* ---------------- create room ---------------- */

  const createRoom = useCallback(async ({ name, kind, passphrase }) => {
    const data = await api.post('/rooms', { name, kind, passphrase });
    setRooms((prev) => {
      if (prev.some((r) => r.id === data.room.id)) return prev;
      return [data.room, ...prev];
    });
    socketRef.current?.emit('room:join', { roomId: data.room.id });
    return data.room;
  }, []);

  /* ---------------- socket ---------------- */

  useEffect(() => {
    if (!token || !user) return undefined;
    const socket = createSocket(token);
    socketRef.current = socket;

    const onConnect = () => {
      setStatus('online');
      flushOutbox();
    };
    const onDisconnect = () => setStatus('offline');

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onDisconnect);
    socket.io.on('reconnect_attempt', () => setStatus('connecting'));

    socket.on('presence:init', (payload) => setPresence(payload?.presence || {}));
    socket.on('presence:update', ({ roomId, userId, online }) => {
      setPresence((prev) => {
        const set = new Set(prev[roomId] || []);
        if (online) set.add(userId);
        else set.delete(userId);
        return { ...prev, [roomId]: [...set] };
      });
    });

    socket.on('message:new', ({ message }) => applyIncoming(message));
    socket.on('message:update', ({ message }) => applyIncoming(message));

    socket.on('typing', ({ roomId, userId, name, typing: isTyping }) => {
      setTyping((prev) => {
        const room = { ...(prev[roomId] || {}) };
        if (isTyping) room[userId] = { name, at: Date.now() };
        else delete room[userId];
        return { ...prev, [roomId]: room };
      });
      const key = `${roomId}:${userId}`;
      clearTimeout(typingTimers.current[key]);
      if (isTyping) {
        typingTimers.current[key] = setTimeout(() => {
          setTyping((prev) => {
            const room = { ...(prev[roomId] || {}) };
            delete room[userId];
            return { ...prev, [roomId]: room };
          });
        }, 4200);
      }
    });

    socket.on('read:update', ({ roomId, userId, at }) => {
      setRooms((prev) =>
        prev.map((room) =>
          room.id === roomId
            ? {
                ...room,
                members: room.members?.map((m) =>
                  m.id === userId ? { ...m, lastReadAt: Math.max(m.lastReadAt || 0, at) } : m,
                ),
              }
            : room,
        ),
      );
    });

    socket.on('room:new', ({ roomId }) => {
      socket.emit('room:join', { roomId });
      refreshRooms();
    });
    socket.on('rooms:changed', () => refreshRooms());
    socket.on('room:deleted', ({ roomId }) => {
      setRooms((prev) => prev.filter((r) => r.id !== roomId));
      setMessages((prev) => {
        const next = { ...prev };
        delete next[roomId];
        return next;
      });
      if (activeRef.current === roomId) navigate('/app', { replace: true });
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token, user?.id, applyIncoming, flushOutbox, refreshRooms, navigate]);

  /* restore queued messages after a reload */
  useEffect(() => {
    if (!user) return;
    const queued = readOutbox(user.id);
    if (!queued.length) return;
    setMessages((prev) => {
      const next = { ...prev };
      for (const item of queued) {
        const local = {
          id: `local-${item.clientId}`,
          clientId: item.clientId,
          roomId: item.roomId,
          type: item.type,
          body: item.body,
          file: null,
          replyTo: null,
          sender: user,
          createdAt: item.createdAt,
          pending: true,
          failed: false,
          reactions: [],
        };
        next[item.roomId] = mergeMessages(next[item.roomId] || [], [local]);
      }
      return next;
    });
  }, [user?.id]);

  /* clear unread counter in the tab title */
  const unreadTotal = useMemo(
    () => rooms.reduce((sum, room) => sum + (room.unread || 0), 0),
    [rooms],
  );
  useEffect(() => {
    document.title = unreadTotal
      ? `(${unreadTotal}) Knot`
      : 'Knot — chat without phone numbers';
  }, [unreadTotal]);

  useEffect(
    () => () => {
      Object.values(typingTimers.current).forEach(clearTimeout);
    },
    [],
  );

  const value = useMemo(
    () => ({
      rooms,
      roomsReady,
      messages,
      roomMeta,
      presence,
      typing,
      status,
      toast,
      notify,
      refreshRooms,
      loadMessages,
      loadOlder,
      markRead,
      setActiveRoom,
      sendMessage,
      retryMessage,
      toggleReaction,
      editMessage,
      deleteMessage,
      uploadFile,
      sendTyping,
      createRoom,
      unreadTotal,
      isOnlineIn: (roomId, userId) => (presence[roomId] || []).includes(userId),
    }),
    [
      rooms,
      roomsReady,
      messages,
      roomMeta,
      presence,
      typing,
      status,
      toast,
      notify,
      refreshRooms,
      loadMessages,
      loadOlder,
      markRead,
      setActiveRoom,
      sendMessage,
      retryMessage,
      toggleReaction,
      editMessage,
      deleteMessage,
      uploadFile,
      sendTyping,
      createRoom,
      unreadTotal,
    ],
  );

  return (
    <ChatCtx.Provider value={value}>
      {children}
      {toast && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[100] flex justify-center px-4">
          <div
            className={`animate-pop rounded-xl border px-4 py-2.5 text-sm font-medium shadow-2xl backdrop-blur-xl ${
              toast.tone === 'error'
                ? 'border-rose-400/30 bg-rose-950/80 text-rose-100'
                : 'border-white/10 bg-ink-800/90 text-mist-100'
            }`}
          >
            {toast.text}
          </div>
        </div>
      )}
    </ChatCtx.Provider>
  );
}
