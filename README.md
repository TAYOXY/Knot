# Knot

**Chat without phone numbers. No SIM. Just a link. And it's end-to-end encrypted.**

Knot is a chat app for web, mobile and desktop. Instead of phone numbers, every conversation is a **room** with a shareable invite link (optionally protected by a passphrase). Guests can join in seconds with just a display name, then secure the same account later with an email and password.

Messages and attachments are encrypted **in the browser**. The server only stores ciphertext, so it cannot read your conversations or open your files.

Two backends are included:

- **Cloudflare Worker** (production) — Hono + D1 + a Durable Object for realtime + KV for encrypted attachments.
- **Node.js server** (local/self-hosted) — Express + `node:sqlite` + native WebSocket.

Both speak the same API, so the web client works with either one.

---

## Features

- **End-to-end encryption** — AES-GCM-256 for messages and files; per-room keys wrapped per member with ECDH P-256.
- **Invite-link rooms** — one link is all you need. The room key travels in the URL fragment (`#k=…`), which browsers never send to the server.
- **Two ways in** — join as a guest via a link, or sign up with email + password.
- **Group and one-on-one chats** — direct rooms are capped at two members.
- **Rich messages** — text, emoji, stickers, images, video, audio/voice notes, and arbitrary files.
- **Sticker studio** — turn an emoji or a photo into a sticker and send it as a PNG.
- **Message tools** — reply, react, edit, delete, read receipts, typing indicators, presence, and last seen.
- **Offline-first client** — installable PWA with a service worker; recent messages live in IndexedDB, and text sent while offline is queued and delivered on reconnect.
- **No phone numbers, no SMS, no email server** — invite links are the whole address book.

---

## Requirements

- **Node.js 22.13+** (Node 24 recommended; `node:sqlite` must be available)
- npm 10+
- Optional for Cloudflare: a Cloudflare account with Workers, D1 and KV enabled

---

## Quick start (development)

```bash
npm install
npm run dev
```

- Web client: <http://localhost:5173>
- API + WebSocket: <http://localhost:3001> (Vite proxies `/api` and `/ws`)

Hot reload is enabled on both sides (the server runs with `node --watch`).

## Production build (Node)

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

For a phone-friendly install, open the LAN URL and choose **Add to Home Screen** / **Install app**.

> **HTTPS matters on phones.** Service workers (offline/PWA install) and microphone access (voice notes) require a *secure context*. `localhost` qualifies, but a plain `http://192.168.x.x` address does not. Put Knot behind HTTPS or deploy it to Cloudflare.

---

## How joining works

1. Someone creates a room (`Start a chat`) and taps **Invite**.
2. They copy an invite link containing two parts: `/join/<code>#k=<room-key>`.
3. The recipient opens the link, picks a display name, and is in. If the room has a passphrase, they enter it too.
4. The app reads the key from the `#` fragment, stores it locally, and wraps a copy for the new member's public key.
5. Guest accounts can later be secured from the profile screen with an email + password (or the owner can add people by email).

Invite codes can be rotated at any time; the old link stops working immediately. Rotating a link does **not** change the room key, so existing members keep reading history.

---

## End-to-end encryption

### What the server can see

| Data | Server sees |
| --- | --- |
| Message text, edits, captions | Opaque ciphertext |
| Attachment bytes | Opaque ciphertext |
| Attachment name, MIME type, caption | Encrypted inside the message body |
| Room name, member names, roles | Plaintext |
| Message type (`text`, `image`, …), timestamps, read state | Plaintext |
| Last seen timestamps | Plaintext |
| Ciphertext sizes and upload sizes | Plaintext |

The server never receives a room key, a private key, or a plaintext password.

### How the keys work

- Each room has a random **AES-GCM-256 room key**, created by the room owner's browser.
- Each account has a **P-256 ECDH key pair**.
  - Email/password accounts: the private key is sealed with PBKDF2-SHA256 (310,000 iterations) + AES-GCM under the account password and stored on the server. It can only be opened with the password.
  - Guest accounts: the private key stays in the browser (`localStorage`), and only the public key is uploaded. Upgrading to email/password seals and uploads it.
- A room key is wrapped for each member using **ECDH → HKDF-SHA256 → AES-GCM**, bound to the room id. The server stores only wrapped copies (`room_keys`).
- An invite link carries the raw room key in the URL **fragment** (`#k=…`). Fragments are not sent in HTTP requests, so the key never reaches the server.
- New members normally receive the key from an existing member's browser, not from the server.

### Key loss and recovery

- **Email/password account:** sign in on any device and the sealed private key is recovered with your password.
- **Guest account:** the private key exists only in that browser. Clearing site data or switching devices permanently loses access to previously encrypted messages.
- **Forgotten password:** there is no recovery. The server cannot decrypt the sealed private key.
- **No key holder left:** if every member who holds a room key leaves and clears their data, remaining ciphertext is unreadable.
- **Invite link without `#k=`:** the recipient can join the room but cannot decrypt messages. Ask a member to share a fresh invite link from inside the app.

Local IndexedDB caches decrypted messages on your own device for offline use. That cache is not uploaded.

---

## Configuration (Node server)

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
  knot.db        SQLite database (users, rooms, messages, reactions, wrapped keys)
  uploads/       encrypted attachment blobs
  secret.txt     auto-generated JWT signing secret
```

Back up that folder and you have backed up Knot. `data/` is git-ignored. Backups contain ciphertext and wrapped keys, not plaintext.

---

## Cloudflare deployment

The Worker lives in `worker/` and is configured by `wrangler.jsonc`.

Public app (Cloudflare Pages): <https://knot-chat.pages.dev>

Worker backend: <https://knot.tescrobotics.workers.dev>

The Pages deployment is a thin same-origin frontend: it serves the built client and proxies `/api/*` and `/ws` to the Worker. The Worker still owns D1, KV, the Durable Object and static fallback assets, so the API, cookies, CSP and WebSocket behaviour are identical on both URLs.

Bindings (Worker):

| Binding | Resource | Purpose |
| --- | --- | --- |
| `DB` | D1 `knot` | Users, rooms, messages, reactions, wrapped room keys |
| `FILES` | KV namespace | Encrypted attachment bytes |
| `ROOMS` | Durable Object `RoomHub` | WebSocket hub, presence, typing, read receipts |
| `ASSETS` | Static assets | Built client from `web/dist` |
| `JWT_SECRET` | Secret | Session token signing key |

First-time setup:

```bash
npm install
npm run build

# Create the tables in the remote database
npm run db:init

# Existing databases created before last seen: add the column once
npx wrangler d1 execute knot --remote \
  --command "ALTER TABLE users ADD COLUMN last_seen_at INTEGER NOT NULL DEFAULT 0"

# Store the token signing secret (paste a long random value)
npx wrangler secret put JWT_SECRET

npm run worker:deploy
```

Deploy the Pages frontend (the project already exists):

```bash
npm run pages:deploy
```

`pages:deploy` builds `web/dist`, assembles `.pages-dist` with `pages/_worker.js`, and uploads it to the `knot-chat` Pages project. The proxy target is the Worker URL in `pages/_worker.js`; update it if you deploy the Worker under a different hostname.

`npm run pages:dev` runs the same bundle locally. It copies the bundle to a temporary directory first so Wrangler does not pick up the Worker's D1/KV/Durable Object bindings from the repository root.

Local Worker development (uses a local D1 and KV):

```bash
npm run db:init:local
npm run worker:dev
```

`worker:dev` builds the client and starts Wrangler on <http://127.0.0.1:8787>. Put a development `JWT_SECRET` in `.dev.vars` for local runs.

### Cloudflare limits

- **Attachments are capped at 20 MB** on the Worker because a KV value is limited to 25 MiB. The Node server defaults to 50 MB.
- The Durable Object is a single global hub. That is simple and fast for small/medium deployments; a very large multi-region deployment would shard rooms across objects.
- WebCrypto on Workers rejects PBKDF2 above **100,000 iterations**, so the Worker hashes passwords with 100,000 iterations. Client-side identity sealing uses 310,000 iterations in the browser.
- D1 and KV have their own storage and request quotas; see the Cloudflare dashboard.

### Deploying from a different Cloudflare account

`wrangler.jsonc` contains the D1 database id and KV namespace id for the account that created them. To deploy into another account, create a D1 database and KV namespace there, replace the ids, apply `worker/schema.sql`, set `JWT_SECRET`, then deploy. `wrangler whoami` shows which account is currently authenticated.

---

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Node server (`:3001`, watch mode) + Vite dev server (`:5173`) |
| `npm run dev:server` | Node server only |
| `npm run dev:web` | Vite only |
| `npm run build` | Build the client into `web/dist` |
| `npm start` | Serve the built client + API from `:3001` |
| `npm run preview` | Build, then start |
| `npm run worker:dev` | Build, then run the Worker locally with Wrangler |
| `npm run worker:deploy` | Build, then deploy the Worker |
| `npm run pages:build` | Build the client and assemble `.pages-dist` |
| `npm run pages:dev` | Build and run the Pages bundle locally |
| `npm run pages:deploy` | Build and deploy to `knot-chat.pages.dev` |
| `npm run db:init` | Apply `worker/schema.sql` to remote D1 |
| `npm run db:init:local` | Apply the schema to local D1 |

---

## Project layout

```
worker/
  src/
    index.js         Hono app: auth, rooms, messages, uploads, static assets
    realtime.js      Durable Object WebSocket hub, presence and last seen
    security.js      WebCrypto PBKDF2, HMAC JWTs, ids
    store.js         D1 queries + JSON serialisers
  schema.sql         D1 schema
pages/
  _worker.js         Pages entry: static assets + /api and /ws proxy
wrangler.jsonc       Worker, D1, KV, DO and asset bindings
scripts/
  build-pages.mjs    Assemble .pages-dist
  pages-dev.mjs      Run the Pages bundle locally without Worker bindings
server/
  src/
    index.js         Express app, static SPA serving, security headers
    config.js        paths, port, upload limit, JWT secret
    db.js            schema, queries, serialisers
    auth.js          JWT, cookies, PBKDF2 hashing, middleware
    realtime.js      native WebSocket: presence, typing, read receipts
    util.js          IDs, invite codes, token helpers
    routes/
      auth.js        register / login / logout / me / identity / upgrade
      rooms.js       create, list, invite preview + join, room keys, membership
      messages.js    history, send, react, edit, delete, read
      files.js       encrypted upload + authenticated download
web/
  src/
    state/           AuthContext, ChatContext (single source of chat state)
    pages/           Landing, Login, Register, Join, AppShell, ChatView
    components/      Composer, MessageBubble, StickerMaker, modals, …
    lib/
      crypto.js      AES-GCM, ECDH wrapping, PBKDF2 sealing, invite keys
      keys.js        identity + room key lifecycle and sharing
      media.js       decrypt attachments into object URLs
      socket.js      native WebSocket client
      api.js         fetch wrapper
      cache.js       IndexedDB message cache
  public/
    sw.js            hand-written service worker
    manifest.webmanifest
```

Both backends use the same `{ event, data }` WebSocket protocol on `/ws`.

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

- **End-to-end encrypted.** Message bodies, edits, attachment names/MIME types/captions, and attachment bytes are encrypted in the browser. The server stores ciphertext, wrapped room keys, and metadata (membership, timestamps, message type, sizes).
- Passwords are hashed with PBKDF2-SHA256. Sessions use HMAC-SHA256 JWTs in an httpOnly cookie (mirrored in `localStorage` so media URLs authenticate).
- Invite links contain the room key only in the URL fragment, which is never sent to the server. Treat the full link as a secret.
- Every attachment download requires membership in the room that owns the file; the response is `application/octet-stream` with `nosniff` and a sandboxing CSP.
- Invite codes are random and can be rotated; rooms can be deleted by their owner.
- The app enforces a strict CSP, `X-Frame-Options: DENY`, `nosniff` and a restricted permissions policy.
- Compromised server + compromised account password can expose that account's sealed private key. Guest private keys never leave the browser.

---

## Deployment notes (self-hosted Node)

Knot is designed as a **single-instance** app:

- The realtime hub keeps WebSocket state in memory, so it is not shared across processes.
- SQLite is a single-file database.
- Put it behind a reverse proxy (Caddy, nginx, Traefik) for TLS. Forward WebSocket upgrades for `/ws`, and set `SECURE_COOKIES=true` when the public URL is HTTPS.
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
- **Messages show as locked** — this device does not have the room key. Open a fresh invite link that contains `#k=…`, or ask a member to share the key from inside the app.
- **Invite link opens but joining fails** — the link may have been rotated, the room deleted, or the passphrase is wrong.
- **Upload rejected on Cloudflare** — attachments are limited to 20 MB there (KV limit). Use the Node server for larger files.
- **`Pbkdf2 failed: iteration counts above 100000 are not supported`** — Cloudflare's WebCrypto limit. Keep `PBKDF2_ITERATIONS` at or below 100,000 in `worker/src/security.js`.
- **Wrangler deploys to the wrong account** — `wrangler whoami` shows the authenticated account. Log in to the account that owns the D1/KV ids, or create resources in the target account and update `wrangler.jsonc`.
- **Media does not load behind a proxy** — confirm cookies and `/api/files/*` are forwarded, and that the proxy allows large request bodies for uploads.
- **`npm ls` reports `invalid: "~8.21.0" ... ws@8.23.1`** — expected. The root `overrides` pins `ws` to a patched release for GHSA-37g9-w4hg-h9qr; `npm audit` should report zero vulnerabilities.
