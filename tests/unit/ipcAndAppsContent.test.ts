import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createBackend, type BackendContainer } from '@backend/container';
import { AppService } from '@backend/services/apps/appService';
import { applyPendingRestore } from '@backend/services/backup/backupService';
import { validateApkFile } from '@backend/utils/paths';
import { createIpcRouter } from '../../electron/ipc/router';

const tmpDirs: string[] = [];
const backends: BackendContainer[] = [];

afterEach(async () => {
  while (backends.length) await backends.pop()!.shutdown();
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop() as string, { recursive: true, force: true });
});

function makeBackend() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpf-ipc-'));
  tmpDirs.push(dir);
  const b = createBackend({
    configDir: path.join(dir, 'cfg'),
    defaultDataDir: path.join(dir, 'data'),
    migrationsDir: path.resolve(process.cwd(), 'backend', 'database', 'migrations'),
    appVersion: '1.0.0-test',
    isPackaged: false,
  });
  backends.push(b);
  return { dir, backend: b };
}

function createFakeApk(dir: string, name: string, validManifest = true): string {
  const file = path.join(dir, name);
  const buf = Buffer.alloc(2048, 0);
  // ZIP local file header magic PK\x03\x04
  buf[0] = 0x50;
  buf[1] = 0x4b;
  buf[2] = 0x03;
  buf[3] = 0x04;
  if (validManifest) buf.write('AndroidManifest.xml', 1024);
  fs.writeFileSync(file, buf);
  return file;
}

describe('IPC validation and routing', () => {
  it('validates payloads strictly, rejects invalid inputs and unknown channels', async () => {
    const { backend } = makeBackend();
    const router = createIpcRouter(backend, {
      pickFile: async () => [],
      revealDataDir: async () => undefined,
    });

    // Valid summary call returns 50 seeded profiles
    const sum = await router.dispatch('dashboard.summary');
    expect(sum.ok).toBe(true);
    if (sum.ok) expect(sum.data.total).toBe(50);

    // Invalid channel rejected
    const badCh = await router.dispatch('exec.shell' as never, { cmd: 'whoami' });
    expect(badCh.ok).toBe(false);
    if (!badCh.ok) expect(badCh.error.code).toBe('FORBIDDEN');

    // Invalid device create payload (negative RAM, bad resolution)
    const badDev = await router.dispatch('devices.create', {
      name: 'BAD',
      groupId: 1,
      androidVersion: '14',
      apiLevel: 34,
      systemImage: 'system-images;android-34;google_apis;x86_64',
      ramMb: -50,
      storageGb: 8,
      resolution: 'not-a-res',
      density: 420,
    });
    expect(badDev.ok).toBe(false);
    if (!badDev.ok) expect(badDev.error.code).toBe('VALIDATION');

    // Invalid settings update (warning >= critical)
    const badSet = await router.dispatch('settings.update', { cpuWarningPercent: 98, cpuCriticalPercent: 90 });
    expect(badSet.ok).toBe(false);
    if (!badSet.ok) expect(badSet.error.code).toBe('VALIDATION');
  });
});

describe('APK validation and Application Manager', () => {
  it('rejects non-APK, invalid ZIP, UNC paths, and missing manifest; installs valid APK', async () => {
    const { dir, backend } = makeBackend();
    const txt = path.join(dir, 'readme.txt');
    fs.writeFileSync(txt, 'hello');
    expect(() => validateApkFile(txt)).toThrow(/Only \.apk/i);
    expect(() => validateApkFile('\\\\server\\share\\evil.apk')).toThrow(/network \(UNC\)/i);

    const noManifest = createFakeApk(dir, 'broken.apk', false);
    expect(() => validateApkFile(noManifest)).toThrow(/AndroidManifest\.xml/i);

    const validApk = createFakeApk(dir, 'sample.apk', true);
    expect(validateApkFile(validApk).size).toBe(2048);

    const d1 = backend.devices.all()[0]!;
    const installed: string[] = [];
    const appSvc = new AppService(
      backend.handle,
      backend.activity,
      backend.devices,
      { requireRunningSerial: () => 'emulator-5554' },
      {
        describePackages: async () => [{ packageName: 'com.demo.app', versionName: '1.2.0', versionCode: '12', isSystem: false }],
        installApk: async (_s, p) => {
          installed.push(p);
          return { stdout: 'Performing Streamed Install\nSuccess\n', stderr: '', exitCode: 0, timedOut: false };
        },
        uninstallPackage: async () => ({ stdout: 'Success\n', stderr: '', exitCode: 0, timedOut: false }),
        isPackageInstalled: async (_s, pkg) => pkg === 'com.demo.app',
      },
    );

    const res = await appSvc.install(d1.id, validApk, true);
    expect(res.ok).toBe(true);
    expect(installed).toHaveLength(1);
    expect((await appSvc.list(d1.id, false))[0]?.packageName).toBe('com.demo.app');
    expect((await appSvc.check(d1.id, 'com.demo.app')).installed).toBe(true);
    expect((await appSvc.uninstall(d1.id, 'com.demo.app')).ok).toBe(true);
  });
});

describe('Content Workspace and Backup/Restore', () => {
  it('manages projects, folders, imported media, metadata, and blocks path traversal on preview URLs', async () => {
    const { dir, backend } = makeBackend();
    const proj = backend.content.createProject({ name: 'Release Demo', description: 'App screenshots', status: 'in_preparation' });
    const folder = backend.content.createFolder(proj.id, 'Screenshots');

    const img = path.join(dir, 'shot.png');
    const bad = path.join(dir, 'script.exe');
    fs.writeFileSync(img, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    fs.writeFileSync(bad, 'nope');

    const res = await backend.content.importFiles(proj.id, folder.id, [img, bad]);
    expect(res.imported).toHaveLength(1);
    expect(res.rejected).toHaveLength(1);

    const item = res.imported[0]!;
    const updated = backend.content.updateMedia(item.id, {
      caption: 'Login screen',
      notes: 'Tested on Android 14',
      tags: ['ui', 'android14'],
      status: 'ready',
    });
    expect(updated.status).toBe('ready');
    expect(updated.tags).toEqual(['ui', 'android14']);

    // Preview resolution works for stored file and rejects traversal
    const urlPath = new URL(updated.previewUrl).pathname;
    expect(backend.content.resolvePreviewFile(urlPath)).toBe(updated.filePath);
    expect(backend.content.resolvePreviewFile('/images/../../secret.txt')).toBeNull();
    expect(backend.content.resolvePreviewFile('/other/file.png')).toBeNull();

    // Delete media removes the copied file
    backend.content.deleteMedia(item.id);
    expect(fs.existsSync(updated.filePath)).toBe(false);
  });

  it('creates verified SQLite backups and applies scheduled restore cleanly before startup', async () => {
    const { dir, backend } = makeBackend();
    const backup = await backend.backup.create();
    expect(backup.size).toBeGreaterThan(0);
    expect(backend.backup.list().map((b) => b.name)).toContain(backup.name);

    // Mutate DB after backup
    const extraGroup = backend.groups.create('AfterBackup', 'temp');
    expect(backend.groups.list()).toHaveLength(6);

    // Schedule restore, shut down DB, apply pending restore, reopen
    await backend.backup.scheduleRestore(backup.name);
    const dbPath = backend.paths.dbPath;
    const cfgDir = path.join(dir, 'cfg');
    await backend.shutdown();
    backends.pop();

    const restored = applyPendingRestore(cfgDir, dbPath);
    expect(restored.error).toBeNull();
    expect(restored.restoredFrom).toContain(backup.name);

    // Reopen backend and verify AfterBackup group is gone
    const b2 = createBackend({
      configDir: cfgDir,
      defaultDataDir: path.join(dir, 'data'),
      migrationsDir: path.resolve(process.cwd(), 'backend', 'database', 'migrations'),
      appVersion: '1.0.0-test',
      isPackaged: false,
    });
    backends.push(b2);
    expect(b2.groups.list()).toHaveLength(5);
    expect(b2.groups.list().some((g) => g.id === extraGroup.id)).toBe(false);
    expect(b2.devices.count()).toBe(50);
  });
});
