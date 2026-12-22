import type { z } from 'zod';
import type { IpcChannel, IpcContract, IpcResult } from '@shared/ipc';
import * as S from '@shared/schemas';
import type { BackendContainer } from '@backend/container';
import { AppError, errorMessage } from '@backend/utils/errors';

export interface HostAdapter {
  pickFile(kind: z.infer<typeof S.pickFileSchema>['kind'], multi: boolean): Promise<string[]>;
  revealDataDir(): Promise<void>;
  scheduleRestart?(): void;
}

type Handler<C extends IpcChannel> = {
  schema: z.ZodType;
  run: (input: never) => Promise<IpcContract[C]['res']> | IpcContract[C]['res'];
};

function def<C extends IpcChannel, Schema extends z.ZodType>(
  schema: Schema,
  run: (input: z.output<Schema>) => Promise<IpcContract[C]['res']> | IpcContract[C]['res'],
): Handler<C> {
  return { schema, run: run as Handler<C>['run'] };
}

export interface IpcRouter {
  dispatch<C extends IpcChannel>(channel: C, rawPayload?: unknown): Promise<IpcResult<IpcContract[C]['res']>>;
  has(channel: string): channel is IpcChannel;
}

/**
 * Validates every IPC call against its Zod schema, dispatches to the corresponding backend service,
 * and returns a structured `IpcResult` without leaking stack traces or raw internals.
 */
export function createIpcRouter(backend: BackendContainer, host: HostAdapter): IpcRouter {
  const handlers: { [C in IpcChannel]: Handler<C> } = {
    'app.info': def(S.emptySchema, () => backend.appInfo()),
    'app.revealDataDir': def(S.emptySchema, () => host.revealDataDir()),
    'dialog.pick': def(S.pickFileSchema, (p) => host.pickFile(p.kind, p.multi)),

    'settings.get': def(S.emptySchema, () => backend.settings.get()),
    'settings.update': def(S.settingsUpdateSchemaInput, (p) => backend.settings.update(p)),

    'sdk.status': def(S.emptySchema, () => backend.sdk.status()),
    'sdk.refresh': def(S.emptySchema, async () => {
      backend.avd.invalidate();
      const st = await backend.sdk.detect();
      await backend.emulators.sync().catch(() => undefined);
      return st;
    }),
    'sdk.avds': def(S.emptySchema, () => backend.avd.list(true)),
    'sdk.systemImages': def(S.emptySchema, () => backend.avd.listSystemImages()),
    'sdk.adbDevices': def(S.emptySchema, async () => {
      if (!backend.adb.isAvailable()) return [];
      return backend.adb.listEmulators();
    }),

    'groups.list': def(S.emptySchema, () => backend.groups.list()),
    'groups.create': def(S.groupCreateSchema, (p) => backend.groups.create(p.name, p.description)),
    'groups.update': def(S.groupUpdateSchema, (p) => backend.groups.update(p.id, { name: p.name, description: p.description })),
    'groups.delete': def(S.groupDeleteSchema, (p) => backend.groups.delete(p.id, p.moveToGroupId)),

    'devices.list': def(S.deviceListQuerySchema, (p) => backend.devices.list(p)),
    'devices.get': def(S.idOnlySchema, (p) => backend.devices.get(p.id)),
    'devices.create': def(S.deviceCreateSchema, (p) => backend.devices.create(p)),
    'devices.update': def(S.deviceUpdateSchema, (p) => backend.devices.update(p.id, p.patch)),
    'devices.delete': def(S.deviceDeleteSchema, (p) => backend.emulators.deleteDevice(p.id, p.deleteAvd)),
    'devices.move': def(S.deviceMoveSchema, (p) => backend.devices.moveToGroup(p.ids, p.groupId)),
    'devices.start': def(S.idOnlySchema, (p) => backend.emulators.start(p.id)),
    'devices.stop': def(S.idOnlySchema, (p) => backend.emulators.stop(p.id)),
    'devices.restart': def(S.idOnlySchema, (p) => backend.emulators.restart(p.id)),
    'devices.refresh': def(S.optionalIdSchema, (p) => backend.emulators.refresh(p.id)),
    'devices.bulk': def(S.deviceBulkSchema, (p) => backend.emulators.bulk(p.action, p.ids)),
    'devices.activity': def(S.deviceActivitySchema, (p) => backend.activity.forDevice(p.id, p.limit)),
    'devices.sessions': def(S.idOnlySchema, (p) => backend.emulators.sessions(p.id)),
    'devices.info': def(S.idOnlySchema, (p) => backend.emulators.deviceInfo(p.id)),
    'devices.createAvd': def(S.createAvdSchema, (p) => backend.emulators.createAvd(p.id)),
    'devices.deleteAvd': def(S.deleteAvdSchema, (p) => backend.emulators.deleteAvd(p.id)),
    'devices.guardCheck': def(S.idOnlySchema, (p) => backend.emulators.guardCheck(p.id)),
    'devices.queue': def(S.emptySchema, () => backend.emulators.queueSnapshot()),

    'dashboard.summary': def(S.emptySchema, () => backend.dashboardSummary()),
    'monitoring.snapshot': def(S.emptySchema, () => backend.monitoringSnapshot()),
    'monitoring.history': def(S.metricsHistorySchema, (p) => backend.monitoring.historyWindow(p.minutes)),

    'apps.list': def(S.appListSchema, (p) => backend.apps.list(p.deviceId, p.includeSystem)),
    'apps.install': def(S.appInstallSchema, (p) => backend.apps.install(p.deviceId, p.apkPath, p.replace)),
    'apps.uninstall': def(S.appUninstallSchema, (p) => backend.apps.uninstall(p.deviceId, p.packageName)),
    'apps.check': def(S.appCheckSchema, (p) => backend.apps.check(p.deviceId, p.packageName)),

    'logs.list': def(S.logQuerySchema, (p) => backend.activity.list(p)),

    'projects.list': def(S.emptySchema, () => backend.content.listProjects()),
    'projects.create': def(S.projectCreateSchema, (p) => backend.content.createProject(p)),
    'projects.update': def(S.projectUpdateSchema, (p) =>
      backend.content.updateProject(p.id, { name: p.name, description: p.description, status: p.status }),
    ),
    'projects.delete': def(S.idOnlySchema, (p) => backend.content.deleteProject(p.id)),
    'folders.list': def(S.idOnlySchema, (p) => backend.content.listFolders(p.id)),
    'folders.create': def(S.folderCreateSchema, (p) => backend.content.createFolder(p.projectId, p.name)),
    'folders.rename': def(S.folderRenameSchema, (p) => backend.content.renameFolder(p.id, p.name)),
    'folders.delete': def(S.idOnlySchema, (p) => backend.content.deleteFolder(p.id)),
    'media.list': def(S.mediaListSchema, (p) => backend.content.listMedia(p.projectId, p.folderId)),
    'media.import': def(S.mediaImportSchema, (p) => backend.content.importFiles(p.projectId, p.folderId, p.paths)),
    'media.update': def(S.mediaUpdateSchema, (p) =>
      backend.content.updateMedia(p.id, {
        caption: p.caption,
        notes: p.notes,
        tags: p.tags,
        status: p.status,
        folderId: p.folderId,
      }),
    ),
    'media.delete': def(S.mediaDeleteSchema, (p) => backend.content.deleteMedia(p.id)),

    'backup.list': def(S.emptySchema, () => backend.backup.list()),
    'backup.create': def(S.emptySchema, () => backend.backup.create()),
    'backup.restore': def(S.backupRestoreSchema, async (p) => {
      const res = await backend.backup.scheduleRestore(p.name);
      host.scheduleRestart?.();
      return res;
    }),
    'backup.relocate': def(S.backupRelocateSchema, async (p) => {
      const res = await backend.backup.relocateDataDir(p.dir);
      host.scheduleRestart?.();
      return res;
    }),
  };

  return {
    has(channel: string): channel is IpcChannel {
      return Object.prototype.hasOwnProperty.call(handlers, channel);
    },

    async dispatch<C extends IpcChannel>(channel: C, rawPayload?: unknown): Promise<IpcResult<IpcContract[C]['res']>> {
      const entry = handlers[channel];
      if (!entry) {
        return { ok: false, error: { code: 'FORBIDDEN', message: `Unknown IPC channel: ${String(channel)}` } };
      }
      const parsed = entry.schema.safeParse(rawPayload);
      if (!parsed.success) {
        const msg = parsed.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ');
        return { ok: false, error: { code: 'VALIDATION', message: msg, details: parsed.error.issues } };
      }
      try {
        const data = await entry.run(parsed.data as never);
        return { ok: true, data };
      } catch (err) {
        if (err instanceof AppError) return { ok: false, error: err.toShape() };
        return { ok: false, error: { code: 'INTERNAL', message: errorMessage(err) } };
      }
    },
  };
}
