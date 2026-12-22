import { sql } from 'drizzle-orm';
import type { AppActionResult, InstalledAppDTO } from '@shared/types';
import type { DbHandle } from '../../database/client';
import { applications } from '../../database/schema';
import { AppError, errorMessage } from '../../utils/errors';
import { validateApkFile } from '../../utils/paths';
import type { ActivityService } from '../activity/activityService';
import type { AdbService } from '../adb/adbService';
import type { DeviceService } from '../device/deviceService';

export function summarizeInstallOutput(stdout: string, stderr: string, exitCode: number | null): { ok: boolean; message: string } {
  const text = `${stdout}\n${stderr}`.trim();
  if (exitCode === 0 && /Success/i.test(text)) return { ok: true, message: 'Installed successfully.' };
  const failure = /Failure\s*\[([A-Z_]+)[^\]]*\]/.exec(text)?.[1];
  if (failure) return { ok: false, message: `Installation failed: ${failure}` };
  if (exitCode === 0 && !text) return { ok: true, message: 'Installed successfully.' };
  return { ok: false, message: `Installation failed: ${text.split(/\r?\n/).filter(Boolean).slice(-2).join(' ').slice(0, 300) || `exit code ${exitCode}`}` };
}

interface RunningSerial {
  requireRunningSerial(deviceId: number): string;
}

/** Application manager: package listing, APK install/uninstall and install-state checks on running emulators. */
export class AppService {
  constructor(
    private readonly handle: DbHandle,
    private readonly activity: ActivityService,
    private readonly devices: Pick<DeviceService, 'get'>,
    private readonly runtime: RunningSerial,
    private readonly adb: Pick<AdbService, 'describePackages' | 'installApk' | 'uninstallPackage' | 'isPackageInstalled'>,
    private readonly clock: () => number = Date.now,
  ) {}

  async list(deviceId: number, includeSystem: boolean): Promise<InstalledAppDTO[]> {
    const serial = this.runtime.requireRunningSerial(deviceId);
    const apps = await this.adb.describePackages(serial, includeSystem);
    const now = this.clock();
    this.handle.sqlite.transaction(() => {
      for (const a of apps) {
        this.handle.db
          .insert(applications)
          .values({ packageName: a.packageName, appName: null, version: a.versionName, createdAt: now })
          .onConflictDoUpdate({ target: applications.packageName, set: { version: sql`coalesce(excluded.version, ${applications.version})` } })
          .run();
      }
    })();
    return apps;
  }

  async install(deviceId: number, apkPath: string, replace: boolean): Promise<AppActionResult> {
    const device = this.devices.get(deviceId);
    const serial = this.runtime.requireRunningSerial(deviceId);
    const apk = validateApkFile(apkPath);
    this.activity.info('app.install', `${device.name}: installing ${apk.path}${replace ? ' (replace existing)' : ''}.`, deviceId);
    try {
      const res = await this.adb.installApk(serial, apk.path, replace);
      const outcome = summarizeInstallOutput(res.stdout, res.stderr, res.exitCode);
      const output = `${res.stdout}\n${res.stderr}`.trim();
      if (outcome.ok) this.activity.success('app.install', `${device.name}: ${apk.path.split(/[\\/]/).pop()} installed.`, deviceId);
      else this.activity.error('app.install', `${device.name}: ${outcome.message}`, deviceId);
      return { ok: outcome.ok, message: outcome.message, output };
    } catch (err) {
      this.activity.error('app.install', `${device.name}: installation error: ${errorMessage(err)}`, deviceId);
      throw err;
    }
  }

  async uninstall(deviceId: number, packageName: string): Promise<AppActionResult> {
    const device = this.devices.get(deviceId);
    const serial = this.runtime.requireRunningSerial(deviceId);
    this.activity.info('app.uninstall', `${device.name}: uninstalling ${packageName}.`, deviceId);
    const res = await this.adb.uninstallPackage(serial, packageName);
    const output = `${res.stdout}\n${res.stderr}`.trim();
    const ok = res.exitCode === 0 && /Success/i.test(output);
    if (ok) this.activity.success('app.uninstall', `${device.name}: ${packageName} uninstalled.`, deviceId);
    else this.activity.error('app.uninstall', `${device.name}: could not uninstall ${packageName}: ${output.slice(0, 200)}`, deviceId);
    return { ok, message: ok ? 'Uninstalled.' : `Uninstall failed: ${output.slice(0, 200) || 'unknown error'}`, output };
  }

  async check(deviceId: number, packageName: string): Promise<AppActionResult & { installed: boolean }> {
    const serial = this.runtime.requireRunningSerial(deviceId);
    const installed = await this.adb.isPackageInstalled(serial, packageName);
    return { ok: true, installed, message: installed ? `${packageName} is installed.` : `${packageName} is not installed.`, output: '' };
  }
}

export { AppError };
