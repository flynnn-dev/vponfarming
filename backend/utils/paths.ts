import fs from 'node:fs';
import path from 'node:path';
import { MAX_APK_BYTES } from '@shared/constants';
import { AppError } from './errors';

export interface AppPaths {
  dataDir: string;
  dbPath: string;
  storageDir: string;
  videosDir: string;
  imagesDir: string;
  backupsDir: string;
  logsDir: string;
}

export function createAppPaths(dataDir: string, dbFileName = 'virtual-phone-farm.db'): AppPaths {
  const storageDir = path.join(dataDir, 'storage');
  return {
    dataDir,
    dbPath: path.join(dataDir, dbFileName),
    storageDir,
    videosDir: path.join(storageDir, 'videos'),
    imagesDir: path.join(storageDir, 'images'),
    backupsDir: path.join(storageDir, 'backups'),
    logsDir: path.join(dataDir, 'logs'),
  };
}

export function ensureAppDirs(paths: AppPaths): void {
  for (const dir of [paths.dataDir, paths.videosDir, paths.imagesDir, paths.backupsDir, paths.logsDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/** True when `child` is the same as, or located inside, `parent` (after resolving `..`). */
export function isPathInside(parent: string, child: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Validates a user supplied path: absolute, not UNC / device path, no NUL bytes. */
export function assertSafeAbsolutePath(p: string, label = 'Path'): string {
  if (typeof p !== 'string' || p.length === 0 || p.includes('\0')) {
    throw new AppError('VALIDATION', `${label} is invalid`);
  }
  if (!path.isAbsolute(p)) throw new AppError('VALIDATION', `${label} must be an absolute path`);
  if (/^\\\\/.test(p) || /^\/\//.test(p)) {
    throw new AppError('FORBIDDEN', `${label}: network (UNC) and device paths are not allowed`);
  }
  return path.normalize(p);
}

export function assertExistingFile(p: string, label = 'File'): fs.Stats {
  const safe = assertSafeAbsolutePath(p, label);
  let st: fs.Stats;
  try {
    st = fs.statSync(safe);
  } catch {
    throw new AppError('NOT_FOUND', `${label} does not exist: ${safe}`);
  }
  if (!st.isFile()) throw new AppError('VALIDATION', `${label} is not a file`);
  return st;
}

/** Validates an APK: extension, size, ZIP signature and presence of AndroidManifest.xml. */
export function validateApkFile(p: string): { path: string; size: number } {
  const safe = assertSafeAbsolutePath(p, 'APK path');
  if (path.extname(safe).toLowerCase() !== '.apk') {
    throw new AppError('VALIDATION', 'Only .apk files can be installed');
  }
  const st = assertExistingFile(safe, 'APK file');
  if (st.size < 1024) throw new AppError('VALIDATION', 'APK file is too small to be valid');
  if (st.size > MAX_APK_BYTES) throw new AppError('VALIDATION', 'APK file exceeds the 4 GB limit');

  const fd = fs.openSync(safe, 'r');
  try {
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    if (!(head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04)) {
      throw new AppError('VALIDATION', 'File is not a valid APK (missing ZIP signature)');
    }
    // The ZIP central directory (with plain-text entry names) lives at the end of the file.
    const tailLen = Math.min(st.size, 1024 * 1024);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, st.size - tailLen);
    if (!tail.includes('AndroidManifest.xml')) {
      throw new AppError('VALIDATION', 'File is not a valid APK (AndroidManifest.xml not found)');
    }
  } finally {
    fs.closeSync(fd);
  }
  return { path: safe, size: st.size };
}

export function folderSizeBytes(dir: string, maxEntries = 200_000): number {
  let total = 0;
  let seen = 0;
  const stack = [dir];
  while (stack.length && seen < maxEntries) {
    const cur = stack.pop() as string;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      seen++;
      const full = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          /* file vanished */
        }
      }
    }
  }
  return total;
}
