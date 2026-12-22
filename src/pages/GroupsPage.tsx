import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Pencil, Trash2, ArrowRight, FolderKanban } from 'lucide-react';
import type { GroupDTO } from '@shared/types';
import { invoke } from '@/services/api';
import { useApp } from '@/context/AppContext';
import { Modal } from '@/components/Modal';
import { errText, formatDateTime } from '@/utils/format';

export const GroupsPage: React.FC = () => {
  const { groups, refreshGroups, notify } = useApp();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<GroupDTO | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  const [deleting, setDeleting] = useState<GroupDTO | null>(null);
  const [moveTargetId, setMoveTargetId] = useState<number | ''>('');

  function openCreate() {
    setEditing(null);
    setName('');
    setDescription('');
    setModalOpen(true);
  }

  function openEdit(g: GroupDTO) {
    setEditing(g);
    setName(g.name);
    setDescription(g.description);
    setModalOpen(true);
  }

  async function saveGroup(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await invoke('groups.update', { id: editing.id, name: name.trim(), description: description.trim() });
        notify('success', `Updated group "${name.trim()}"`);
      } else {
        await invoke('groups.create', { name: name.trim(), description: description.trim() });
        notify('success', `Created group "${name.trim()}"`);
      }
      setModalOpen(false);
      await refreshGroups();
    } catch (err) {
      notify('error', errText(err));
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    try {
      await invoke('groups.delete', {
        id: deleting.id,
        ...(deleting.deviceCount > 0 && moveTargetId ? { moveToGroupId: Number(moveTargetId) } : {}),
      });
      notify('success', `Deleted group "${deleting.name}"`);
      setDeleting(null);
      await refreshGroups();
    } catch (err) {
      notify('error', errText(err));
    }
  }

  const otherGroups = deleting ? groups.filter((g) => g.id !== deleting.id) : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-primary">Device Groups</h1>
          <p className="text-xs text-secondary">
            Organize virtual device profiles into logical fleets ({groups.length} groups).
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openCreate}>
          <Plus className="h-4 w-4" /> Create Group
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {groups.map((g) => (
          <div key={g.id} className="panel flex flex-col justify-between p-4">
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FolderKanban className="h-4 w-4 text-blue-400" />
                  <h2 className="text-sm font-semibold text-primary">{g.name}</h2>
                </div>
                <div className="flex items-center gap-1">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(g)} title="Rename / Edit">
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm text-red-400"
                    disabled={groups.length <= 1}
                    title={groups.length <= 1 ? 'At least one group must remain' : 'Delete group'}
                    onClick={() => {
                      setDeleting(g);
                      const fallback = groups.find((x) => x.id !== g.id);
                      setMoveTargetId(fallback ? fallback.id : '');
                    }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
              <p className="mt-1.5 text-xs text-secondary">{g.description || 'No description'}</p>

              <div className="mt-4 grid grid-cols-3 gap-2 rounded bg-surface-2 p-3 text-center text-xs">
                <div>
                  <div className="text-lg font-semibold tabular-nums text-primary">{g.deviceCount}</div>
                  <div className="text-[11px] text-muted">Total</div>
                </div>
                <div>
                  <div className="text-lg font-semibold tabular-nums text-emerald-400">{g.runningCount}</div>
                  <div className="text-[11px] text-muted">Running</div>
                </div>
                <div>
                  <div className="text-lg font-semibold tabular-nums text-secondary">{g.stoppedCount}</div>
                  <div className="text-[11px] text-muted">Stopped / Reg</div>
                </div>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-subtle pt-3 text-xs">
              <span className="text-[11px] text-muted">Created {formatDateTime(g.createdAt)}</span>
              <Link
                to={`/devices?groupId=${g.id}`}
                className="inline-flex items-center gap-1 font-medium text-blue-400 hover:underline"
              >
                View Devices <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        ))}
      </div>

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        title={editing ? `Edit Group "${editing.name}"` : 'Create Device Group'}
        onClose={() => setModalOpen(false)}
        widthClass="max-w-md"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="group-form" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Group'}
            </button>
          </>
        }
      >
        <form id="group-form" onSubmit={saveGroup} className="space-y-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-secondary">Group Name *</span>
            <input
              className="input-base w-full"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Group F"
              required
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-secondary">Description</span>
            <textarea
              className="input-base w-full"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional description of devices in this group"
            />
          </label>
        </form>
      </Modal>

      {/* Delete Modal with Mandatory Reassignment When Non-Empty */}
      <Modal
        open={Boolean(deleting)}
        title={`Delete Group "${deleting?.name ?? ''}"`}
        onClose={() => setDeleting(null)}
        widthClass="max-w-md"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDeleting(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger-solid"
              disabled={Boolean(deleting && deleting.deviceCount > 0 && !moveTargetId)}
              onClick={() => void confirmDelete()}
            >
              Delete Group
            </button>
          </>
        }
      >
        {deleting && (
          <div className="space-y-3 text-xs text-secondary">
            {deleting.deviceCount === 0 ? (
              <p>This group is empty and will be permanently deleted.</p>
            ) : (
              <>
                <p>
                  This group currently contains <strong className="text-primary">{deleting.deviceCount} device(s)</strong>.
                  Choose another group to move them to before deleting <strong>{deleting.name}</strong>:
                </p>
                <label className="block space-y-1">
                  <span className="font-medium text-primary">Move Devices To</span>
                  <select
                    className="input-base w-full"
                    value={moveTargetId}
                    onChange={(e) => setMoveTargetId(Number(e.target.value))}
                  >
                    {otherGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({g.deviceCount} devices)
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
