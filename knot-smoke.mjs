/* Knot end-to-end smoke test: crypto primitives + HTTP API + native WebSocket. */
import WebSocket from 'ws';
import {
  decryptText,
  encryptBytes,
  decryptBytes,
  encryptText,
  generateIdentity,
  generateRoomKey,
  openWithPassword,
  sealWithPassword,
  unwrapRoomKey,
  wrapRoomKey,
} from './web/src/lib/crypto.js';

const BASE = process.env.KNOT_URL || 'http://localhost:3001';
const API = `${BASE}/api`;

let passed = 0;
let failed = 0;

function ok(name, condition, extra) {
  if (condition) {
    passed += 1;
    console.log(`  ok  ${name}`);
  } else {
    failed += 1;
    console.log(`FAIL  ${name}`, extra ?? '');
  }
}

function eq(name, actual, expected) {
  ok(name, actual === expected, `got ${JSON.stringify(actual)} want ${JSON.stringify(expected)}`);
}

async function call(path, { method = 'GET', token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${API}${path}`, { method, headers, body: payload });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await res.json() : await res.arrayBuffer();
  return { status: res.status, data, headers: res.headers };
}

function openSocket(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE.replace('http', 'ws')}/ws`);
    const events = [];
    const timeout = setTimeout(() => reject(new Error('socket timeout')), 8000);
    ws.on('open', () => ws.send(JSON.stringify({ event: 'auth', data: { token } })));
    ws.on('message', (raw) => {
      const frame = JSON.parse(String(raw));
      events.push(frame);
      if (frame.event === 'ready') {
        clearTimeout(timeout);
        resolve({ ws, events });
      }
    });
    ws.on('error', reject);
  });
}

function waitFor(events, event, predicate = () => true, ms = 5000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const hit = events.find((f) => f.event === event && predicate(f.data));
      if (hit) {
        clearInterval(timer);
        resolve(hit.data);
      } else if (Date.now() - started > ms) {
        clearInterval(timer);
        reject(new Error(`timed out waiting for ${event}`));
      }
    }, 25);
  });
}

async function main() {
  console.log('\nCrypto primitives');
  const roomKey = generateRoomKey();
  const cipher = await encryptText(roomKey, 'hello 🌍 <script>');
  ok('text encrypts to opaque JSON', !cipher.includes('hello') && JSON.parse(cipher).v === 1);
  eq('text round-trips', await decryptText(roomKey, cipher), 'hello 🌍 <script>');
  eq('wrong key returns null', await decryptText(generateRoomKey(), cipher), null);

  const alice = await generateIdentity();
  const bob = await generateIdentity();
  const wrapped = await wrapRoomKey(roomKey, alice.privateKey, bob.publicKey, 'room-1');
  eq('wrapped key unwraps for recipient', await unwrapRoomKey(wrapped, bob.privateKey, 'room-1'), roomKey);
  eq('wrapped key is bound to room', await unwrapRoomKey(wrapped, bob.privateKey, 'room-2'), null);

  const sealed = await sealWithPassword({ privateKey: alice.privateKey }, 'correct horse battery');
  const opened = await openWithPassword(sealed, 'correct horse battery');
  eq('password sealed identity opens', opened?.privateKey, alice.privateKey);
  eq('wrong password fails', await openWithPassword(sealed, 'wrong'), null);

  const bytes = new TextEncoder().encode('attachment bytes');
  const encrypted = await encryptBytes(roomKey, bytes);
  eq('bytes round-trip', new TextDecoder().decode(await decryptBytes(roomKey, encrypted)), 'attachment bytes');
  ok('ciphertext differs from plaintext', !new TextDecoder().decode(encrypted).includes('attachment'));

  console.log('\nAuth + identities');
  const stamp = Date.now();
  const aliceSealed = await sealWithPassword({ privateKey: alice.privateKey }, 'password-alice');
  const reg = await call('/auth/register', {
    method: 'POST',
    body: {
      email: `alice+${stamp}@example.com`,
      password: 'password-alice',
      displayName: 'Alice',
      publicKey: alice.publicKey,
      sealedPrivateKey: aliceSealed,
    },
  });
  eq('register', reg.status, 201);
  const aliceToken = reg.data.token;
  ok('register returns a token', !!aliceToken);

  const identity = await call('/auth/identity', { token: aliceToken });
  eq('identity public key stored', identity.data.publicKey, alice.publicKey);
  eq('sealed private key stored', identity.data.privateKey, aliceSealed);

  const me = await call('/auth/me', { token: aliceToken });
  eq('me', me.data.user.displayName, 'Alice');

  const health = await call('/health');
  eq('health', health.data.ok, true);

  console.log('\nRooms + keys');
  const created = await call('/rooms', {
    method: 'POST',
    token: aliceToken,
    body: { name: 'E2E room', kind: 'group', passphrase: 'blue-lantern' },
  });
  eq('create room', created.status, 201);
  const roomId = created.data.room.id;
  ok('creator sees no key yet', created.data.room.members[0].hasKey === false);

  const selfWrapped = await wrapRoomKey(roomKey, alice.privateKey, alice.publicKey, roomId);
  const putKey = await call(`/rooms/${roomId}/key`, {
    method: 'PUT',
    token: aliceToken,
    body: { wrapped: selfWrapped },
  });
  eq('store own wrapped key', putKey.status, 200);

  const aliceKey = await call(`/rooms/${roomId}/key`, { token: aliceToken });
  eq('read own wrapped key', aliceKey.data.wrapped, selfWrapped);
  eq(
    'own key unwraps',
    await unwrapRoomKey(aliceKey.data.wrapped, alice.privateKey, roomId),
    roomKey,
  );

  const rooms = await call('/rooms', { token: aliceToken });
  const room = rooms.data.rooms.find((r) => r.id === roomId);
  ok('room lists member with public key', room.members[0].publicKey === alice.publicKey);
  ok('room lists hasKey', room.members[0].hasKey === true);

  console.log('\nMessages are opaque');
  const textCipher = await encryptText(roomKey, 'secret hello');
  const sent = await call(`/rooms/${roomId}/messages`, {
    method: 'POST',
    token: aliceToken,
    body: { type: 'text', body: textCipher, clientId: `c-${stamp}` },
  });
  eq('send message', sent.status, 201);
  const messageId = sent.data.message.id;
  eq('server returns ciphertext untouched', sent.data.message.body, textCipher);

  const duplicate = await call(`/rooms/${roomId}/messages`, {
    method: 'POST',
    token: aliceToken,
    body: { type: 'text', body: textCipher, clientId: `c-${stamp}` },
  });
  ok('client id dedupes', duplicate.data.duplicate === true);

  const history = await call(`/rooms/${roomId}/messages?limit=20`, { token: aliceToken });
  eq(
    'history decrypted by the client',
    await decryptText(roomKey, history.data.messages[0].body),
    'secret hello',
  );

  const editedCipher = await encryptText(roomKey, 'secret hello (edited)');
  const edited = await call(`/messages/${messageId}`, {
    method: 'PATCH',
    token: aliceToken,
    body: { body: editedCipher },
  });
  eq('edit returns ciphertext', edited.data.message.body, editedCipher);
  eq(
    'edited text round-trips',
    await decryptText(roomKey, edited.data.message.body),
    'secret hello (edited)',
  );

  const reacted = await call(`/messages/${messageId}/react`, {
    method: 'POST',
    token: aliceToken,
    body: { emoji: '🔥' },
  });
  ok('react', reacted.data.message.reactions.some((r) => r.emoji === '🔥'));

  console.log('\nInvite + guest + key handoff');
  const invite = await call(`/invite/${room.inviteCode}`);
  eq('invite lookup', invite.data.invite.roomName, 'E2E room');

  const bobSealed = await sealWithPassword({ privateKey: bob.privateKey }, 'n/a');
  void bobSealed;
  const joined = await call(`/invite/${room.inviteCode}/join`, {
    method: 'POST',
    body: { displayName: 'Bob', passphrase: 'blue-lantern', publicKey: bob.publicKey },
  });
  eq('guest joins', joined.status, 201);
  const bobToken = joined.data.token;
  const bobId = joined.data.user.id;
  ok('guest token issued', !!bobToken);

  const badPass = await call(`/invite/${room.inviteCode}/join`, {
    method: 'POST',
    body: { displayName: 'Eve', passphrase: 'nope' },
  });
  eq('wrong passphrase rejected', badPass.status, 403);

  const forBob = await wrapRoomKey(roomKey, alice.privateKey, bob.publicKey, roomId);
  const shared = await call(`/rooms/${roomId}/keys/${bobId}`, {
    method: 'PUT',
    token: aliceToken,
    body: { wrapped: forBob },
  });
  eq('alice hands the key to bob', shared.data.stored, true);

  const overwrite = await call(`/rooms/${roomId}/keys/${bobId}`, {
    method: 'PUT',
    token: aliceToken,
    body: { wrapped: 'evil' },
  });
  eq('existing key copy is not overwritten', overwrite.data.stored, false);

  const bobKey = await call(`/rooms/${roomId}/key`, { token: bobToken });
  eq('bob recovers the room key', await unwrapRoomKey(bobKey.data.wrapped, bob.privateKey, roomId), roomKey);

  const bobMsg = await call(`/rooms/${roomId}/messages`, {
    method: 'POST',
    token: bobToken,
    body: { type: 'text', body: await encryptText(roomKey, 'hi from bob') },
  });
  eq('bob sends', bobMsg.status, 201);

  console.log('\nEncrypted attachments');
  const fileBytes = new TextEncoder().encode('%PDF-1.7 encrypted stand-in');
  const fileCipher = await encryptBytes(roomKey, fileBytes);
  const form = new FormData();
  form.append('file', new Blob([fileCipher], { type: 'application/octet-stream' }), 'x.bin');
  form.append('roomId', roomId);
  const upload = await call('/upload', { method: 'POST', token: aliceToken, form });
  eq('upload ciphertext', upload.status, 201);
  const fileId = upload.data.file.id;
  ok('server does not learn the name', upload.data.file.name === 'encrypted');
  ok('server does not learn the mime', upload.data.file.mime === 'application/octet-stream');

  const mediaMeta = await encryptText(
    roomKey,
    JSON.stringify({ name: 'notes.pdf', mime: 'application/pdf', size: fileBytes.length, caption: 'read me' }),
  );
  const mediaMsg = await call(`/rooms/${roomId}/messages`, {
    method: 'POST',
    token: aliceToken,
    body: { type: 'file', body: mediaMeta, fileId },
  });
  eq('file message', mediaMsg.status, 201);
  eq(
    'metadata decrypts',
    JSON.parse(await decryptText(roomKey, mediaMsg.data.message.body)).name,
    'notes.pdf',
  );

  const download = await fetch(`${API}/files/${fileId}`, {
    headers: { Authorization: `Bearer ${bobToken}` },
  });
  eq('download content type', download.headers.get('content-type'), 'application/octet-stream');
  const downloaded = new Uint8Array(await download.arrayBuffer());
  eq(
    'downloaded ciphertext decrypts',
    new TextDecoder().decode(await decryptBytes(roomKey, downloaded)),
    '%PDF-1.7 encrypted stand-in',
  );

  const outsider = await fetch(`${API}/files/${fileId}`);
  eq('files need auth', outsider.status, 401);

  console.log('\nRealtime WebSocket');
  const aliceSock = await openSocket(aliceToken);
  const bobSock = await openSocket(bobToken);
  await waitFor(aliceSock.events, 'presence:init');
  await waitFor(aliceSock.events, 'presence:update', (d) => d.roomId === roomId && d.userId === bobId && d.online);

  bobSock.ws.send(JSON.stringify({ event: 'typing', data: { roomId, typing: true } }));
  const typing = await waitFor(aliceSock.events, 'typing', (d) => d.userId === bobId);
  eq('typing relayed', typing.typing, true);

  const rtCipher = await encryptText(roomKey, 'over the socket');
  await call(`/rooms/${roomId}/messages`, {
    method: 'POST',
    token: bobToken,
    body: { type: 'text', body: rtCipher },
  });
  const live = await waitFor(aliceSock.events, 'message:new', (d) => d.message.body === rtCipher);
  eq('message pushed to the other side', await decryptText(roomKey, live.message.body), 'over the socket');

  bobSock.ws.send(JSON.stringify({ event: 'message:read', data: { roomId, at: Date.now() } }));
  await waitFor(aliceSock.events, 'read:update', (d) => d.userId === bobId);
  ok('read receipt relayed', true);

  const roomList = await call('/rooms', { token: aliceToken });
  const bobMember = roomList.data.rooms
    .find((r) => r.id === roomId)
    ?.members.find((m) => m.id === bobId);
  ok('members expose last seen', Number(bobMember?.lastSeenAt) > 0);

  bobSock.ws.close();
  const bobOffline = await waitFor(
    aliceSock.events,
    'presence:update',
    (d) => d.roomId === roomId && d.userId === bobId && d.online === false,
  );
  ok('disconnect broadcasts last seen', Number(bobOffline.lastSeenAt) > 0);

  aliceSock.ws.close();

  console.log('\nLeave / delete / upgrade');
  const upgraded = await call('/auth/upgrade', {
    method: 'POST',
    token: bobToken,
    body: {
      email: `bob+${stamp}@example.com`,
      password: 'password-bob',
      publicKey: bob.publicKey,
      sealedPrivateKey: await sealWithPassword({ privateKey: bob.privateKey }, 'password-bob'),
    },
  });
  eq('guest upgrades', upgraded.status, 200);
  eq('upgrade clears guest', upgraded.data.user.isGuest, false);

  const del = await call(`/messages/${messageId}`, { method: 'DELETE', token: aliceToken });
  ok('delete clears body', del.data.message.deleted === true && !del.data.message.body);

  const leave = await call(`/rooms/${roomId}/leave`, { method: 'POST', token: bobToken });
  eq('leave', leave.status, 200);

  const bobRooms = await call('/rooms', { token: bobToken });
  ok('left room gone for bob', !bobRooms.data.rooms.some((r) => r.id === roomId));

  const delRoom = await call(`/rooms/${roomId}`, { method: 'DELETE', token: aliceToken });
  eq('delete room', delRoom.status, 200);

  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
