import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type { BackupFileDTO } from '@shared/types';
import type { DbHandle } from '../../database/client';
import { AppError, errorMessage } from '../../utils/errors';
import { assertSafeAbsolutePath, isPathInside, type AppPaths } from '../../utils/paths';
import type { ActivityService } from '../activity/activityService';

const BACKUP_NAME_RE = /^[A-Za-z0-9._-]+\.db$/;

export interface BootstrapConfig {
  dataDir?: string;
  pendingRestore?: string;
}

const BOOTSTRAP_FILE = 'bootstrap.json';

export function readBootstrapConfig(configDir: string): BootstrapConfig {
  const file = path.join(configDir, BOOTSTRAP_FILE);
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return {};
    const obj = parsed as Record<string, unknown>;
    return {
      ...(typeof obj.dataDir === 'string' && obj.dataDir.length > 0 ? { dataDir: obj.dataDir } : {}),
      ...(typeof obj.pendingRestore === 'string' && obj.pendingRestore.length > 0 ? { pendingRestore: obj.pendingRestore } : {}),
    };
  } catch {
    return {};
  }
}

export function writeBootstrapConfig(configDir: string, cfg: BootstrapConfig): void {
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, BOOTSTRAP_FILE), JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

/**
 * Applies a scheduled restore before SQLite opens the main database. Runs only during startup so no open
 * file handles conflict on Windows.
 */
export function applyPendingRestore(configDir: string, dbPath: string): { restoredFrom: string | null; error: string | null } {
  const cfg = readBootstrapConfig(configDir);
  if (!cfg.pendingRestore) return { restoredFrom: null, error: null };
  const source = cfg.pendingRestore;
  // Clear the pointer first so a broken backup can never cause a crash loop.
  const { pendingRestore: _ignored, ...rest } = cfg;
  writeBootstrapConfig(configDir, rest);
  try {
    if (!fs.existsSync(source)) return { restoredFrom: null, error: `Backup file missing: ${source}` };
    verifySqliteFile(source);
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    // Remove stale WAL/SHM sidecars before replacing the main DB file.
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(dbPath + suffix)) fs.rmSync(dbPath + suffix, { force: true });
    }
    fs.copyFileSync(source, dbPath);
    return { restoredFrom: source, error: null };
  } catch (err) {
    return { restoredFrom: null, error: errorMessage(err) };
  }
}

/** Validates that a file is a healthy SQLite database containing our expected tables. */
export function verifySqliteFile(filePath: string): void {
  const testDb = new Database(filePath, { readonly: true, fileMustExist: true });
  try {
    const check = testDb.pragma('integrity_check', { simple: true });
    if (check !== 'ok') throw new AppError('VALIDATION', `Backup failed SQLite integrity check: ${String(check)}`);
    const tables = testDb
      .prepare("select name from sqlite_master where type='table'")
      .all()
      .map((r) => (r as { name: string }).name);
    for (const req of ['devices', 'device_groups', 'app_settings']) {
      if (!tables.includes(req)) throw new AppError('VALIDATION', `Backup file is missing required table "${req}"`);
    }
  } finally {
    testDb.close();
  }
}

/** Manages SQLite online backups, safe restore scheduling, and database directory relocation. */
export class BackupService {
  constructor(
    private readonly handle: DbHandle,
    private readonly paths: AppPaths,
    private readonly configDir: string,
    private readonly activity: ActivityService,
    private readonly clock: () => number = Date.now,
  ) {}

  list(): BackupFileDTO[] {
    if (!fs.existsSync(this.paths.backupsDir)) return [];
    const out: BackupFileDTO[] = [];
    for (const name of fs.readdirSync(this.paths.backupsDir)) {
      if (!BACKUP_NAME_RE.test(name)) continue;
      const full = path.join(this.paths.backupsDir, name);
      try {
        const st = fs.statSync(full);
        if (!st.isFile()) continue;
        out.push({ name, path: full, size: st.size, createdAt: st.mtimeMs });
      } catch {
        /* ignore vanished file */
      }
    }
    return out.sort((a, b) => b.createdAt - a.createdAt || b.name.localeCompare(a.name));
  }

  /** Creates a consistent online backup using SQLite's native backup API. */
  async create(): Promise<BackupFileDTO> {
    fs.mkdirSync(this.paths.backupsDir, { recursive: true });
    const d = new Date(this.clock());
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
    let name = `vpf-backup-${stamp}.db`;
    let dest = path.join(this.paths.backupsDir, name);
    let seq = 1;
    while (fs.existsSync(dest)) {
      name = `vpf-backup-${stamp}-${seq++}.db`;
      dest = path.join(this.paths.backupsDir, name);
    }
    try {
      await this.handle.sqlite.backup(dest);
      verifySqliteFile(dest);
      const st = fs.statSync(dest);
      this.activity.success('backup.create', `Database backup created: ${name} (${Math.round(st.size / 1024)} KB).`);
      return { name, path: dest, size: st.size, createdAt: st.mtimeMs };
    } catch (err) {
      fs.rmSync(dest, { force: true });
      this.activity.error('backup.create', `Database backup failed: ${errorMessage(err)}`);
      throw new AppError('IO_ERROR', `Database backup failed: ${errorMessage(err)}`);
    }
  }

  /**
   * Validates the chosen backup, takes a safety snapshot of the current database, and schedules the restore to
   * apply on the next startup (before SQLite opens the file).
   */
  async scheduleRestore(name: string): Promise<{ restartRequired: true }> {
    if (!BACKUP_NAME_RE.test(name)) throw new AppError('VALIDATION', 'Invalid backup file name');
    const source = path.join(this.paths.backupsDir, name);
    if (!isPathInside(this.paths.backupsDir, source) || !fs.existsSync(source)) {
      throw new AppError('NOT_FOUND', `Backup not found: ${name}`);
    }
    verifySqliteFile(source);

    // Take an automatic pre-restore safety backup first.
    const safetyDest = path.join(this.paths.backupsDir, `pre-restore-${this.clock()}.db`);
    await this.handle.sqlite.backup(safetyDest).catch(() => undefined);

    const cfg = readBootstrapConfig(this.configDir);
    writeBootstrapConfig(this.configDir, { ...cfg, pendingRestore: source });
    this.activity.warning('backup.restore', `Restore scheduled from ${name}. Restart the application to complete.`);
    return { restartRequired: true };
  }

  /** Copies the live database into a new directory and updates bootstrap.json for the next launch. */
  async relocateDataDir(targetDir: string): Promise<{ restartRequired: true; newPath: string }> {
    const safeDir = assertSafeAbsolutePath(targetDir, 'Database directory');
    if (path.resolve(safeDir) === path.resolve(this.paths.dataDir)) {
      throw new AppError('VALIDATION', 'Selected directory is already the current database location');
    }
    try {
      fs.mkdirSync(safeDir, { recursive: true });
      // Verify write permission.
      const probe = path.join(safeDir, `.vpf-write-test-${Date.now()}`);
      fs.writeFileSync(probe, 'ok');
      fs.rmSync(probe, { force: true });
    } catch (err) {
      throw new AppError('IO_ERROR', `Cannot write to target directory: ${errorMessage(err)}`);
    }

    const newDbPath = path.join(safeDir, path.basename(this.paths.dbPath));
    await this.handle.sqlite.backup(newDbPath);
    verifySqliteFile(newDbPath);

    const cfg = readBootstrapConfig(this.configDir);
    writeBootstrapConfig(this.configDir, { ...cfg, dataDir: safeDir });
    this.activity.info('backup.relocate', `Database location updated to ${safeDir}. Restart to switch.`);
    return { restartRequired: true, newPath: newDbPath };
  }
}
