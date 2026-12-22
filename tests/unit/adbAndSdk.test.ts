import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AdbService, parseAdbDevices, parseGetpropAll, parsePackageList } from '@backend/services/adb/adbService';
import { SdkService } from '@backend/services/adb/sdkService';
import { applyConfigOverrides, AvdService, parseIni } from '@backend/services/emulator/avdService';
import { extractAvdName, parseProcessJson } from '@backend/services/monitoring/processMonitor';
import type { ProcessRunner } from '@backend/utils/exec';
import { deviceCreateSchema } from '@shared/schemas';
import { createTestCore, type TestCore } from '../helpers/testCore';

const tmpDirs: string[] = [];
const cores: TestCore[] = [];
afterEach(() => {
  while (cores.length) cores.pop()?.handle.close();
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop() as string, { recursive: true, force: true });
});

function makeFakeSdkDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpf-sdk-'));
  tmpDirs.push(dir);
  const ext = process.platform === 'win32' ? '.exe' : '';
  const bat = process.platform === 'win32' ? '.bat' : '';
  fs.mkdirSync(path.join(dir, 'platform-tools'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'emulator'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'cmdline-tools', 'latest', 'bin'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'system-images', 'android-34', 'google_apis', 'x86_64'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'platform-tools', `adb${ext}`), 'stub');
  fs.writeFileSync(path.join(dir, 'emulator', `emulator${ext}`), 'stub');
  fs.writeFileSync(path.join(dir, 'cmdline-tools', 'latest', 'bin', `avdmanager${bat}`), 'stub');
  const avdHome = path.join(dir, 'avds');
  const avdDir = path.join(avdHome, 'VPHONE-001.avd');
  fs.mkdirSync(avdDir, { recursive: true });
  fs.writeFileSync(path.join(avdHome, 'VPHONE-001.ini'), `path=${avdDir}\ntarget=android-34\n`);
  fs.writeFileSync(
    path.join(avdDir, 'config.ini'),
    'hw.ramSize=2048\nhw.lcd.width=1080\nhw.lcd.height=2400\nhw.lcd.density=420\ndisk.dataPartition.size=8192M\n',
  );
  return { dir, avdHome };
}

describe('SDK and AVD detection', () => {
  it('detects SDK root, versions, AVDs, and system images without hardcoded paths', async () => {
    const core = createTestCore();
    cores.push(core);
    const { dir, avdHome } = makeFakeSdkDir();
    const runner: ProcessRunner = async (file, args) => {
      if (args[0] === 'version') {
        return { stdout: 'Android Debug Bridge version 1.0.41\nVersion 35.0.2-12147458\n', stderr: '', exitCode: 0, timedOut: false };
      }
      if (args[0] === '-version') {
        return { stdout: 'INFO | Android emulator version 35.2.10.0 (build_id 12345)\n', stderr: '', exitCode: 0, timedOut: false };
      }
      return { stdout: file, stderr: '', exitCode: 0, timedOut: false };
    };

    const sdk = new SdkService(core.settings, core.bus, runner, {
      env: { ANDROID_SDK_ROOT: dir, ANDROID_AVD_HOME: avdHome, PATH: '' },
      home: dir,
    });
    const status = await sdk.detect();
    expect(status.detected).toBe(true);
    expect(status.source).toBe('environment');
    expect(status.adbVersion).toBe('35.0.2-12147458');
    expect(status.emulatorVersion).toBe('35.2.10.0');

    const avd = new AvdService(sdk, runner);
    const avds = avd.list(true);
    expect(avds).toHaveLength(1);
    expect(avds[0]?.name).toBe('VPHONE-001');
    expect(avds[0]?.ramMb).toBe(2048);
    expect(avds[0]?.resolution).toBe('1080x2400');

    const imgs = avd.listSystemImages();
    expect(imgs).toHaveLength(1);
    expect(imgs[0]?.id).toBe('system-images;android-34;google_apis;x86_64');
  });

  it('reports problems cleanly when SDK is not installed', async () => {
    const core = createTestCore();
    cores.push(core);
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'vpf-nosdk-'));
    tmpDirs.push(empty);
    const sdk = new SdkService(core.settings, core.bus, async () => ({ stdout: '', stderr: '', exitCode: 1, timedOut: false }), {
      env: { PATH: '' },
      home: empty,
    });
    const st = await sdk.detect();
    expect(st.detected).toBe(false);
    expect(st.problems.length).toBeGreaterThan(0);
  });

  it('updates AVD config.ini cleanly while preserving unrelated keys', () => {
    const original = 'avd.ini.encoding=UTF-8\nhw.ramSize=1536\nshowDeviceFrame=yes\n';
    const updated = applyConfigOverrides(original, { 'hw.ramSize': '2048', 'hw.keyboard': 'yes' });
    const parsed = parseIni(updated);
    expect(parsed['hw.ramSize']).toBe('2048');
    expect(parsed['hw.keyboard']).toBe('yes');
    expect(parsed['showDeviceFrame']).toBe('yes');
  });

  it('accepts extension-level and decimal Android system image IDs (e.g. android-34-ext8, android-37.0)', () => {
    for (const img of [
      'system-images;android-34-ext8;google_apis_playstore;x86_64',
      'system-images;android-37.0;google_apis_playstore;x86_64',
    ]) {
      const parsed = deviceCreateSchema.safeParse({
        name: 'TEST-EXT',
        groupId: 1,
        androidVersion: '14',
        apiLevel: 34,
        systemImage: img,
        ramMb: 2048,
        storageGb: 8,
        resolution: '1080x2400',
        density: 420,
      });
      expect(parsed.success).toBe(true);
    }
  });
});

describe('ADB parsing, connection handling, timeouts, and input safety', () => {
  it('parses online, offline, and unauthorized devices', () => {
    const out = [
      '* daemon not running; starting now at tcp:5037',
      '* daemon started successfully',
      'List of devices attached',
      'emulator-5554          device product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64',
      'emulator-5556          offline',
      'R58N123456A            unauthorized',
      '',
    ].join('\n');
    const list = parseAdbDevices(out);
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({ serial: 'emulator-5554', state: 'device', isEmulator: true });
    expect(list[1]).toMatchObject({ serial: 'emulator-5556', state: 'offline', isEmulator: true });
    expect(list[2]).toMatchObject({ serial: 'R58N123456A', state: 'unauthorized', isEmulator: false });
  });

  it('parses package lists, getprop, and process monitor output', () => {
    expect(parsePackageList('package:com.example.app\npackage:bad\npackage:org.test.demo_1\n')).toEqual([
      'com.example.app',
      'org.test.demo_1',
    ]);
    const props = parseGetpropAll('[ro.build.version.release]: [14]\n[sys.boot_completed]: [1]\n');
    expect(props['ro.build.version.release']).toBe('14');
    expect(props['sys.boot_completed']).toBe('1');

    const procs = parseProcessJson(
      JSON.stringify({ pid: 4000, ppid: 100, name: 'qemu-system-x86_64.exe', cmd: 'qemu -avd VPHONE-001 -port 5554', ws: 104857600, cpu: 1200, start: 1000 }),
    );
    expect(procs).toHaveLength(1);
    expect(extractAvdName(procs[0]!.commandLine)).toBe('VPHONE-001');
  });

  it('handles ADB timeouts, spawn errors, boot completion, and rejects unsafe serials/packages', async () => {
    const core = createTestCore();
    cores.push(core);
    const { dir, avdHome } = makeFakeSdkDir();

    const runner: ProcessRunner = async (_file, args) => {
      if (args[0] === 'version') return { stdout: 'Version 35.0.2', stderr: '', exitCode: 0, timedOut: false };
      if (args[0] === '-version') return { stdout: 'Android emulator version 35.2.0', stderr: '', exitCode: 0, timedOut: false };
      if (args.includes('sys.boot_completed')) return { stdout: '1\n', stderr: '', exitCode: 0, timedOut: false };
      if (args.includes('timeout-serial')) return { stdout: '', stderr: '', exitCode: null, timedOut: true };
      if (args.includes('spawn-err')) return { stdout: '', stderr: '', exitCode: null, timedOut: false, spawnError: 'ENOENT' };
      return { stdout: '', stderr: '', exitCode: 0, timedOut: false };
    };

    const sdk = new SdkService(core.settings, core.bus, runner, {
      env: { ANDROID_SDK_ROOT: dir, ANDROID_AVD_HOME: avdHome, PATH: '' },
      home: dir,
    });
    await sdk.detect();
    const adb = new AdbService(sdk, runner);

    expect(await adb.isBootCompleted('emulator-5554')).toBe(true);
    await expect(adb.getProp('timeout-serial', 'ro.product.model')).rejects.toThrow(/timed out/i);
    await expect(adb.getProp('spawn-err', 'ro.product.model')).rejects.toThrow(/could not be started/i);
    await expect(adb.getProp('emulator-5554; rm -rf /', 'ro.product.model')).rejects.toThrow(/Invalid ADB serial/i);
    await expect(adb.uninstallPackage('emulator-5554', 'bad;pkg')).rejects.toThrow(/Invalid package name/i);
  });
});
