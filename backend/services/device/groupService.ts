import { eq, sql } from 'drizzle-orm';
import { ACTIVE_STATUSES } from '@shared/constants';
import type { GroupDTO } from '@shared/types';
import type { DbHandle } from '../../database/client';
import { deviceGroups, devices } from '../../database/schema';
import { AppError, conflict, notFound } from '../../utils/errors';
import type { EventBus } from '../../utils/events';
import type { ActivityService } from '../activity/activityService';

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE';
}

export class GroupService {
  constructor(
    private readonly handle: DbHandle,
    private readonly bus: EventBus,
    private readonly activity: ActivityService,
    private readonly clock: () => number = Date.now,
  ) {}

  private counts() {
    const rows = this.handle.db
      .select({
        groupId: devices.groupId,
        total: sql<number>`count(*)`,
        running: sql<number>`sum(case when ${devices.status} = 'running' then 1 else 0 end)`,
        stopped: sql<number>`sum(case when ${devices.status} in ('stopped','registered') then 1 else 0 end)`,
      })
      .from(devices)
      .groupBy(devices.groupId)
      .all();
    return new Map(rows.map((r) => [r.groupId, r]));
  }

  list(): GroupDTO[] {
    const counts = this.counts();
    return this.handle.db
      .select()
      .from(deviceGroups)
      .orderBy(deviceGroups.name)
      .all()
      .map((g) => {
        const c = counts.get(g.id);
        return {
          id: g.id,
          name: g.name,
          description: g.description,
          createdAt: g.createdAt,
          deviceCount: c?.total ?? 0,
          runningCount: c?.running ?? 0,
          stoppedCount: c?.stopped ?? 0,
        };
      });
  }

  get(id: number): GroupDTO {
    const g = this.list().find((x) => x.id === id);
    if (!g) throw notFound(`Group ${id}`);
    return g;
  }

  create(name: string, description = ''): GroupDTO {
    try {
      const row = this.handle.db
        .insert(deviceGroups)
        .values({ name, description, createdAt: this.clock() })
        .returning({ id: deviceGroups.id })
        .get();
      this.activity.info('group.create', `Group "${name}" created.`);
      this.bus.emit('devices.changed', null);
      return this.get(row.id);
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`A group named "${name}" already exists`);
      throw err;
    }
  }

  update(id: number, patch: { name?: string; description?: string }): GroupDTO {
    const existing = this.get(id);
    try {
      this.handle.db
        .update(deviceGroups)
        .set({ ...(patch.name !== undefined && { name: patch.name }), ...(patch.description !== undefined && { description: patch.description }) })
        .where(eq(deviceGroups.id, id))
        .run();
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`A group named "${patch.name}" already exists`);
      throw err;
    }
    this.activity.info('group.update', `Group "${existing.name}" updated${patch.name && patch.name !== existing.name ? ` (renamed to "${patch.name}")` : ''}.`);
    this.bus.emit('devices.changed', null);
    return this.get(id);
  }

  /**
   * Empty groups can be deleted directly. Groups that still contain devices require the caller to name
   * the group that should receive them; the move and the delete happen atomically.
   */
  delete(id: number, moveToGroupId?: number): void {
    const group = this.get(id);
    if (group.deviceCount > 0) {
      if (moveToGroupId == null) {
        throw conflict(`Group "${group.name}" still contains ${group.deviceCount} device(s). Choose a group to move them to.`);
      }
      if (moveToGroupId === id) throw new AppError('VALIDATION', 'Target group must be different from the deleted group');
      this.get(moveToGroupId);
    }
    this.handle.sqlite.transaction(() => {
      if (group.deviceCount > 0 && moveToGroupId != null) {
        this.handle.db.update(devices).set({ groupId: moveToGroupId, updatedAt: this.clock() }).where(eq(devices.groupId, id)).run();
      }
      this.handle.db.delete(deviceGroups).where(eq(deviceGroups.id, id)).run();
    })();
    this.activity.warning(
      'group.delete',
      `Group "${group.name}" deleted${group.deviceCount > 0 ? `; ${group.deviceCount} device(s) moved` : ''}.`,
    );
    this.bus.emit('devices.changed', null);
  }

  /** Whether any device in the group has a live emulator (used for UI hints). */
  hasActiveDevices(id: number): boolean {
    const n = this.handle.db
      .select({ n: sql<number>`count(*)` })
      .from(devices)
      .where(sql`${devices.groupId} = ${id} and ${devices.status} in ${[...ACTIVE_STATUSES]}`)
      .get()?.n;
    return (n ?? 0) > 0;
  }
}
