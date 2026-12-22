import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { and, eq, sql, isNull } from 'drizzle-orm';
import {
  IMAGE_EXTENSIONS,
  MAX_MEDIA_BYTES,
  VIDEO_EXTENSIONS,
  type ContentStatus,
  type MediaType,
} from '@shared/constants';
import type { FolderDTO, MediaDTO, ProjectDTO } from '@shared/types';
import type { DbHandle } from '../../database/client';
import { contentFolders, contentProjects, mediaFiles } from '../../database/schema';
import { AppError, conflict, notFound } from '../../utils/errors';
import { assertSafeAbsolutePath, isPathInside, type AppPaths } from '../../utils/paths';
import type { ActivityService } from '../activity/activityService';

export function classifyMedia(filePath: string): MediaType | null {
  const ext = path.extname(filePath).toLowerCase();
  if ((VIDEO_EXTENSIONS as readonly string[]).includes(ext)) return 'video';
  if ((IMAGE_EXTENSIONS as readonly string[]).includes(ext)) return 'image';
  return null;
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 100) || 'file';
}

function isUnique(err: unknown): boolean {
  return (err as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE';
}

type MediaRow = typeof mediaFiles.$inferSelect;

export const MEDIA_PROTOCOL = 'vpf-media';

/** Private content workspace: projects, folders, imported media (copied into app storage) and metadata. */
export class ContentService {
  constructor(
    private readonly handle: DbHandle,
    private readonly paths: AppPaths,
    private readonly activity: ActivityService,
    private readonly clock: () => number = Date.now,
  ) {}

  // ---------- projects ----------
  listProjects(): ProjectDTO[] {
    const media = new Map(
      this.handle.db
        .select({ id: mediaFiles.projectId, n: sql<number>`count(*)` })
        .from(mediaFiles)
        .groupBy(mediaFiles.projectId)
        .all()
        .map((r) => [r.id, r.n]),
    );
    const folders = new Map(
      this.handle.db
        .select({ id: contentFolders.projectId, n: sql<number>`count(*)` })
        .from(contentFolders)
        .groupBy(contentFolders.projectId)
        .all()
        .map((r) => [r.id, r.n]),
    );
    return this.handle.db
      .select()
      .from(contentProjects)
      .orderBy(sql`${contentProjects.updatedAt} desc`)
      .all()
      .map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        status: p.status as ContentStatus,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        mediaCount: media.get(p.id) ?? 0,
        folderCount: folders.get(p.id) ?? 0,
      }));
  }

  getProject(id: number): ProjectDTO {
    const p = this.listProjects().find((x) => x.id === id);
    if (!p) throw notFound(`Project ${id}`);
    return p;
  }

  createProject(input: { name: string; description: string; status: ContentStatus }): ProjectDTO {
    const now = this.clock();
    try {
      const row = this.handle.db
        .insert(contentProjects)
        .values({ ...input, createdAt: now, updatedAt: now })
        .returning({ id: contentProjects.id })
        .get();
      this.activity.info('content.project', `Content project "${input.name}" created.`);
      return this.getProject(row.id);
    } catch (err) {
      if (isUnique(err)) throw conflict(`A project named "${input.name}" already exists`);
      throw err;
    }
  }

  updateProject(id: number, patch: { name?: string; description?: string; status?: ContentStatus }): ProjectDTO {
    this.getProject(id);
    try {
      this.handle.db
        .update(contentProjects)
        .set({ ...patch, updatedAt: this.clock() })
        .where(eq(contentProjects.id, id))
        .run();
    } catch (err) {
      if (isUnique(err)) throw conflict('Another project already uses that name');
      throw err;
    }
    return this.getProject(id);
  }

  deleteProject(id: number): void {
    const project = this.getProject(id);
    const files = this.handle.db.select().from(mediaFiles).where(eq(mediaFiles.projectId, id)).all();
    this.handle.db.delete(contentProjects).where(eq(contentProjects.id, id)).run();
    for (const f of files) this.removeStoredFile(f);
    this.activity.warning('content.project', `Content project "${project.name}" deleted (${files.length} file(s) removed).`);
  }

  // ---------- folders ----------
  listFolders(projectId: number): FolderDTO[] {
    const counts = new Map(
      this.handle.db
        .select({ id: mediaFiles.folderId, n: sql<number>`count(*)` })
        .from(mediaFiles)
        .where(eq(mediaFiles.projectId, projectId))
        .groupBy(mediaFiles.folderId)
        .all()
        .map((r) => [r.id, r.n]),
    );
    return this.handle.db
      .select()
      .from(contentFolders)
      .where(eq(contentFolders.projectId, projectId))
      .orderBy(contentFolders.name)
      .all()
      .map((f) => ({ id: f.id, projectId: f.projectId, name: f.name, createdAt: f.createdAt, mediaCount: counts.get(f.id) ?? 0 }));
  }

  private getFolder(id: number): FolderDTO {
    const f = this.handle.db.select().from(contentFolders).where(eq(contentFolders.id, id)).get();
    if (!f) throw notFound(`Folder ${id}`);
    return this.listFolders(f.projectId).find((x) => x.id === id) as FolderDTO;
  }

  createFolder(projectId: number, name: string): FolderDTO {
    this.getProject(projectId);
    try {
      const row = this.handle.db
        .insert(contentFolders)
        .values({ projectId, name, createdAt: this.clock() })
        .returning({ id: contentFolders.id })
        .get();
      return this.getFolder(row.id);
    } catch (err) {
      if (isUnique(err)) throw conflict(`A folder named "${name}" already exists in this project`);
      throw err;
    }
  }

  renameFolder(id: number, name: string): FolderDTO {
    this.getFolder(id);
    try {
      this.handle.db.update(contentFolders).set({ name }).where(eq(contentFolders.id, id)).run();
    } catch (err) {
      if (isUnique(err)) throw conflict(`A folder named "${name}" already exists in this project`);
      throw err;
    }
    return this.getFolder(id);
  }

  deleteFolder(id: number): void {
    this.getFolder(id);
    // media_files.folder_id is ON DELETE SET NULL, so files move back to the project root.
    this.handle.db.delete(contentFolders).where(eq(contentFolders.id, id)).run();
  }

  // ---------- media ----------
  private toDto(r: MediaRow): MediaDTO {
    let tags: string[] = [];
    try {
      const parsed: unknown = JSON.parse(r.tags);
      if (Array.isArray(parsed)) tags = parsed.filter((t): t is string => typeof t === 'string');
    } catch {
      /* corrupted tags column: treat as empty */
    }
    const sub = r.mediaType === 'video' ? 'videos' : 'images';
    return {
      id: r.id,
      projectId: r.projectId,
      folderId: r.folderId,
      filename: r.filename,
      filePath: r.filePath,
      mediaType: r.mediaType as MediaType,
      fileSize: r.fileSize,
      caption: r.caption,
      notes: r.notes,
      tags,
      status: r.status as ContentStatus,
      createdAt: r.createdAt,
      previewUrl: `${MEDIA_PROTOCOL}://local/${sub}/${encodeURIComponent(path.basename(r.filePath))}`,
    };
  }

  listMedia(projectId: number, folderId?: number | null): MediaDTO[] {
    const conds = [eq(mediaFiles.projectId, projectId)];
    if (folderId === null) conds.push(isNull(mediaFiles.folderId));
    else if (folderId !== undefined) conds.push(eq(mediaFiles.folderId, folderId));
    return this.handle.db
      .select()
      .from(mediaFiles)
      .where(and(...conds))
      .orderBy(sql`${mediaFiles.createdAt} desc`, sql`${mediaFiles.id} desc`)
      .all()
      .map((r) => this.toDto(r));
  }

  getMedia(id: number): MediaDTO {
    const r = this.handle.db.select().from(mediaFiles).where(eq(mediaFiles.id, id)).get();
    if (!r) throw notFound(`Media ${id}`);
    return this.toDto(r);
  }

  async importFiles(projectId: number, folderId: number | null, sources: string[]) {
    this.getProject(projectId);
    if (folderId !== null) {
      const f = this.getFolder(folderId);
      if (f.projectId !== projectId) throw new AppError('VALIDATION', 'Folder does not belong to this project');
    }
    const imported: MediaDTO[] = [];
    const rejected: { path: string; reason: string }[] = [];
    for (const src of sources) {
      try {
        const safe = assertSafeAbsolutePath(src, 'Media path');
        const type = classifyMedia(safe);
        if (!type) throw new AppError('VALIDATION', 'Unsupported file type');
        const st = await fs.promises.stat(safe).catch(() => null);
        if (!st || !st.isFile()) throw new AppError('NOT_FOUND', 'File does not exist');
        if (st.size === 0) throw new AppError('VALIDATION', 'File is empty');
        if (st.size > MAX_MEDIA_BYTES) throw new AppError('VALIDATION', 'File is larger than 8 GB');
        const destDir = type === 'video' ? this.paths.videosDir : this.paths.imagesDir;
        await fs.promises.mkdir(destDir, { recursive: true });
        const stored = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}-${sanitizeFileName(path.basename(safe))}`;
        const dest = path.join(destDir, stored);
        await fs.promises.copyFile(safe, dest, fs.constants.COPYFILE_EXCL);
        try {
          const row = this.handle.db
            .insert(mediaFiles)
            .values({
              projectId,
              folderId,
              filename: path.basename(safe),
              filePath: dest,
              mediaType: type,
              fileSize: st.size,
              createdAt: this.clock(),
            })
            .returning()
            .get();
          imported.push(this.toDto(row));
        } catch (dbErr) {
          await fs.promises.rm(dest, { force: true });
          throw dbErr;
        }
      } catch (err) {
        rejected.push({ path: src, reason: err instanceof Error ? err.message : String(err) });
      }
    }
    if (imported.length) {
      this.handle.db.update(contentProjects).set({ updatedAt: this.clock() }).where(eq(contentProjects.id, projectId)).run();
      this.activity.info('content.import', `${imported.length} media file(s) imported.`);
    }
    return { imported, rejected };
  }

  updateMedia(
    id: number,
    patch: { caption?: string; notes?: string; tags?: string[]; status?: ContentStatus; folderId?: number | null },
  ): MediaDTO {
    const current = this.getMedia(id);
    if (patch.folderId != null) {
      const f = this.getFolder(patch.folderId);
      if (f.projectId !== current.projectId) throw new AppError('VALIDATION', 'Folder belongs to a different project');
    }
    const set: Partial<typeof mediaFiles.$inferInsert> = {};
    if (patch.caption !== undefined) set.caption = patch.caption;
    if (patch.notes !== undefined) set.notes = patch.notes;
    if (patch.status !== undefined) set.status = patch.status;
    if (patch.folderId !== undefined) set.folderId = patch.folderId;
    if (patch.tags !== undefined) set.tags = JSON.stringify([...new Set(patch.tags.map((t) => t.trim()).filter(Boolean))]);
    if (Object.keys(set).length) this.handle.db.update(mediaFiles).set(set).where(eq(mediaFiles.id, id)).run();
    this.handle.db.update(contentProjects).set({ updatedAt: this.clock() }).where(eq(contentProjects.id, current.projectId)).run();
    return this.getMedia(id);
  }

  deleteMedia(id: number): void {
    const r = this.handle.db.select().from(mediaFiles).where(eq(mediaFiles.id, id)).get();
    if (!r) throw notFound(`Media ${id}`);
    this.handle.db.delete(mediaFiles).where(eq(mediaFiles.id, id)).run();
    this.removeStoredFile(r);
    this.activity.warning('content.delete', `Media "${r.filename}" deleted.`);
  }

  /** Resolves a preview URL path (`videos/name.mp4`) to a file, never leaving the storage directory. */
  resolvePreviewFile(urlPath: string): string | null {
    const parts = urlPath.replace(/^\/+/, '').split('/');
    if (parts.length !== 2) return null;
    const [sub, nameEnc] = parts as [string, string];
    const base = sub === 'videos' ? this.paths.videosDir : sub === 'images' ? this.paths.imagesDir : null;
    if (!base) return null;
    const name = decodeURIComponent(nameEnc);
    if (name !== path.basename(name)) return null;
    const full = path.join(base, name);
    return isPathInside(base, full) && fs.existsSync(full) ? full : null;
  }

  private removeStoredFile(r: MediaRow): void {
    const base = r.mediaType === 'video' ? this.paths.videosDir : this.paths.imagesDir;
    const target = path.join(base, path.basename(r.filePath));
    if (isPathInside(base, target)) fs.rmSync(target, { force: true });
  }
}
