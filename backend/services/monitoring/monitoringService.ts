import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, asc, gte, lt } from 'drizzle-orm';
import type { EmulatorProcessInfo, GuardStatus, MetricsSample, MetricsSnapshot, ResourceLevel } from '@shared/types';
import type { DbHandle } from '../../database/client';
import { systemMetrics } from '../../database/schema';
import type { EventBus } from '../../utils/events';
import type { ActivityService } from '../activity/activityService';
import type { SettingsService } from '../settings/settingsService';
import { extractAvdName, isEmulatorInstance, type ProcessScanner, type RawProcess } from './processMonitor';
import {
  aggregateCpuTimes,
  average,
  bytesToGb,
  classifyLevel,
  cpuPercentBetween,
  processCpuPercent,
  ramStats,
  round1,
  type CpuTimes,
} from '../resource/resourceMath';

export interface SystemProbe {
  cpuTimes(): CpuTimes;
  totalMem(): number;
  freeMem(): number;
  logicalCores(): number;
  disk(dir: string): Promise<{ totalBytes: number; freeBytes: number }>;
}

export const nodeSystemProbe: SystemProbe = {
  cpuTimes: () => aggregateCpuTimes(os.cpus()),
  totalMem: () => os.totalmem(),
  freeMem: () => os.freemem(),
  logicalCores: () => Math.max(1, os.cpus().length),
  async disk(dir) {
    const s = await fs.promises.statfs(dir);
    return { totalBytes: Number(s.blocks) * Number(s.bsize), freeBytes: Number(s.bavail) * Number(s.bsize) };
  },
};

async function folderSizeAsync(dir: string): Promise<number> {
  let total = 0;
  const stack = [dir];
  let visited = 0;
  while (stack.length && visited < 100_000) {
    const cur = stack.pop() as string;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      visited++;
      const full = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.isFile()) {
        try {
          total += (await fs.promises.stat(full)).size;
        } catch {
          /* vanished */
        }
      }
    }
  }
  return total;
}

export interface MonitoringOptions {
  dataDir: string;
  persistIntervalMs?: number;
  historyLimit?: number;
  idleProcessScanMs?: number;
  activeProcessScanMs?: number;
  retentionDays?: number;
}

export interface DeviceResolver {
  findByAvdName(avdName: string): { id: number; name: string } | null;
}

/**
 * Samples real CPU, RAM, disk and emulator process data. Samples are kept in a memory ring buffer for the live
 * charts and written to SQLite at a low rate (every 30 s) so the history survives restarts without write storms.
 */
export class MonitoringService {
  private timer: NodeJS.Timeout | null = null;
  private prevCpu: CpuTimes;
  private cpuWindow: number[] = [];
  private history: MetricsSample[] = [];
  private latestSample: MetricsSample | null = null;
  private rawProcs: RawProcess[] = [];
  private instances: EmulatorProcessInfo[] = [];
  private prevCpuByPid = new Map<number, { cpuMs: number; at: number }>();
  private lastProcessScan = 0;
  private lastPersist = 0;
  private lastPrune = 0;
  private appStorageMb = 0;
  private lastAppStorage = 0;
  private ticking = false;
  private processMonitorOk = true;
  private warnedProcessFailure = false;
  private levels: { cpu: ResourceLevel; ram: ResourceLevel } = { cpu: 'ok', ram: 'ok' };
  private lastAlertAt: Record<string, number> = {};
  private guardStatusProvider: (() => GuardStatus) | null = null;
  private hasActiveProvider: () => boolean = () => false;
  private resolver: DeviceResolver | null = null;
  private readonly opts: Required<MonitoringOptions>;

  constructor(
    private readonly handle: DbHandle,
    private readonly bus: EventBus,
    private readonly settings: SettingsService,
    private readonly scanner: ProcessScanner,
    private readonly activity: ActivityService | null,
    options: MonitoringOptions,
    private readonly probe: SystemProbe = nodeSystemProbe,
    private readonly clock: () => number = Date.now,
  ) {
    this.opts = {
      persistIntervalMs: 30_000,
      historyLimit: 1200,
      idleProcessScanMs: 30_000,
      activeProcessScanMs: 5_000,
      retentionDays: 7,
      ...options,
    };
    this.prevCpu = this.probe.cpuTimes();
  }

  setGuardStatusProvider(fn: () => GuardStatus): void {
    this.guardStatusProvider = fn;
  }
  setActiveProvider(fn: () => boolean): void {
    this.hasActiveProvider = fn;
  }
  setDeviceResolver(r: DeviceResolver): void {
    this.resolver = r;
  }

  // ---------- lifecycle ----------
  start(): void {
    if (this.timer) return;
    this.schedule(1000);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(delay: number): void {
    this.timer = setTimeout(async () => {
      await this.tick().catch(() => undefined);
      if (this.timer) this.schedule(this.settings.get().refreshIntervalMs);
    }, delay);
    this.timer.unref?.();
  }

  // ---------- readers ----------
  latest(): MetricsSample | null {
    return this.latestSample;
  }
  /** Mean of the last three CPU readings; avoids reacting to a single spike. */
  smoothedCpu(): number {
    return round1(average(this.cpuWindow));
  }
  emulatorProcesses(): EmulatorProcessInfo[] {
    return this.instances;
  }
  rawProcesses(): RawProcess[] {
    return this.rawProcs;
  }
  isProcessMonitorOk(): boolean {
    return this.processMonitorOk;
  }

  snapshot(): MetricsSnapshot | null {
    if (!this.latestSample) return null;
    return {
      sample: this.latestSample,
      processes: this.instances,
      guard: this.guardStatusProvider ? this.guardStatusProvider() : emptyGuard(),
      processMonitorOk: this.processMonitorOk,
    };
  }

  /** Samples immediately (used by tests and by the first dashboard load). */
  async sampleNow(): Promise<MetricsSample> {
    await this.tick(true);
    return this.latestSample as MetricsSample;
  }

  historyWindow(minutes: number): MetricsSample[] {
    const since = this.clock() - minutes * 60_000;
    const mem = this.history.filter((s) => s.ts >= since);
    const oldestMem = mem[0]?.ts ?? this.clock();
    if (oldestMem - since <= 60_000) return mem;
    const rows = this.handle.db
      .select()
      .from(systemMetrics)
      .where(and(gte(systemMetrics.recordedAt, since), lt(systemMetrics.recordedAt, oldestMem)))
      .orderBy(asc(systemMetrics.recordedAt))
      .all();
    const fromDb: MetricsSample[] = rows.map((r) => ({
      ts: r.recordedAt,
      cpuPercent: r.cpuUsage,
      ramTotalMb: r.ramUsed + r.ramAvailable,
      ramUsedMb: r.ramUsed,
      ramAvailableMb: r.ramAvailable,
      ramPercent: r.ramPercent,
      diskTotalGb: round1(r.storageUsed + r.storageAvailable),
      diskUsedGb: r.storageUsed,
      diskAvailableGb: r.storageAvailable,
      diskPercent: round1((r.storageUsed / Math.max(r.storageUsed + r.storageAvailable, 0.001)) * 100),
      appStorageMb: 0,
      emulatorCount: r.emulatorCount,
      emulatorRamMb: r.emulatorRamMb,
      emulatorCpuPercent: 0,
    }));
    return [...fromDb, ...mem];
  }

  // ---------- sampling ----------
  /** Forces a fresh OS process scan (Resource Guard calls this right before a launch). */
  async refreshProcesses(): Promise<EmulatorProcessInfo[]> {
    const now = this.clock();
    try {
      const raw = await this.scanner.scan();
      this.rawProcs = raw;
      const cores = this.probe.logicalCores();
      const seen = new Set<number>();
      this.instances = raw
        .filter((p) => isEmulatorInstance(p.name))
        .map((p) => {
          seen.add(p.pid);
          const prev = this.prevCpuByPid.get(p.pid);
          const cpu = prev ? processCpuPercent(prev.cpuMs, p.cpuTimeMs, now - prev.at, cores) : 0;
          this.prevCpuByPid.set(p.pid, { cpuMs: p.cpuTimeMs, at: now });
          const avd = extractAvdName(p.commandLine);
          const dev = avd && this.resolver ? this.resolver.findByAvdName(avd) : null;
          return {
            pid: p.pid,
            name: p.name,
            avdName: avd,
            deviceId: dev?.id ?? null,
            deviceName: dev?.name ?? null,
            memoryMb: Math.round(p.workingSetBytes / 1048576),
            cpuPercent: round1(cpu),
            uptimeSec: p.startMs ? Math.max(0, Math.round((now - p.startMs) / 1000)) : null,
            status: 'running' as const,
          };
        });
      for (const pid of [...this.prevCpuByPid.keys()]) if (!seen.has(pid)) this.prevCpuByPid.delete(pid);
      this.lastProcessScan = now;
      this.processMonitorOk = true;
      this.warnedProcessFailure = false;
    } catch (err) {
      this.processMonitorOk = false;
      this.lastProcessScan = now;
      if (!this.warnedProcessFailure) {
        this.warnedProcessFailure = true;
        this.activity?.warning('monitor.process', `Emulator process monitor unavailable: ${(err as Error).message}`);
      }
    }
    return this.instances;
  }

  private async tick(force = false): Promise<void> {
    if (this.ticking && !force) return;
    this.ticking = true;
    try {
      const now = this.clock();
      const cpuNow = this.probe.cpuTimes();
      const cpu = round1(cpuPercentBetween(this.prevCpu, cpuNow));
      this.prevCpu = cpuNow;
      this.cpuWindow.push(cpu);
      if (this.cpuWindow.length > 3) this.cpuWindow.shift();

      const ram = ramStats(this.probe.totalMem(), this.probe.freeMem());

      let diskTotal = 0;
      let diskFree = 0;
      try {
        const d = await this.probe.disk(this.opts.dataDir);
        diskTotal = d.totalBytes;
        diskFree = d.freeBytes;
      } catch {
        /* data dir unreadable: report zeros rather than invent numbers */
      }

      const scanEvery = this.hasActiveProvider() ? this.opts.activeProcessScanMs : this.opts.idleProcessScanMs;
      if (force || now - this.lastProcessScan >= scanEvery) await this.refreshProcesses();

      if (now - this.lastAppStorage > 60_000) {
        this.lastAppStorage = now;
        void folderSizeAsync(this.opts.dataDir).then((b) => {
          this.appStorageMb = Math.round(b / 1048576);
        });
      }

      const emulatorRamMb = this.instances.reduce((a, p) => a + p.memoryMb, 0);
      const emulatorCpu = this.instances.reduce((a, p) => a + p.cpuPercent, 0);
      const sample: MetricsSample = {
        ts: now,
        cpuPercent: cpu,
        ramTotalMb: ram.totalMb,
        ramUsedMb: ram.usedMb,
        ramAvailableMb: ram.availableMb,
        ramPercent: ram.percent,
        diskTotalGb: bytesToGb(diskTotal),
        diskUsedGb: bytesToGb(diskTotal - diskFree),
        diskAvailableGb: bytesToGb(diskFree),
        diskPercent: diskTotal > 0 ? round1(((diskTotal - diskFree) / diskTotal) * 100) : 0,
        appStorageMb: this.appStorageMb,
        emulatorCount: this.instances.length,
        emulatorRamMb,
        emulatorCpuPercent: round1(emulatorCpu),
      };
      this.latestSample = sample;
      this.history.push(sample);
      if (this.history.length > this.opts.historyLimit) this.history.splice(0, this.history.length - this.opts.historyLimit);

      this.checkAlerts(sample);
      this.persist(sample);

      const snap = this.snapshot();
      if (snap) this.bus.emit('metrics.update', snap);
    } finally {
      this.ticking = false;
    }
  }

  private persist(s: MetricsSample): void {
    if (s.ts - this.lastPersist < this.opts.persistIntervalMs) return;
    this.lastPersist = s.ts;
    this.handle.db
      .insert(systemMetrics)
      .values({
        cpuUsage: s.cpuPercent,
        ramUsed: s.ramUsedMb,
        ramAvailable: s.ramAvailableMb,
        ramPercent: s.ramPercent,
        storageUsed: s.diskUsedGb,
        storageAvailable: s.diskAvailableGb,
        emulatorCount: s.emulatorCount,
        emulatorRamMb: s.emulatorRamMb,
        recordedAt: s.ts,
      })
      .run();
    if (s.ts - this.lastPrune > 3_600_000) {
      this.lastPrune = s.ts;
      this.prune();
    }
  }

  prune(): number {
    const cutoff = this.clock() - this.opts.retentionDays * 86_400_000;
    return this.handle.db.delete(systemMetrics).where(lt(systemMetrics.recordedAt, cutoff)).run().changes;
  }

  private checkAlerts(s: MetricsSample): void {
    const t = this.settings.get();
    const cpuLevel = classifyLevel(this.smoothedCpu(), t.cpuWarningPercent, t.cpuCriticalPercent);
    const ramLevel = classifyLevel(s.ramPercent, t.ramWarningPercent, t.ramCriticalPercent);
    const rank = { ok: 0, warning: 1, critical: 2 } as const;
    const check = (kind: 'cpu' | 'ram', level: ResourceLevel, value: number, warn: number, crit: number) => {
      const prev = this.levels[kind];
      this.levels[kind] = level;
      if (rank[level] <= rank[prev] || level === 'ok') return;
      const key = `${kind}:${level}`;
      if (s.ts - (this.lastAlertAt[key] ?? 0) < 60_000) return;
      this.lastAlertAt[key] = s.ts;
      const label = kind === 'cpu' ? 'CPU' : 'RAM';
      const threshold = level === 'critical' ? crit : warn;
      const text = `${label} usage exceeded ${level} threshold (${value.toFixed(0)}% >= ${threshold}%).`;
      if (level === 'critical') this.activity?.error('resource.critical', text);
      else this.activity?.warning('resource.warning', text);
    };
    check('cpu', cpuLevel, this.smoothedCpu(), t.cpuWarningPercent, t.cpuCriticalPercent);
    check('ram', ramLevel, s.ramPercent, t.ramWarningPercent, t.ramCriticalPercent);
  }
}

function emptyGuard(): GuardStatus {
  return {
    level: 'ok',
    cpuLevel: 'ok',
    ramLevel: 'ok',
    runningCount: 0,
    maxRunning: 0,
    bootingCount: 0,
    maxBooting: 1,
    availableSlots: 0,
    cooldownRemainingSec: 0,
    messages: [],
  };
}
