import { z } from 'zod';

/**
 * Application settings. Every field is validated before being persisted.
 * Cross-field rules (warning < critical) are enforced by `settingsSchema.superRefine`.
 */
const pathString = z
  .string()
  .max(1024)
  .refine((v) => !/[\u0000-\u001f"<>|*?]/.test(v), 'Path contains invalid characters');

export const settingsShape = {
  // Android SDK
  sdkRoot: pathString.default(''),
  adbPath: pathString.default(''),
  emulatorPath: pathString.default(''),

  // Resource management
  maxConcurrentEmulators: z.number().int().min(1).max(16).default(2),
  cpuWarningPercent: z.number().min(10).max(100).default(85),
  cpuCriticalPercent: z.number().min(10).max(100).default(95),
  ramWarningPercent: z.number().min(10).max(100).default(75),
  ramCriticalPercent: z.number().min(10).max(100).default(85),
  startupCooldownSec: z.number().int().min(0).max(900).default(30),
  bootTimeoutSec: z.number().int().min(30).max(1800).default(240),

  // Emulator launch
  emulatorHeadless: z.boolean().default(false),
  emulatorGpu: z.enum(['auto', 'host', 'swiftshader_indirect', 'angle_indirect']).default('auto'),
  emulatorColdBoot: z.boolean().default(false),

  // Interface
  theme: z.enum(['dark', 'light']).default('dark'),
  refreshIntervalMs: z.number().int().min(2000).max(60000).default(3000),
  defaultGroupId: z.number().int().positive().nullable().default(null),
  defaultDeviceView: z.enum(['table', 'grid']).default('table'),
};

export const settingsSchema = z.object(settingsShape).superRefine((s, ctx) => {
  if (s.cpuWarningPercent >= s.cpuCriticalPercent) {
    ctx.addIssue({
      code: 'custom',
      path: ['cpuWarningPercent'],
      message: 'CPU warning threshold must be lower than the critical threshold',
    });
  }
  if (s.ramWarningPercent >= s.ramCriticalPercent) {
    ctx.addIssue({
      code: 'custom',
      path: ['ramWarningPercent'],
      message: 'RAM warning threshold must be lower than the critical threshold',
    });
  }
});

export type AppSettings = z.infer<typeof settingsSchema>;
export type SettingsKey = keyof AppSettings;
export const SETTINGS_KEYS = Object.keys(settingsShape) as SettingsKey[];

export const DEFAULT_SETTINGS: AppSettings = settingsSchema.parse({});

/** Partial update: each key validated against its own rule, cross-field rules checked after merging. */
export const settingsPatchSchema = z.object(settingsShape).partial().strict();
