import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_DEVICE_PROFILE } from '@shared/constants';
import { seedInitialData } from '@backend/services/device/seed';
import { createTestCore, type TestCore } from '../helpers/testCore';

const cores: TestCore[] = [];
afterEach(() => {
  while (cores.length) cores.pop()?.handle.close();
});
const make = () => {
  const c = createTestCore();
  seedInitialData(c.handle, c.devices);
  cores.push(c);
  return c;
};

const baseProfile = {
  androidVersion: '14',
  apiLevel: 34,
  systemImage: DEFAULT_DEVICE_PROFILE.systemImage,
  ramMb: 2048,
  storageGb: 8,
  resolution: '1080x2400',
  density: 420,
};

describe('device management CRUD, search, filtering, and group assignment', () => {
  it('creates, edits, searches, filters, sorts, and deletes profiles', () => {
    const c = make();
    const groupA = c.groups.list()[0]!;
    const groupB = c.groups.list()[1]!;

    const created = c.devices.create({ ...baseProfile, name: 'TEST-DEVICE-01', groupId: groupA.id });
    expect(created.name).toBe('TEST-DEVICE-01');
    expect(created.avdName).toBe('TEST-DEVICE-01');
    expect(created.groupName).toBe(groupA.name);
    expect(created.status).toBe('registered');

    // Duplicate name or AVD name is rejected
    expect(() => c.devices.create({ ...baseProfile, name: 'TEST-DEVICE-01', groupId: groupA.id })).toThrow(/already exists/i);

    // Edit profile
    const updated = c.devices.update(created.id, { ramMb: 3072, groupId: groupB.id });
    expect(updated.ramMb).toBe(3072);
    expect(updated.groupId).toBe(groupB.id);

    // Search & filter
    expect(c.devices.list({ search: 'TEST-DEVICE' }).items).toHaveLength(1);
    expect(c.devices.list({ groupId: groupB.id }).total).toBe(11);
    expect(c.devices.list({ status: 'running' }).total).toBe(0);

    // Sort descending by name
    const desc = c.devices.list({ sortBy: 'name', sortDir: 'desc' }).items;
    expect(desc[0]!.name.localeCompare(desc[desc.length - 1]!.name)).toBeGreaterThan(0);

    // Cannot delete while running
    c.devices.setRuntime(created.id, { status: 'running', adbSerial: 'emulator-5554', processId: 1234 });
    expect(() => c.devices.delete(created.id)).toThrow(/Stop the emulator/i);

    // Stop then delete
    c.devices.setRuntime(created.id, { status: 'stopped', adbSerial: null, processId: null });
    c.devices.delete(created.id);
    expect(c.devices.find(created.id)).toBeNull();
  });

  it('moves multiple devices between groups and logs activity', () => {
    const c = make();
    const [groupA, groupB] = c.groups.list();
    const inA = c.devices.list({ groupId: groupA!.id }).items.slice(0, 3);
    const moved = c.devices.moveToGroup(
      inA.map((d) => d.id),
      groupB!.id,
    );
    expect(moved).toBe(3);
    expect(c.groups.get(groupA!.id).deviceCount).toBe(7);
    expect(c.groups.get(groupB!.id).deviceCount).toBe(13);
    expect(c.activity.list({ search: 'moved' }).items.length).toBeGreaterThan(0);
  });

  it('manages groups safely: create, rename, delete empty, require reassignment for non-empty', () => {
    const c = make();
    const empty = c.groups.create('Staging', 'QA fleet');
    expect(empty.deviceCount).toBe(0);

    const renamed = c.groups.update(empty.id, { name: 'QA Staging' });
    expect(renamed.name).toBe('QA Staging');

    // Empty group deletes directly
    c.groups.delete(empty.id);
    expect(() => c.groups.get(empty.id)).toThrow(/not found/i);

    // Non-empty group refuses delete without moveToGroupId
    const [groupA, groupB] = c.groups.list();
    expect(() => c.groups.delete(groupA!.id)).toThrow(/still contains 10 device/i);

    // Non-empty group moves devices atomically when target is supplied
    c.groups.delete(groupA!.id, groupB!.id);
    expect(c.groups.get(groupB!.id).deviceCount).toBe(20);
    expect(() => c.groups.get(groupA!.id)).toThrow(/not found/i);
  });

  it('validates settings cross-field thresholds and persists changes', () => {
    const c = make();
    expect(() => c.settings.update({ ramWarningPercent: 90, ramCriticalPercent: 85 })).toThrow(/lower than the critical/i);
    expect(() => c.settings.update({ cpuWarningPercent: 95, cpuCriticalPercent: 95 })).toThrow(/lower than the critical/i);
    const next = c.settings.update({ maxConcurrentEmulators: 3, theme: 'light' });
    expect(next.maxConcurrentEmulators).toBe(3);
    expect(next.theme).toBe('light');
  });
});
