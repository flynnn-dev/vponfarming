import React, { useCallback, useEffect, useState } from 'react';
import {
  Plus,
  FolderPlus,
  Upload,
  Trash2,
  Film,
  Image as ImageIcon,
  Folder,
  Pencil,
  Save,
} from 'lucide-react';
import { CONTENT_STATUSES, CONTENT_STATUS_LABELS, type ContentStatus } from '@shared/constants';
import type { FolderDTO, MediaDTO, ProjectDTO } from '@shared/types';
import { invoke } from '@/services/api';
import { useApp } from '@/context/AppContext';
import { ContentStatusBadge } from '@/components/StatusBadge';
import { ConfirmDialog, Modal } from '@/components/Modal';
import { errText, formatBytes, formatDateTime } from '@/utils/format';

export const ContentWorkspacePage: React.FC = () => {
  const { notify } = useApp();
  const [projects, setProjects] = useState<ProjectDTO[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<number | null>(null);
  const [folders, setFolders] = useState<FolderDTO[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<number | 'all' | 'root'>('all');
  const [media, setMedia] = useState<MediaDTO[]>([]);
  const [selectedMedia, setSelectedMedia] = useState<MediaDTO | null>(null);

  // Project modal
  const [projectModal, setProjectModal] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectDTO | null>(null);
  const [projName, setProjName] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projStatus, setProjStatus] = useState<ContentStatus>('draft');

  // Folder modal
  const [folderModal, setFolderModal] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [renamingFolder, setRenamingFolder] = useState<FolderDTO | null>(null);

  // Delete confirms
  const [deletingProject, setDeletingProject] = useState<ProjectDTO | null>(null);
  const [deletingMedia, setDeletingMedia] = useState<MediaDTO | null>(null);

  // Media metadata form state
  const [caption, setCaption] = useState('');
  const [notes, setNotes] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [mediaStatus, setMediaStatus] = useState<ContentStatus>('draft');
  const [mediaFolderId, setMediaFolderId] = useState<string>('');
  const [savingMeta, setSavingMeta] = useState(false);

  const loadProjects = useCallback(async () => {
    try {
      const list = await invoke('projects.list');
      setProjects(list);
      setActiveProjectId((prev) => (prev && list.some((p) => p.id === prev) ? prev : list[0]?.id ?? null));
    } catch (err) {
      notify('error', errText(err));
    }
  }, [notify]);

  const loadProjectContents = useCallback(async (projectId: number, folderFilter: number | 'all' | 'root') => {
    try {
      const [fList, mList] = await Promise.all([
        invoke('folders.list', { id: projectId }),
        invoke('media.list', {
          projectId,
          ...(folderFilter === 'root' ? { folderId: null } : typeof folderFilter === 'number' ? { folderId: folderFilter } : {}),
        }),
      ]);
      setFolders(fList);
      setMedia(mList);
      setSelectedMedia((prev) => (prev ? mList.find((m) => m.id === prev.id) ?? null : null));
    } catch (err) {
      notify('error', errText(err));
    }
  }, [notify]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    if (activeProjectId) void loadProjectContents(activeProjectId, activeFolderId);
    else {
      setFolders([]);
      setMedia([]);
      setSelectedMedia(null);
    }
  }, [activeProjectId, activeFolderId, loadProjectContents]);

  useEffect(() => {
    if (!selectedMedia) return;
    setCaption(selectedMedia.caption);
    setNotes(selectedMedia.notes);
    setTagsText(selectedMedia.tags.join(', '));
    setMediaStatus(selectedMedia.status);
    setMediaFolderId(selectedMedia.folderId ? String(selectedMedia.folderId) : '');
  }, [selectedMedia]);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

  async function saveProject(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingProject) {
        await invoke('projects.update', {
          id: editingProject.id,
          name: projName.trim(),
          description: projDesc.trim(),
          status: projStatus,
        });
        notify('success', 'Project updated.');
      } else {
        const created = await invoke('projects.create', {
          name: projName.trim(),
          description: projDesc.trim(),
          status: projStatus,
        });
        setActiveProjectId(created.id);
        notify('success', `Project "${created.name}" created.`);
      }
      setProjectModal(false);
      await loadProjects();
    } catch (err) {
      notify('error', errText(err));
    }
  }

  async function saveFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProjectId) return;
    try {
      if (renamingFolder) {
        await invoke('folders.rename', { id: renamingFolder.id, name: folderName.trim() });
        notify('success', 'Folder renamed.');
      } else {
        await invoke('folders.create', { projectId: activeProjectId, name: folderName.trim() });
        notify('success', 'Folder created.');
      }
      setFolderModal(false);
      await loadProjectContents(activeProjectId, activeFolderId);
      await loadProjects();
    } catch (err) {
      notify('error', errText(err));
    }
  }

  async function importMedia() {
    if (!activeProjectId) return;
    try {
      const paths = await invoke('dialog.pick', { kind: 'media', multi: true });
      if (!paths.length) return;
      const folderId = typeof activeFolderId === 'number' ? activeFolderId : null;
      const res = await invoke('media.import', { projectId: activeProjectId, folderId, paths });
      if (res.imported.length) notify('success', `Imported ${res.imported.length} media file(s).`);
      if (res.rejected.length) notify('warning', `${res.rejected.length} file(s) skipped: ${res.rejected[0]?.reason}`);
      await loadProjectContents(activeProjectId, activeFolderId);
      await loadProjects();
    } catch (err) {
      notify('error', errText(err));
    }
  }

  async function saveMediaMeta() {
    if (!selectedMedia || !activeProjectId) return;
    setSavingMeta(true);
    try {
      const tags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const updated = await invoke('media.update', {
        id: selectedMedia.id,
        caption,
        notes,
        tags,
        status: mediaStatus,
        folderId: mediaFolderId ? Number(mediaFolderId) : null,
      });
      setSelectedMedia(updated);
      notify('success', 'Media metadata saved.');
      await loadProjectContents(activeProjectId, activeFolderId);
    } catch (err) {
      notify('error', errText(err));
    } finally {
      setSavingMeta(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-primary">Content Workspace</h1>
          <p className="text-xs text-secondary">Organize local videos, images, captions, notes, and preparation status into private projects.</p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setEditingProject(null);
            setProjName('');
            setProjDesc('');
            setProjStatus('draft');
            setProjectModal(true);
          }}
        >
          <Plus className="h-4 w-4" /> New Project
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Projects Column */}
        <div className="panel space-y-2 p-3 lg:col-span-3">
          <div className="px-1 text-xs font-semibold uppercase tracking-wide text-muted">Projects ({projects.length})</div>
          {projects.length === 0 ? (
            <p className="px-1 py-4 text-xs text-muted">Create a project to start importing media.</p>
          ) : (
            <div className="space-y-1.5">
              {projects.map((p) => (
                <div
                  key={p.id}
                  onClick={() => {
                    setActiveProjectId(p.id);
                    setActiveFolderId('all');
                  }}
                  className={`cursor-pointer rounded-md border p-2.5 text-xs transition-colors ${
                    activeProjectId === p.id
                      ? 'border-blue-500/40 bg-blue-500/12'
                      : 'border-transparent bg-surface-2 hover-surface'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-primary">{p.name}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        className="rounded p-0.5 text-muted hover:text-primary"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingProject(p);
                          setProjName(p.name);
                          setProjDesc(p.description);
                          setProjStatus(p.status);
                          setProjectModal(true);
                        }}
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        className="rounded p-0.5 text-muted hover:text-red-400"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeletingProject(p);
                        }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between">
                    <ContentStatusBadge status={p.status} />
                    <span className="tabular-nums text-[11px] text-muted">{p.mediaCount} files</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Media Workspace Column */}
        <div className="space-y-4 lg:col-span-9">
          {!activeProject ? (
            <div className="panel p-10 text-center text-xs text-muted">Select or create a content project to manage folders and media.</div>
          ) : (
            <>
              <div className="panel p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-primary">{activeProject.name}</h2>
                      <ContentStatusBadge status={activeProject.status} />
                    </div>
                    {activeProject.description && <p className="mt-0.5 text-xs text-secondary">{activeProject.description}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setRenamingFolder(null);
                        setFolderName('');
                        setFolderModal(true);
                      }}
                    >
                      <FolderPlus className="h-3.5 w-3.5" /> New Folder
                    </button>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => void importMedia()}>
                      <Upload className="h-3.5 w-3.5" /> Import Media
                    </button>
                  </div>
                </div>

                {/* Folder Pills */}
                <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-subtle pt-3 text-xs">
                  <button
                    type="button"
                    className={`btn btn-sm ${activeFolderId === 'all' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setActiveFolderId('all')}
                  >
                    All Files
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${activeFolderId === 'root' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setActiveFolderId('root')}
                  >
                    Unfiled
                  </button>
                  {folders.map((f) => (
                    <div key={f.id} className="inline-flex items-center overflow-hidden rounded-md border border-subtle">
                      <button
                        type="button"
                        className={`flex items-center gap-1.5 px-2.5 py-1 text-xs ${
                          activeFolderId === f.id ? 'bg-blue-600 text-white' : 'bg-surface-2 text-primary hover-surface'
                        }`}
                        onClick={() => setActiveFolderId(f.id)}
                      >
                        <Folder className="h-3 w-3" /> {f.name} ({f.mediaCount})
                      </button>
                      <button
                        type="button"
                        className="bg-surface-2 px-1.5 py-1 text-muted hover:text-primary"
                        title="Rename folder"
                        onClick={() => {
                          setRenamingFolder(f);
                          setFolderName(f.name);
                          setFolderModal(true);
                        }}
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        className="bg-surface-2 px-1.5 py-1 text-muted hover:text-red-400"
                        title="Delete folder (files move to Unfiled)"
                        onClick={() =>
                          void invoke('folders.delete', { id: f.id })
                            .then(() => {
                              if (activeFolderId === f.id) setActiveFolderId('all');
                              void loadProjectContents(activeProject.id, 'all');
                              notify('info', `Folder "${f.name}" deleted.`);
                            })
                            .catch((e) => notify('error', errText(e)))
                        }
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                {/* Media Grid */}
                <div className={`space-y-3 ${selectedMedia ? 'xl:col-span-7' : 'xl:col-span-12'}`}>
                  {media.length === 0 ? (
                    <div className="panel p-8 text-center text-xs text-muted">
                      No media files here yet. Click "Import Media" to add videos or images.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {media.map((m) => (
                        <div
                          key={m.id}
                          onClick={() => setSelectedMedia(m)}
                          className={`panel cursor-pointer overflow-hidden transition-colors ${
                            selectedMedia?.id === m.id ? 'border-blue-500' : 'hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <div className="flex h-36 items-center justify-center overflow-hidden bg-black/50">
                            {m.mediaType === 'image' ? (
                              <img src={m.previewUrl} alt={m.filename} className="h-full w-full object-cover" />
                            ) : (
                              <video src={m.previewUrl} className="h-full w-full object-cover" muted preload="metadata" />
                            )}
                          </div>
                          <div className="space-y-1.5 p-2.5 text-xs">
                            <div className="flex items-center gap-1.5">
                              {m.mediaType === 'video' ? (
                                <Film className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                              ) : (
                                <ImageIcon className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                              )}
                              <span className="truncate font-medium text-primary" title={m.filename}>
                                {m.filename}
                              </span>
                            </div>
                            <div className="flex items-center justify-between">
                              <ContentStatusBadge status={m.status} />
                              <span className="tabular-nums text-[11px] text-muted">{formatBytes(m.fileSize)}</span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Selected Media Preview & Editor */}
                {selectedMedia && (
                  <div className="panel space-y-3 p-4 xl:col-span-5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="truncate text-sm font-semibold text-primary" title={selectedMedia.filename}>
                        {selectedMedia.filename}
                      </h3>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => setDeletingMedia(selectedMedia)}
                      >
                        <Trash2 className="h-3 w-3" /> Delete
                      </button>
                    </div>

                    <div className="overflow-hidden rounded bg-black">
                      {selectedMedia.mediaType === 'image' ? (
                        <img src={selectedMedia.previewUrl} alt={selectedMedia.filename} className="max-h-60 w-full object-contain" />
                      ) : (
                        <video src={selectedMedia.previewUrl} controls className="max-h-60 w-full" />
                      )}
                    </div>

                    <div className="text-[11px] text-muted">
                      {selectedMedia.mediaType.toUpperCase()} • {formatBytes(selectedMedia.fileSize)} • Imported{' '}
                      {formatDateTime(selectedMedia.createdAt)}
                    </div>

                    <div className="space-y-2.5 text-xs">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block space-y-1">
                          <span className="text-secondary">Status</span>
                          <select
                            className="input-base w-full"
                            value={mediaStatus}
                            onChange={(e) => setMediaStatus(e.target.value as ContentStatus)}
                          >
                            {CONTENT_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {CONTENT_STATUS_LABELS[st]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="block space-y-1">
                          <span className="text-secondary">Folder</span>
                          <select
                            className="input-base w-full"
                            value={mediaFolderId}
                            onChange={(e) => setMediaFolderId(e.target.value)}
                          >
                            <option value="">Unfiled</option>
                            {folders.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <label className="block space-y-1">
                        <span className="text-secondary">Caption</span>
                        <textarea
                          className="input-base w-full"
                          rows={2}
                          value={caption}
                          onChange={(e) => setCaption(e.target.value)}
                          placeholder="Draft caption..."
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-secondary">Notes</span>
                        <textarea
                          className="input-base w-full"
                          rows={2}
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                          placeholder="Production or testing notes..."
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-secondary">Tags (comma-separated)</span>
                        <input
                          className="input-base w-full"
                          value={tagsText}
                          onChange={(e) => setTagsText(e.target.value)}
                          placeholder="demo, release-v1, android14"
                        />
                      </label>

                      <button
                        type="button"
                        className="btn btn-primary w-full"
                        disabled={savingMeta}
                        onClick={() => void saveMediaMeta()}
                      >
                        <Save className="h-3.5 w-3.5" /> {savingMeta ? 'Saving...' : 'Save Metadata'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Project Modal */}
      <Modal
        open={projectModal}
        title={editingProject ? 'Edit Content Project' : 'New Content Project'}
        onClose={() => setProjectModal(false)}
        widthClass="max-w-md"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setProjectModal(false)}>
              Cancel
            </button>
            <button type="submit" form="content-project-form" className="btn btn-primary">
              Save
            </button>
          </>
        }
      >
        <form id="content-project-form" onSubmit={saveProject} className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="text-secondary">Project Name *</span>
            <input className="input-base w-full" value={projName} onChange={(e) => setProjName(e.target.value)} required />
          </label>
          <label className="block space-y-1">
            <span className="text-secondary">Description</span>
            <textarea className="input-base w-full" rows={2} value={projDesc} onChange={(e) => setProjDesc(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="text-secondary">Status</span>
            <select
              className="input-base w-full"
              value={projStatus}
              onChange={(e) => setProjStatus(e.target.value as ContentStatus)}
            >
              {CONTENT_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {CONTENT_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </label>
        </form>
      </Modal>

      {/* Folder Modal */}
      <Modal
        open={folderModal}
        title={renamingFolder ? 'Rename Folder' : 'Create Folder'}
        onClose={() => setFolderModal(false)}
        widthClass="max-w-sm"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setFolderModal(false)}>
              Cancel
            </button>
            <button type="submit" form="folder-form" className="btn btn-primary">
              Save
            </button>
          </>
        }
      >
        <form id="folder-form" onSubmit={saveFolder} className="space-y-2 text-xs">
          <label className="block space-y-1">
            <span className="text-secondary">Folder Name *</span>
            <input className="input-base w-full" value={folderName} onChange={(e) => setFolderName(e.target.value)} required />
          </label>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deletingProject)}
        danger
        title={`Delete Project "${deletingProject?.name ?? ''}"?`}
        message="This permanently removes the project and all imported media copies inside it."
        confirmLabel="Delete Project"
        onClose={() => setDeletingProject(null)}
        onConfirm={() => {
          if (!deletingProject) return;
          const id = deletingProject.id;
          setDeletingProject(null);
          void invoke('projects.delete', { id })
            .then(() => {
              notify('success', 'Project deleted.');
              void loadProjects();
            })
            .catch((e) => notify('error', errText(e)));
        }}
      />

      <ConfirmDialog
        open={Boolean(deletingMedia)}
        danger
        title="Delete Imported Media File?"
        message={`Permanently delete "${deletingMedia?.filename ?? ''}" from application storage?`}
        confirmLabel="Delete Media"
        onClose={() => setDeletingMedia(null)}
        onConfirm={() => {
          if (!deletingMedia || !activeProjectId) return;
          const id = deletingMedia.id;
          setDeletingMedia(null);
          void invoke('media.delete', { id })
            .then(() => {
              setSelectedMedia(null);
              notify('success', 'Media deleted.');
              void loadProjectContents(activeProjectId, activeFolderId);
              void loadProjects();
            })
            .catch((e) => notify('error', errText(e)));
        }}
      />
    </div>
  );
};
