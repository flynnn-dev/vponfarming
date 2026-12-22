import type { z } from 'zod';
import type { AppSettings } from './settings';
import type {
  ActivityLogDTO,
  AdbDeviceEntry,
  AppActionResult,
  AppInfo,
  AvdInfo,
  BackupFileDTO,
  BulkResult,
  DashboardSummary,
  DeviceDTO,
  DeviceInfoDTO,
  EmulatorSessionDTO,
  FolderDTO,
  GroupDTO,
  GuardDecision,
  InstalledAppDTO,
  LaunchQueueItem,
  MediaDTO,
  MetricsSample,
  MetricsSnapshot,
  Paginated,
  ProjectDTO,
  SdkStatus,
  SystemImageInfo,
} from './types';
import type * as S from './schemas';

type In<T extends z.ZodType> = z.input<T>;

export interface IpcContract {
  'app.info': { req: void; res: AppInfo };
  'app.revealDataDir': { req: void; res: void };
  'dialog.pick': { req: In<typeof S.pickFileSchema>; res: string[] };

  'settings.get': { req: void; res: AppSettings };
  'settings.update': { req: Record<string, unknown>; res: AppSettings };

  'sdk.status': { req: void; res: SdkStatus };
  'sdk.refresh': { req: void; res: SdkStatus };
  'sdk.avds': { req: void; res: AvdInfo[] };
  'sdk.systemImages': { req: void; res: SystemImageInfo[] };
  'sdk.adbDevices': { req: void; res: AdbDeviceEntry[] };

  'groups.list': { req: void; res: GroupDTO[] };
  'groups.create': { req: In<typeof S.groupCreateSchema>; res: GroupDTO };
  'groups.update': { req: In<typeof S.groupUpdateSchema>; res: GroupDTO };
  'groups.delete': { req: In<typeof S.groupDeleteSchema>; res: void };

  'devices.list': { req: In<typeof S.deviceListQuerySchema> | undefined; res: Paginated<DeviceDTO> };
  'devices.get': { req: In<typeof S.idOnlySchema>; res: DeviceDTO };
  'devices.create': { req: In<typeof S.deviceCreateSchema>; res: DeviceDTO };
  'devices.update': { req: In<typeof S.deviceUpdateSchema>; res: DeviceDTO };
  'devices.delete': { req: In<typeof S.deviceDeleteSchema>; res: void };
  'devices.move': { req: In<typeof S.deviceMoveSchema>; res: number };
  'devices.start': { req: In<typeof S.idOnlySchema>; res: DeviceDTO };
  'devices.stop': { req: In<typeof S.idOnlySchema>; res: DeviceDTO };
  'devices.restart': { req: In<typeof S.idOnlySchema>; res: DeviceDTO };
  'devices.refresh': { req: In<typeof S.optionalIdSchema> | undefined; res: DeviceDTO[] };
  'devices.bulk': { req: In<typeof S.deviceBulkSchema>; res: BulkResult };
  'devices.activity': { req: In<typeof S.deviceActivitySchema>; res: ActivityLogDTO[] };
  'devices.sessions': { req: In<typeof S.idOnlySchema>; res: EmulatorSessionDTO[] };
  'devices.info': { req: In<typeof S.idOnlySchema>; res: DeviceInfoDTO };
  'devices.createAvd': { req: In<typeof S.createAvdSchema>; res: DeviceDTO };
  'devices.deleteAvd': { req: In<typeof S.deleteAvdSchema>; res: DeviceDTO };
  'devices.guardCheck': { req: In<typeof S.idOnlySchema>; res: GuardDecision };
  'devices.queue': { req: void; res: LaunchQueueItem[] };

  'dashboard.summary': { req: void; res: DashboardSummary };
  'monitoring.snapshot': { req: void; res: MetricsSnapshot };
  'monitoring.history': { req: In<typeof S.metricsHistorySchema> | undefined; res: MetricsSample[] };

  'apps.list': { req: In<typeof S.appListSchema>; res: InstalledAppDTO[] };
  'apps.install': { req: In<typeof S.appInstallSchema>; res: AppActionResult };
  'apps.uninstall': { req: In<typeof S.appUninstallSchema>; res: AppActionResult };
  'apps.check': { req: In<typeof S.appCheckSchema>; res: AppActionResult & { installed: boolean } };

  'logs.list': { req: In<typeof S.logQuerySchema> | undefined; res: Paginated<ActivityLogDTO> };

  'projects.list': { req: void; res: ProjectDTO[] };
  'projects.create': { req: In<typeof S.projectCreateSchema>; res: ProjectDTO };
  'projects.update': { req: In<typeof S.projectUpdateSchema>; res: ProjectDTO };
  'projects.delete': { req: In<typeof S.idOnlySchema>; res: void };
  'folders.list': { req: In<typeof S.idOnlySchema>; res: FolderDTO[] };
  'folders.create': { req: In<typeof S.folderCreateSchema>; res: FolderDTO };
  'folders.rename': { req: In<typeof S.folderRenameSchema>; res: FolderDTO };
  'folders.delete': { req: In<typeof S.idOnlySchema>; res: void };
  'media.list': { req: In<typeof S.mediaListSchema>; res: MediaDTO[] };
  'media.import': { req: In<typeof S.mediaImportSchema>; res: { imported: MediaDTO[]; rejected: { path: string; reason: string }[] } };
  'media.update': { req: In<typeof S.mediaUpdateSchema>; res: MediaDTO };
  'media.delete': { req: In<typeof S.mediaDeleteSchema>; res: void };

  'backup.list': { req: void; res: BackupFileDTO[] };
  'backup.create': { req: void; res: BackupFileDTO };
  'backup.restore': { req: In<typeof S.backupRestoreSchema>; res: { restartRequired: true } };
  'backup.relocate': { req: In<typeof S.backupRelocateSchema>; res: { restartRequired: true; newPath: string } };
}

export type IpcChannel = keyof IpcContract;
export type IpcRequest<C extends IpcChannel> = IpcContract[C]['req'];
export type IpcResponse<C extends IpcChannel> = IpcContract[C]['res'];

const channelMap: { [K in IpcChannel]: true } = {
  'app.info': true,
  'app.revealDataDir': true,
  'dialog.pick': true,
  'settings.get': true,
  'settings.update': true,
  'sdk.status': true,
  'sdk.refresh': true,
  'sdk.avds': true,
  'sdk.systemImages': true,
  'sdk.adbDevices': true,
  'groups.list': true,
  'groups.create': true,
  'groups.update': true,
  'groups.delete': true,
  'devices.list': true,
  'devices.get': true,
  'devices.create': true,
  'devices.update': true,
  'devices.delete': true,
  'devices.move': true,
  'devices.start': true,
  'devices.stop': true,
  'devices.restart': true,
  'devices.refresh': true,
  'devices.bulk': true,
  'devices.activity': true,
  'devices.sessions': true,
  'devices.info': true,
  'devices.createAvd': true,
  'devices.deleteAvd': true,
  'devices.guardCheck': true,
  'devices.queue': true,
  'dashboard.summary': true,
  'monitoring.snapshot': true,
  'monitoring.history': true,
  'apps.list': true,
  'apps.install': true,
  'apps.uninstall': true,
  'apps.check': true,
  'logs.list': true,
  'projects.list': true,
  'projects.create': true,
  'projects.update': true,
  'projects.delete': true,
  'folders.list': true,
  'folders.create': true,
  'folders.rename': true,
  'folders.delete': true,
  'media.list': true,
  'media.import': true,
  'media.update': true,
  'media.delete': true,
  'backup.list': true,
  'backup.create': true,
  'backup.restore': true,
  'backup.relocate': true,
};
export const IPC_CHANNELS = Object.keys(channelMap) as IpcChannel[];

// ---------- Push events (main -> renderer) ----------
export interface IpcEvents {
  'device.updated': DeviceDTO;
  'devices.changed': null;
  'metrics.update': MetricsSnapshot;
  'activity.new': ActivityLogDTO;
  'queue.update': LaunchQueueItem[];
  'sdk.changed': SdkStatus;
  'settings.changed': AppSettings;
}
export type IpcEventName = keyof IpcEvents;
const eventMap: { [K in IpcEventName]: true } = {
  'device.updated': true,
  'devices.changed': true,
  'metrics.update': true,
  'activity.new': true,
  'queue.update': true,
  'sdk.changed': true,
  'settings.changed': true,
};
export const IPC_EVENTS = Object.keys(eventMap) as IpcEventName[];

export const EVENT_CHANNEL_PREFIX = 'vpf:event:';
export const INVOKE_CHANNEL_PREFIX = 'vpf:';

// ---------- Result envelope ----------
export type IpcErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RESOURCE_GUARD'
  | 'SDK_UNAVAILABLE'
  | 'ADB_ERROR'
  | 'EMULATOR_ERROR'
  | 'IO_ERROR'
  | 'FORBIDDEN'
  | 'INTERNAL';

export interface IpcErrorShape {
  code: IpcErrorCode;
  message: string;
  details?: unknown;
}
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcErrorShape };

/** What the preload script exposes on `window.vpf`. */
export interface VpfBridge {
  invoke<C extends IpcChannel>(channel: C, payload?: IpcRequest<C>): Promise<IpcResult<IpcResponse<C>>>;
  on<E extends IpcEventName>(event: E, listener: (payload: IpcEvents[E]) => void): () => void;
  platform: string;
}
