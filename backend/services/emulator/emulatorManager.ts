import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { desc, eq } from 'drizzle-orm';
import { ACTIVE_STATUSES, EMULATOR_PORT_MAX, EMULATOR_PORT_MIN } from '@shared/constants';
import type { AdbDeviceEntry, BulkResult, DeviceDTO, DeviceInfoDTO, EmulatorSessionDTO, GuardDecision, LaunchQueueItem } from '@shared/types';
import type { DbHandle } from '../../database/client';
import { emulatorSessions } from '../../database/schema';
import { AppError, conflict, errorMessage } from '../../utils/errors';
import type { EventBus } from '../../utils/events';
import { killProcessTree, sleep } from '../../utils/exec';
import type { ActivityService } from '../activity/activityService';
import type { SdkService } from '../adb/sdkService';
import type { DeviceService } from '../device/deviceService';
import type { RuntimeView } from '../resource/resourceGuardService';
import type { ResourceGuardService } from '../resource/resourceGuardService';
import type { MonitoringService } from '../monitoring/monitoringService';
import type { SettingsService } from '../settings/settingsService';
import type { AvdService } from './avdService';

/** The subset of AdbService the emulator manager relies on (mockable in tests). */
export interface AdbPort {
  isAvailable(): boolean;
  startServer(): Promise<void>;
  listDevices(): Promise<AdbDeviceEntry[]>;
  listEmulators(cache?: Map<string, string>): Promise<AdbDeviceEntry[]>;
  isBootCompleted(serial: string): Promise<boolean>;
  killEmulator(serial: string): Promise<boolean>;
  getDeviceInfo(serial: string): Promise<DeviceInfoDTO>;
}

/** Minimal child-process surface used by the manager so tests can supply a fake emulator process. */
export interface EmulatorProcess extends EventEmitter {
  pid?: number;
  stdout?: EventEmitter | null;
  stderr?: EventEmitter | null;
  kill(signal?: NodeJS.Signals | number): boolean;
  unref?(): void;
}

export type SpawnFn = (file: string, args: string[], env: NodeJS.ProcessEnv) => EmulatorProcess;

export const defaultSpawn: SpawnFn = (file, args, env) =>
  spawn(file, args, { env, detached: true, windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'], shell: false }) as unknown as EmulatorProcess;

export interface ManagerTiming {
  pollIntervalMs: number;
  stopGraceMs: number;
  forceKillWaitMs: number;
  syncIntervalMs: number;
  transientWaitMs: number;
}
const DEFAULT_TIMING: ManagerTiming = {
  pollIntervalMs: 2000,
  stopGraceMs: 30_000,
  forceKillWaitMs: 10_000,
  syncIntervalMs: 6000,
  transientWaitMs: 15 * 60_000,
};

type Phase = 'starting' | 'booting' | 'running' | 'stopping';

interface Entry {
  deviceId: number;
  deviceName: string;
  avdName: string;
  child: EmulatorProcess | null;
  pid: number | null;
  port: number | null;
  serial: string | null;
  sessionId: number | null;
  phase: Phase;
  startedAt: number;
  stopRequested: boolean;
  adopted: boolean;
  abort: AbortController;
  tail: string[];
  exited: boolean;
  exitWaiters: (() => void)[];
  settled: Promise<'running' | 'failed' | 'stopped'>;
  resolveSettled: (v: 'running' | 'failed' | 'stopped') => void;
}

interface QueueJob extends LaunchQueueItem {
  mode: 'start' | 'restart';
}

const FATAL_PATTERNS: [RegExp, string][] = [
  [/HAXM is not installed|Hyper-V|WHPX|hypervisor driver is not installed|VT-x/i, 'Hardware acceleration (WHPX/Hyper-V) is not available. Enable "Windows Hypervisor Platform" and virtualization in BIOS.'],
  [/Running multiple emulators with the same AVD/i, 'Another emulator is already using this AVD.'],
  [/is not a valid AVD|Unknown AVD name|No AVD specified/i, 'The AVD does not exist or is invalid.'],
  [/not enough disk space|No space left/i, 'Not enough disk space to start the emulator.'],
];

/**
 * Owns every emulator process lifecycle. A device is `running` only after (1) the emulator process exists,
 * (2) adb lists the emulator and (3) `sys.boot_completed` is 1. The state of every device is reconciled with real
 * adb and OS process data and never assumed.
 */
export class EmulatorManager implements RuntimeView {
  private readonly entries = new Map<number, Entry>();
  private readonly avdNameCache = new Map<string, string>();
  private lastBootEnd: number | null = null;
  private launchChain: Promise<unknown> = Promise.resolve();
  private reservedPorts = new Set<number>();
  private queue: QueueJob[] = [];
  private queueRunning = false;
  private syncTimer: NodeJS.Timeout | null = null;
  private syncing = false;
  private adbWarned = false;
  private readonly timing: ManagerTiming;
  private shuttingDown = false;

  constructor(
    private readonly handle: DbHandle,
    private readonly bus: EventBus,
    private readonly devices: DeviceService,
    private readonly activity: ActivityService,
    private readonly settings: SettingsService,
    private readonly sdk: Pick<SdkService, 'status' | 'emulatorPath' | 'childEnv'>,
    private readonly adb: AdbPort,
    private readonly avd: Pick<AvdService, 'exists' | 'create' | 'remove' | 'list' | 'invalidate'>,
    private readonly guard: Pick<ResourceGuardService, 'checkLaunch'>,
    private readonly monitoring: Pick<MonitoringService, 'rawProcesses' | 'emulatorProcesses' | 'refreshProcesses'>,
    private readonly spawnFn: SpawnFn = defaultSpawn,
    private readonly clock: () => number = Date.now,
    timing: Partial<ManagerTiming> = {},
  ) {
    this.timing = { ...DEFAULT_TIMING, ...timing };
  }

  // ---------- RuntimeView (consumed by the guard) ----------
  trackedActiveCount(): number {
    return this.entries.size;
  }
  runningCount(): number {
    return [...this.entries.values()].filter((e) => e.phase === 'running').length;
  }
  bootingCount(): number {
    return [...this.entries.values()].filter((e) => e.phase === 'starting' || e.phase === 'booting').length;
  }
  lastBootEndAt(): number | null {
    return this.lastBootEnd;
  }
  isDeviceActive(deviceId: number): boolean {
    return this.entries.has(deviceId);
  }
  hasFreePort(): boolean {
    return this.pickPort(new Set()) !== null;
  }
  hasActive(): boolean {
    return this.entries.size > 0;
  }

  // ---------- lifecycle ----------
  /** Resets stale persisted states, then reconciles with real adb/OS data and starts periodic reconciliation. */
  async init(): Promise<void> {
    this.devices.resetStaleRuntimeStates();
    await this.sync().catch(() => undefined);
    this.syncTimer = setInterval(() => void this.sync().catch(() => undefined), this.timing.syncIntervalMs);
    this.syncTimer.unref?.();
  }

  /** Stops periodic work. Emulator processes are left running on purpose; they are re-adopted next launch. */
  dispose(): void {
    this.shuttingDown = true;
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.syncTimer = null;
    for (const e of this.entries.values()) {
      e.abort.abort();
      e.child?.stdout?.removeAllListeners?.();
      e.child?.stderr?.removeAllListeners?.();
      e.child?.unref?.();
    }
  }

  async stopAll(): Promise<void> {
    const ids = [...this.entries.keys()];
    await Promise.allSettled(ids.map((id) => this.stop(id)));
  }

  // ---------- port management ----------
  private pickPort(inUse: Set<number>): number | null {
    for (let p = EMULATOR_PORT_MIN; p <= EMULATOR_PORT_MAX; p += 2) {
      if (!this.reservedPorts.has(p) && !inUse.has(p)) return p;
    }
    return null;
  }

  private portsFromAdb(list: AdbDeviceEntry[]): Set<number> {
    const set = new Set<number>();
    for (const e of list) {
      const m = /^emulator-(\d+)$/.exec(e.serial);
      if (m) set.add(Number(m[1]));
    }
    return set;
  }

  // ---------- start ----------
  async guardCheck(deviceId: number): Promise<GuardDecision> {
    return this.guard.checkLaunch(this.devices.get(deviceId));
  }

  /**
   * Launches an AVD. Resolves once the launch has been *admitted* (status `starting`); the boot continues in the
   * background and is reported through events. Rejects with RESOURCE_GUARD when the Resource Guard blocks it.
   */
  async start(deviceId: number, opts: { waitForTransient?: boolean } = {}): Promise<DeviceDTO> {
    if (this.shuttingDown) throw new AppError('CONFLICT', 'Application is shutting down');
    const device = this.devices.get(deviceId);
    if (this.entries.has(deviceId)) throw conflict(`${device.name} already has an emulator ${this.entries.get(deviceId)?.phase}.`);

    this.activity.info('emulator.start', `${device.name} emulator startup requested.`, device.id);
    const deadline = this.clock() + this.timing.transientWaitMs;
    for (;;) {
      const outcome = await this.serialize(() => this.admit(device));
      if (outcome.entry) return this.devices.get(deviceId);
      const decision = outcome.decision as GuardDecision;
      const onlyTransient = decision.reasons.length > 0 && decision.reasons.every((r) => r.transient);
      if (opts.waitForTransient && onlyTransient && this.clock() < deadline && !this.shuttingDown) {
        await sleep(2000);
        continue;
      }
      const message = decision.reasons.map((r) => r.message).join(' ');
      this.activity.warning('emulator.rejected', `${device.name} launch blocked: ${message}`, device.id);
      throw new AppError('RESOURCE_GUARD', message, decision.reasons);
    }
  }

  /** Admissions are serialized so two simultaneous requests can never both pass the same slot check. */
  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.launchChain.then(fn, fn);
    this.launchChain = run.catch(() => undefined);
    return run;
  }

  private async admit(device: DeviceDTO): Promise<{ entry: Entry | null; decision?: GuardDecision }> {
    if (this.entries.has(device.id)) throw conflict(`${device.name} already has an emulator running.`);

    const decision = await this.guard.checkLaunch(device);
    if (!decision.allowed) return { entry: null, decision };
    for (const w of decision.warnings) this.activity.warning('resource.warning', `${device.name}: ${w}`, device.id);

    const emulatorPath = this.sdk.emulatorPath;
    if (!emulatorPath) {
      throw new AppError('SDK_UNAVAILABLE', 'Android Emulator executable not found. Configure the SDK in Settings.');
    }

    // adb must be answering before we launch, otherwise we could never confirm the boot.
    let adbList: AdbDeviceEntry[];
    try {
      await this.adb.startServer();
      adbList = await this.adb.listDevices();
    } catch (err) {
      this.activity.error('emulator.failed', `${device.name} emulator startup failed: ADB is not responding (${errorMessage(err)}).`, device.id);
      throw err;
    }
    const port = this.pickPort(this.portsFromAdb(adbList));
    if (port === null) throw new AppError('RESOURCE_GUARD', 'No free emulator console port available.');

    const entry = this.createEntry(device, port);
    this.entries.set(device.id, entry);
    this.reservedPorts.add(port);
    this.lastBootEnd = null;

    const now = this.clock();
    entry.sessionId = this.handle.db
      .insert(emulatorSessions)
      .values({ deviceId: device.id, startedAt: now })
      .returning({ id: emulatorSessions.id })
      .get().id;
    this.devices.setRuntime(device.id, { status: 'starting', adbSerial: entry.serial, processId: null, lastError: null, lastStartedAt: now });

    const s = this.settings.get();
    const args = ['-avd', device.avdName, '-port', String(port), '-no-audio', '-gpu', s.emulatorGpu];
    if (s.emulatorHeadless) args.push('-no-window');
    if (s.emulatorColdBoot) args.push('-no-snapshot-load');

    try {
      const child = this.spawnFn(emulatorPath, args, this.sdk.childEnv());
      entry.child = child;
      entry.pid = child.pid ?? null;
      if (entry.pid) this.devices.setRuntime(device.id, { processId: entry.pid });
      const capture = (chunk: unknown) => {
        for (const raw of String(chunk).split(/\r?\n/)) {
          const line = raw.replace(/\x1B\[[0-9;]*m/g, '').trim();
          if (!line) continue;
          entry.tail.push(line);
          if (entry.tail.length > 40) entry.tail.shift();
        }
      };
      child.stdout?.on('data', capture);
      child.stderr?.on('data', capture);
      child.on('error', (err: Error) => void this.fail(entry, `Emulator process error: ${err.message}`));
      child.on('exit', (code: number | null, signal: string | null) => void this.onExit(entry, code, signal));
    } catch (err) {
      await this.fail(entry, `Could not start the emulator: ${errorMessage(err)}`);
      return { entry };
    }
    void this.monitorBoot(entry);
    return { entry };
  }

  private createEntry(device: DeviceDTO, port: number): Entry {
    let resolveSettled!: Entry['resolveSettled'];
    const settled = new Promise<'running' | 'failed' | 'stopped'>((r) => (resolveSettled = r));
    return {
      deviceId: device.id,
      deviceName: device.name,
      avdName: device.avdName,
      child: null,
      pid: null,
      port,
      serial: `emulator-${port}`,
      sessionId: null,
      phase: 'starting',
      startedAt: this.clock(),
      stopRequested: false,
      adopted: false,
      abort: new AbortController(),
      tail: [],
      exited: false,
      exitWaiters: [],
      settled,
      resolveSettled,
    };
  }

  /** Waits for a started device to leave the boot phase. */
  async waitSettled(deviceId: number): Promise<'running' | 'failed' | 'stopped'> {
    const e = this.entries.get(deviceId);
    if (!e) {
      const st = this.devices.get(deviceId).status;
      return st === 'running' ? 'running' : st === 'error' ? 'failed' : 'stopped';
    }
    return e.settled;
  }

  private async monitorBoot(entry: Entry): Promise<void> {
    const timeoutMs = this.settings.get().bootTimeoutSec * 1000;
    const deadline = entry.startedAt + timeoutMs;
    const signal = entry.abort.signal;
    while (!signal.aborted && this.entries.get(entry.deviceId) === entry) {
      if (this.clock() > deadline) {
        await this.fail(entry, `Boot timed out after ${Math.round(timeoutMs / 1000)}s`, 'boot_timeout');
        return;
      }
      try {
        const list = await this.adb.listDevices();
        if (signal.aborted || this.entries.get(entry.deviceId) !== entry) return;
        const found = list.find((d) => d.serial === entry.serial);
        if (found && found.state === 'unauthorized') {
          await this.fail(entry, 'ADB reports the emulator as unauthorized');
          return;
        }
        if (found && found.state === 'device') {
          if (entry.phase === 'starting') {
            entry.phase = 'booting';
            this.devices.setRuntime(entry.deviceId, { status: 'booting' });
            this.activity.info('emulator.adb', `${entry.deviceName} connected to ADB.`, entry.deviceId);
          }
          if (await this.adb.isBootCompleted(entry.serial as string)) {
            if (signal.aborted || this.entries.get(entry.deviceId) !== entry) return;
            this.markRunning(entry);
            return;
          }
        }
      } catch (err) {
        // adb hiccup (e.g. server restart): keep trying until the boot timeout.
        if (!this.adbWarned) {
          this.adbWarned = true;
          this.activity.warning('adb.error', `ADB error while waiting for ${entry.deviceName}: ${errorMessage(err)}`, entry.deviceId);
        }
      }
      await sleep(this.timing.pollIntervalMs, signal);
    }
  }

  private markRunning(entry: Entry): void {
    entry.phase = 'running';
    this.lastBootEnd = this.clock();
    this.adbWarned = false;
    const inst = this.monitoring.emulatorProcesses().find((p) => p.avdName === entry.avdName);
    this.devices.setRuntime(entry.deviceId, { status: 'running', lastError: null, ...(inst ? { processId: inst.pid } : {}) });
    this.activity.success('emulator.running', `${entry.deviceName} Android boot completed.`, entry.deviceId);
    entry.resolveSettled('running');
  }

  // ---------- failure & exit ----------
  private tailMessage(entry: Entry): string {
    const joined = entry.tail.join('\n');
    for (const [re, msg] of FATAL_PATTERNS) if (re.test(joined)) return msg;
    const last = entry.tail.filter((l) => /error|fail|fatal|panic|cannot|unable/i.test(l)).slice(-3);
    return last.length ? last.join(' | ').slice(0, 400) : entry.tail.slice(-2).join(' | ').slice(0, 400);
  }

  private async fail(entry: Entry, message: string, exitStatus = 'failed'): Promise<void> {
    if (this.entries.get(entry.deviceId) !== entry) return;
    entry.abort.abort();
    this.entries.delete(entry.deviceId);
    if (entry.port) this.reservedPorts.delete(entry.port);
    this.lastBootEnd = this.clock();
    // Make sure a half-started emulator does not linger.
    if (entry.child && !entry.exited) {
      try {
        entry.child.kill();
      } catch {
        /* ignore */
      }
      killProcessTree(entry.pid);
    }
    this.closeSession(entry, exitStatus, message);
    this.devices.setRuntime(entry.deviceId, { status: 'error', adbSerial: null, processId: null, lastError: message });
    this.activity.error('emulator.failed', `${entry.deviceName} emulator startup failed: ${message}`, entry.deviceId);
    entry.resolveSettled('failed');
    entry.exitWaiters.splice(0).forEach((w) => w());
  }

  private async onExit(entry: Entry, code: number | null, signal: string | null): Promise<void> {
    entry.exited = true;
    entry.exitWaiters.splice(0).forEach((w) => w());
    if (this.entries.get(entry.deviceId) !== entry) return;

    if (entry.stopRequested) {
      this.finalizeStopped(entry, 'stopped');
      return;
    }
    // The launcher can exit while qemu keeps running; verify through adb before declaring the device gone.
    if (code === 0 && entry.serial) {
      try {
        const list = await this.adb.listDevices();
        if (list.some((d) => d.serial === entry.serial && d.state === 'device')) {
          entry.child = null;
          entry.adopted = true;
          return;
        }
      } catch {
        /* fall through to normal handling */
      }
    }
    if (entry.phase === 'starting' || entry.phase === 'booting') {
      const detail = this.tailMessage(entry) || `exit code ${code ?? signal ?? 'unknown'}`;
      await this.fail(entry, `Emulator process exited during startup (${code ?? signal}): ${detail}`);
      return;
    }
    if (code === 0 || signal === null && code === null) {
      this.finalizeStopped(entry, 'stopped', `${entry.deviceName} emulator closed.`);
    } else {
      this.finalizeStopped(entry, 'crashed', `${entry.deviceName} emulator exited unexpectedly (code ${code ?? signal}).`, true);
    }
  }

  private closeSession(entry: Entry, exitStatus: string, error: string | null): void {
    if (entry.sessionId == null) return;
    this.handle.db
      .update(emulatorSessions)
      .set({ stoppedAt: this.clock(), exitStatus, errorMessage: error })
      .where(eq(emulatorSessions.id, entry.sessionId))
      .run();
    entry.sessionId = null;
  }

  private finalizeStopped(entry: Entry, exitStatus: string, message?: string, asError = false): void {
    if (this.entries.get(entry.deviceId) !== entry) return;
    entry.abort.abort();
    this.entries.delete(entry.deviceId);
    if (entry.port) this.reservedPorts.delete(entry.port);
    if (entry.serial) this.avdNameCache.delete(entry.serial);
    const wasBooting = entry.phase === 'starting' || entry.phase === 'booting';
    if (wasBooting) this.lastBootEnd = this.clock();
    this.closeSession(entry, exitStatus, asError ? message ?? null : null);
    const next = asError ? 'error' : this.avd.exists(entry.avdName) ? 'stopped' : 'registered';
    this.devices.setRuntime(entry.deviceId, {
      status: next,
      adbSerial: null,
      processId: null,
      ...(asError ? { lastError: message ?? 'Emulator exited unexpectedly' } : {}),
    });
    if (asError) this.activity.error('emulator.crashed', message ?? `${entry.deviceName} emulator exited unexpectedly.`, entry.deviceId);
    else this.activity.info('emulator.stopped', message ?? `${entry.deviceName} emulator stopped.`, entry.deviceId);
    entry.resolveSettled('stopped');
    entry.exitWaiters.splice(0).forEach((w) => w());
  }

  // ---------- stop ----------
  async stop(deviceId: number): Promise<DeviceDTO> {
    const device = this.devices.get(deviceId);
    const entry = this.entries.get(deviceId);
    if (!entry) {
      if (ACTIVE_STATUSES.includes(device.status)) {
        await this.sync();
        return this.devices.get(deviceId);
      }
      throw conflict(`${device.name} is not running.`);
    }
    if (entry.phase === 'stopping') return this.devices.get(deviceId);

    this.activity.info('emulator.stop', `${device.name} emulator stop requested.`, deviceId);
    entry.stopRequested = true;
    const previous = entry.phase;
    entry.phase = 'stopping';
    entry.abort.abort();
    this.devices.setRuntime(deviceId, { status: 'stopping' });

    const waitExit = (ms: number) =>
      new Promise<boolean>((resolve) => {
        if (this.entries.get(deviceId) !== entry) return resolve(true);
        const t = setTimeout(() => {
          const i = entry.exitWaiters.indexOf(done);
          if (i >= 0) entry.exitWaiters.splice(i, 1);
          resolve(false);
        }, ms);
        const done = () => {
          clearTimeout(t);
          resolve(true);
        };
        entry.exitWaiters.push(done);
        // Adopted emulators have no child; poll adb for the serial disappearing.
        if (!entry.child) void this.pollGone(entry).then((gone) => gone && done());
      });

    let graceful = false;
    if (entry.serial) {
      try {
        graceful = await this.adb.killEmulator(entry.serial);
      } catch (err) {
        this.activity.warning('adb.error', `Graceful stop of ${device.name} failed: ${errorMessage(err)}`, deviceId);
      }
    }
    let exited = graceful ? await waitExit(this.timing.stopGraceMs) : false;

    if (!exited) {
      // Force terminate only processes that belong to this device's own AVD.
      this.activity.warning('emulator.force', `${device.name} did not stop gracefully; terminating its emulator process.`, deviceId);
      const pids = new Set<number>();
      if (entry.pid) pids.add(entry.pid);
      for (const p of this.monitoring.rawProcesses()) {
        if (/^(qemu-system|emulator)/i.test(p.name) && new RegExp(`(?:\\s-avd\\s+|\\s@)"?${entry.avdName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?(?:\\s|$)`).test(p.commandLine)) pids.add(p.pid);
      }
      pids.forEach((pid) => killProcessTree(pid));
      exited = await waitExit(this.timing.forceKillWaitMs);
      if (!exited && entry.child === null) exited = await this.pollGone(entry);
    }

    if (!exited) {
      entry.phase = previous;
      entry.stopRequested = false;
      this.devices.setRuntime(deviceId, { status: 'error', lastError: 'Emulator did not stop' });
      this.activity.error('emulator.failed', `${device.name} could not be stopped.`, deviceId);
      throw new AppError('EMULATOR_ERROR', `${device.name} could not be stopped.`);
    }
    // For adopted emulators there is no exit event: finalize here.
    this.finalizeStopped(entry, 'stopped');
    return this.devices.get(deviceId);
  }

  private async pollGone(entry: Entry): Promise<boolean> {
    for (let i = 0; i < 20; i++) {
      try {
        const list = await this.adb.listDevices();
        if (!list.some((d) => d.serial === entry.serial)) return true;
      } catch {
        return false;
      }
      await sleep(Math.min(1000, this.timing.pollIntervalMs));
      if (this.entries.get(entry.deviceId) !== entry) return true;
    }
    return false;
  }

  async restart(deviceId: number): Promise<DeviceDTO> {
    const device = this.devices.get(deviceId);
    this.activity.info('emulator.restart', `${device.name} emulator restart requested.`, deviceId);
    if (this.entries.has(deviceId) || ACTIVE_STATUSES.includes(device.status)) await this.stop(deviceId);
    return this.start(deviceId, { waitForTransient: true });
  }

  // ---------- AVD operations ----------
  async createAvd(deviceId: number): Promise<DeviceDTO> {
    const device = this.devices.get(deviceId);
    if (!this.sdk.status().detected) throw new AppError('SDK_UNAVAILABLE', 'Android SDK not detected. Configure it in Settings.');
    this.activity.info('avd.create', `${device.name}: creating AVD "${device.avdName}".`, deviceId);
    let resolvedImage = device.systemImage;
    try {
      const used = await this.avd.create(device);
      if (typeof used === 'string' && used && used !== device.systemImage) {
        resolvedImage = used;
        this.devices.update(deviceId, { systemImage: used });
      }
    } catch (err) {
      this.activity.error('avd.create', `${device.name}: AVD creation failed: ${errorMessage(err)}`, deviceId);
      throw err;
    }
    this.activity.success('avd.create', `${device.name}: AVD "${device.avdName}" created (${resolvedImage}).`, deviceId);
    return this.devices.setRuntime(deviceId, { status: 'stopped', lastError: null });
  }

  async deleteAvd(deviceId: number): Promise<DeviceDTO> {
    const device = this.devices.get(deviceId);
    if (this.entries.has(deviceId) || ACTIVE_STATUSES.includes(device.status)) {
      throw conflict(`Stop ${device.name} before deleting its AVD.`);
    }
    await this.avd.remove(device.avdName);
    this.activity.warning('avd.delete', `${device.name}: AVD "${device.avdName}" deleted from disk.`, deviceId);
    return this.devices.setRuntime(deviceId, { status: 'registered', adbSerial: null, processId: null });
  }

  /** Removes a profile; the AVD is only deleted when the caller explicitly asks for it. */
  async deleteDevice(deviceId: number, deleteAvd: boolean): Promise<void> {
    const device = this.devices.get(deviceId);
    if (ACTIVE_STATUSES.includes(device.status) || this.entries.has(deviceId)) {
      throw conflict(`${device.name} is ${device.status}. Stop the emulator before deleting its profile.`);
    }
    if (deleteAvd && this.sdk.status().detected && this.avd.exists(device.avdName)) {
      await this.deleteAvd(deviceId);
    }
    this.devices.delete(deviceId);
  }

  // ---------- info ----------
  async deviceInfo(deviceId: number): Promise<DeviceInfoDTO> {
    const device = this.devices.get(deviceId);
    const entry = this.entries.get(deviceId);
    if (!entry || entry.phase !== 'running' || !entry.serial) {
      throw conflict(`${device.name} is not running; live device information is unavailable.`);
    }
    return this.adb.getDeviceInfo(entry.serial);
  }

  sessions(deviceId: number, limit = 50): EmulatorSessionDTO[] {
    return this.handle.db
      .select()
      .from(emulatorSessions)
      .where(eq(emulatorSessions.deviceId, deviceId))
      .orderBy(desc(emulatorSessions.startedAt), desc(emulatorSessions.id))
      .limit(limit)
      .all();
  }

  /** The adb serial of a running device, or an error explaining why the device cannot be used. */
  requireRunningSerial(deviceId: number): string {
    const device = this.devices.get(deviceId);
    const entry = this.entries.get(deviceId);
    const serial = entry?.phase === 'running' ? entry.serial : device.status === 'running' ? device.adbSerial : null;
    if (!serial) throw conflict(`${device.name} is not running (status: ${device.status}). Start it first.`);
    return serial;
  }

  // ---------- reconciliation ----------
  /** Refreshes one device (or all) from real adb/OS data. */
  async refresh(deviceId?: number): Promise<DeviceDTO[]> {
    if (deviceId !== undefined) {
      const d = this.devices.get(deviceId);
      if (d.status === 'error' && !this.entries.has(deviceId)) {
        this.devices.setRuntime(deviceId, { status: 'unknown', lastError: null });
      }
    }
    await this.sync();
    return deviceId !== undefined ? [this.devices.get(deviceId)] : this.devices.all();
  }

  async sync(): Promise<void> {
    if (this.syncing) return;
    this.syncing = true;
    try {
      await this.syncInner();
    } finally {
      this.syncing = false;
    }
  }

  private async syncInner(): Promise<void> {
    const sdkOk = this.sdk.status().detected && this.adb.isAvailable();
    const avdNames = sdkOk ? new Set(this.avd.list(true).map((a) => a.name)) : null;

    if (sdkOk) {
      let adbList: AdbDeviceEntry[] | null = null;
      try {
        adbList = await this.adb.listEmulators(this.avdNameCache);
        this.adbWarned = false;
      } catch (err) {
        if (!this.adbWarned) {
          this.adbWarned = true;
          this.activity.warning('adb.error', `ADB unavailable during device sync: ${errorMessage(err)}`);
        }
      }
      if (adbList) await this.reconcileWithAdb(adbList);
    }
    this.reconcileDeviceRows(avdNames);
    this.refreshPids();
  }

  private async reconcileWithAdb(adbList: AdbDeviceEntry[]): Promise<void> {
    // 1. Adopt emulators that are running but unknown to this session (started outside the app / before a restart).
    for (const e of adbList) {
      if (!e.isEmulator || e.state !== 'device' || !e.avdName) continue;
      const device = this.devices.findByAvdName(e.avdName);
      if (!device || this.entries.has(device.id)) continue;
      const bootDone = await this.adb.isBootCompleted(e.serial);
      const port = Number(/^emulator-(\d+)$/.exec(e.serial)?.[1] ?? 0) || null;
      const entry = this.createEntry(device, port ?? 0);
      entry.port = port;
      entry.serial = e.serial;
      entry.adopted = true;
      entry.phase = bootDone ? 'running' : 'booting';
      this.entries.set(device.id, entry);
      if (port) this.reservedPorts.add(port);
      entry.sessionId = this.handle.db
        .insert(emulatorSessions)
        .values({ deviceId: device.id, startedAt: this.clock() })
        .returning({ id: emulatorSessions.id })
        .get().id;
      this.devices.setRuntime(device.id, { status: bootDone ? 'running' : 'booting', adbSerial: e.serial, lastError: null });
      this.activity.info('emulator.adopted', `${device.name} detected on ${e.serial} (started outside this session).`, device.id);
      if (bootDone) entry.resolveSettled('running');
      else void this.monitorBoot(entry);
    }
    // 2. Tracked running/adopted emulators that vanished from adb.
    const present = new Set(adbList.filter((d) => d.state === 'device' || d.state === 'offline').map((d) => d.serial));
    for (const entry of [...this.entries.values()]) {
      if (entry.phase !== 'running' || !entry.serial) continue;
      if (present.has(entry.serial)) continue;
      if (entry.child && !entry.exited) continue; // exit handler will deal with it
      this.finalizeStopped(entry, 'disconnected', `${entry.deviceName} emulator disconnected from ADB.`);
    }
  }

  private reconcileDeviceRows(avdNames: Set<string> | null): void {
    for (const d of this.devices.all()) {
      if (this.entries.has(d.id)) continue;
      if (ACTIVE_STATUSES.includes(d.status) || d.status === 'unknown') {
        // No live process tracked: derive from AVD existence (or fall back to unknown when SDK is unavailable).
        if (avdNames) this.devices.setRuntime(d.id, { status: avdNames.has(d.avdName) ? 'stopped' : 'registered', adbSerial: null, processId: null });
        else if (d.status !== 'unknown') this.devices.setRuntime(d.id, { status: 'unknown', adbSerial: null, processId: null });
      } else if (avdNames && d.status === 'registered' && avdNames.has(d.avdName)) {
        this.devices.setRuntime(d.id, { status: 'stopped' });
      } else if (avdNames && d.status === 'stopped' && !avdNames.has(d.avdName)) {
        this.devices.setRuntime(d.id, { status: 'registered' });
      }
    }
  }

  private refreshPids(): void {
    const instances = this.monitoring.emulatorProcesses();
    for (const entry of this.entries.values()) {
      if (entry.phase !== 'running') continue;
      const inst = instances.find((p) => p.avdName === entry.avdName);
      if (inst && inst.pid !== entry.pid) {
        entry.pid = inst.pid;
        this.devices.setRuntime(entry.deviceId, { processId: inst.pid });
      }
    }
  }

  // ---------- bulk operations ----------
  queueSnapshot(): LaunchQueueItem[] {
    return this.queue.map(({ mode: _mode, ...item }) => item);
  }

  private emitQueue(): void {
    this.bus.emit('queue.update', this.queueSnapshot());
  }

  /**
   * Bulk operations always run through the same Resource Guard as single launches. Starts/restarts are queued and
   * executed one at a time; devices the guard rejects are skipped with a reason instead of bypassing the limits.
   */
  bulk(action: 'start' | 'stop' | 'restart' | 'refresh', ids: number[]): BulkResult {
    const unique = [...new Set(ids)];
    const result: BulkResult = { requested: unique.length, accepted: 0, skipped: [] };
    const named = unique.map((id) => ({ id, device: this.devices.find(id) }));

    if (action === 'refresh') {
      void this.sync().catch(() => undefined);
      result.accepted = named.filter((n) => n.device).length;
      return result;
    }

    const jobs: QueueJob[] = [];
    for (const { id, device } of named) {
      if (!device) {
        result.skipped.push({ deviceId: id, deviceName: `#${id}`, reason: 'Device not found' });
        continue;
      }
      const active = this.entries.has(id) || ACTIVE_STATUSES.includes(device.status);
      if (action === 'start' && active) {
        result.skipped.push({ deviceId: id, deviceName: device.name, reason: `Already ${device.status}` });
        continue;
      }
      if (action === 'stop' && !active) {
        result.skipped.push({ deviceId: id, deviceName: device.name, reason: 'Not running' });
        continue;
      }
      if (action === 'stop') {
        result.accepted++;
        void this.stop(id).catch((err) => this.activity.error('emulator.failed', `${device.name} stop failed: ${errorMessage(err)}`, id));
        continue;
      }
      jobs.push({ deviceId: id, deviceName: device.name, state: 'queued', message: null, mode: action });
      result.accepted++;
    }
    if (jobs.length) this.enqueue(jobs);
    this.activity.info('device.bulk', `Bulk ${action}: ${result.accepted} accepted, ${result.skipped.length} skipped.`);
    return result;
  }

  private enqueue(jobs: QueueJob[]): void {
    if (!this.queueRunning) this.queue = [];
    this.queue.push(...jobs);
    this.emitQueue();
    if (!this.queueRunning) void this.runQueue();
  }

  private async runQueue(): Promise<void> {
    this.queueRunning = true;
    try {
      for (const job of this.queue) {
        if (job.state !== 'queued' || this.shuttingDown) continue;
        job.state = 'starting';
        this.emitQueue();
        try {
          if (job.mode === 'restart') {
            const d = this.devices.get(job.deviceId);
            this.activity.info('emulator.restart', `${d.name} emulator restart requested.`, d.id);
            if (this.entries.has(d.id) || ACTIVE_STATUSES.includes(d.status)) await this.stop(d.id);
          }
          await this.start(job.deviceId, { waitForTransient: true });
          const outcome = await this.waitSettled(job.deviceId);
          job.state = outcome === 'running' ? 'done' : 'failed';
          job.message = outcome === 'running' ? null : this.devices.get(job.deviceId).lastError ?? 'Startup failed';
        } catch (err) {
          const guardBlocked = err instanceof AppError && err.code === 'RESOURCE_GUARD';
          job.state = guardBlocked ? 'skipped' : 'failed';
          job.message = errorMessage(err);
        }
        this.emitQueue();
      }
    } finally {
      this.queueRunning = false;
      this.emitQueue();
    }
  }
}
