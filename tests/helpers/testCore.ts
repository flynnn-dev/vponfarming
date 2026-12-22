import { openDatabase, type DbHandle } from '@backend/database/client';
import { ActivityService } from '@backend/services/activity/activityService';
import { DeviceService } from '@backend/services/device/deviceService';
import { GroupService } from '@backend/services/device/groupService';
import { SettingsService } from '@backend/services/settings/settingsService';
import { EventBus } from '@backend/utils/events';

export interface TestCore {
  handle: DbHandle;
  bus: EventBus;
  activity: ActivityService;
  devices: DeviceService;
  groups: GroupService;
  settings: SettingsService;
  clock: { now: number };
}

/** In-memory database with all migrations applied, plus the core services. */
export function createTestCore(dbPath = ':memory:'): TestCore {
  const clock = { now: 1_700_000_000_000 };
  const now = () => clock.now;
  const handle = openDatabase(dbPath);
  const bus = new EventBus();
  const activity = new ActivityService(handle, bus, now);
  const devices = new DeviceService(handle, bus, activity, now);
  const groups = new GroupService(handle, bus, activity, now);
  const settings = new SettingsService(handle, bus, activity, now);
  return { handle, bus, activity, devices, groups, settings, clock };
}
