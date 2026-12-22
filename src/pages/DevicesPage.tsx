import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Plus,
  Search,
  Play,
  Square,
  RotateCw,
  RefreshCw,
  Pencil,
  Trash2,
  Eye,
  LayoutGrid,
  List,
  FolderInput,
  ArrowUpDown,
} from 'lucide-react';
import { ACTIVE_STATUSES, DEVICE_STATUSES, type DeviceStatus } from '@shared/constants';
import type { DeviceDTO } from '@shared/types';
import { invoke, subscribe } from '@/services/api';
import { useApp } from '@/context/AppContext';
import { DeviceStatusBadge } from '@/components/StatusBadge';
import { DeviceModal } from '@/components/DeviceModal';
import { DeviceDetailsDrawer } from '@/components/DeviceDetailsDrawer';
import { ConfirmDialog, Modal } from '@/components/Modal';
import { errText, formatDateTime } from '@/utils/format';

export const DevicesPage: React.FC = () => {
  const { groups, settings, queue, notify, sdk } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();

  const [devices, setDevices] = useState<DeviceDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [groupId, setGroupId] = useState<string>(searchParams.get('groupId') ?? '');
  const [status, setStatus] = useState<string>('');
  const [sortBy, setSortBy] = useState<'name' | 'createdAt' | 'lastActivity'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [view, setView] = useState<'table' | 'grid'>(settings.defaultDeviceView);

  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<DeviceDTO | null>(null);
  const [detailsDevice, setDetailsDevice] = useState<DeviceDTO | null>(null);
  const [deleting, setDeleting] = useState<DeviceDTO | null>(null);
  const [alsoDeleteAvd, setAlsoDeleteAvd] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveTargetGroup, setMoveTargetGroup] = useState<number>(groups[0]?.id ?? 1);
  const [busyIds, setBusyIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    setView(settings.defaultDeviceView);
  }, [settings.defaultDeviceView]);

  useEffect(() => {
    const paramGroup = searchParams.get('groupId') ?? '';
    if (paramGroup !== groupId) setGroupId(paramGroup);
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async () => {
    try {
      const res = await invoke('devices.list', {
        search: search.trim() || undefined,
        groupId: groupId ? Number(groupId) : undefined,
        status: (status || undefined) as DeviceStatus | undefined,
        sortBy,
        sortDir,
      });
      setDevices(res.items);
      setTotal(res.total);
    } catch (err) {
      notify('error', `Failed to load devices: ${errText(err)}`);
    } finally {
      setLoading(false);
    }
  }, [search, groupId, status, sortBy, sortDir, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const offs = [
      subscribe('device.updated', (updated) => {
        setDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
        setDetailsDevice((prev) => (prev && prev.id === updated.id ? updated : prev));
      }),
      subscribe('devices.changed', () => void load()),
    ];
    return () => offs.forEach((off) => off());
  }, [load]);

  const allSelected = useMemo(
    () => devices.length > 0 && devices.every((d) => selected.has(d.id)),
    [devices, selected],
  );

  function toggleSelect(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(devices.map((d) => d.id)));
  }

  async function runSingle(id: number, fn: () => Promise<unknown>, okMsg?: string) {
    setBusyIds((prev) => new Set(prev).add(id));
    try {
      await fn();
      if (okMsg) notify('success', okMsg);
    } catch (err) {
      notify('error', errText(err));
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  async function runBulk(action: 'start' | 'stop' | 'restart' | 'refresh') {
    const ids = [...selected];
    if (!ids.length) return;
    try {
      const res = await invoke('devices.bulk', { action, ids });
      const skipNote = res.skipped.length ? ` (${res.skipped.length} skipped)` : '';
      notify(res.accepted > 0 ? 'info' : 'warning', `Bulk ${action}: ${res.accepted} queued/accepted${skipNote}.`);
      setSelected(new Set());
    } catch (err) {
      notify('error', errText(err));
    }
  }

  async function confirmMove() {
    const ids = [...selected];
    if (!ids.length) return;
    try {
      const moved = await invoke('devices.move', { ids, groupId: moveTargetGroup });
      notify('success', `Moved ${moved} device(s).`);
      setMoveOpen(false);
      setSelected(new Set());
      void load();
    } catch (err) {
      notify('error', errText(err));
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    try {
      await invoke('devices.delete', { id: deleting.id, deleteAvd: alsoDeleteAvd });
      notify('success', `Deleted profile ${deleting.name}${alsoDeleteAvd ? ' and its AVD' : ''}.`);
      setDeleting(null);
      setAlsoDeleteAvd(false);
      setSelected((prev) => {
        const next = new Set(prev);
        next.delete(deleting.id);
        return next;
      });
      void load();
    } catch (err) {
      notify('error', errText(err));
    }
  }

  const activeQueue = queue.filter((q) => q.state === 'queued' || q.state === 'starting');

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-primary">All Devices</h1>
          <p className="text-xs text-secondary">
            Showing {devices.length} of {total} registered virtual device profiles.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() =>
              void invoke('devices.refresh', {})
                .then(() => {
                  notify('info', 'Device statuses synchronized with ADB and AVD directory.');
                  void load();
                })
                .catch((e) => notify('error', errText(e)))
            }
          >
            <RefreshCw className="h-3.5 w-3.5" /> Sync All
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
          >
            <Plus className="h-4 w-4" /> New Profile
          </button>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="panel flex flex-wrap items-center gap-2.5 p-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-muted" />
          <input
            className="input-base w-full pl-8"
            placeholder="Search by device name..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <select
          className="input-base"
          value={groupId}
          onChange={(e) => {
            setGroupId(e.target.value);
            if (e.target.value) setSearchParams({ groupId: e.target.value });
            else setSearchParams({});
          }}
        >
          <option value="">All Groups</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} ({g.deviceCount})
            </option>
          ))}
        </select>

        <select className="input-base" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All Statuses</option>
          {DEVICE_STATUSES.map((st) => (
            <option key={st} value={st}>
              {st.charAt(0).toUpperCase() + st.slice(1)}
            </option>
          ))}
        </select>

        <select
          className="input-base"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'name' | 'createdAt' | 'lastActivity')}
        >
          <option value="name">Sort: Name</option>
          <option value="createdAt">Sort: Created</option>
          <option value="lastActivity">Sort: Last Activity</option>
        </select>

        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
          title="Toggle sort direction"
        >
          <ArrowUpDown className="h-3.5 w-3.5" /> {sortDir.toUpperCase()}
        </button>

        <div className="flex overflow-hidden rounded-md border border-subtle">
          <button
            type="button"
            className={`p-2 ${view === 'table' ? 'bg-blue-600/20 text-blue-400' : 'bg-surface-2 text-secondary'}`}
            onClick={() => setView('table')}
            title="Table view"
          >
            <List className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            className={`p-2 ${view === 'grid' ? 'bg-blue-600/20 text-blue-400' : 'bg-surface-2 text-secondary'}`}
            onClick={() => setView('grid')}
            title="Grid view"
          >
            <LayoutGrid className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Bulk Action Bar */}
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-500/40 bg-blue-500/10 px-4 py-2.5 text-xs">
          <span className="font-medium text-blue-300">{selected.size} device(s) selected</span>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void runBulk('start')}>
              <Play className="h-3 w-3" /> Start Selected
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={() => void runBulk('stop')}>
              <Square className="h-3 w-3" /> Stop Selected
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void runBulk('restart')}>
              <RotateCw className="h-3 w-3" /> Restart Selected
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setMoveTargetGroup(groups[0]?.id ?? 1);
                setMoveOpen(true);
              }}
            >
              <FolderInput className="h-3 w-3" /> Move to Group
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelected(new Set())}>
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Active Launch Queue */}
      {activeQueue.length > 0 && (
        <div className="panel p-3 text-xs">
          <div className="mb-2 font-semibold text-secondary">Active Launch Queue ({activeQueue.length})</div>
          <div className="flex flex-wrap gap-2">
            {queue.map((q) => (
              <span
                key={`${q.deviceId}-${q.state}`}
                className="rounded border border-subtle bg-surface-2 px-2.5 py-1 text-[11px]"
              >
                <span className="font-medium text-primary">{q.deviceName}</span>:{' '}
                <span className="text-secondary">{q.state}</span>
                {q.message && <span className="text-amber-400"> ({q.message})</span>}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Content */}
      {loading ? (
        <div className="panel p-8 text-center text-xs text-muted">Loading device registry...</div>
      ) : devices.length === 0 ? (
        <div className="panel p-8 text-center text-xs text-muted">No devices match your current filters.</div>
      ) : view === 'table' ? (
        <div className="panel overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-subtle bg-surface-2 text-[11px] uppercase tracking-wide text-muted">
                <th className="w-9 px-3 py-2.5">
                  <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select all" />
                </th>
                <th className="px-3 py-2.5">Device / AVD</th>
                <th className="px-3 py-2.5">Group</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Android</th>
                <th className="px-3 py-2.5">Hardware</th>
                <th className="px-3 py-2.5">ADB / PID</th>
                <th className="px-3 py-2.5">Last Started</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {devices.map((d) => {
                const isActive = ACTIVE_STATUSES.includes(d.status);
                const busy = busyIds.has(d.id);
                return (
                  <tr key={d.id} className="hover-surface">
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={selected.has(d.id)}
                        onChange={() => toggleSelect(d.id)}
                        aria-label={`Select ${d.name}`}
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => setDetailsDevice(d)}
                        className="text-left font-semibold text-primary hover:text-blue-400"
                      >
                        {d.name}
                      </button>
                      <div className="font-mono text-[11px] text-muted">{d.avdName}</div>
                    </td>
                    <td className="px-3 py-2.5 text-secondary">{d.groupName ?? `#${d.groupId}`}</td>
                    <td className="px-3 py-2.5">
                      <DeviceStatusBadge status={d.status} />
                      {d.lastError && (
                        <div className="mt-1 max-w-[200px] truncate text-[10px] text-red-400" title={d.lastError}>
                          {d.lastError}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-secondary">
                      v{d.androidVersion}
                      {d.apiLevel ? ` (API ${d.apiLevel})` : ''}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-secondary">
                      {d.ramMb} MB • {d.storageGb} GB
                      <div className="text-[11px] text-muted">
                        {d.resolution} @ {d.density}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-secondary">
                      <div>{d.adbSerial ?? '-'}</div>
                      <div className="text-muted">{d.processId ? `PID ${d.processId}` : ''}</div>
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-[11px] text-muted">{formatDateTime(d.lastStartedAt)}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        {!isActive ? (
                          <button
                            type="button"
                            className="btn btn-success btn-sm"
                            disabled={busy}
                            title="Start emulator"
                            onClick={() =>
                              void runSingle(d.id, () => invoke('devices.start', { id: d.id }), `Start requested for ${d.name}`)
                            }
                          >
                            <Play className="h-3 w-3" />
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={busy}
                              title="Stop emulator"
                              onClick={() =>
                                void runSingle(d.id, () => invoke('devices.stop', { id: d.id }), `Stopped ${d.name}`)
                              }
                            >
                              <Square className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy}
                              title="Restart emulator"
                              onClick={() =>
                                void runSingle(d.id, () => invoke('devices.restart', { id: d.id }), `Restarting ${d.name}`)
                              }
                            >
                              <RotateCw className="h-3 w-3" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title="View details"
                          onClick={() => setDetailsDevice(d)}
                        >
                          <Eye className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title="Edit profile"
                          onClick={() => {
                            setEditing(d);
                            setModalOpen(true);
                          }}
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm text-red-400 hover:border-red-500/40"
                          title="Delete profile"
                          disabled={isActive}
                          onClick={() => {
                            setDeleting(d);
                            setAlsoDeleteAvd(false);
                          }}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {devices.map((d) => {
            const isActive = ACTIVE_STATUSES.includes(d.status);
            const busy = busyIds.has(d.id);
            return (
              <div key={d.id} className="panel flex flex-col justify-between p-4">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={selected.has(d.id)} onChange={() => toggleSelect(d.id)} />
                      <span className="font-semibold text-primary">{d.name}</span>
                    </label>
                    <DeviceStatusBadge status={d.status} />
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-muted">{d.avdName}</div>
                  <div className="mt-3 space-y-1 text-xs text-secondary">
                    <div className="flex justify-between">
                      <span className="text-muted">Group</span>
                      <span>{d.groupName}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted">Android</span>
                      <span>
                        v{d.androidVersion} (API {d.apiLevel ?? '?'})
                      </span>
                    </div>
                    <div className="flex justify-between tabular-nums">
                      <span className="text-muted">Resources</span>
                      <span>
                        {d.ramMb} MB / {d.storageGb} GB
                      </span>
                    </div>
                    <div className="flex justify-between font-mono text-[11px]">
                      <span className="text-muted">Serial</span>
                      <span>{d.adbSerial ?? '-'}</span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-1.5 border-t border-subtle pt-3">
                  {!isActive ? (
                    <button
                      type="button"
                      className="btn btn-success btn-sm flex-1"
                      disabled={busy}
                      onClick={() =>
                        void runSingle(d.id, () => invoke('devices.start', { id: d.id }), `Start requested for ${d.name}`)
                      }
                    >
                      <Play className="h-3 w-3" /> Start
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm flex-1"
                      disabled={busy}
                      onClick={() => void runSingle(d.id, () => invoke('devices.stop', { id: d.id }), `Stopped ${d.name}`)}
                    >
                      <Square className="h-3 w-3" /> Stop
                    </button>
                  )}
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDetailsDevice(d)}>
                    Details
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setEditing(d);
                      setModalOpen(true);
                    }}
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modals & Drawers */}
      <DeviceModal
        open={modalOpen}
        editing={editing}
        groups={groups}
        defaultGroupId={settings.defaultGroupId}
        onClose={() => setModalOpen(false)}
        onSaved={(d) => {
          notify('success', editing ? `Updated ${d.name}` : `Created ${d.name}`);
          void load();
        }}
      />

      <DeviceDetailsDrawer
        device={detailsDevice}
        onClose={() => setDetailsDevice(null)}
        onChanged={() => void load()}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        danger
        title={`Delete Profile "${deleting?.name ?? ''}"?`}
        message={`This removes "${deleting?.name ?? ''}" from the Virtual Phone Farm database.\nBy default, any underlying Android AVD files on disk are preserved.`}
        confirmLabel="Delete Profile"
        onClose={() => setDeleting(null)}
        onConfirm={() => void confirmDelete()}
        extra={
          sdk?.detected && deleting?.status === 'stopped' ? (
            <label className="flex items-start gap-2 rounded border border-red-500/35 bg-red-500/10 p-2.5 text-xs text-red-300">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={alsoDeleteAvd}
                onChange={(e) => setAlsoDeleteAvd(e.target.checked)}
              />
              <span>
                Also permanently delete the underlying Android AVD files for <strong className="font-mono">{deleting.avdName}</strong> on disk.
              </span>
            </label>
          ) : null
        }
      />

      <Modal
        open={moveOpen}
        title={`Move ${selected.size} Device(s) to Group`}
        onClose={() => setMoveOpen(false)}
        widthClass="max-w-sm"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setMoveOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void confirmMove()}>
              Move Devices
            </button>
          </>
        }
      >
        <label className="block space-y-1.5 text-xs">
          <span className="font-medium text-secondary">Target Group</span>
          <select
            className="input-base w-full"
            value={moveTargetGroup}
            onChange={(e) => setMoveTargetGroup(Number(e.target.value))}
          >
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({g.deviceCount} devices)
              </option>
            ))}
          </select>
        </label>
      </Modal>
    </div>
  );
};
