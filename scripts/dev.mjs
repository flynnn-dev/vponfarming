// Development runner: Vite dev server + esbuild watch + Electron (auto-restart on main changes).
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { watch } from './build-electron.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electronPath = require('electron');

const server = await createServer({ root, configFile: path.join(root, 'vite.config.mts') });
await server.listen();
const url = server.resolvedUrls?.local?.[0] ?? 'http://127.0.0.1:5173/';
console.log(`[dev] renderer at ${url}`);

let child = null;
let restarting = false;
let shuttingDown = false;

function startElectron() {
  const env = { ...process.env, VITE_DEV_SERVER_URL: url };
  delete env.ELECTRON_RUN_AS_NODE;
  child = spawn(electronPath, ['.'], {
    cwd: root,
    stdio: 'inherit',
    env,
  });
  child.on('exit', (code) => {
    child = null;
    if (restarting) {
      restarting = false;
      startElectron();
    } else if (!shuttingDown) {
      void shutdown(code ?? 0);
    }
  });
}

let first = true;
const ctx = await watch(() => {
  if (first) {
    first = false;
    startElectron();
    return;
  }
  console.log('[dev] main/preload rebuilt, restarting Electron');
  if (child) {
    restarting = true;
    child.kill();
  } else {
    startElectron();
  }
});

async function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  child?.kill();
  await ctx.dispose();
  await server.close();
  process.exit(code);
}
process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));
