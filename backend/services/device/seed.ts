import { eq } from 'drizzle-orm';
import {
  DEFAULT_DEVICE_PROFILE,
  DEFAULT_GROUPS,
  DEVICES_PER_GROUP,
  INITIAL_DEVICE_COUNT,
} from '@shared/constants';
import type { DbHandle } from '../../database/client';
import { appSettings, deviceGroups } from '../../database/schema';
import type { DeviceInput, DeviceService } from './deviceService';

const SEED_KEY = 'internal.seeded';

export interface SeedResult {
  seeded: boolean;
  groups: number;
  devices: number;
}

/** Zero-padded profile name, e.g. VPHONE-007. */
export function profileName(n: number): string {
  return `VPHONE-${String(n).padStart(3, '0')}`;
}

/**
 * Creates the five initial groups and 50 device profiles exactly once. A flag in `app_settings` prevents
 * re-creating deleted profiles on later launches.
 */
export function seedInitialData(handle: DbHandle, deviceService: DeviceService, clock: () => number = Date.now): SeedResult {
  const flag = handle.db.select().from(appSettings).where(eq(appSettings.settingKey, SEED_KEY)).get();
  if (flag) return { seeded: false, groups: 0, devices: 0 };

  let deviceCount = 0;
  handle.sqlite.transaction(() => {
    const now = clock();
    const groupIds: number[] = [];
    for (const g of DEFAULT_GROUPS) {
      const row = handle.db
        .insert(deviceGroups)
        .values({ name: g.name, description: g.description, createdAt: now })
        .onConflictDoNothing()
        .returning({ id: deviceGroups.id })
        .get();
      if (row) groupIds.push(row.id);
      else {
        const existing = handle.db.select({ id: deviceGroups.id }).from(deviceGroups).where(eq(deviceGroups.name, g.name)).get();
        if (existing) groupIds.push(existing.id);
      }
    }
    const inputs: DeviceInput[] = [];
    for (let i = 1; i <= INITIAL_DEVICE_COUNT; i++) {
      const groupIndex = Math.floor((i - 1) / DEVICES_PER_GROUP);
      const groupId = groupIds[groupIndex];
      if (groupId == null) continue;
      inputs.push({
        name: profileName(i),
        avdName: profileName(i),
        groupId,
        androidVersion: DEFAULT_DEVICE_PROFILE.androidVersion,
        apiLevel: DEFAULT_DEVICE_PROFILE.apiLevel,
        systemImage: DEFAULT_DEVICE_PROFILE.systemImage,
        ramMb: DEFAULT_DEVICE_PROFILE.ramMb,
        storageGb: DEFAULT_DEVICE_PROFILE.storageGb,
        resolution: DEFAULT_DEVICE_PROFILE.resolution,
        density: DEFAULT_DEVICE_PROFILE.density,
      });
    }
    deviceCount = deviceService.createMany(inputs);
    handle.db.insert(appSettings).values({ settingKey: SEED_KEY, settingValue: 'true', updatedAt: now }).run();
  })();
  return { seeded: true, groups: DEFAULT_GROUPS.length, devices: deviceCount };
}
