// Runs vitest inside Electron's bundled Node runtime (ELECTRON_RUN_AS_NODE) so the
// better-sqlite3 native binary built for Electron is the same one used by tests.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electronPath = require('electron');
const vitestEntry = path.join(root, 'node_modules', 'vitest', 'vitest.mjs');

const child = spawn(electronPath, [vitestEntry, ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});
child.on('exit', (code) => process.exit(code ?? 1));
