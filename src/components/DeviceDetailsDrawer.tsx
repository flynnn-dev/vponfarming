import React, { useCallback, useEffect, useState } from 'react';
import {
  X,
  Play,
  Square,
  RotateCw,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  Cpu,
  HardDrive,
  Trash2,
  PlusCircle,
  History,
  Terminal,
} from 'lucide-react';
import { ACTIVE_STATUSES } from '@shared/constants';
import type { ActivityLogDTO, DeviceDTO, DeviceInfoDTO, EmulatorSessionDTO, GuardDecision } from '@shared/types';
import { invoke } from '@/services/api';
import { useApp } from '@/context/AppContext';
import { DeviceStatusBadge, LogLevelBadge } from './StatusBadge';
import { ConfirmDialog } from './Modal';
import { errText, formatDateTime } from '@/utils/format';

interface DeviceDetailsDrawerProps {
  device: DeviceDTO | null;
  onClose: () => void;
  onChanged: () => void;
}

export const DeviceDetailsDrawer: React.FC<DeviceDetailsDrawerProps> = ({ device, onClose, onChanged }) => {
  const { notify, sdk } = useApp();
  const [live, setLive] = useState<DeviceDTO | null>(device);
  const [logs, setLogs] = useState<ActivityLogDTO[]>([]);
  const [sessions, setSessions] = useState<EmulatorSessionDTO[]>([]);
  const [guardDecision, setGuardDecision] = useState<GuardDecision | null>(null);
  const [adbInfo, setAdbInfo] = useState<DeviceInfoDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDeleteAvd, setConfirmDeleteAvd] = useState(false);

  const load = useCallback(async (id: number) => {
    try {
      const [d, act, sess, guard] = await Promise.all([
        invoke('devices.get', { id }),
        invoke('devices.activity', { id, limit: 40 }),
        invoke('devices.sessions', { id }),
        invoke('devices.guardCheck', { id }),
      ]);
      setLive(d);
      setLogs(act);
      setSessions(sess);
      setGuardDecision(guard);
      if (d.status === 'running') {
        invoke('devices.info', { id }).then(setAdbInfo).catch(() => setAdbInfo(null));
      } else {
        setAdbInfo(null);
      }
    } catch (err) {
      notify('error', errText(err));
    }
  }, [notify]);

  useEffect(() => {
    setLive(device);
    if (device) void load(device.id);
  }, [device, load]);

  if (!device || !live) return null;

  const isActive = ACTIVE_STATUSES.includes(live.status);

  async function runAction(label: string, fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      notify('success', label);
      await load(live!.id);
      onChanged();
    } catch (err) {
      notify('error', errText(err));
      await load(live!.id);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/55" onMouseDown={onClose}>
      <div
        className="flex h-full w-full max-w-2xl flex-col border-l border-subtle bg-sidebar shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-subtle px-5 py-4">
          <div className="flex items-center gap-3">
            <h2 className="text-base font-semibold text-primary">{live.name}</h2>
            <DeviceStatusBadge status={live.status} />
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-secondary hover-surface hover:text-primary">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Action bar */}
          <div className="flex flex-wrap items-center gap-2">
            {!isActive ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => runAction(`Start requested for ${live.name}`, () => invoke('devices.start', { id: live.id }))}
              >
                <Play className="h-3.5 w-3.5" /> Start Emulator
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={busy}
                  onClick={() => runAction(`Stopped ${live.name}`, () => invoke('devices.stop', { id: live.id }))}
                >
                  <Square className="h-3.5 w-3.5" /> Stop
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => runAction(`Restart requested for ${live.name}`, () => invoke('devices.restart', { id: live.id }))}
                >
                  <RotateCw className="h-3.5 w-3.5" /> Restart
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => runAction(`Refreshed ${live.name}`, () => invoke('devices.refresh', { id: live.id }))}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh Status
            </button>
            {live.status === 'registered' && sdk?.detected && (
              <button
                type="button"
                className="btn btn-success"
                disabled={busy}
                onClick={() => runAction(`Created AVD ${live.avdName}`, () => invoke('devices.createAvd', { id: live.id }))}
              >
                <PlusCircle className="h-3.5 w-3.5" /> Create AVD
              </button>
            )}
            {live.status === 'stopped' && sdk?.detected && (
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                onClick={() => setConfirmDeleteAvd(true)}
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete AVD on Disk
              </button>
            )}
          </div>

          {live.lastError && (
            <div className="rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">
              <div className="font-semibold text-red-400">Last Error</div>
              <p className="mt-1">{live.lastError}</p>
            </div>
          )}

          {/* Resource Guard Pre-flight */}
          {guardDecision && (
            <div className="panel p-4">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-secondary">
                {guardDecision.allowed ? (
                  <ShieldCheck className="h-4 w-4 text-emerald-400" />
                ) : (
                  <ShieldAlert className="h-4 w-4 text-amber-400" />
                )}
                Resource Guard Pre-Flight Check
              </div>
              {guardDecision.allowed ? (
                <p className="text-xs text-emerald-400">Ready to launch — all resource and SDK checks pass.</p>
              ) : (
                <ul className="space-y-1 text-xs text-amber-300">
                  {guardDecision.reasons.map((r) => (
                    <li key={r.code}>• {r.message}</li>
                  ))}
                </ul>
              )}
              {guardDecision.warnings.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-amber-400">
                  {guardDecision.warnings.map((w, i) => (
                    <li key={i}>Warning: {w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Profile Specs */}
          <div className="panel p-4">
            <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-secondary">
              <Cpu className="h-3.5 w-3.5" /> Device Specification
            </h3>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
              <div>
                <dt className="text-muted">Group</dt>
                <dd className="mt-0.5 text-primary">{live.groupName ?? `#${live.groupId}`}</dd>
              </div>
              <div>
                <dt className="text-muted">AVD Name</dt>
                <dd className="mt-0.5 font-mono text-primary">{live.avdName}</dd>
              </div>
              <div>
                <dt className="text-muted">Android Version</dt>
                <dd className="mt-0.5 text-primary">
                  Android {live.androidVersion} {live.apiLevel ? `(API ${live.apiLevel})` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Memory / Storage</dt>
                <dd className="mt-0.5 tabular-nums text-primary">
                  {live.ramMb} MB RAM / {live.storageGb} GB Disk
                </dd>
              </div>
              <div>
                <dt className="text-muted">Display</dt>
                <dd className="mt-0.5 tabular-nums text-primary">
                  {live.resolution} @ {live.density} DPI
                </dd>
              </div>
              <div>
                <dt className="text-muted">ADB Serial / PID</dt>
                <dd className="mt-0.5 font-mono text-primary">
                  {live.adbSerial ?? '-'} / {live.processId ?? '-'}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Created</dt>
                <dd className="mt-0.5 tabular-nums text-secondary">{formatDateTime(live.createdAt)}</dd>
              </div>
              <div>
                <dt className="text-muted">Last Started</dt>
                <dd className="mt-0.5 tabular-nums text-secondary">{formatDateTime(live.lastStartedAt)}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-muted">System Image</dt>
                <dd className="mt-0.5 break-all font-mono text-[11px] text-secondary">{live.systemImage}</dd>
              </div>
            </dl>
          </div>

          {/* Live ADB Info */}
          {adbInfo && (
            <div className="panel p-4">
              <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-secondary">
                <Terminal className="h-3.5 w-3.5 text-emerald-400" /> Live ADB Properties ({adbInfo.serial})
              </h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                <div>
                  <dt className="text-muted">Model</dt>
                  <dd className="text-primary">{adbInfo.model ?? '-'}</dd>
                </div>
                <div>
                  <dt className="text-muted">Manufacturer</dt>
                  <dd className="text-primary">{adbInfo.manufacturer ?? '-'}</dd>
                </div>
                <div>
                  <dt className="text-muted">Android / SDK</dt>
                  <dd className="text-primary">
                    {adbInfo.androidVersion ?? '-'} (SDK {adbInfo.sdkLevel ?? '-'})
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">Screen / Density</dt>
                  <dd className="text-primary">
                    {adbInfo.screenSize ?? '-'} / {adbInfo.screenDensity ?? '-'} dpi
                  </dd>
                </div>
              </dl>
            </div>
          )}

          {/* Sessions */}
          <div className="panel p-4">
            <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-secondary">
              <HardDrive className="h-3.5 w-3.5" /> Emulator Sessions ({sessions.length})
            </h3>
            {sessions.length === 0 ? (
              <p className="text-xs text-muted">No emulator sessions recorded yet.</p>
            ) : (
              <div className="space-y-2">
                {sessions.slice(0, 8).map((s) => (
                  <div key={s.id} className="flex items-center justify-between rounded bg-surface-2 px-3 py-2 text-xs">
                    <div>
                      <div className="tabular-nums text-primary">{formatDateTime(s.startedAt)}</div>
                      {s.errorMessage && <div className="mt-0.5 text-[11px] text-red-400">{s.errorMessage}</div>}
                    </div>
                    <span className="font-mono text-[11px] text-secondary">{s.exitStatus ?? 'active'}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Activity History */}
          <div className="panel p-4">
            <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-secondary">
              <History className="h-3.5 w-3.5" /> Device Activity History
            </h3>
            {logs.length === 0 ? (
              <p className="text-xs text-muted">No activity recorded for this device.</p>
            ) : (
              <div className="space-y-2">
                {logs.map((l) => (
                  <div key={l.id} className="flex items-start gap-2.5 border-b border-subtle pb-2 text-xs last:border-none last:pb-0">
                    <LogLevelBadge level={l.status} />
                    <div className="min-w-0 flex-1">
                      <p className="text-primary">{l.message}</p>
                      <span className="tabular-nums text-[11px] text-muted">{formatDateTime(l.createdAt)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDeleteAvd}
        danger
        busy={busy}
        title={`Delete Android AVD "${live.avdName}"?`}
        message={`This permanently removes the Android Virtual Device files for "${live.avdName}" from disk.\n\nThe registered profile "${live.name}" will remain in your database with status "Registered".`}
        confirmLabel="Delete AVD Files"
        onClose={() => setConfirmDeleteAvd(false)}
        onConfirm={() => {
          setConfirmDeleteAvd(false);
          void runAction(`Deleted AVD ${live.avdName}`, () => invoke('devices.deleteAvd', { id: live.id }));
        }}
      />
    </div>
  );
};
