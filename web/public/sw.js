/* Knot service worker — app shell + media caching, no build step needed. */
const VERSION = 'knot-v1';
const SHELL = ['/', '/app', '/index.html', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(`${VERSION}-shell`)
      .then((cache) => cache.addAll(SHELL).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const isMedia = (path) => path.startsWith('/api/files/');
const isStatic = (path) =>
  path.startsWith('/assets/') || /\.(js|mjs|css|woff2?|ttf|svg|png|jpg|jpeg|webp|gif|ico)$/i.test(path);

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/socket.io')) return;

  // Uploaded media: instant from cache, fill on first view.
  if (isMedia(url.pathname)) {
    event.respondWith(
      caches.open(`${VERSION}-media`).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        try {
          const res = await fetch(request);
          if (res.ok) cache.put(request, res.clone());
          return res;
        } catch {
          return hit || Response.error();
        }
      }),
    );
    return;
  }

  // Never cache live API calls.
  if (url.pathname.startsWith('/api/')) return;

  // Navigations: network first, fall back to the cached shell.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(request);
          const cache = await caches.open(`${VERSION}-shell`);
          cache.put('/index.html', res.clone());
          return res;
        } catch {
          const cache = await caches.open(`${VERSION}-shell`);
          return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error();
        }
      })(),
    );
    return;
  }

  // Build assets: stale-while-revalidate.
  if (isStatic(url.pathname)) {
    event.respondWith(
      caches.open(`${VERSION}-assets`).then(async (cache) => {
        const hit = await cache.match(request);
        const network = fetch(request)
          .then((res) => {
            if (res.ok) cache.put(request, res.clone());
            return res;
          })
          .catch(() => hit);
        return hit || network;
      }),
    );
  }
});
