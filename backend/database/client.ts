import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import fs from 'node:fs';
import path from 'node:path';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema>;

export interface DbHandle {
  sqlite: Database.Database;
  db: Db;
  path: string;
  close(): void;
}

export const IN_MEMORY = ':memory:';

export function defaultMigrationsDir(): string {
  return process.env.VPF_MIGRATIONS_DIR ?? path.resolve(process.cwd(), 'backend', 'database', 'migrations');
}

/** Opens (and creates, if needed) the SQLite database and applies all pending migrations. */
export function openDatabase(dbPath: string, migrationsFolder: string = defaultMigrationsDir()): DbHandle {
  if (dbPath !== IN_MEMORY) fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  if (!fs.existsSync(migrationsFolder)) {
    throw new Error(`Database migrations folder not found: ${migrationsFolder}`);
  }
  const sqlite = new Database(dbPath);
  try {
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('busy_timeout = 5000');
    sqlite.pragma('synchronous = NORMAL');
    const db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder });
    return {
      sqlite,
      db,
      path: dbPath,
      close: () => {
        if (sqlite.open) sqlite.close();
      },
    };
  } catch (err) {
    sqlite.close();
    throw err;
  }
}

/** Runs `fn` inside a SQLite transaction (rolls back on throw). */
export function transaction<T>(handle: DbHandle, fn: () => T): T {
  return handle.sqlite.transaction(fn)();
}
