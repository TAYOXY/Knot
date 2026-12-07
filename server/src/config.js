import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_DIR = path.resolve(here, '..');
export const REPO_ROOT = path.resolve(SERVER_DIR, '..');

/** Minimal .env loader (no dependency); real env vars win. */
function loadEnvFile() {
  let text;
  try {
    text = fs.readFileSync(path.join(REPO_ROOT, '.env'), 'utf8');
  } catch {
    return;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}
loadEnvFile();

export const PORT = Number(process.env.PORT || 3001);

export const DATA_DIR = path.resolve(
  process.env.DATA_DIR || path.join(REPO_ROOT, 'data'),
);
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
export const DB_PATH = path.join(DATA_DIR, 'knot.db');
export const WEB_DIST = path.join(REPO_ROOT, 'web', 'dist');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const secretFile = path.join(DATA_DIR, 'secret.txt');
  try {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {
    /* first run */
  }
  const secret = crypto.randomBytes(48).toString('base64url');
  fs.writeFileSync(secretFile, secret, { mode: 0o600 });
  return secret;
}

export const JWT_SECRET = loadSecret();
export const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 50);
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
export const SECURE_COOKIES = String(process.env.SECURE_COOKIES || '').toLowerCase() === 'true';
export const TOKEN_TTL_SEC = 60 * 60 * 24 * 30;
export const COOKIE_NAME = 'knot_token';
