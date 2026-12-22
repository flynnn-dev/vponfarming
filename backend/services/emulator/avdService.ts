import fs from 'node:fs';
import path from 'node:path';
import { AVD_NAME_REGEX } from '@shared/constants';
import type { AvdInfo, DeviceDTO, SystemImageInfo } from '@shared/types';
import { AppError, errorMessage } from '../../utils/errors';
import { runProcess, type ProcessRunner } from '../../utils/exec';
import type { SdkService } from '../adb/sdkService';

export function parseIni(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const i = line.indexOf('=');
    if (i <= 0) continue;
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

/** Sets/replaces `key=value` lines in an AVD config.ini without disturbing other lines. */
export function applyConfigOverrides(text: string, overrides: Record<string, string>): string {
  const lines = text.split(/\r?\n/);
  const remaining = new Map(Object.entries(overrides));
  const out = lines.map((line) => {
    const i = line.indexOf('=');
    if (i <= 0) return line;
    const key = line.slice(0, i).trim();
    if (remaining.has(key)) {
      const v = remaining.get(key) as string;
      remaining.delete(key);
      return `${key}=${v}`;
    }
    return line;
  });
  while (out.length && out[out.length - 1] === '') out.pop();
  for (const [k, v] of remaining) out.push(`${k}=${v}`);
  return out.join('\n') + '\n';
}

export function profileOverrides(
  d: Pick<DeviceDTO, 'ramMb' | 'storageGb' | 'resolution' | 'density'> & { systemImage?: string },
): Record<string, string> {
  const [w, h] = d.resolution.split('x');
  return {
    'hw.ramSize': String(d.ramMb),
    'disk.dataPartition.size': `${d.storageGb * 1024}M`,
    'hw.lcd.width': w ?? '1080',
    'hw.lcd.height': h ?? '2400',
    'hw.lcd.density': String(d.density),
    'hw.keyboard': 'yes',
    'hw.gpu.enabled': 'yes',
    'hw.gpu.mode': 'auto',
    'hw.cpu.ncore': '2',
    'vm.heapSize': '256M',
    ...(d.systemImage?.includes('google_apis_playstore') ? { 'PlayStore.enabled': 'yes' } : {}),
  };
}

/** Reads, creates and removes Android Virtual Devices. */
export class AvdService {
  private cache: { at: number; value: AvdInfo[] } | null = null;

  constructor(
    private readonly sdk: SdkService,
    private readonly runner: ProcessRunner = runProcess,
    private readonly clock: () => number = Date.now,
  ) {}

  invalidate(): void {
    this.cache = null;
  }

  /** AVDs found in the AVD home directory (fast, no process spawn). */
  list(force = false): AvdInfo[] {
    if (!force && this.cache && this.clock() - this.cache.at < 3000) return this.cache.value;
    const home = this.sdk.status().avdHome;
    const result: AvdInfo[] = [];
    if (home && fs.existsSync(home)) {
      for (const file of fs.readdirSync(home)) {
        if (!file.toLowerCase().endsWith('.ini')) continue;
        const name = file.slice(0, -4);
        try {
          const ini = parseIni(fs.readFileSync(path.join(home, file), 'utf8'));
          let avdPath: string | null = ini.path ?? null;
          if (!avdPath && ini['path.rel']) avdPath = path.join(path.dirname(home), ini['path.rel']);
          if (avdPath && !fs.existsSync(avdPath) && ini['path.rel']) avdPath = path.join(path.dirname(home), ini['path.rel']);
          let cfg: Record<string, string> = {};
          if (avdPath && fs.existsSync(path.join(avdPath, 'config.ini'))) {
            cfg = parseIni(fs.readFileSync(path.join(avdPath, 'config.ini'), 'utf8'));
          }
          const target = ini.target ?? null;
          const api = /android-(\d+)/.exec(target ?? cfg['image.sysdir.1'] ?? '');
          const disk = /^(\d+)([MG])?$/i.exec(cfg['disk.dataPartition.size'] ?? '');
          result.push({
            name,
            path: avdPath,
            target,
            apiLevel: api ? Number(api[1]) : null,
            ramMb: cfg['hw.ramSize'] ? Number(cfg['hw.ramSize']) : null,
            resolution: cfg['hw.lcd.width'] && cfg['hw.lcd.height'] ? `${cfg['hw.lcd.width']}x${cfg['hw.lcd.height']}` : null,
            density: cfg['hw.lcd.density'] ? Number(cfg['hw.lcd.density']) : null,
            diskSizeMb: disk ? Number(disk[1]) * (disk[2]?.toUpperCase() === 'G' ? 1024 : 1) : null,
          });
        } catch {
          result.push({ name, path: null, target: null, apiLevel: null, ramMb: null, resolution: null, density: null, diskSizeMb: null });
        }
      }
    }
    result.sort((a, b) => a.name.localeCompare(b.name));
    this.cache = { at: this.clock(), value: result };
    return result;
  }

  exists(name: string): boolean {
    return this.list().some((a) => a.name === name);
  }

  listSystemImages(): SystemImageInfo[] {
    const root = this.sdk.status().sdkRoot;
    if (!root) return [];
    const base = path.join(root, 'system-images');
    const out: SystemImageInfo[] = [];
    const dirs = (p: string) => {
      try {
        return fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
      } catch {
        return [];
      }
    };
    for (const platform of dirs(base)) {
      const api = /^android-(\d+)/.exec(platform);
      if (!api) continue;
      for (const tag of dirs(path.join(base, platform))) {
        for (const abi of dirs(path.join(base, platform, tag))) {
          out.push({ id: `system-images;${platform};${tag};${abi}`, apiLevel: Number(api[1]), tag, abi });
        }
      }
    }
    return out.sort((a, b) => b.apiLevel - a.apiLevel || a.tag.localeCompare(b.tag));
  }

  private requireAvdManager(): string {
    const p = this.sdk.avdManagerPath;
    if (!p) {
      throw new AppError(
        'SDK_UNAVAILABLE',
        'avdmanager was not found. Install "Android SDK Command-line Tools (latest)" with the Android Studio SDK Manager.',
      );
    }
    if (!this.sdk.status().javaAvailable) {
      throw new AppError('SDK_UNAVAILABLE', 'Java was not found. avdmanager needs a JDK (installed with Android Studio) or JAVA_HOME.');
    }
    return p;
  }

  /** Creates the real AVD for a device profile through the official avdmanager, then applies the profile hardware. */
  async create(device: DeviceDTO): Promise<string> {
    if (!AVD_NAME_REGEX.test(device.avdName)) throw new AppError('VALIDATION', `Invalid AVD name: ${device.avdName}`);
    if (this.exists(device.avdName)) throw new AppError('CONFLICT', `AVD "${device.avdName}" already exists`);
    const avdManager = this.requireAvdManager();
    const images = this.listSystemImages();
    const matched =
      images.find((i) => i.id === device.systemImage) ??
      (device.apiLevel != null
        ? images.find((i) => i.apiLevel === device.apiLevel && i.abi === 'x86_64') ??
          images.find((i) => i.apiLevel === device.apiLevel)
        : undefined);
    if (!matched) {
      const installedHint = images.length ? ` Installed images: ${images.map((i) => i.id).join(', ')}` : '';
      throw new AppError(
        'SDK_UNAVAILABLE',
        `System image not installed: ${device.systemImage}.${installedHint} Install it with: sdkmanager "${device.systemImage}"`,
      );
    }
    const res = await this.runner(avdManager, ['create', 'avd', '-n', device.avdName, '-k', matched.id], {
      timeoutMs: 180_000,
      env: this.sdk.childEnv(),
      input: 'no\n',
    });
    if (res.spawnError || res.timedOut || res.exitCode !== 0) {
      throw new AppError(
        'EMULATOR_ERROR',
        `avdmanager failed: ${res.spawnError ?? (res.timedOut ? 'timed out' : (res.stderr || res.stdout).trim().slice(0, 400))}`,
      );
    }
    this.invalidate();
    const created = this.list(true).find((a) => a.name === device.avdName);
    if (!created?.path) throw new AppError('EMULATOR_ERROR', 'avdmanager reported success but the AVD was not found on disk');
    const cfgPath = path.join(created.path, 'config.ini');
    try {
      const text = fs.readFileSync(cfgPath, 'utf8');
      fs.writeFileSync(cfgPath, applyConfigOverrides(text, profileOverrides({ ...device, systemImage: matched.id })), 'utf8');
    } catch (err) {
      throw new AppError('IO_ERROR', `AVD created but its hardware profile could not be applied: ${errorMessage(err)}`);
    }
    this.invalidate();
    return matched.id;
  }

  /** Removes the AVD from disk. Only ever called after explicit user confirmation. */
  async remove(avdName: string): Promise<void> {
    if (!AVD_NAME_REGEX.test(avdName)) throw new AppError('VALIDATION', `Invalid AVD name: ${avdName}`);
    if (!this.exists(avdName)) throw new AppError('NOT_FOUND', `AVD "${avdName}" does not exist`);
    const avdManager = this.requireAvdManager();
    const res = await this.runner(avdManager, ['delete', 'avd', '-n', avdName], { timeoutMs: 120_000, env: this.sdk.childEnv() });
    if (res.spawnError || res.timedOut || res.exitCode !== 0) {
      throw new AppError('EMULATOR_ERROR', `avdmanager delete failed: ${res.spawnError ?? (res.stderr || res.stdout).trim().slice(0, 400)}`);
    }
    this.invalidate();
  }
}
