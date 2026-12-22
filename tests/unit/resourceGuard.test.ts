import { describe, expect, it } from 'vitest';
import {
  aggregateCpuTimes,
  classifyLevel,
  cpuPercentBetween,
  processCpuPercent,
  ramStats,
  worstLevel,
} from '@backend/services/resource/resourceMath';
import { buildGuardStatus, evaluateLaunch, type LaunchContext } from '@backend/services/resource/resourceGuard';

function healthyCtx(overrides: Partial<LaunchContext> = {}): LaunchContext {
  return {
    thresholds: {
      maxConcurrentEmulators: 2,
      cpuWarningPercent: 85,
      cpuCriticalPercent: 95,
      ramWarningPercent: 75,
      ramCriticalPercent: 85,
      startupCooldownSec: 30,
    },
    sdkDetected: true,
    avdExists: true,
    deviceActive: false,
    duplicateProcessPids: [],
    activeSlots: 0,
    bootingCount: 0,
    cpuPercent: 20,
    ramPercent: 45,
    ramTotalMb: 24576,
    ramUsedMb: 11059,
    deviceRamMb: 2048,
    lastBootEndAt: null,
    now: 100_000,
    portAvailable: true,
    ...overrides,
  };
}

describe('resource calculations', () => {
  it('computes CPU delta accurately across cores', () => {
    const t0 = aggregateCpuTimes([
      { times: { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 } },
      { times: { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 } },
    ]);
    const t1 = aggregateCpuTimes([
      { times: { user: 200, nice: 0, sys: 100, idle: 1050, irq: 0 } },
      { times: { user: 200, nice: 0, sys: 100, idle: 1050, irq: 0 } },
    ]);
    // Per core delta: busy=150, idle=200, total=350 -> 42.857%
    expect(cpuPercentBetween(t0, t1)).toBeCloseTo(42.857, 2);
    expect(cpuPercentBetween(t1, t1)).toBe(0);
  });

  it('computes per-process CPU percentage normalized across logical cores', () => {
    // 1000ms of CPU time over 1000ms wall time on 4 logical cores = 25%
    expect(processCpuPercent(0, 1000, 1000, 4)).toBeCloseTo(25, 2);
    expect(processCpuPercent(500, 300, 1000, 4)).toBe(0);
  });

  it('computes RAM stats and threshold levels accurately', () => {
    const r = ramStats(24 * 1024 * 1024 * 1024, 6 * 1024 * 1024 * 1024);
    expect(r.totalMb).toBe(24576);
    expect(r.availableMb).toBe(6144);
    expect(r.usedMb).toBe(18432);
    expect(r.percent).toBe(75);
    expect(classifyLevel(74.9, 75, 85)).toBe('ok');
    expect(classifyLevel(75, 75, 85)).toBe('warning');
    expect(classifyLevel(85, 75, 85)).toBe('critical');
    expect(worstLevel('ok', 'warning', 'ok')).toBe('warning');
    expect(worstLevel('warning', 'critical')).toBe('critical');
  });
});

describe('Resource Guard launch decisions', () => {
  it('allows launch when all checks pass', () => {
    const d = evaluateLaunch(healthyCtx());
    expect(d.allowed).toBe(true);
    expect(d.reasons).toHaveLength(0);
    expect(d.warnings).toHaveLength(0);
  });

  it('allows launch with warnings between warning and critical thresholds', () => {
    const d = evaluateLaunch(healthyCtx({ ramPercent: 76, ramUsedMb: 18600, deviceRamMb: 1024, cpuPercent: 88 }));
    expect(d.allowed).toBe(true);
    expect(d.warnings).toHaveLength(2);
  });

  it('blocks launch when SDK or AVD is missing', () => {
    expect(evaluateLaunch(healthyCtx({ sdkDetected: false })).reasons.map((r) => r.code)).toContain('sdk_missing');
    expect(evaluateLaunch(healthyCtx({ avdExists: false })).reasons.map((r) => r.code)).toContain('avd_missing');
  });

  it('enforces max concurrent emulators and single simultaneous boot', () => {
    const maxD = evaluateLaunch(healthyCtx({ activeSlots: 2 }));
    expect(maxD.allowed).toBe(false);
    expect(maxD.reasons[0]?.code).toBe('max_running');
    expect(maxD.reasons[0]?.transient).toBe(false);

    const bootD = evaluateLaunch(healthyCtx({ bootingCount: 1 }));
    expect(bootD.allowed).toBe(false);
    expect(bootD.reasons[0]?.code).toBe('boot_in_progress');
    expect(bootD.reasons[0]?.transient).toBe(true);
  });

  it('enforces startup cooldown and clears it once elapsed', () => {
    const blocked = evaluateLaunch(healthyCtx({ lastBootEndAt: 90_000, now: 100_000 }));
    expect(blocked.allowed).toBe(false);
    expect(blocked.reasons[0]?.code).toBe('cooldown');
    expect(blocked.reasons[0]?.transient).toBe(true);

    const clear = evaluateLaunch(healthyCtx({ lastBootEndAt: 60_000, now: 100_000 }));
    expect(clear.allowed).toBe(true);
  });

  it('blocks launch on critical RAM, projected RAM overrun, or critical CPU', () => {
    expect(evaluateLaunch(healthyCtx({ ramPercent: 86 })).reasons.map((r) => r.code)).toContain('ram_critical');
    // 80% used (19660 MB of 24576) + 2048 MB = 88.3% >= 85% critical
    expect(
      evaluateLaunch(healthyCtx({ ramPercent: 80, ramUsedMb: 19660, deviceRamMb: 2048 })).reasons.map((r) => r.code),
    ).toContain('ram_projected');
    expect(evaluateLaunch(healthyCtx({ cpuPercent: 96 })).reasons.map((r) => r.code)).toContain('cpu_critical');
  });

  it('blocks duplicate AVD process or already active device', () => {
    expect(evaluateLaunch(healthyCtx({ duplicateProcessPids: [4321] })).reasons.map((r) => r.code)).toContain('duplicate_process');
    expect(evaluateLaunch(healthyCtx({ deviceActive: true })).reasons.map((r) => r.code)).toContain('already_active');
  });

  it('builds accurate guard status summary', () => {
    const status = buildGuardStatus({
      thresholds: healthyCtx().thresholds,
      cpuPercent: 88,
      ramPercent: 78,
      activeSlots: 1,
      runningCount: 1,
      bootingCount: 0,
      lastBootEndAt: 95_000,
      now: 100_000,
    });
    expect(status.level).toBe('warning');
    expect(status.availableSlots).toBe(1);
    expect(status.cooldownRemainingSec).toBe(25);
  });
});
