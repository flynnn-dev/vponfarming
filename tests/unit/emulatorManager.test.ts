import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import type { AdbDeviceEntry, DeviceInfoDTO, SdkStatus } from '@shared/types';
import { EmulatorManager, type AdbPort, type EmulatorProcess } from '@backend/services/emulator/emulatorManager';
import { seedInitialData } from '@backend/services/device/seed';
import { ResourceGuardService } from '@backend/services/resource/resourceGuardService';
import type { RawProcess } from '@backend/services/monitoring/processMonitor';
import { createTestCore, type TestCore } from '../helpers/testCore';

class FakeChild extends EventEmitter implements EmulatorProcess {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  killed = false;
  constructor(public pid: number) {
    super();
  }
  kill(): boolean {
    this.killed = true;
    queueMicrotask(() => this.emit('exit', 0, null));
    return true;
  }
  unref(): void {
    /* noop */
  }
}

interface Harness {
  core: TestCore;
  manager: EmulatorManager;
  adbEntries: AdbDeviceEntry[];
  bootedSerials: Set<string>;
  avds: Set<string>;
  removedAvds: string[];
  rawProcs: RawProcess[];
  spawnedChildren: Map<string, FakeChild>;
  killGraceful: boolean;
  ramPercent: number;
}

const harnesses: Harness[] = [];
afterEach(() => {
  while (harnesses.length) {
    const h = harnesses.pop()!;
    h.manager.dispose();
    h.core.handle.close();
  }
});

function createHarness(opts: { cooldownSec?: number; maxConcurrent?: number; bootTimeoutSec?: number } = {}): Harness {
  const core = createTestCore();
  seedInitialData(core.handle, core.devices);
  core.settings.update({
    startupCooldownSec: opts.cooldownSec ?? 0,
    maxConcurrentEmulators: opts.maxConcurrent ?? 2,
    bootTimeoutSec: opts.bootTimeoutSec ?? 30,
  });

  const adbEntries: AdbDeviceEntry[] = [];
  const bootedSerials = new Set<string>();
  const avds = new Set<string>(['VPHONE-001', 'VPHONE-002', 'VPHONE-003']);
  const removedAvds: string[] = [];
  const rawProcs: RawProcess[] = [];
  const spawnedChildren = new Map<string, FakeChild>();
  let pidSeq = 9000;

  const harness: Harness = {
    core,
    manager: null as unknown as EmulatorManager,
    adbEntries,
    bootedSerials,
    avds,
    removedAvds,
    rawProcs,
    spawnedChildren,
    killGraceful: true,
    ramPercent: 40,
  };

  const sdkStatus: SdkStatus = {
    detected: true,
    sdkRoot: 'C:\\FakeSdk',
    adbPath: 'C:\\FakeSdk\\platform-tools\\adb.exe',
    emulatorPath: 'C:\\FakeSdk\\emulator\\emulator.exe',
    avdManagerPath: 'C:\\FakeSdk\\cmdline-tools\\latest\\bin\\avdmanager.bat',
    javaAvailable: true,
    adbVersion: '35.0.2',
    emulatorVersion: '35.2.0',
    avdHome: 'C:\\FakeAvd',
    source: 'settings',
    problems: [],
  };

  const sdk = {
    status: () => sdkStatus,
    emulatorPath: sdkStatus.emulatorPath,
    childEnv: () => ({}),
  };

  const adb: AdbPort = {
    isAvailable: () => true,
    startServer: async () => undefined,
    listDevices: async () => [...adbEntries],
    listEmulators: async () => [...adbEntries],
    isBootCompleted: async (serial) => bootedSerials.has(serial),
    killEmulator: async (serial) => {
      if (!harness.killGraceful) return false;
      const idx = adbEntries.findIndex((e) => e.serial === serial);
      if (idx >= 0) adbEntries.splice(idx, 1);
      bootedSerials.delete(serial);
      const child = spawnedChildren.get(serial);
      if (child) queueMicrotask(() => child.emit('exit', 0, null));
      return true;
    },
    getDeviceInfo: async (serial): Promise<DeviceInfoDTO> => ({
      serial,
      androidVersion: '14',
      sdkLevel: '34',
      model: 'sdk_gphone64_x86_64',
      manufacturer: 'Google',
      screenSize: '1080x2400',
      screenDensity: '420',
      bootCompleted: true,
      properties: { 'sys.boot_completed': '1' },
    }),
  };

  const avd = {
    exists: (name: string) => avds.has(name),
    list: () =>
      [...avds].map((name) => ({
        name,
        path: `C:\\FakeAvd\\${name}.avd`,
        target: 'android-34',
        apiLevel: 34,
        ramMb: 2048,
        resolution: '1080x2400',
        density: 420,
        diskSizeMb: 8192,
      })),
    create: async (d: { avdName: string; systemImage?: string }) => {
      avds.add(d.avdName);
      return d.systemImage ?? 'system-images;android-34;google_apis;x86_64';
    },
    remove: async (name: string) => {
      avds.delete(name);
      removedAvds.push(name);
    },
    invalidate: () => undefined,
  };

  const monitoring = {
    latest: () => ({
      ts: core.clock.now,
      cpuPercent: 20,
      ramTotalMb: 24576,
      ramUsedMb: Math.round((24576 * harness.ramPercent) / 100),
      ramAvailableMb: Math.round((24576 * (100 - harness.ramPercent)) / 100),
      ramPercent: harness.ramPercent,
      diskTotalGb: 500,
      diskUsedGb: 200,
      diskAvailableGb: 300,
      diskPercent: 40,
      appStorageMb: 12,
      emulatorCount: rawProcs.length,
      emulatorRamMb: 0,
      emulatorCpuPercent: 0,
    }),
    smoothedCpu: () => 20,
    refreshProcesses: async () => [],
    rawProcesses: () => rawProcs,
    emulatorProcesses: () => [],
    sampleNow: async () => monitoring.latest(),
  };

  const guard = new ResourceGuardService(core.settings, monitoring, sdk, avd, () => core.clock.now);

  const spawnFn = (_file: string, args: string[]) => {
    const port = args[args.indexOf('-port') + 1];
    const serial = `emulator-${port}`;
    const child = new FakeChild(pidSeq++);
    spawnedChildren.set(serial, child);
    return child;
  };

  const manager = new EmulatorManager(
    core.handle,
    core.bus,
    core.devices,
    core.activity,
    core.settings,
    sdk,
    adb,
    avd,
    guard,
    monitoring,
    spawnFn,
    () => core.clock.now,
    { pollIntervalMs: 15, stopGraceMs: 120, forceKillWaitMs: 100, syncIntervalMs: 60_000, transientWaitMs: 500 },
  );
  guard.setRuntime(manager);
  harness.manager = manager;
  harnesses.push(harness);
  return harness;
}

describe('EmulatorManager lifecycle, failure recovery, duplicate prevention, and shutdown', () => {
  it('transitions starting -> booting -> running only after ADB + sys.boot_completed=1, then stops cleanly', async () => {
    const h = createHarness();
    const d1 = h.core.devices.findByAvdName('VPHONE-001')!;

    const started = await h.manager.start(d1.id);
    expect(started.status).toBe('starting');
    expect(started.adbSerial).toBe('emulator-5554');

    // Connect to ADB (not booted yet -> booting)
    h.adbEntries.push({ serial: 'emulator-5554', state: 'device', rawState: 'device', isEmulator: true, avdName: 'VPHONE-001' });
    await new Promise((r) => setTimeout(r, 40));
    expect(h.core.devices.get(d1.id).status).toBe('booting');

    // Complete Android boot -> running
    h.bootedSerials.add('emulator-5554');
    expect(await h.manager.waitSettled(d1.id)).toBe('running');
    expect(h.core.devices.get(d1.id).status).toBe('running');

    // Live device info available when running
    const info = await h.manager.deviceInfo(d1.id);
    expect(info.androidVersion).toBe('14');

    // Graceful shutdown
    const stopped = await h.manager.stop(d1.id);
    expect(stopped.status).toBe('stopped');
    expect(stopped.adbSerial).toBeNull();
    expect(h.manager.sessions(d1.id)[0]?.exitStatus).toBe('stopped');
  });

  it('prevents duplicate launches for the same device or same AVD process', async () => {
    const h = createHarness();
    const d1 = h.core.devices.findByAvdName('VPHONE-001')!;
    await h.manager.start(d1.id);
    await expect(h.manager.start(d1.id)).rejects.toThrow(/already has an emulator/i);

    // Another device whose AVD already has an OS qemu process running
    const d2 = h.core.devices.findByAvdName('VPHONE-002')!;
    h.rawProcs.push({
      pid: 7777,
      ppid: 1,
      name: 'qemu-system-x86_64.exe',
      commandLine: 'qemu-system-x86_64.exe -avd VPHONE-002 -port 5560',
      workingSetBytes: 512 * 1048576,
      cpuTimeMs: 0,
      startMs: 1000,
    });
    await expect(h.manager.start(d2.id)).rejects.toThrow(/already running/i);
  });

  it('records clear error state when emulator exits during startup with WHPX failure', async () => {
    const h = createHarness();
    const d1 = h.core.devices.findByAvdName('VPHONE-001')!;
    await h.manager.start(d1.id);
    const child = h.spawnedChildren.get('emulator-5554')!;
    child.stderr.emit('data', 'ERROR: WHPX: No accelerator found. hypervisor driver is not installed\n');
    child.emit('exit', 1, null);
    expect(await h.manager.waitSettled(d1.id)).toBe('failed');
    const updated = h.core.devices.get(d1.id);
    expect(updated.status).toBe('error');
    expect(updated.lastError).toMatch(/Hardware acceleration/i);
  });

  it('handles boot timeout cleanly', async () => {
    const h = createHarness({ bootTimeoutSec: 30 });
    const d1 = h.core.devices.findByAvdName('VPHONE-001')!;
    await h.manager.start(d1.id);
    // Advance virtual clock beyond 30s boot timeout
    h.core.clock.now += 35_000;
    expect(await h.manager.waitSettled(d1.id)).toBe('failed');
    expect(h.core.devices.get(d1.id).status).toBe('error');
    expect(h.core.devices.get(d1.id).lastError).toMatch(/timed out/i);
  });

  it('enforces max concurrency during bulk startup (never bypasses Resource Guard)', async () => {
    const h = createHarness({ maxConcurrent: 2, cooldownSec: 0 });
    const [d1, d2, d3] = ['VPHONE-001', 'VPHONE-002', 'VPHONE-003'].map((n) => h.core.devices.findByAvdName(n)!);

    // Auto-complete boot for any spawned emulator
    h.core.bus.on('device.updated', (dev) => {
      if (dev.status === 'starting' && dev.adbSerial) {
        if (!h.adbEntries.some((e) => e.serial === dev.adbSerial)) {
          h.adbEntries.push({ serial: dev.adbSerial, state: 'device', rawState: 'device', isEmulator: true, avdName: dev.avdName });
          h.bootedSerials.add(dev.adbSerial);
        }
      }
    });

    const bulk = h.manager.bulk('start', [d1!.id, d2!.id, d3!.id]);
    expect(bulk.accepted).toBe(3);

    // Wait for queue to drain
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 25));
      const q = h.manager.queueSnapshot();
      if (q.length === 3 && q.every((item) => item.state !== 'queued' && item.state !== 'starting')) break;
    }

    const q = h.manager.queueSnapshot();
    expect(q.filter((i) => i.state === 'done')).toHaveLength(2);
    expect(q.filter((i) => i.state === 'skipped')).toHaveLength(1);
    expect(q.find((i) => i.state === 'skipped')?.message).toMatch(/Concurrent emulator limit/i);
    expect(h.manager.runningCount()).toBe(2);
  });

  it('does not silently delete the AVD when deleting a profile unless explicitly confirmed', async () => {
    const h = createHarness();
    const d1 = h.core.devices.findByAvdName('VPHONE-001')!;
    const d2 = h.core.devices.findByAvdName('VPHONE-002')!;

    await h.manager.deleteDevice(d1.id, false);
    expect(h.avds.has('VPHONE-001')).toBe(true);
    expect(h.removedAvds).not.toContain('VPHONE-001');

    await h.manager.deleteDevice(d2.id, true);
    expect(h.avds.has('VPHONE-002')).toBe(false);
    expect(h.removedAvds).toContain('VPHONE-002');
  });

  it('adopts an externally running emulator during sync()', async () => {
    const h = createHarness();
    const d1 = h.core.devices.findByAvdName('VPHONE-001')!;
    h.adbEntries.push({ serial: 'emulator-5554', state: 'device', rawState: 'device', isEmulator: true, avdName: 'VPHONE-001' });
    h.bootedSerials.add('emulator-5554');
    await h.manager.sync();
    expect(h.core.devices.get(d1.id).status).toBe('running');
    expect(h.core.devices.get(d1.id).adbSerial).toBe('emulator-5554');
  });
});
