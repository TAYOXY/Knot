/*
 * Run the Pages bundle locally without the Worker's D1/KV/Durable Object
 * bindings leaking in.
 *
 * `wrangler pages dev` refuses a custom config path and always discovers the
 * project-root wrangler.jsonc, whose Durable Object binding makes Pages fail
 * to bundle. Copying the bundle to a directory outside the repo gives Wrangler
 * a clean root where only the static assets and `_worker.js` exist.
 */
import { cp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, '.pages-dist');
const target = path.join(os.tmpdir(), 'knot-pages-dev');

if (!existsSync(source)) {
  console.error('.pages-dist is missing. Run `npm run pages:build` first.');
  process.exit(1);
}

await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
await cp(source, target, { recursive: true });

const port = process.argv[2] || '8788';
const wrangler = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const child = spawn(
  process.execPath,
  [wrangler, 'pages', 'dev', '.', '--port', port, '--log-level', 'info'],
  { cwd: target, stdio: 'inherit' },
);

child.on('exit', async (code) => {
  await rm(target, { recursive: true, force: true }).catch(() => {});
  process.exit(code ?? 0);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
