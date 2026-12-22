import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SdkStatus } from '@shared/types';
import type { EventBus } from '../../utils/events';
import type { ProcessRunner } from '../../utils/exec';
import { runProcess } from '../../utils/exec';
import type { SettingsService } from '../settings/settingsService';

const IS_WIN = process.platform === 'win32';
const exe = (name: string) => (IS_WIN ? `${name}.exe` : name);
const bat = (name: string) => (IS_WIN ? `${name}.bat` : name);

export interface SdkEnv {
  env: NodeJS.ProcessEnv;
  home: string;
}

function isFile(p: string | null | undefined): p is string {
  if (!p) return false;
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}
function isDir(p: string | null | undefined): p is string {
  if (!p) return false;
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Looks an executable up on PATH (honouring PATHEXT on Windows). */
export function which(name: string, env: NodeJS.ProcessEnv): string | null {
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  const exts = IS_WIN ? (env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean) : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext.toLowerCase());
      if (isFile(candidate)) return candidate;
      const upper = path.join(dir, name + ext);
      if (isFile(upper)) return upper;
    }
  }
  return null;
}

/**
 * Locates the Android SDK, adb, the emulator and avdmanager. Nothing is hardcoded: settings first, then
 * ANDROID_SDK_ROOT / ANDROID_HOME, then the default per-user install location of Android Studio.
 */
export class SdkService {
  private cached: SdkStatus = {
    detected: false,
    sdkRoot: null,
    adbPath: null,
    emulatorPath: null,
    avdManagerPath: null,
    javaAvailable: false,
    adbVersion: null,
    emulatorVersion: null,
    avdHome: null,
    source: 'none',
    problems: ['SDK detection has not run yet'],
  };
  private javaHomeCache: string | null = null;

  constructor(
    private readonly settings: SettingsService,
    private readonly bus: EventBus | null = null,
    private readonly runner: ProcessRunner = runProcess,
    private readonly sdkEnv: SdkEnv = { env: process.env, home: os.homedir() },
  ) {}

  status(): SdkStatus {
    return this.cached;
  }

  get adbPath(): string | null {
    return this.cached.adbPath;
  }
  get emulatorPath(): string | null {
    return this.cached.emulatorPath;
  }
  get avdManagerPath(): string | null {
    return this.cached.avdManagerPath;
  }
  get javaHome(): string | null {
    return this.javaHomeCache;
  }

  /** Environment for SDK child processes (JAVA_HOME + SDK roots). */
  childEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...this.sdkEnv.env };
    if (this.cached.sdkRoot) {
      env.ANDROID_SDK_ROOT = this.cached.sdkRoot;
      env.ANDROID_HOME = this.cached.sdkRoot;
    }
    if (this.javaHomeCache) env.JAVA_HOME = this.javaHomeCache;
    if (this.cached.avdHome) env.ANDROID_AVD_HOME = this.cached.avdHome;
    return env;
  }

  private candidateRoots(): { root: string; source: SdkStatus['source'] }[] {
    const s = this.settings.get();
    const { env } = this.sdkEnv;
    const list: { root: string; source: SdkStatus['source'] }[] = [];
    if (s.sdkRoot) list.push({ root: s.sdkRoot, source: 'settings' });
    if (env.ANDROID_SDK_ROOT) list.push({ root: env.ANDROID_SDK_ROOT, source: 'environment' });
    if (env.ANDROID_HOME) list.push({ root: env.ANDROID_HOME, source: 'environment' });
    if (IS_WIN && env.LOCALAPPDATA) list.push({ root: path.join(env.LOCALAPPDATA, 'Android', 'Sdk'), source: 'default-location' });
    if (process.platform === 'darwin') list.push({ root: path.join(this.sdkEnv.home, 'Library', 'Android', 'sdk'), source: 'default-location' });
    if (process.platform === 'linux') list.push({ root: path.join(this.sdkEnv.home, 'Android', 'Sdk'), source: 'default-location' });
    return list;
  }

  private findAvdManager(root: string | null): string | null {
    if (!root) return null;
    const bases = [path.join(root, 'cmdline-tools', 'latest', 'bin')];
    const cmdline = path.join(root, 'cmdline-tools');
    if (isDir(cmdline)) {
      for (const v of fs.readdirSync(cmdline).sort().reverse()) bases.push(path.join(cmdline, v, 'bin'));
    }
    bases.push(path.join(root, 'tools', 'bin'));
    for (const b of bases) {
      const p = path.join(b, bat('avdmanager'));
      if (isFile(p)) return p;
    }
    return null;
  }

  private findJavaHome(): string | null {
    const { env } = this.sdkEnv;
    const javaExe = exe('java');
    const cands: string[] = [];
    if (env.JAVA_HOME) cands.push(env.JAVA_HOME);
    const onPath = which('java', env);
    if (onPath) cands.push(path.dirname(path.dirname(onPath)));
    if (IS_WIN) {
      for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')]) {
        if (!base) continue;
        cands.push(path.join(base, 'Android', 'Android Studio', 'jbr'));
        cands.push(path.join(base, 'Android', 'Android Studio', 'jre'));
        cands.push(path.join(base, 'Android Studio', 'jbr'));
      }
    }
    return cands.find((c) => isFile(path.join(c, 'bin', javaExe))) ?? null;
  }

  private findAvdHome(): string | null {
    const { env, home } = this.sdkEnv;
    const cands = [
      env.ANDROID_AVD_HOME,
      env.ANDROID_USER_HOME && path.join(env.ANDROID_USER_HOME, 'avd'),
      env.ANDROID_PREFS_ROOT && path.join(env.ANDROID_PREFS_ROOT, '.android', 'avd'),
      path.join(home, '.android', 'avd'),
    ].filter(Boolean) as string[];
    return cands.find(isDir) ?? cands[0] ?? null;
  }

  /** Re-runs detection and publishes `sdk.changed`. Never throws. */
  async detect(): Promise<SdkStatus> {
    const settings = this.settings.get();
    const problems: string[] = [];
    let sdkRoot: string | null = null;
    let source: SdkStatus['source'] = 'none';
    for (const c of this.candidateRoots()) {
      if (isDir(c.root) && (isDir(path.join(c.root, 'platform-tools')) || isDir(path.join(c.root, 'emulator')))) {
        sdkRoot = path.normalize(c.root);
        source = c.source;
        break;
      }
    }
    if (settings.sdkRoot && (!sdkRoot || source !== 'settings')) {
      problems.push(`Configured SDK directory is not a valid Android SDK: ${settings.sdkRoot}`);
    }

    let adbPath: string | null = null;
    if (settings.adbPath) {
      if (isFile(settings.adbPath)) adbPath = settings.adbPath;
      else problems.push(`Configured adb executable not found: ${settings.adbPath}`);
    }
    if (!adbPath && sdkRoot) {
      const p = path.join(sdkRoot, 'platform-tools', exe('adb'));
      if (isFile(p)) adbPath = p;
    }
    if (!adbPath) adbPath = which('adb', this.sdkEnv.env);
    if (!adbPath) problems.push('ADB executable (platform-tools) not found. Install "Android SDK Platform-Tools".');

    let emulatorPath: string | null = null;
    if (settings.emulatorPath) {
      if (isFile(settings.emulatorPath)) emulatorPath = settings.emulatorPath;
      else problems.push(`Configured emulator executable not found: ${settings.emulatorPath}`);
    }
    if (!emulatorPath && sdkRoot) {
      const p = path.join(sdkRoot, 'emulator', exe('emulator'));
      if (isFile(p)) emulatorPath = p;
    }
    if (!emulatorPath) emulatorPath = which('emulator', this.sdkEnv.env);
    if (!emulatorPath) problems.push('Android Emulator executable not found. Install "Android Emulator" via SDK Manager.');

    // An SDK root can be inferred from a manually configured adb/emulator.
    if (!sdkRoot && adbPath) {
      const guess = path.dirname(path.dirname(adbPath));
      if (isDir(path.join(guess, 'platform-tools'))) sdkRoot = guess;
    }

    const avdManagerPath = this.findAvdManager(sdkRoot);
    if (!avdManagerPath) problems.push('avdmanager not found (install "Android SDK Command-line Tools"). Creating AVDs from the app is unavailable.');
    this.javaHomeCache = this.findJavaHome();
    const javaAvailable = this.javaHomeCache !== null;
    if (avdManagerPath && !javaAvailable) problems.push('Java (JDK/JBR) not found. avdmanager needs Java; install Android Studio or set JAVA_HOME.');

    const [adbVersion, emulatorVersion] = await Promise.all([
      adbPath ? this.readVersion(adbPath, ['version'], [/\bVersion\s+([\w.\-]+)/, /version\s+([\w.\-]+)/i]) : Promise.resolve(null),
      emulatorPath ? this.readVersion(emulatorPath, ['-version'], [/Android emulator version\s+([\d.]+)/i]) : Promise.resolve(null),
    ]);
    if (adbPath && !adbVersion) problems.push('adb was found but did not respond to "adb version".');
    if (emulatorPath && !emulatorVersion) problems.push('emulator was found but did not respond to "-version".');

    this.cached = {
      detected: Boolean(adbPath && emulatorPath),
      sdkRoot,
      adbPath,
      emulatorPath,
      avdManagerPath,
      javaAvailable,
      adbVersion,
      emulatorVersion,
      avdHome: this.findAvdHome(),
      source: sdkRoot ? source : adbPath || emulatorPath ? 'environment' : 'none',
      problems,
    };
    this.bus?.emit('sdk.changed', this.cached);
    return this.cached;
  }

  private async readVersion(file: string, args: string[], patterns: RegExp[]): Promise<string | null> {
    const res = await this.runner(file, args, { timeoutMs: 15_000, env: this.childEnv() });
    if (res.spawnError || res.timedOut) return null;
    const text = res.stdout + '\n' + res.stderr;
    for (const re of patterns) {
      const m = re.exec(text);
      if (m?.[1]) return m[1];
    }
    return null;
  }
}
