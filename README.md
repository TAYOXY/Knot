# Knot

**Chat without phone numbers. No SIM. Just a link.**

Knot is a self-hosted chat app for web, mobile and desktop. Instead of phone numbers, every conversation is a **room** with a shareable invite link (optionally protected by a passphrase). Guests can join in seconds with just a display name, then secure the same account later with an email and password.

Everything runs from a single Node process with a local SQLite database — no external services, no SMS, no email server required.

---

## Features

- **Invite-link rooms** — one link is all you need. Optional passphrase, rotatable link.
- **Two ways in** — join as a guest via a link, or sign up with email + password.
- **Group and one-on-one chats** — direct rooms are capped at two members.
- **Rich messages** — text, emoji, stickers, images, video, audio/voice notes, and arbitrary files.
- **Sticker studio** — turn an emoji or a photo into a sticker and send it as a PNG.
- **Message tools** — reply, react, edit, delete, read receipts, typing indicators, presence.
- **Offline-first client** — installable PWA with a service worker; recent messages live in IndexedDB, and text sent while offline is queued and delivered on reconnect.
- **No cloud dependencies** — built-in `node:sqlite`, hand-rolled JWT + `scrypt` password hashing. No native modules to compile.

---

## Requirements

- **Node.js 22.13+** (Node 24 recommended; `node:sqlite` must be available)
- npm 10+

---

## Quick start (development)

```bash
npm install
npm run dev
```

- Web client: <http://localhost:5173>
- API + Socket.IO: <http://localhost:3001> (Vite proxies `/api` and `/socket.io`)

Hot reload is enabled on both sides (server uses `node --watch`).

## Production build

```bash
npm run build   # builds web/ into web/dist
npm start       # serves the built client and API on :3001
```

Open <http://localhost:3001>. The server prints every LAN URL it can be reached on, for example:

```
  Knot is running
  → http://localhost:3001
  → http://192.168.1.20:3001  (same Wi-Fi)
```

### Using it from your phone (same Wi-Fi)

1. Run `npm run build && npm start` on your computer.
2. Connect your phone to the same network.
3. Open the LAN URL shown in the terminal (e.g. `http://192.168.1.20:3001`).
4. Create a room and share its invite link, or open an invite link someone sent you.

For a phone-friendly install, open the LAN URL in the browser and choose **Add to Home Screen** / **Install app**.

> **HTTPS matters on phones.** Service workers (offline/PWA install) and microphone access (voice notes) require a *secure context*. `localhost` qualifies, but a plain `http://192.168.x.x` address does not. To use those features from a phone, put Knot behind HTTPS — see [Deployment notes](#deployment-notes).

---

## How joining works

1. Someone creates a room (`Start a chat`) and taps **Invite**.
2. They copy `/join/<code>` and send it however they like — SMS, email, any messenger.
3. The recipient opens the link, picks a display name, and is in. If the room has a passphrase, they enter it too.
4. Guest accounts can later be secured from the profile screen with an email + password (or the owner can add people by email).

Invite codes can be rotated at any time; the old link stops working immediately.

---

## Configuration

All variables are optional. Copy `.env.example` to `.env` if you want to change defaults.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3001` | HTTP port |
| `DATA_DIR` | `./data` | SQLite database, uploads and generated secret |
| `JWT_SECRET` | auto-generated | Signing key for session tokens. If unset, a random secret is stored in `data/secret.txt` |
| `MAX_UPLOAD_MB` | `50` | Maximum upload size |
| `SECURE_COOKIES` | `false` | Set to `true` when serving over HTTPS so cookies are marked `Secure` |

### Data and backups

Everything lives in `DATA_DIR`:

```
data/
  knot.db        SQLite database (users, rooms, messages, reactions)
  uploads/       uploaded files
  secret.txt     auto-generated JWT signing secret
```

Back up that folder and you have backed up Knot. `data/` is git-ignored.

---

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Server (`:3001`, watch mode) + Vite dev server (`:5173`) |
| `npm run dev:server` | Server only |
| `npm run dev:web` | Vite only |
| `npm run build` | Build the client into `web/dist` |
| `npm start` | Serve the built client + API from `:3001` |
| `npm run preview` | Build, then start |

---

## Project layout

```
server/
  src/
    index.js         Express app, static SPA serving, security headers
    config.js        paths, port, upload limit, JWT secret
    db.js            schema, queries, serializers
    auth.js          JWT, cookies, scrypt hashing, middleware
    realtime.js      Socket.IO: presence, typing, read receipts, broadcasts
    util.js          IDs, invite codes, token helpers
    routes/
      auth.js        register / login / logout / me / upgrade
      rooms.js       create, list, invite preview + join, membership
      messages.js    history, send, react, edit, delete, read
      files.js       upload + authenticated Range-capable download
web/
  src/
    state/           AuthContext, ChatContext (single source of chat state)
    pages/           Landing, Login, Register, Join, AppShell, ChatView
    components/      Composer, MessageBubble, StickerMaker, modals, …
    lib/             api client, socket, IndexedDB cache, emoji, utils
  public/
    sw.js            hand-written service worker
    manifest.webmanifest
```

---

## Offline behaviour

- App shell and static assets are cached by `public/sw.js`.
- Recent messages (up to 300 per room) and the room list are cached locally.
- Text messages sent while offline are stored in a local outbox and sent automatically when the socket reconnects.
- Uploaded media is cached after first view, so previously opened images/voice notes work offline.
- Reloading while offline keeps you signed in using the cached profile.

Limits: images/video that were never opened may not be available offline; new uploads require a connection.

---

## Security notes

- **Not end-to-end encrypted.** Messages and files are stored in plaintext in the SQLite database on the host. Run Knot on a machine you trust, and use HTTPS if it is exposed beyond your LAN.
- Passwords are hashed with `scrypt`; sessions use HMAC-SHA256 JWTs in an httpOnly cookie (also mirrored in `localStorage` so media URLs authenticate).
- Uploaded files are stored with a MIME-derived extension. Only images, audio, video and plain text are served inline; everything else (including PDFs) is served as `attachment` with a sandboxing CSP. SVG is never served inline.
- File downloads require membership in the room that owns the file.
- Invite codes are random and can be rotated; rooms can be deleted by their owner.

---

## Deployment notes

Knot is designed as a **single-instance** app:

- Socket.IO uses the in-memory adapter, so state is not shared across processes.
- SQLite is a single-file database (WAL mode is not required for this app).
- Put it behind a reverse proxy (Caddy, nginx, Traefik) for TLS. Make sure WebSocket upgrades for `/socket.io` are forwarded, and set `SECURE_COOKIES=true` when the public URL is HTTPS.
- Keep `DATA_DIR` on persistent storage.

Example Caddyfile:

```
chat.example.com {
  reverse_proxy 127.0.0.1:3001
}
```

---

## Troubleshooting

- **`node:sqlite` not found** — upgrade to Node 22.13+ (Node 24 recommended).
- **Port already in use** — set `PORT=3002` (or stop the other process).
- **`npm ls` reports `invalid: "~8.21.0" ... ws@8.23.1`** — expected. The root `overrides` pins `ws` to a patched release for GHSA-37g9-w4hg-h9qr; `npm audit` should report zero vulnerabilities.
- **Invite link opens but joining fails** — the link may have been rotated, the room deleted, or the passphrase is wrong.
- **Media does not load behind a proxy** — confirm cookies and `/api/files/*` are forwarded, and that the proxy allows large request bodies for uploads.
