/*
 * Assemble the directory uploaded to Cloudflare Pages:
 * the Vite build plus the Pages `_worker.js` entry point.
 */
import { copyFile, cp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'web', 'dist');
const out = path.join(root, '.pages-dist');
const worker = path.join(root, 'pages', '_worker.js');

if (!existsSync(dist)) {
  console.error('web/dist is missing. Run `npm run build` first.');
  process.exit(1);
}

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(dist, out, { recursive: true });
await copyFile(worker, path.join(out, '_worker.js'));

console.log(`Pages bundle ready: ${out}`);
