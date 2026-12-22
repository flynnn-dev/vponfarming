import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '@backend/database/client';
import { seedInitialData } from '@backend/services/device/seed';
import { DEFAULT_DEVICE_PROFILE } from '@shared/constants';
import { createTestCore, type TestCore } from '../helpers/testCore';

const cores: TestCore[] = [];
const tmpDirs: string[] = [];
afterEach(() => {
  while (cores.length) cores.pop()?.handle.close();
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop() as string, { recursive: true, force: true });
});
const make = (p?: string) => {
  const c = createTestCore(p);
  cores.push(c);
  return c;
};

const profile = {
  androidVersion: '14',
  apiLevel: 34,
  systemImage: DEFAULT_DEVICE_PROFILE.systemImage,
  ramMb: 2048,
  storageGb: 8,
  resolution: '1080x2400',
  density: 420,
};

describe('database migrations', () => {
  it('creates every required table and key indexes', () => {
    const { handle } = make();
    const tables = handle.sqlite
      .prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%' and name not like '__drizzle%'")
      .all()
      .map((r) => (r as { name: string }).name);
    for (const t of [
      'devices',
      'device_groups',
      'emulator_sessions',
      'system_metrics',
      'activity_logs',
      'applications',
      'content_projects',
      'media_files',
      'app_settings',
    ]) {
      expect(tables).toContain(t);
    }
    const idx = handle.sqlite.prepare("select name from sqlite_master where type='index'").all().map((r) => (r as { name: string }).name);
    expect(idx).toEqual(expect.arrayContaining(['devices_name_uq', 'devices_group_idx', 'activity_created_idx']));
  });

  it('enforces foreign keys', () => {
    const { handle } = make();
    expect(handle.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(() =>
      handle.sqlite
        .prepare(
          "insert into devices (name, group_id, avd_name, android_version, system_image, ram_mb, storage_gb, resolution, density, status, created_at, updated_at) values ('x', 999, 'x', '14', 'i', 1, 1, '1x1', 1, 'registered', 1, 1)",
        )
        .run(),
    ).toThrow(/FOREIGN KEY/i);
  });

  it('is idempotent: re-opening applies no duplicate migrations', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpf-mig-'));
    tmpDirs.push(dir);
    const file = path.join(dir, 'a.db');
    const first = openDatabase(file);
    const n1 = (first.sqlite.prepare('select count(*) n from __drizzle_migrations').get() as { n: number }).n;
    first.close();
    const second = openDatabase(file);
    const n2 = (second.sqlite.prepare('select count(*) n from __drizzle_migrations').get() as { n: number }).n;
    second.close();
    expect(n1).toBeGreaterThan(0);
    expect(n2).toBe(n1);
  });

  it('rejects invalid status values via CHECK constraint', () => {
    const c = make();
    seedInitialData(c.handle, c.devices);
    expect(() => c.handle.sqlite.prepare("update devices set status='bogus' where id=1").run()).toThrow(/CHECK/i);
  });
});

describe('seeding and persistence', () => {
  it('creates 5 groups and 50 correctly named profiles, once', () => {
    const c = make();
    const r = seedInitialData(c.handle, c.devices);
    expect(r).toEqual({ seeded: true, groups: 5, devices: 50 });
    const all = c.devices.all();
    expect(all).toHaveLength(50);
    expect(all[0]?.name).toBe('VPHONE-001');
    expect(all[49]?.name).toBe('VPHONE-050');
    const groups = c.groups.list();
    expect(groups.map((g) => g.deviceCount)).toEqual([10, 10, 10, 10, 10]);
    expect(c.devices.get(all.find((d) => d.name === 'VPHONE-011')!.id).groupName).toBe('Group B');
    expect(all.every((d) => d.status === 'registered')).toBe(true);
    // second call is a no-op even after deleting a profile
    c.devices.delete(all[0]!.id);
    expect(seedInitialData(c.handle, c.devices).seeded).toBe(false);
    expect(c.devices.count()).toBe(49);
  });

  it('persists profiles across a database re-open', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpf-persist-'));
    tmpDirs.push(dir);
    const file = path.join(dir, 'p.db');
    const a = make(file);
    seedInitialData(a.handle, a.devices);
    const g = a.groups.create('Custom', 'mine');
    a.devices.create({ ...profile, name: 'EXTRA-1', groupId: g.id });
    a.handle.close();
    cores.pop();
    const b = make(file);
    expect(b.devices.count()).toBe(51);
    expect(b.devices.list({ search: 'EXTRA' }).items[0]?.groupName).toBe('Custom');
    expect(b.groups.list()).toHaveLength(6);
  });
});
