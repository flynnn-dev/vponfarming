// Constants shared by the renderer, Electron main process and backend services.

export const DEVICE_STATUSES = [
  'registered',
  'stopped',
  'starting',
  'booting',
  'running',
  'stopping',
  'error',
  'unknown',
] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];

/** Statuses during which an emulator process is (or may be) alive. */
export const ACTIVE_STATUSES: readonly DeviceStatus[] = ['starting', 'booting', 'running', 'stopping'];

export const LOG_LEVELS = ['info', 'success', 'warning', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const CONTENT_STATUSES = ['draft', 'in_preparation', 'ready', 'published', 'archived'] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const CONTENT_STATUS_LABELS: Record<ContentStatus, string> = {
  draft: 'Draft',
  in_preparation: 'In Preparation',
  ready: 'Ready',
  published: 'Published',
  archived: 'Archived',
};

export const MEDIA_TYPES = ['video', 'image'] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

export const VIDEO_EXTENSIONS = ['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi'] as const;
export const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp'] as const;

export const DEFAULT_GROUPS = [
  { name: 'Group A', description: 'VPHONE-001 to VPHONE-010' },
  { name: 'Group B', description: 'VPHONE-011 to VPHONE-020' },
  { name: 'Group C', description: 'VPHONE-021 to VPHONE-030' },
  { name: 'Group D', description: 'VPHONE-031 to VPHONE-040' },
  { name: 'Group E', description: 'VPHONE-041 to VPHONE-050' },
] as const;

export const INITIAL_DEVICE_COUNT = 50;
export const DEVICES_PER_GROUP = 10;

/** Default hardware profile for seeded devices (kept modest for a 24 GB laptop). */
export const DEFAULT_DEVICE_PROFILE = {
  androidVersion: '14',
  apiLevel: 34,
  systemImage: 'system-images;android-34;google_apis;x86_64',
  ramMb: 2048,
  storageGb: 8,
  resolution: '1080x2400',
  density: 420,
} as const;

/** The emulator console ports (even) the application will hand out: 5554, 5556 ... 5584. */
export const EMULATOR_PORT_MIN = 5554;
export const EMULATOR_PORT_MAX = 5584;

export const PACKAGE_NAME_REGEX = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
export const AVD_NAME_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const RESOLUTION_REGEX = /^[1-9][0-9]{2,4}x[1-9][0-9]{2,4}$/;
export const ADB_SERIAL_REGEX = /^[A-Za-z0-9._:-]{1,64}$/;

export const MAX_APK_BYTES = 4 * 1024 * 1024 * 1024;
export const MAX_MEDIA_BYTES = 8 * 1024 * 1024 * 1024;
