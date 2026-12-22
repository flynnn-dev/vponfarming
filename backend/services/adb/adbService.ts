import { ADB_SERIAL_REGEX, PACKAGE_NAME_REGEX } from '@shared/constants';
import type { AdbDeviceEntry, DeviceInfoDTO, InstalledAppDTO } from '@shared/types';
import { AppError, errorMessage } from '../../utils/errors';
import { runProcess, type ExecResult, type ProcessRunner } from '../../utils/exec';
import type { SdkService } from './sdkService';

export interface AdbLogger {
  warn(action: string, message: string): void;
}

/** Parses the output of `adb devices -l`. Exposed for unit tests. */
export function parseAdbDevices(stdout: string): AdbDeviceEntry[] {
  const out: AdbDeviceEntry[] = [];
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('*') || /^List of devices/i.test(line) || line.startsWith('adb server')) continue;
    const m = /^(\S+)\s+(\S+)(?:\s+(.*))?$/.exec(line);
    if (!m) continue;
    const serial = m[1] as string;
    const rawState = m[2] as string;
    const state: AdbDeviceEntry['state'] =
      rawState === 'device' ? 'device' : rawState === 'offline' ? 'offline' : rawState === 'unauthorized' ? 'unauthorized' : 'unknown';
    out.push({ serial, state, rawState, isEmulator: serial.startsWith('emulator-'), avdName: null });
  }
  return out;
}

/** Parses `pm list packages` style output. */
export function parsePackageList(stdout: string): string[] {
  return stdout
    .split(/\r?\n/)
    .map((l) => /^package:(?:.*=)?([A-Za-z0-9_.]+)\s*$/.exec(l.trim())?.[1])
    .filter((p): p is string => Boolean(p) && PACKAGE_NAME_REGEX.test(p as string));
}

export function parseGetpropAll(stdout: string): Record<string, string> {
  const props: Record<string, string> = {};
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^\[([^\]]+)\]:\s*\[(.*)\]\s*$/.exec(line.trim());
    if (m) props[m[1] as string] = m[2] as string;
  }
  return props;
}

/**
 * All adb access goes through this service. Commands are built from fixed argument vectors with validated
 * serials/package names; the frontend can never inject a shell command.
 */
export class AdbService {
  constructor(
    private readonly sdk: SdkService,
    private readonly runner: ProcessRunner = runProcess,
    private readonly logger: AdbLogger | null = null,
  ) {}

  private assertSerial(serial: string): void {
    if (!ADB_SERIAL_REGEX.test(serial)) throw new AppError('VALIDATION', `Invalid ADB serial: ${serial}`);
  }

  private assertPackage(pkg: string): void {
    if (!PACKAGE_NAME_REGEX.test(pkg)) throw new AppError('VALIDATION', `Invalid package name: ${pkg}`);
  }

  isAvailable(): boolean {
    return this.sdk.adbPath !== null;
  }

  private requireAdb(): string {
    const p = this.sdk.adbPath;
    if (!p) throw new AppError('SDK_UNAVAILABLE', 'ADB executable not found. Configure the Android SDK in Settings.');
    return p;
  }

  /** Low-level runner. Throws AppError(ADB_ERROR) on spawn failure or timeout, returns result otherwise. */
  async exec(args: string[], timeoutMs = 20_000, input?: string): Promise<ExecResult> {
    const adb = this.requireAdb();
    const res = await this.runner(adb, args, { timeoutMs, env: this.sdk.childEnv(), input });
    if (res.spawnError) {
      this.logger?.warn('adb.error', `adb could not run: ${res.spawnError}`);
      throw new AppError('ADB_ERROR', `adb could not be started: ${res.spawnError}`);
    }
    if (res.timedOut) {
      this.logger?.warn('adb.timeout', `adb ${args.slice(0, 3).join(' ')} timed out after ${timeoutMs} ms`);
      throw new AppError('ADB_ERROR', `adb ${args[0] === '-s' ? args[2] : args[0]} timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    return res;
  }

  private async shell(serial: string, args: string[], timeoutMs = 20_000): Promise<string> {
    this.assertSerial(serial);
    const res = await this.exec(['-s', serial, 'shell', ...args], timeoutMs);
    if (res.exitCode !== 0) {
      throw new AppError('ADB_ERROR', `adb shell failed (${res.exitCode}): ${(res.stderr || res.stdout).trim().slice(0, 300)}`);
    }
    return res.stdout;
  }

  /** Starts the ADB server when it is not already running. */
  async startServer(): Promise<void> {
    const res = await this.exec(['start-server'], 30_000);
    if (res.exitCode !== 0) {
      throw new AppError('ADB_ERROR', `adb start-server failed: ${(res.stderr || res.stdout).trim().slice(0, 300)}`);
    }
  }

  async killServer(): Promise<void> {
    await this.exec(['kill-server'], 15_000).catch(() => undefined);
  }

  /** Lists attached devices. Starts the server on demand. */
  async listDevices(): Promise<AdbDeviceEntry[]> {
    let res = await this.exec(['devices', '-l'], 20_000);
    if (res.exitCode !== 0) {
      await this.startServer();
      res = await this.exec(['devices', '-l'], 20_000);
    }
    if (res.exitCode !== 0) {
      throw new AppError('ADB_ERROR', `adb devices failed: ${(res.stderr || res.stdout).trim().slice(0, 300)}`);
    }
    return parseAdbDevices(res.stdout);
  }

  /** Lists devices and resolves the AVD name of each online emulator. */
  async listEmulators(avdNameCache?: Map<string, string>): Promise<AdbDeviceEntry[]> {
    const entries = await this.listDevices();
    for (const e of entries) {
      if (!e.isEmulator || e.state !== 'device') continue;
      const cached = avdNameCache?.get(e.serial);
      if (cached) {
        e.avdName = cached;
        continue;
      }
      try {
        e.avdName = await this.getAvdName(e.serial);
        if (e.avdName) avdNameCache?.set(e.serial, e.avdName);
      } catch {
        e.avdName = null;
      }
    }
    return entries;
  }

  /** Asks the emulator console which AVD it runs. */
  async getAvdName(serial: string): Promise<string | null> {
    this.assertSerial(serial);
    const res = await this.exec(['-s', serial, 'emu', 'avd', 'name'], 10_000);
    if (res.exitCode !== 0) return null;
    const first = res.stdout.split(/\r?\n/).map((l) => l.trim()).find((l) => l && l !== 'OK');
    return first ?? null;
  }

  async getProp(serial: string, prop: string): Promise<string> {
    if (!/^[A-Za-z0-9._-]+$/.test(prop)) throw new AppError('VALIDATION', `Invalid property name: ${prop}`);
    return (await this.shell(serial, ['getprop', prop], 10_000)).trim();
  }

  async isBootCompleted(serial: string): Promise<boolean> {
    try {
      return (await this.getProp(serial, 'sys.boot_completed')) === '1';
    } catch {
      return false;
    }
  }

  async getScreenSize(serial: string): Promise<string | null> {
    const out = await this.shell(serial, ['wm', 'size'], 10_000);
    return /Physical size:\s*(\d+x\d+)/.exec(out)?.[1] ?? null;
  }

  async getDensity(serial: string): Promise<string | null> {
    const out = await this.shell(serial, ['wm', 'density'], 10_000);
    return /Physical density:\s*(\d+)/.exec(out)?.[1] ?? null;
  }

  async getDeviceInfo(serial: string): Promise<DeviceInfoDTO> {
    const props = parseGetpropAll(await this.shell(serial, ['getprop'], 15_000));
    const [screenSize, screenDensity] = await Promise.all([
      this.getScreenSize(serial).catch(() => null),
      this.getDensity(serial).catch(() => null),
    ]);
    return {
      serial,
      androidVersion: props['ro.build.version.release'] ?? null,
      sdkLevel: props['ro.build.version.sdk'] ?? null,
      model: props['ro.product.model'] ?? null,
      manufacturer: props['ro.product.manufacturer'] ?? null,
      screenSize,
      screenDensity,
      bootCompleted: props['sys.boot_completed'] === '1',
      properties: props,
    };
  }

  /** Gracefully asks an emulator to shut down via its console. */
  async killEmulator(serial: string): Promise<boolean> {
    this.assertSerial(serial);
    const res = await this.exec(['-s', serial, 'emu', 'kill'], 15_000);
    return res.exitCode === 0;
  }

  // ---------- packages ----------
  async listPackages(serial: string, includeSystem: boolean): Promise<string[]> {
    const flag = includeSystem ? [] : ['-3'];
    return parsePackageList(await this.shell(serial, ['pm', 'list', 'packages', ...flag], 30_000)).sort();
  }

  async getPackageVersion(serial: string, pkg: string): Promise<{ versionName: string | null; versionCode: string | null }> {
    this.assertPackage(pkg);
    try {
      const out = await this.shell(serial, ['dumpsys', 'package', pkg], 15_000);
      return {
        versionName: /versionName=(\S+)/.exec(out)?.[1] ?? null,
        versionCode: /versionCode=(\d+)/.exec(out)?.[1] ?? null,
      };
    } catch {
      return { versionName: null, versionCode: null };
    }
  }

  async describePackages(serial: string, includeSystem: boolean, maxVersionLookups = 150): Promise<InstalledAppDTO[]> {
    const [all, thirdParty] = await Promise.all([
      this.listPackages(serial, includeSystem),
      includeSystem ? this.listPackages(serial, false) : Promise.resolve<string[]>([]),
    ]);
    const thirdSet = new Set(includeSystem ? thirdParty : all);
    const result: InstalledAppDTO[] = all.map((p) => ({ packageName: p, versionName: null, versionCode: null, isSystem: !thirdSet.has(p) }));
    const targets = result.slice(0, maxVersionLookups);
    const concurrency = 4;
    let cursor = 0;
    await Promise.all(
      Array.from({ length: Math.min(concurrency, targets.length) }, async () => {
        while (cursor < targets.length) {
          const item = targets[cursor++] as InstalledAppDTO;
          const v = await this.getPackageVersion(serial, item.packageName);
          item.versionName = v.versionName;
          item.versionCode = v.versionCode;
        }
      }),
    );
    return result;
  }

  async isPackageInstalled(serial: string, pkg: string): Promise<boolean> {
    this.assertPackage(pkg);
    const out = await this.shell(serial, ['pm', 'path', pkg], 15_000).catch(() => '');
    return /^package:/m.test(out);
  }

  async installApk(serial: string, apkPath: string, replace: boolean): Promise<ExecResult> {
    this.assertSerial(serial);
    const args = ['-s', serial, 'install', ...(replace ? ['-r'] : []), apkPath];
    return this.exec(args, 10 * 60_000);
  }

  async uninstallPackage(serial: string, pkg: string): Promise<ExecResult> {
    this.assertSerial(serial);
    this.assertPackage(pkg);
    return this.exec(['-s', serial, 'uninstall', pkg], 120_000);
  }

  describeError(err: unknown): string {
    return errorMessage(err);
  }
}
