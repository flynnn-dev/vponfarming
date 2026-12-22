// Launches the real built Electron app in an isolated temp data dir twice to verify:
// 1. Clean launch, React UI mount, zero console errors, contextIsolation, 50 seeded devices, real RAM telemetry.
// 2. Restart persistence against the same SQLite database.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electronPath = require('electron');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpf-smoke-'));
const dataDir = path.join(tmpDir, 'data');

function runOnce(label) {
  return new Promise((resolve, reject) => {
    const outFile = path.join(tmpDir, `${label}.json`);
    const env = {
      ...process.env,
      VPF_SMOKE: '1',
      VPF_SMOKE_OUT: outFile,
      VPF_TEST_DATA_DIR: dataDir,
    };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(electronPath, ['.', '--smoke'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d.toString()));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`[smoke:${label}] timed out after 30s. stderr=${stderr}`));
    }, 30_000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (!fs.existsSync(outFile)) {
        reject(new Error(`[smoke:${label}] exited with code ${code} without report. stderr=${stderr}`));
        return;
      }
      const report = JSON.parse(fs.readFileSync(outFile, 'utf8'));
      if (code !== 0 || !report.ok) {
        reject(new Error(`[smoke:${label}] failed (code=${code}): ${JSON.stringify(report, null, 2)}`));
        return;
      }
      resolve(report);
    });
  });
}

try {
  const first = await runOnce('launch-1');
  console.log('[smoke] First launch verified:', JSON.stringify(first.probe));
  const second = await runOnce('launch-2');
  console.log('[smoke] Second launch (persistence) verified:', JSON.stringify(second.probe));
  if (!fs.existsSync(first.dbPath)) throw new Error('SQLite database file not created');
  console.log('[smoke] ALL CHECKS PASSED');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
