import type { ContentStatus, DeviceStatus, LogLevel, MediaType } from './constants';
import type { AppSettings } from './settings';

// ---------- Devices & groups ----------
export interface GroupDTO {
  id: number;
  name: string;
  description: string;
  createdAt: number;
  deviceCount: number;
  runningCount: number;
  stoppedCount: number;
}

export interface DeviceDTO {
  id: number;
  name: string;
  groupId: number;
  groupName: string | null;
  avdName: string;
  androidVersion: string;
  apiLevel: number | null;
  systemImage: string;
  ramMb: number;
  storageGb: number;
  resolution: string;
  density: number;
  status: DeviceStatus;
  adbSerial: string | null;
  processId: number | null;
  workerId: string | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
  lastStartedAt: number | null;
}

export interface EmulatorSessionDTO {
  id: number;
  deviceId: number;
  startedAt: number;
  stoppedAt: number | null;
  exitStatus: string | null;
  errorMessage: string | null;
}

export interface DeviceInfoDTO {
  serial: string;
  androidVersion: string | null;
  sdkLevel: string | null;
  model: string | null;
  manufacturer: string | null;
  screenSize: string | null;
  screenDensity: string | null;
  bootCompleted: boolean;
  properties: Record<string, string>;
}

// ---------- Activity ----------
export interface ActivityLogDTO {
  id: number;
  deviceId: number | null;
  deviceName: string | null;
  action: string;
  status: LogLevel;
  message: string;
  createdAt: number;
}

// ---------- Android SDK ----------
export interface SdkStatus {
  detected: boolean;
  sdkRoot: string | null;
  adbPath: string | null;
  emulatorPath: string | null;
  avdManagerPath: string | null;
  javaAvailable: boolean;
  adbVersion: string | null;
  emulatorVersion: string | null;
  avdHome: string | null;
  source: 'settings' | 'environment' | 'default-location' | 'none';
  problems: string[];
}

export interface AvdInfo {
  name: string;
  path: string | null;
  target: string | null;
  apiLevel: number | null;
  ramMb: number | null;
  resolution: string | null;
  density: number | null;
  diskSizeMb: number | null;
}

export interface SystemImageInfo {
  id: string; // e.g. system-images;android-34;google_apis;x86_64
  apiLevel: number;
  tag: string;
  abi: string;
}

export interface AdbDeviceEntry {
  serial: string;
  state: 'device' | 'offline' | 'unauthorized' | 'unknown';
  rawState: string;
  isEmulator: boolean;
  avdName: string | null;
}

// ---------- Monitoring & guard ----------
export interface MetricsSample {
  ts: number;
  cpuPercent: number;
  ramTotalMb: number;
  ramUsedMb: number;
  ramAvailableMb: number;
  ramPercent: number;
  diskTotalGb: number;
  diskUsedGb: number;
  diskAvailableGb: number;
  diskPercent: number;
  appStorageMb: number;
  emulatorCount: number;
  emulatorRamMb: number;
  emulatorCpuPercent: number;
}

export interface EmulatorProcessInfo {
  pid: number;
  name: string;
  avdName: string | null;
  deviceId: number | null;
  deviceName: string | null;
  memoryMb: number;
  cpuPercent: number;
  uptimeSec: number | null;
  status: 'running';
}

export type ResourceLevel = 'ok' | 'warning' | 'critical';

export interface GuardStatus {
  level: ResourceLevel;
  cpuLevel: ResourceLevel;
  ramLevel: ResourceLevel;
  runningCount: number;
  maxRunning: number;
  bootingCount: number;
  maxBooting: number;
  availableSlots: number;
  cooldownRemainingSec: number;
  messages: string[];
}

export interface MetricsSnapshot {
  sample: MetricsSample;
  processes: EmulatorProcessInfo[];
  guard: GuardStatus;
  processMonitorOk: boolean;
}

export interface GuardReason {
  code:
    | 'sdk_missing'
    | 'avd_missing'
    | 'already_active'
    | 'duplicate_process'
    | 'max_running'
    | 'boot_in_progress'
    | 'cooldown'
    | 'ram_critical'
    | 'ram_projected'
    | 'cpu_critical'
    | 'no_port'
    | 'device_missing';
  message: string;
  /** Transient reasons may clear by themselves (boot slot, cooldown); queued launches wait for them. */
  transient: boolean;
}

export interface GuardDecision {
  allowed: boolean;
  reasons: GuardReason[];
  warnings: string[];
}

// ---------- Dashboard ----------
export interface DashboardSummary {
  total: number;
  running: number;
  stopped: number;
  registered: number;
  starting: number;
  booting: number;
  stopping: number;
  error: number;
  unknown: number;
  availableSlots: number;
  maxRunning: number;
  recentActivity: ActivityLogDTO[];
}

export interface LaunchQueueItem {
  deviceId: number;
  deviceName: string;
  state: 'queued' | 'starting' | 'done' | 'skipped' | 'failed';
  message: string | null;
}

export interface BulkResult {
  requested: number;
  accepted: number;
  skipped: { deviceId: number; deviceName: string; reason: string }[];
}

// ---------- Applications ----------
export interface InstalledAppDTO {
  packageName: string;
  versionName: string | null;
  versionCode: string | null;
  isSystem: boolean;
}

export interface AppActionResult {
  ok: boolean;
  message: string;
  output: string;
}

// ---------- Content ----------
export interface ProjectDTO {
  id: number;
  name: string;
  description: string;
  status: ContentStatus;
  createdAt: number;
  updatedAt: number;
  mediaCount: number;
  folderCount: number;
}

export interface FolderDTO {
  id: number;
  projectId: number;
  name: string;
  createdAt: number;
  mediaCount: number;
}

export interface MediaDTO {
  id: number;
  projectId: number;
  folderId: number | null;
  filename: string;
  filePath: string;
  mediaType: MediaType;
  fileSize: number;
  caption: string;
  notes: string;
  tags: string[];
  status: ContentStatus;
  createdAt: number;
  previewUrl: string;
}

// ---------- Backup / system ----------
export interface BackupFileDTO {
  name: string;
  path: string;
  size: number;
  createdAt: number;
}

export interface AppInfo {
  name: string;
  version: string;
  isPackaged: boolean;
  platform: string;
  electron: string;
  node: string;
  dataDir: string;
  dbPath: string;
  storageDir: string;
  backupsDir: string;
  totalMemoryMb: number;
  cpuModel: string;
  cpuThreads: number;
  settings: AppSettings;
}

export interface Paginated<T> {
  items: T[];
  total: number;
}
