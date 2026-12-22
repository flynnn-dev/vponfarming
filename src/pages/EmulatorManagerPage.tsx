import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  RefreshCw,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  PlusCircle,
  Play,
  Square,
  Cpu,
  Terminal,
  HardDrive,
} from 'lucide-react';
import { ACTIVE_STATUSES, DEFAULT_DEVICE_PROFILE } from '@shared/constants';
import type { AdbDeviceEntry, AvdInfo, DeviceDTO, SystemImageInfo } from '@shared/types';
import { invoke, subscribe } from '@/services/api';
import { useApp } from '@/context/AppContext';
import { DeviceStatusBadge } from '@/components/StatusBadge';
import { errText } from '@/utils/format';

export const EmulatorManagerPage: React.FC = () => {
  const { sdk, refreshSdk, queue, groups, settings, notify } = useApp();
  const [avds, setAvds] = useState<AvdInfo[]>([]);
  const [images, setImages] = useState<SystemImageInfo[]>([]);
  const [adbDevices, setAdbDevices] = useState<AdbDeviceEntry[]>([]);
  const [devices, setDevices] = useState<DeviceDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [filter, setFilter] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [avdList, imgList, adbList, devPage] = await Promise.all([
        invoke('sdk.avds'),
        invoke('sdk.systemImages'),
        invoke('sdk.adbDevices').catch(() => [] as AdbDeviceEntry[]),
        invoke('devices.list', { sortBy: 'name', sortDir: 'asc' }),
      ]);
      setAvds(avdList);
      setImages(imgList);
      setAdbDevices(adbList);
      setDevices(devPage.items);
    } catch (err) {
      notify('error', `Failed to load emulator state: ${errText(err)}`);
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
    const offs = [
      subscribe('device.updated', (updated) => setDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)))),
      subscribe('devices.changed', () => void load()),
      subscribe('sdk.changed', () => void load()),
    ];
    return () => offs.forEach((off) => off());
  }, [load]);

  const avdNameSet = new Set(avds.map((a) => a.name));
  const filteredDevices = devices.filter(
    (d) =>
      !filter.trim() ||
      d.name.toLowerCase().includes(filter.toLowerCase()) ||
      d.avdName.toLowerCase().includes(filter.toLowerCase()),
  );

  async function doAction(id: number, fn: () => Promise<unknown>, msg: string) {
    setBusyId(id);
    try {
      await fn();
      notify('success', msg);
      void load();
    } catch (err) {
      notify('error', errText(err));
    } finally {
      setBusyId(null);
    }
  }

  async function registerExistingAvd(a: AvdInfo) {
    const groupId = settings.defaultGroupId ?? groups[0]?.id;
    if (!groupId) {
      notify('error', 'No device group available.');
      return;
    }
    const matchingImage =
      images.find((img) => a.apiLevel != null && img.apiLevel === a.apiLevel)?.id ??
      images[0]?.id ??
      DEFAULT_DEVICE_PROFILE.systemImage;
    try {
      await invoke('devices.create', {
        name: a.name,
        avdName: a.name,
        groupId,
        androidVersion: a.apiLevel ? `API ${a.apiLevel}` : DEFAULT_DEVICE_PROFILE.androidVersion,
        apiLevel: a.apiLevel ?? DEFAULT_DEVICE_PROFILE.apiLevel,
        systemImage: matchingImage,
        ramMb: a.ramMb ?? DEFAULT_DEVICE_PROFILE.ramMb,
        storageGb: a.diskSizeMb ? Math.max(2, Math.round(a.diskSizeMb / 1024)) : DEFAULT_DEVICE_PROFILE.storageGb,
        resolution: a.resolution ?? DEFAULT_DEVICE_PROFILE.resolution,
        density: a.density ?? DEFAULT_DEVICE_PROFILE.density,
      });
      await invoke('devices.refresh', {});
      notify('success', `Registered profile "${a.name}" linked to existing AVD.`);
      void load();
    } catch (err) {
      notify('error', errText(err));
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-primary">Emulator Manager</h1>
          <p className="text-xs text-secondary">
            Official Android SDK, AVD inventory, ADB sessions, and emulator lifecycle controls.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void refreshSdk().then(() => load())}
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh SDK & ADB
          </button>
          <Link to="/settings" className="btn btn-primary">
            SDK Settings
          </Link>
        </div>
      </div>

      {/* SDK Status Panel */}
      <section className="panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle pb-3">
          <div className="flex items-center gap-2">
            {sdk?.detected ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <XCircle className="h-4 w-4 text-amber-400" />
            )}
            <h2 className="text-sm font-semibold text-primary">
              Android SDK Status — {sdk?.detected ? 'Ready' : 'Not Detected'}
            </h2>
          </div>
          <span className="text-xs text-muted">Detection source: {sdk?.source ?? 'none'}</span>
        </div>

        <dl className="mt-3 grid grid-cols-1 gap-3 text-xs md:grid-cols-2 xl:grid-cols-3">
          <InfoRow label="SDK Root" value={sdk?.sdkRoot} />
          <InfoRow label="ADB Executable" value={sdk?.adbPath ? `${sdk.adbPath} (${sdk.adbVersion ?? 'ver ?'})` : null} />
          <InfoRow
            label="Emulator Executable"
            value={sdk?.emulatorPath ? `${sdk.emulatorPath} (${sdk.emulatorVersion ?? 'ver ?'})` : null}
          />
          <InfoRow label="AVD Manager" value={sdk?.avdManagerPath} />
          <InfoRow label="AVD Home" value={sdk?.avdHome} />
          <InfoRow label="Java Runtime (for avdmanager)" value={sdk?.javaAvailable ? 'Available' : null} />
        </dl>

        {sdk && sdk.problems.length > 0 && (
          <div className="mt-4 rounded border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5" /> Missing / Attention Needed
            </div>
            <ul className="space-y-1 text-secondary">
              {sdk.problems.map((p, i) => (
                <li key={i}>• {p}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Connected ADB + Installed System Images */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-primary">
            <Terminal className="h-4 w-4 text-emerald-400" /> Connected ADB Devices ({adbDevices.length})
          </h2>
          {adbDevices.length === 0 ? (
            <p className="text-xs text-muted">No ADB devices or emulators currently connected.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {adbDevices.map((e) => (
                <div key={e.serial} className="flex items-center justify-between rounded bg-surface-2 px-3 py-2">
                  <div>
                    <div className="font-mono font-medium text-primary">{e.serial}</div>
                    <div className="text-[11px] text-muted">{e.avdName ? `AVD: ${e.avdName}` : e.isEmulator ? 'Emulator' : 'Device'}</div>
                  </div>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                      e.state === 'device'
                        ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-400'
                        : 'border-amber-500/35 bg-amber-500/15 text-amber-400'
                    }`}
                  >
                    {e.rawState}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel p-4">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-primary">
            <HardDrive className="h-4 w-4 text-blue-400" /> Installed System Images ({images.length})
          </h2>
          {images.length === 0 ? (
            <p className="text-xs text-muted">
              No Android system images found. Install one via Android Studio SDK Manager (e.g. Android 14 Google APIs x86_64).
            </p>
          ) : (
            <div className="max-h-48 space-y-1.5 overflow-y-auto text-xs">
              {images.map((img) => (
                <div key={img.id} className="flex items-center justify-between rounded bg-surface-2 px-3 py-1.5">
                  <span className="truncate font-mono text-[11px] text-primary">{img.id}</span>
                  <span className="ml-2 shrink-0 text-[11px] text-muted">
                    API {img.apiLevel} • {img.abi}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Detected AVDs on Disk */}
      <section className="panel p-4">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-primary">
          <Cpu className="h-4 w-4 text-indigo-400" /> Existing AVD Configurations on Disk ({avds.length})
        </h2>
        {avds.length === 0 ? (
          <p className="text-xs text-muted">
            No AVDs detected in {sdk?.avdHome ?? 'AVD home directory'}. Create an AVD from any profile below once the Android SDK and a system image are installed.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-subtle text-[11px] uppercase text-muted">
                  <th className="py-2 pr-3">AVD Name</th>
                  <th className="py-2 pr-3">API</th>
                  <th className="py-2 pr-3">RAM</th>
                  <th className="py-2 pr-3">Resolution</th>
                  <th className="py-2 pr-3">Linked Profile</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {avds.map((a) => {
                  const linked = devices.find((d) => d.avdName === a.name);
                  return (
                    <tr key={a.name}>
                      <td className="py-2 pr-3 font-mono font-medium text-primary">{a.name}</td>
                      <td className="py-2 pr-3 text-secondary">{a.apiLevel ? `API ${a.apiLevel}` : '-'}</td>
                      <td className="py-2 pr-3 tabular-nums text-secondary">{a.ramMb ? `${a.ramMb} MB` : '-'}</td>
                      <td className="py-2 pr-3 tabular-nums text-secondary">
                        {a.resolution ?? '-'} {a.density ? `@ ${a.density}` : ''}
                      </td>
                      <td className="py-2 pr-3 text-secondary">
                        {linked ? (
                          linked.name
                        ) : (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => void registerExistingAvd(a)}
                          >
                            <PlusCircle className="h-3 w-3" /> Register Profile
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Launch Queue */}
      {queue.length > 0 && (
        <section className="panel p-4">
          <h2 className="mb-2 text-sm font-semibold text-primary">Launch Queue</h2>
          <div className="space-y-1.5 text-xs">
            {queue.map((q) => (
              <div key={`${q.deviceId}-${q.state}`} className="flex items-center justify-between rounded bg-surface-2 px-3 py-1.5">
                <span className="font-medium text-primary">{q.deviceName}</span>
                <span className="text-secondary">
                  {q.state}
                  {q.message ? ` — ${q.message}` : ''}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Profile AVD Provisioning & Lifecycle Table */}
      <section className="panel p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-primary">Managed Profiles ({filteredDevices.length})</h2>
            <p className="text-xs text-muted">Create AVDs on demand and control emulator instances safely.</p>
          </div>
          <input
            className="input-base w-60"
            placeholder="Filter profiles..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>

        {loading ? (
          <p className="py-4 text-center text-xs text-muted">Loading...</p>
        ) : (
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-surface-2 text-[11px] uppercase text-muted">
                <tr className="border-b border-subtle">
                  <th className="px-3 py-2">Profile</th>
                  <th className="px-3 py-2">AVD on Disk</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">RAM / Disk</th>
                  <th className="px-3 py-2 text-right">Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredDevices.map((d) => {
                  const hasAvd = avdNameSet.has(d.avdName);
                  const isActive = ACTIVE_STATUSES.includes(d.status);
                  const busy = busyId === d.id;
                  return (
                    <tr key={d.id} className="hover-surface">
                      <td className="px-3 py-2">
                        <div className="font-medium text-primary">{d.name}</div>
                        <div className="font-mono text-[11px] text-muted">{d.avdName}</div>
                      </td>
                      <td className="px-3 py-2">
                        {hasAvd ? (
                          <span className="text-emerald-400">Present</span>
                        ) : (
                          <span className="text-muted">Not created</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <DeviceStatusBadge status={d.status} />
                      </td>
                      <td className="px-3 py-2 tabular-nums text-secondary">
                        {d.ramMb} MB / {d.storageGb} GB
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {!hasAvd && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy || !sdk?.avdManagerPath}
                              title={!sdk?.avdManagerPath ? 'avdmanager required' : 'Create AVD using avdmanager'}
                              onClick={() =>
                                void doAction(d.id, () => invoke('devices.createAvd', { id: d.id }), `AVD ${d.avdName} created`)
                              }
                            >
                              <PlusCircle className="h-3 w-3" /> Create AVD
                            </button>
                          )}
                          {!isActive ? (
                            <button
                              type="button"
                              className="btn btn-success btn-sm"
                              disabled={busy}
                              onClick={() =>
                                void doAction(d.id, () => invoke('devices.start', { id: d.id }), `Launch requested for ${d.name}`)
                              }
                            >
                              <Play className="h-3 w-3" /> Start
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={busy}
                              onClick={() =>
                                void doAction(d.id, () => invoke('devices.stop', { id: d.id }), `Stopped ${d.name}`)
                              }
                            >
                              <Square className="h-3 w-3" /> Stop
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

const InfoRow: React.FC<{ label: string; value: string | null | undefined }> = ({ label, value }) => (
  <div className="rounded bg-surface-2 px-3 py-2">
    <div className="text-[11px] text-muted">{label}</div>
    <div className={`mt-0.5 break-all font-mono text-[11px] ${value ? 'text-primary' : 'text-amber-400'}`}>
      {value ?? 'Not detected'}
    </div>
  </div>
);
