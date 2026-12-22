import type { DeviceDTO, GuardDecision, GuardStatus } from '@shared/types';
import type { SdkService } from '../adb/sdkService';
import type { AvdService } from '../emulator/avdService';
import type { MonitoringService } from '../monitoring/monitoringService';
import type { SettingsService } from '../settings/settingsService';
import { extractAvdName } from '../monitoring/processMonitor';
import { buildGuardStatus, evaluateLaunch } from './resourceGuard';

/** What the guard needs to know about live emulator state (implemented by the emulator manager). */
export interface RuntimeView {
  /** Devices tracked as starting/booting/running/stopping. */
  trackedActiveCount(): number;
  runningCount(): number;
  bootingCount(): number;
  lastBootEndAt(): number | null;
  isDeviceActive(deviceId: number): boolean;
  hasFreePort(): boolean;
}

export class ResourceGuardService {
  private runtime: RuntimeView | null = null;

  constructor(
    private readonly settings: SettingsService,
    private readonly monitoring: Pick<MonitoringService, 'latest' | 'smoothedCpu' | 'refreshProcesses' | 'rawProcesses' | 'emulatorProcesses' | 'sampleNow'>,
    private readonly sdk: Pick<SdkService, 'status'>,
    private readonly avd: Pick<AvdService, 'exists'>,
    private readonly clock: () => number = Date.now,
  ) {}

  setRuntime(view: RuntimeView): void {
    this.runtime = view;
  }

  private view(): RuntimeView {
    if (!this.runtime) throw new Error('ResourceGuardService runtime view not attached');
    return this.runtime;
  }

  private activeSlots(): number {
    const procInstances = this.monitoring.emulatorProcesses().length;
    return Math.max(this.view().trackedActiveCount(), procInstances);
  }

  /** Full pre-launch evaluation with fresh process and resource data. */
  async checkLaunch(device: DeviceDTO): Promise<GuardDecision> {
    await this.monitoring.refreshProcesses();
    let sample = this.monitoring.latest();
    if (!sample) sample = await this.monitoring.sampleNow();
    const s = this.settings.get();
    const view = this.view();
    const duplicates = this.monitoring
      .rawProcesses()
      .filter((p) => /^qemu-system/i.test(p.name) && extractAvdName(p.commandLine) === device.avdName)
      .map((p) => p.pid);
    const sdkStatus = this.sdk.status();
    return evaluateLaunch({
      thresholds: s,
      sdkDetected: sdkStatus.detected,
      avdExists: sdkStatus.detected ? this.avd.exists(device.avdName) : false,
      deviceActive: view.isDeviceActive(device.id),
      duplicateProcessPids: duplicates,
      activeSlots: this.activeSlots(),
      bootingCount: view.bootingCount(),
      cpuPercent: this.monitoring.smoothedCpu(),
      ramPercent: sample.ramPercent,
      ramTotalMb: sample.ramTotalMb,
      ramUsedMb: sample.ramUsedMb,
      deviceRamMb: device.ramMb,
      lastBootEndAt: view.lastBootEndAt(),
      now: this.clock(),
      portAvailable: view.hasFreePort(),
    });
  }

  status(): GuardStatus {
    const s = this.settings.get();
    const sample = this.monitoring.latest();
    const view = this.runtime;
    return buildGuardStatus({
      thresholds: s,
      cpuPercent: this.monitoring.smoothedCpu(),
      ramPercent: sample?.ramPercent ?? 0,
      activeSlots: view ? this.activeSlots() : 0,
      runningCount: view ? view.runningCount() : 0,
      bootingCount: view ? view.bootingCount() : 0,
      lastBootEndAt: view ? view.lastBootEndAt() : null,
      now: this.clock(),
    });
  }
}
