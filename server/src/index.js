import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { MAX_UPLOAD_MB, PORT, WEB_DIST } from './config.js';
import { attachUser } from './auth.js';
import { initRealtime } from './realtime.js';
import authRoutes from './routes/auth.js';
import roomRoutes from './routes/rooms.js';
import messageRoutes from './routes/messages.js';
import fileRoutes, { cleanupOrphanUploads } from './routes/files.js';

const app = express();
const server = http.createServer(app);

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=()');
  next();
});

app.use(express.json({ limit: '2mb' }));
app.use(attachUser);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, name: 'knot', time: Date.now() });
});

app.use('/api/auth', authRoutes);
app.use('/api', roomRoutes);
app.use('/api', messageRoutes);
app.use('/api', fileRoutes);

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

/* ---- serve the built client when it exists ---- */
const hasClient = fs.existsSync(path.join(WEB_DIST, 'index.html'));
if (hasClient) {
  app.use(
    express.static(WEB_DIST, {
      index: false,
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "img-src 'self' data: blob:",
        "media-src 'self' blob:",
        "style-src 'self' 'unsafe-inline'",
        "script-src 'self'",
        "connect-src 'self' ws: wss:",
        "font-src 'self' data:",
        "frame-ancestors 'none'",
      ].join('; '),
    );
    res.sendFile(path.join(WEB_DIST, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res
      .type('text/plain')
      .send(
        'Knot API is running. The web client is not built yet — run "npm run dev" (or "npm run build" then "npm start").',
      );
  });
}

/* ---- errors ---- */
app.use((err, _req, res, _next) => {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: `Files can be up to ${MAX_UPLOAD_MB} MB.` });
  }
  if (err?.message === 'Unauthorized' || err?.message === 'unauthorized') {
    return res.status(401).json({ error: 'Not signed in' });
  }
  console.error('[knot]', err);
  const status = err?.status && err.status >= 400 ? err.status : 500;
  res.status(status).json({ error: status === 500 ? 'Something went wrong.' : err.message });
});

initRealtime(server);

server.listen(PORT, '0.0.0.0', () => {
  cleanupOrphanUploads();
  const nets = os.networkInterfaces();
  const lan = Object.values(nets)
    .flat()
    .filter((n) => n && n.family === 'IPv4' && !n.internal)
    .map((n) => n.address);

  console.log('');
  console.log('  Knot is running');
  console.log(`  → http://localhost:${PORT}`);
  for (const ip of lan) console.log(`  → http://${ip}:${PORT}  (same Wi-Fi)`);
  if (!hasClient) console.log('  (client not built — use "npm run dev")');
  console.log('');
});

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
