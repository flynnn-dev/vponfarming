import { inArray } from 'drizzle-orm';
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEYS,
  settingsPatchSchema,
  settingsSchema,
  type AppSettings,
  type SettingsKey,
} from '@shared/settings';
import type { DbHandle } from '../../database/client';
import { appSettings } from '../../database/schema';
import { AppError } from '../../utils/errors';
import type { EventBus } from '../../utils/events';
import type { ActivityService } from '../activity/activityService';

/** Persisted, validated application settings stored as JSON values in `app_settings`. */
export class SettingsService {
  private cache: AppSettings;

  constructor(
    private readonly handle: DbHandle,
    private readonly bus: EventBus,
    private readonly activity: ActivityService | null,
    private readonly clock: () => number = Date.now,
  ) {
    this.cache = this.load();
  }

  private load(): AppSettings {
    const rows = this.handle.db.select().from(appSettings).all();
    const raw: Record<string, unknown> = {};
    for (const r of rows) {
      if (!(SETTINGS_KEYS as string[]).includes(r.settingKey)) continue;
      try {
        raw[r.settingKey] = JSON.parse(r.settingValue);
      } catch {
        /* corrupted value: fall back to default */
      }
    }
    const parsed = settingsSchema.safeParse(raw);
    return parsed.success ? parsed.data : { ...DEFAULT_SETTINGS };
  }

  get(): AppSettings {
    return { ...this.cache };
  }

  update(patch: Record<string, unknown>): AppSettings {
    const parsedPatch = settingsPatchSchema.safeParse(patch);
    if (!parsedPatch.success) {
      throw new AppError('VALIDATION', parsedPatch.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), parsedPatch.error.issues);
    }
    const merged = settingsSchema.safeParse({ ...this.cache, ...parsedPatch.data });
    if (!merged.success) {
      throw new AppError('VALIDATION', merged.error.issues.map((i) => i.message).join('; '), merged.error.issues);
    }
    const next = merged.data;
    const changed = (Object.keys(parsedPatch.data) as SettingsKey[]).filter(
      (k) => JSON.stringify(next[k]) !== JSON.stringify(this.cache[k]),
    );
    if (changed.length === 0) return this.get();

    const now = this.clock();
    this.handle.sqlite.transaction(() => {
      for (const key of changed) {
        this.handle.db
          .insert(appSettings)
          .values({ settingKey: key, settingValue: JSON.stringify(next[key]), updatedAt: now })
          .onConflictDoUpdate({
            target: appSettings.settingKey,
            set: { settingValue: JSON.stringify(next[key]), updatedAt: now },
          })
          .run();
      }
    })();
    this.cache = next;
    this.activity?.info('settings.update', `Configuration changed: ${changed.join(', ')}`);
    this.bus.emit('settings.changed', this.get());
    return this.get();
  }

  reset(keys: SettingsKey[]): AppSettings {
    this.handle.db.delete(appSettings).where(inArray(appSettings.settingKey, keys)).run();
    this.cache = this.load();
    this.bus.emit('settings.changed', this.get());
    return this.get();
  }
}
