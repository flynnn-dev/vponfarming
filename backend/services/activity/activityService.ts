import { and, desc, eq, like, lt, or, sql, type SQL } from 'drizzle-orm';
import type { LogLevel } from '@shared/constants';
import type { ActivityLogDTO, Paginated } from '@shared/types';
import type { DbHandle } from '../../database/client';
import { activityLogs, devices } from '../../database/schema';
import type { EventBus } from '../../utils/events';

export interface LogInput {
  deviceId?: number | null;
  action: string;
  status: LogLevel;
  message: string;
}

export interface LogQuery {
  level?: LogLevel;
  deviceId?: number;
  search?: string;
  limit?: number;
  offset?: number;
}

const selectShape = {
  id: activityLogs.id,
  deviceId: activityLogs.deviceId,
  deviceName: devices.name,
  action: activityLogs.action,
  status: activityLogs.status,
  message: activityLogs.message,
  createdAt: activityLogs.createdAt,
};

/** Persists every important operation and streams new entries to the UI. */
export class ActivityService {
  constructor(
    private readonly handle: DbHandle,
    private readonly bus: EventBus,
    private readonly clock: () => number = Date.now,
  ) {}

  log(input: LogInput): ActivityLogDTO {
    const row = this.handle.db
      .insert(activityLogs)
      .values({
        deviceId: input.deviceId ?? null,
        action: input.action,
        status: input.status,
        message: input.message,
        createdAt: this.clock(),
      })
      .returning({ id: activityLogs.id })
      .get();
    const dto = this.getById(row.id);
    this.bus.emit('activity.new', dto);
    return dto;
  }

  info(action: string, message: string, deviceId?: number | null) {
    return this.log({ action, status: 'info', message, deviceId });
  }
  success(action: string, message: string, deviceId?: number | null) {
    return this.log({ action, status: 'success', message, deviceId });
  }
  warning(action: string, message: string, deviceId?: number | null) {
    return this.log({ action, status: 'warning', message, deviceId });
  }
  error(action: string, message: string, deviceId?: number | null) {
    return this.log({ action, status: 'error', message, deviceId });
  }

  getById(id: number): ActivityLogDTO {
    const row = this.handle.db
      .select(selectShape)
      .from(activityLogs)
      .leftJoin(devices, eq(devices.id, activityLogs.deviceId))
      .where(eq(activityLogs.id, id))
      .get();
    if (!row) throw new Error(`Activity log ${id} missing`);
    return row as ActivityLogDTO;
  }

  list(query: LogQuery = {}): Paginated<ActivityLogDTO> {
    const conds: SQL[] = [];
    if (query.level) conds.push(eq(activityLogs.status, query.level));
    if (query.deviceId) conds.push(eq(activityLogs.deviceId, query.deviceId));
    if (query.search) {
      const pattern = `%${query.search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      const c = or(
        sql`${activityLogs.message} like ${pattern} escape '\\'`,
        sql`${activityLogs.action} like ${pattern} escape '\\'`,
        like(devices.name, pattern),
      );
      if (c) conds.push(c);
    }
    const where = conds.length ? and(...conds) : undefined;
    const items = this.handle.db
      .select(selectShape)
      .from(activityLogs)
      .leftJoin(devices, eq(devices.id, activityLogs.deviceId))
      .where(where)
      .orderBy(desc(activityLogs.createdAt), desc(activityLogs.id))
      .limit(query.limit ?? 200)
      .offset(query.offset ?? 0)
      .all() as ActivityLogDTO[];
    const total = this.handle.db
      .select({ n: sql<number>`count(*)` })
      .from(activityLogs)
      .leftJoin(devices, eq(devices.id, activityLogs.deviceId))
      .where(where)
      .get()?.n ?? 0;
    return { items, total };
  }

  forDevice(deviceId: number, limit = 100): ActivityLogDTO[] {
    return this.list({ deviceId, limit }).items;
  }

  recent(limit = 12): ActivityLogDTO[] {
    return this.list({ limit }).items;
  }

  /** Deletes entries older than `days` days. Returns the number of removed rows. */
  prune(days: number): number {
    const cutoff = this.clock() - days * 86_400_000;
    return this.handle.db.delete(activityLogs).where(lt(activityLogs.createdAt, cutoff)).run().changes;
  }
}
