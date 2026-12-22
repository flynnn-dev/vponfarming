import { z } from 'zod';
import {
  AVD_NAME_REGEX,
  CONTENT_STATUSES,
  DEVICE_STATUSES,
  LOG_LEVELS,
  PACKAGE_NAME_REGEX,
  RESOLUTION_REGEX,
} from './constants';

export const idSchema = z.number().int().positive();
export const idListSchema = z.array(idSchema).min(1).max(1000);

const deviceNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/, 'Use letters, digits, space, dot, dash or underscore');

const avdNameSchema = z
  .string()
  .trim()
  .regex(AVD_NAME_REGEX, 'AVD name: letters, digits, dot, dash, underscore (max 64)');

const systemImageSchema = z
  .string()
  .trim()
  .regex(/^system-images;android-[0-9A-Za-z._-]+;[A-Za-z0-9._-]+;[A-Za-z0-9_-]+$/, 'Invalid system image id');

const deviceFields = {
  name: deviceNameSchema,
  groupId: idSchema,
  avdName: avdNameSchema,
  androidVersion: z.string().trim().min(1).max(16),
  apiLevel: z.number().int().min(16).max(60).nullable(),
  systemImage: systemImageSchema,
  ramMb: z.number().int().min(512).max(32768),
  storageGb: z.number().int().min(2).max(512),
  resolution: z.string().trim().regex(RESOLUTION_REGEX, 'Use WIDTHxHEIGHT, e.g. 1080x2400'),
  density: z.number().int().min(120).max(640),
};

export const deviceCreateSchema = z.object({
  ...deviceFields,
  avdName: avdNameSchema.optional(),
});
export const deviceUpdateSchema = z
  .object({ id: idSchema, patch: z.object(deviceFields).partial().strict() })
  .strict();

export const deviceListQuerySchema = z
  .object({
    search: z.string().trim().max(64).optional(),
    groupId: idSchema.nullable().optional(),
    status: z.enum(DEVICE_STATUSES).optional(),
    sortBy: z.enum(['name', 'createdAt', 'lastActivity']).default('name'),
    sortDir: z.enum(['asc', 'desc']).default('asc'),
    limit: z.number().int().min(1).max(5000).optional(),
    offset: z.number().int().min(0).optional(),
  })
  .default({ sortBy: 'name', sortDir: 'asc' });

export const deviceDeleteSchema = z.object({
  id: idSchema,
  /** Only true when the user explicitly confirms removal of the real AVD. */
  deleteAvd: z.boolean().default(false),
});

export const deviceBulkSchema = z.object({
  action: z.enum(['start', 'stop', 'restart', 'refresh']),
  ids: idListSchema,
});
export const deviceMoveSchema = z.object({ ids: idListSchema, groupId: idSchema });
export const idOnlySchema = z.object({ id: idSchema });
export const optionalIdSchema = z.object({ id: idSchema.optional() }).default({});
export const deviceActivitySchema = z.object({ id: idSchema, limit: z.number().int().min(1).max(500).default(100) });

export const groupCreateSchema = z.object({
  name: z.string().trim().min(1).max(48),
  description: z.string().trim().max(240).default(''),
});
export const groupUpdateSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(48).optional(),
  description: z.string().trim().max(240).optional(),
});
export const groupDeleteSchema = z.object({ id: idSchema, moveToGroupId: idSchema.optional() });

export const logQuerySchema = z
  .object({
    level: z.enum(LOG_LEVELS).optional(),
    deviceId: idSchema.optional(),
    search: z.string().trim().max(100).optional(),
    limit: z.number().int().min(1).max(1000).default(200),
    offset: z.number().int().min(0).default(0),
  })
  .default({ limit: 200, offset: 0 });

export const metricsHistorySchema = z.object({ minutes: z.number().int().min(1).max(1440).default(15) }).default({ minutes: 15 });

export const appListSchema = z.object({ deviceId: idSchema, includeSystem: z.boolean().default(false) });
export const appInstallSchema = z.object({
  deviceId: idSchema,
  apkPath: z.string().min(3).max(1024),
  replace: z.boolean().default(false),
});
const packageSchema = z.string().trim().max(255).regex(PACKAGE_NAME_REGEX, 'Invalid Android package name');
export const appUninstallSchema = z.object({ deviceId: idSchema, packageName: packageSchema });
export const appCheckSchema = z.object({ deviceId: idSchema, packageName: packageSchema });

export const projectCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(1000).default(''),
  status: z.enum(CONTENT_STATUSES).default('draft'),
});
export const projectUpdateSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(1000).optional(),
  status: z.enum(CONTENT_STATUSES).optional(),
});
export const folderCreateSchema = z.object({ projectId: idSchema, name: z.string().trim().min(1).max(60) });
export const folderRenameSchema = z.object({ id: idSchema, name: z.string().trim().min(1).max(60) });
export const mediaListSchema = z.object({ projectId: idSchema, folderId: idSchema.nullable().optional() });
export const mediaImportSchema = z.object({
  projectId: idSchema,
  folderId: idSchema.nullable().default(null),
  paths: z.array(z.string().min(3).max(1024)).min(1).max(200),
});
export const mediaUpdateSchema = z.object({
  id: idSchema,
  caption: z.string().max(2000).optional(),
  notes: z.string().max(5000).optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
  status: z.enum(CONTENT_STATUSES).optional(),
  folderId: idSchema.nullable().optional(),
});
export const mediaDeleteSchema = z.object({ id: idSchema });

export const pickFileSchema = z.object({
  kind: z.enum(['apk', 'media', 'backup', 'sdkDir', 'executable', 'dir']),
  multi: z.boolean().default(false),
});
export const backupRestoreSchema = z.object({ name: z.string().regex(/^[A-Za-z0-9._-]+\.db$/) });
export const backupRelocateSchema = z.object({ dir: z.string().min(3).max(1024) });

export const settingsUpdateSchemaInput = z.record(z.string(), z.unknown());

export const createAvdSchema = z.object({ id: idSchema });
export const deleteAvdSchema = z.object({ id: idSchema });
export const emptySchema = z.undefined().or(z.null()).or(z.object({}).strict());
