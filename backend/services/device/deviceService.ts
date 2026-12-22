import { and, asc, desc, eq, sql, inArray, type SQL } from 'drizzle-orm';
import { ACTIVE_STATUSES, DEVICE_STATUSES, type DeviceStatus } from '@shared/constants';
import type { DashboardSummary, DeviceDTO, Paginated } from '@shared/types';
import type { DbHandle } from '../../database/client';
import { deviceGroups, devices } from '../../database/schema';
import { AppError, conflict, notFound } from '../../utils/errors';
import type { EventBus } from '../../utils/events';
import type { ActivityService } from '../activity/activityService';

export interface DeviceInput {
  name: string;
  groupId: number;
  avdName?: string;
  androidVersion: string;
  apiLevel: number | null;
  systemImage: string;
  ramMb: number;
  storageGb: number;
  resolution: string;
  density: number;
}

export interface DeviceQuery {
  search?: string;
  groupId?: number | null;
  status?: DeviceStatus;
  sortBy?: 'name' | 'createdAt' | 'lastActivity';
  sortDir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export interface RuntimeUpdate {
  status?: DeviceStatus;
  adbSerial?: string | null;
  processId?: number | null;
  lastError?: string | null;
  lastStartedAt?: number | null;
}

const selectShape = {
  id: devices.id,
  name: devices.name,
  groupId: devices.groupId,
  groupName: deviceGroups.name,
  avdName: devices.avdName,
  androidVersion: devices.androidVersion,
  apiLevel: devices.apiLevel,
  systemImage: devices.systemImage,
  ramMb: devices.ramMb,
  storageGb: devices.storageGb,
  resolution: devices.resolution,
  density: devices.density,
  status: devices.status,
  adbSerial: devices.adbSerial,
  processId: devices.processId,
  workerId: devices.workerId,
  lastError: devices.lastError,
  createdAt: devices.createdAt,
  updatedAt: devices.updatedAt,
  lastStartedAt: devices.lastStartedAt,
};

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE';
}

/** Device registry: profiles persisted in SQLite. Runtime state is mutated by the emulator manager. */
export class DeviceService {
  constructor(
    private readonly handle: DbHandle,
    private readonly bus: EventBus,
    private readonly activity: ActivityService,
    private readonly clock: () => number = Date.now,
  ) {}

  // ---------- queries ----------
  private baseSelect() {
    return this.handle.db.select(selectShape).from(devices).leftJoin(deviceGroups, eq(deviceGroups.id, devices.groupId));
  }

  get(id: number): DeviceDTO {
    const row = this.baseSelect().where(eq(devices.id, id)).get();
    if (!row) throw notFound(`Device ${id}`);
    return row as DeviceDTO;
  }

  find(id: number): DeviceDTO | null {
    return (this.baseSelect().where(eq(devices.id, id)).get() as DeviceDTO | undefined) ?? null;
  }

  findByAvdName(avdName: string): DeviceDTO | null {
    return (this.baseSelect().where(eq(devices.avdName, avdName)).get() as DeviceDTO | undefined) ?? null;
  }

  list(query: DeviceQuery = {}): Paginated<DeviceDTO> {
    const conds: SQL[] = [];
    if (query.search) {
      const pattern = `%${query.search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      conds.push(sql`${devices.name} like ${pattern} escape '\\'`);
    }
    if (query.groupId != null) conds.push(eq(devices.groupId, query.groupId));
    if (query.status) conds.push(eq(devices.status, query.status));
    const where = conds.length ? and(...conds) : undefined;

    const dir = query.sortDir === 'desc' ? desc : asc;
    const sortCol =
      query.sortBy === 'createdAt' ? devices.createdAt : query.sortBy === 'lastActivity' ? devices.updatedAt : devices.name;

    let q = this.baseSelect().where(where).orderBy(dir(sortCol), asc(devices.id)).$dynamic();
    if (query.limit != null) q = q.limit(query.limit).offset(query.offset ?? 0);
    const items = q.all() as DeviceDTO[];
    const total = this.handle.db.select({ n: sql<number>`count(*)` }).from(devices).where(where).get()?.n ?? 0;
    return { items, total };
  }

  all(): DeviceDTO[] {
    return this.list({ sortBy: 'name', sortDir: 'asc' }).items;
  }

  /** Real counts straight from the database. */
  summary(maxRunning: number, availableSlots: number): Omit<DashboardSummary, 'recentActivity'> {
    const rows = this.handle.db
      .select({ status: devices.status, n: sql<number>`count(*)` })
      .from(devices)
      .groupBy(devices.status)
      .all();
    const by = Object.fromEntries(DEVICE_STATUSES.map((s) => [s, 0])) as Record<DeviceStatus, number>;
    let total = 0;
    for (const r of rows) {
      by[r.status as DeviceStatus] = r.n;
      total += r.n;
    }
    return {
      total,
      running: by.running,
      stopped: by.stopped,
      registered: by.registered,
      starting: by.starting,
      booting: by.booting,
      stopping: by.stopping,
      error: by.error,
      unknown: by.unknown,
      maxRunning,
      availableSlots,
    };
  }

  count(): number {
    return this.handle.db.select({ n: sql<number>`count(*)` }).from(devices).get()?.n ?? 0;
  }

  // ---------- profile CRUD ----------
  create(input: DeviceInput): DeviceDTO {
    this.assertGroupExists(input.groupId);
    const now = this.clock();
    try {
      const row = this.handle.db
        .insert(devices)
        .values({
          name: input.name,
          groupId: input.groupId,
          avdName: input.avdName ?? input.name,
          androidVersion: input.androidVersion,
          apiLevel: input.apiLevel,
          systemImage: input.systemImage,
          ramMb: input.ramMb,
          storageGb: input.storageGb,
          resolution: input.resolution,
          density: input.density,
          status: 'registered',
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: devices.id })
        .get();
      const dto = this.get(row.id);
      this.activity.info('device.create', `${dto.name} profile created.`, dto.id);
      this.bus.emit('devices.changed', null);
      return dto;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw conflict(`A device with the name "${input.name}" or AVD name "${input.avdName ?? input.name}" already exists`);
      }
      throw err;
    }
  }

  /** Inserts many profiles in a single transaction without per-row events (used by seeding). */
  createMany(inputs: DeviceInput[], silent = true): number {
    const now = this.clock();
    this.handle.sqlite.transaction(() => {
      for (const input of inputs) {
        this.handle.db
          .insert(devices)
          .values({
            name: input.name,
            groupId: input.groupId,
            avdName: input.avdName ?? input.name,
            androidVersion: input.androidVersion,
            apiLevel: input.apiLevel,
            systemImage: input.systemImage,
            ramMb: input.ramMb,
            storageGb: input.storageGb,
            resolution: input.resolution,
            density: input.density,
            status: 'registered',
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }
    })();
    if (!silent) this.bus.emit('devices.changed', null);
    return inputs.length;
  }

  update(id: number, patch: Partial<DeviceInput>): DeviceDTO {
    const current = this.get(id);
    if (ACTIVE_STATUSES.includes(current.status) && (patch.avdName && patch.avdName !== current.avdName)) {
      throw conflict('Stop the emulator before changing its AVD name');
    }
    if (patch.groupId != null) this.assertGroupExists(patch.groupId);
    try {
      this.handle.db
        .update(devices)
        .set({ ...patch, updatedAt: this.clock() })
        .where(eq(devices.id, id))
        .run();
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict('Another device already uses that name or AVD name');
      throw err;
    }
    const dto = this.get(id);
    this.activity.info('device.update', `${dto.name} profile updated.`, id);
    this.bus.emit('device.updated', dto);
    return dto;
  }

  /** Deletes the registered profile only. The Android AVD on disk is never touched here. */
  delete(id: number): DeviceDTO {
    const dto = this.get(id);
    if (ACTIVE_STATUSES.includes(dto.status)) {
      throw conflict(`${dto.name} is ${dto.status}. Stop the emulator before deleting its profile.`);
    }
    this.handle.db.delete(devices).where(eq(devices.id, id)).run();
    this.activity.log({ deviceId: null, action: 'device.delete', status: 'warning', message: `${dto.name} profile deleted.` });
    this.bus.emit('devices.changed', null);
    return dto;
  }

  moveToGroup(ids: number[], groupId: number): number {
    this.assertGroupExists(groupId);
    const group = this.handle.db.select().from(deviceGroups).where(eq(deviceGroups.id, groupId)).get();
    const changes = this.handle.db
      .update(devices)
      .set({ groupId, updatedAt: this.clock() })
      .where(inArray(devices.id, ids))
      .run().changes;
    this.activity.info('device.move', `${changes} device(s) moved to ${group?.name ?? groupId}.`);
    this.bus.emit('devices.changed', null);
    return changes;
  }

  // ---------- runtime state (owned by emulator manager) ----------
  setRuntime(id: number, update: RuntimeUpdate): DeviceDTO {
    const set: Record<string, unknown> = { updatedAt: this.clock() };
    if (update.status !== undefined) set.status = update.status;
    if (update.adbSerial !== undefined) set.adbSerial = update.adbSerial;
    if (update.processId !== undefined) set.processId = update.processId;
    if (update.lastError !== undefined) set.lastError = update.lastError;
    if (update.lastStartedAt !== undefined) set.lastStartedAt = update.lastStartedAt;
    const res = this.handle.db.update(devices).set(set).where(eq(devices.id, id)).run();
    if (res.changes === 0) throw notFound(`Device ${id}`);
    const dto = this.get(id);
    this.bus.emit('device.updated', dto);
    return dto;
  }

  /**
   * On application start nothing from a previous session can be trusted: transient or running states
   * are reset to `unknown` until the emulator manager reconciles them with real ADB/process data.
   */
  resetStaleRuntimeStates(): number {
    const stale = [...ACTIVE_STATUSES];
    const res = this.handle.db
      .update(devices)
      .set({ status: 'unknown', processId: null, updatedAt: this.clock() })
      .where(inArray(devices.status, stale))
      .run();
    return res.changes;
  }

  private assertGroupExists(groupId: number): void {
    const g = this.handle.db.select({ id: deviceGroups.id }).from(deviceGroups).where(eq(deviceGroups.id, groupId)).get();
    if (!g) throw new AppError('VALIDATION', `Group ${groupId} does not exist`);
  }
}
