import os from 'node:os';
import type { AppInfo, DashboardSummary, MetricsSnapshot } from '@shared/types';
import { openDatabase, type DbHandle } from './database/client';
import { ActivityService } from './services/activity/activityService';
import { AdbService } from './services/adb/adbService';
import { SdkService } from './services/adb/sdkService';
import { AppService } from './services/apps/appService';
import { applyPendingRestore, BackupService, readBootstrapConfig } from './services/backup/backupService';
import { ContentService } from './services/content/contentService';
import { DeviceService } from './services/device/deviceService';
import { GroupService } from './services/device/groupService';
import { seedInitialData } from './services/device/seed';
import { AvdService } from './services/emulator/avdService';
import { EmulatorManager } from './services/emulator/emulatorManager';
import { MonitoringService } from './services/monitoring/monitoringService';
import { ProcessMonitor } from './services/monitoring/processMonitor';
import { ResourceGuardService } from './services/resource/resourceGuardService';
import { SettingsService } from './services/settings/settingsService';
import { EventBus } from './utils/events';
import { createAppPaths, ensureAppDirs, type AppPaths } from './utils/paths';

export interface BackendOptions {
  /** Base directory where `bootstrap.json` lives (e.g. Electron userData or workspace root). */
  configDir: string;
  /** Default data directory when bootstrap.json does not specify a custom location. */
  defaultDataDir: string;
  migrationsDir: string;
  appVersion: string;
  isPackaged: boolean;
}

export interface BackendContainer {
  paths: AppPaths;
  handle: DbHandle;
  bus: EventBus;
  activity: ActivityService;
  settings: SettingsService;
  groups: GroupService;
  devices: DeviceService;
  sdk: SdkService;
  adb: AdbService;
  avd: AvdService;
  monitoring: MonitoringService;
  guard: ResourceGuardService;
  emulators: EmulatorManager;
  apps: AppService;
  content: ContentService;
  backup: BackupService;
  appInfo(): AppInfo;
  dashboardSummary(): DashboardSummary;
  monitoringSnapshot(): Promise<MetricsSnapshot>;
  start(): Promise<void>;
  shutdown(): Promise<void>;
}

/** Wires all backend services with clean dependency injection and explicit startup/shutdown order. */
export function createBackend(options: BackendOptions): BackendContainer {
  const bootstrap = readBootstrapConfig(options.configDir);
  const dataDir = bootstrap.dataDir ?? options.defaultDataDir;
  const paths = createAppPaths(dataDir);
  ensureAppDirs(paths);

  const restoreOutcome = applyPendingRestore(options.configDir, paths.dbPath);

  const handle = openDatabase(paths.dbPath, options.migrationsDir);
  const bus = new EventBus();
  const activity = new ActivityService(handle, bus);
  const settings = new SettingsService(handle, bus, activity);
  const groups = new GroupService(handle, bus, activity);
  const devices = new DeviceService(handle, bus, activity);

  if (restoreOutcome.restoredFrom) {
    activity.success('backup.restore', `Database restored from ${restoreOutcome.restoredFrom}.`);
  } else if (restoreOutcome.error) {
    activity.error('backup.restore', `Pending database restore failed: ${restoreOutcome.error}`);
  }

  const seed = seedInitialData(handle, devices);
  if (seed.seeded) {
    activity.info('app.seed', `Initialized ${seed.groups} device groups and ${seed.devices} virtual device profiles.`);
  }

  const sdk = new SdkService(settings, bus);
  const adb = new AdbService(sdk, undefined, { warn: (a, m) => activity.warning(a, m) });
  const avd = new AvdService(sdk);
  const processMonitor = new ProcessMonitor();
  const monitoring = new MonitoringService(handle, bus, settings, processMonitor, activity, { dataDir: paths.dataDir });
  const guard = new ResourceGuardService(settings, monitoring, sdk, avd);
  const emulators = new EmulatorManager(handle, bus, devices, activity, settings, sdk, adb, avd, guard, monitoring);

  guard.setRuntime(emulators);
  monitoring.setGuardStatusProvider(() => guard.status());
  monitoring.setActiveProvider(() => emulators.hasActive());
  monitoring.setDeviceResolver({
    findByAvdName: (avdName) => {
      const d = devices.findByAvdName(avdName);
      return d ? { id: d.id, name: d.name } : null;
    },
  });

  const apps = new AppService(handle, activity, devices, emulators, adb);
  const content = new ContentService(handle, paths, activity);
  const backup = new BackupService(handle, paths, options.configDir, activity);

  // When SDK paths change in Settings, re-run detection automatically.
  let prevSdkSig = sdkSignature(settings.get());
  bus.on('settings.changed', (next) => {
    const sig = sdkSignature(next);
    if (sig !== prevSdkSig) {
      prevSdkSig = sig;
      avd.invalidate();
      void sdk.detect().then(() => emulators.sync()).catch(() => undefined);
    }
  });

  const cpus = os.cpus();

  return {
    paths,
    handle,
    bus,
    activity,
    settings,
    groups,
    devices,
    sdk,
    adb,
    avd,
    monitoring,
    guard,
    emulators,
    apps,
    content,
    backup,

    appInfo(): AppInfo {
      return {
        name: 'Virtual Phone Farm',
        version: options.appVersion,
        isPackaged: options.isPackaged,
        platform: process.platform,
        electron: process.versions.electron ?? 'n/a',
        node: process.versions.node,
        dataDir: paths.dataDir,
        dbPath: paths.dbPath,
        storageDir: paths.storageDir,
        backupsDir: paths.backupsDir,
        totalMemoryMb: Math.round(os.totalmem() / 1048576),
        cpuModel: cpus[0]?.model?.trim() ?? 'Unknown CPU',
        cpuThreads: cpus.length,
        settings: settings.get(),
      };
    },

    dashboardSummary(): DashboardSummary {
      const g = guard.status();
      return {
        ...devices.summary(g.maxRunning, g.availableSlots),
        recentActivity: activity.recent(15),
      };
    },

    async monitoringSnapshot(): Promise<MetricsSnapshot> {
      let snap = monitoring.snapshot();
      if (!snap) {
        await monitoring.sampleNow();
        snap = monitoring.snapshot();
      }
      if (!snap) throw new Error('Unable to sample system metrics');
      return snap;
    },

    async start(): Promise<void> {
      await sdk.detect();
      await monitoring.sampleNow();
      monitoring.start();
      await emulators.init();
    },

    async shutdown(): Promise<void> {
      monitoring.stop();
      emulators.dispose();
      handle.close();
    },
  };
}

function sdkSignature(s: { sdkRoot: string; adbPath: string; emulatorPath: string }): string {
  return `${s.sdkRoot}|${s.adbPath}|${s.emulatorPath}`;
}
