/* Tiny IndexedDB helper: offline message history. Fails silently. */
const DB_NAME = 'knot';
const DB_VERSION = 1;
const MAX_CACHED = 300;

let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no indexeddb'));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('messages')) {
        db.createObjectStore('messages', { keyPath: 'roomId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch(() => null);
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    const transaction = db.transaction(store, mode);
    const objectStore = transaction.objectStore(store);
    let result = null;
    try {
      result = fn(objectStore);
    } catch {
      resolve(null);
      return;
    }
    transaction.oncomplete = () => resolve(result?.result ?? result ?? null);
    transaction.onerror = () => resolve(null);
    transaction.onabort = () => resolve(null);
  });
}

export async function cacheMessages(roomId, list) {
  const trimmed = list.slice(-MAX_CACHED).map((m) => ({
    ...m,
    file: m.file ? { ...m.file } : null,
  }));
  await tx('messages', 'readwrite', (store) =>
    store.put({ roomId, list: trimmed, updatedAt: Date.now() }),
  );
}

export async function readCachedMessages(roomId) {
  const record = await tx('messages', 'readonly', (store) => store.get(roomId));
  return record?.list || null;
}

export async function clearCache() {
  await tx('messages', 'readwrite', (store) => store.clear());
}
