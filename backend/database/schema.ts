import { sql } from 'drizzle-orm';
import { check, index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const deviceGroups = sqliteTable(
  'device_groups',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('device_groups_name_uq').on(t.name)],
);

export const devices = sqliteTable(
  'devices',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    groupId: integer('group_id')
      .notNull()
      .references(() => deviceGroups.id, { onDelete: 'restrict' }),
    avdName: text('avd_name').notNull(),
    androidVersion: text('android_version').notNull(),
    apiLevel: integer('api_level'),
    systemImage: text('system_image').notNull(),
    ramMb: integer('ram_mb').notNull(),
    storageGb: integer('storage_gb').notNull(),
    resolution: text('resolution').notNull(),
    density: integer('density').notNull(),
    status: text('status').notNull().default('registered'),
    adbSerial: text('adb_serial'),
    processId: integer('process_id'),
    /** Reserved for the future distributed-worker architecture (device-to-worker assignment). */
    workerId: text('worker_id'),
    lastError: text('last_error'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    lastStartedAt: integer('last_started_at'),
  },
  (t) => [
    uniqueIndex('devices_name_uq').on(t.name),
    uniqueIndex('devices_avd_name_uq').on(t.avdName),
    index('devices_group_idx').on(t.groupId),
    index('devices_status_idx').on(t.status),
    index('devices_worker_idx').on(t.workerId),
    check('devices_ram_chk', sql`${t.ramMb} > 0`),
    check('devices_storage_chk', sql`${t.storageGb} > 0`),
    check(
      'devices_status_chk',
      sql`${t.status} in ('registered','stopped','starting','booting','running','stopping','error','unknown')`,
    ),
  ],
);

export const emulatorSessions = sqliteTable(
  'emulator_sessions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    deviceId: integer('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    startedAt: integer('started_at').notNull(),
    stoppedAt: integer('stopped_at'),
    exitStatus: text('exit_status'),
    errorMessage: text('error_message'),
  },
  (t) => [index('sessions_device_idx').on(t.deviceId, t.startedAt)],
);

export const systemMetrics = sqliteTable(
  'system_metrics',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    cpuUsage: real('cpu_usage').notNull(),
    ramUsed: real('ram_used').notNull(),
    ramAvailable: real('ram_available').notNull(),
    ramPercent: real('ram_percent').notNull(),
    storageUsed: real('storage_used').notNull(),
    storageAvailable: real('storage_available').notNull(),
    emulatorCount: integer('emulator_count').notNull().default(0),
    emulatorRamMb: real('emulator_ram_mb').notNull().default(0),
    recordedAt: integer('recorded_at').notNull(),
  },
  (t) => [index('metrics_recorded_idx').on(t.recordedAt)],
);

export const activityLogs = sqliteTable(
  'activity_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    deviceId: integer('device_id').references(() => devices.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    status: text('status').notNull(),
    message: text('message').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('activity_created_idx').on(t.createdAt),
    index('activity_device_idx').on(t.deviceId, t.createdAt),
    index('activity_status_idx').on(t.status),
    check('activity_status_chk', sql`${t.status} in ('info','success','warning','error')`),
  ],
);

export const applications = sqliteTable(
  'applications',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    packageName: text('package_name').notNull(),
    appName: text('app_name'),
    version: text('version'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('applications_package_uq').on(t.packageName)],
);

export const contentProjects = sqliteTable(
  'content_projects',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    status: text('status').notNull().default('draft'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('projects_name_uq').on(t.name),
    check('projects_status_chk', sql`${t.status} in ('draft','in_preparation','ready','published','archived')`),
  ],
);

export const contentFolders = sqliteTable(
  'content_folders',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: integer('project_id')
      .notNull()
      .references(() => contentProjects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('folders_project_name_uq').on(t.projectId, t.name)],
);

export const mediaFiles = sqliteTable(
  'media_files',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: integer('project_id')
      .notNull()
      .references(() => contentProjects.id, { onDelete: 'cascade' }),
    folderId: integer('folder_id').references(() => contentFolders.id, { onDelete: 'set null' }),
    filename: text('filename').notNull(),
    filePath: text('file_path').notNull(),
    mediaType: text('media_type').notNull(),
    fileSize: integer('file_size').notNull(),
    caption: text('caption').notNull().default(''),
    notes: text('notes').notNull().default(''),
    tags: text('tags').notNull().default('[]'),
    status: text('status').notNull().default('draft'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('media_project_idx').on(t.projectId),
    index('media_folder_idx').on(t.folderId),
    check('media_type_chk', sql`${t.mediaType} in ('video','image')`),
    check('media_status_chk', sql`${t.status} in ('draft','in_preparation','ready','published','archived')`),
  ],
);

export const appSettings = sqliteTable(
  'app_settings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    settingKey: text('setting_key').notNull(),
    settingValue: text('setting_value').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('app_settings_key_uq').on(t.settingKey)],
);
