import React, { useCallback, useEffect, useState } from 'react';
import { Package, Upload, Trash2, RefreshCw, Search, CheckCircle2, Terminal } from 'lucide-react';
import type { DeviceDTO, InstalledAppDTO } from '@shared/types';
import { invoke, subscribe } from '@/services/api';
import { useApp } from '@/context/AppContext';
import { ConfirmDialog } from '@/components/Modal';
import { errText, formatTimeShort } from '@/utils/format';

interface InstallLogEntry {
  ts: number;
  ok: boolean;
  message: string;
  output: string;
}

export const ApplicationsPage: React.FC = () => {
  const { notify } = useApp();
  const [runningDevices, setRunningDevices] = useState<DeviceDTO[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<number | ''>('');
  const [apps, setApps] = useState<InstalledAppDTO[]>([]);
  const [includeSystem, setIncludeSystem] = useState(false);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);

  const [apkPath, setApkPath] = useState('');
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [installing, setInstalling] = useState(false);

  const [checkPkg, setCheckPkg] = useState('');
  const [checkResult, setCheckResult] = useState<string | null>(null);
  const [uninstalling, setUninstalling] = useState<string | null>(null);
  const [actionLogs, setActionLogs] = useState<InstallLogEntry[]>([]);

  const loadRunningDevices = useCallback(async () => {
    try {
      const res = await invoke('devices.list', { status: 'running', sortBy: 'name', sortDir: 'asc' });
      setRunningDevices(res.items);
      setSelectedDeviceId((prev) => {
        if (prev && res.items.some((d) => d.id === prev)) return prev;
        return res.items[0]?.id ?? '';
      });
    } catch (err) {
      notify('error', errText(err));
    }
  }, [notify]);

  const loadApps = useCallback(async (devId: number, sys: boolean) => {
    setLoading(true);
    try {
      setApps(await invoke('apps.list', { deviceId: devId, includeSystem: sys }));
    } catch (err) {
      notify('error', errText(err));
      setApps([]);
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadRunningDevices();
    const offs = [
      subscribe('device.updated', () => void loadRunningDevices()),
      subscribe('devices.changed', () => void loadRunningDevices()),
    ];
    return () => offs.forEach((off) => off());
  }, [loadRunningDevices]);

  useEffect(() => {
    if (selectedDeviceId) void loadApps(Number(selectedDeviceId), includeSystem);
    else setApps([]);
  }, [selectedDeviceId, includeSystem, loadApps]);

  async function pickApk() {
    try {
      const files = await invoke('dialog.pick', { kind: 'apk', multi: false });
      if (files[0]) setApkPath(files[0]);
    } catch (err) {
      notify('error', errText(err));
    }
  }

  async function installApk() {
    if (!selectedDeviceId || !apkPath.trim()) return;
    setInstalling(true);
    try {
      const res = await invoke('apps.install', {
        deviceId: Number(selectedDeviceId),
        apkPath: apkPath.trim(),
        replace: replaceExisting,
      });
      setActionLogs((prev) => [{ ts: Date.now(), ok: res.ok, message: res.message, output: res.output }, ...prev.slice(0, 19)]);
      notify(res.ok ? 'success' : 'error', res.message);
      if (res.ok) void loadApps(Number(selectedDeviceId), includeSystem);
    } catch (err) {
      const msg = errText(err);
      setActionLogs((prev) => [{ ts: Date.now(), ok: false, message: msg, output: '' }, ...prev.slice(0, 19)]);
      notify('error', msg);
    } finally {
      setInstalling(false);
    }
  }

  async function runCheck() {
    if (!selectedDeviceId || !checkPkg.trim()) return;
    try {
      const res = await invoke('apps.check', { deviceId: Number(selectedDeviceId), packageName: checkPkg.trim() });
      setCheckResult(res.message);
    } catch (err) {
      setCheckResult(`Error: ${errText(err)}`);
    }
  }

  async function confirmUninstall() {
    if (!selectedDeviceId || !uninstalling) return;
    const pkg = uninstalling;
    setUninstalling(null);
    try {
      const res = await invoke('apps.uninstall', { deviceId: Number(selectedDeviceId), packageName: pkg });
      setActionLogs((prev) => [{ ts: Date.now(), ok: res.ok, message: `${pkg}: ${res.message}`, output: res.output }, ...prev.slice(0, 19)]);
      notify(res.ok ? 'success' : 'error', res.message);
      if (res.ok) void loadApps(Number(selectedDeviceId), includeSystem);
    } catch (err) {
      notify('error', errText(err));
    }
  }

  const filtered = apps.filter((a) => !search.trim() || a.packageName.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-primary">Application Manager</h1>
          <p className="text-xs text-secondary">Inspect installed Android packages and install/uninstall verified APK files on running devices.</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="input-base min-w-[210px]"
            value={selectedDeviceId}
            onChange={(e) => setSelectedDeviceId(e.target.value ? Number(e.target.value) : '')}
          >
            {runningDevices.length === 0 ? (
              <option value="">No running emulators</option>
            ) : (
              runningDevices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.adbSerial})
                </option>
              ))
            )}
          </select>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!selectedDeviceId || loading}
            onClick={() => selectedDeviceId && void loadApps(Number(selectedDeviceId), includeSystem)}
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
      </div>

      {/* APK Install & Package Check */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="panel space-y-3 p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-primary">
            <Upload className="h-4 w-4 text-blue-400" /> Install APK File
          </h2>
          <div className="flex gap-2">
            <input
              className="input-base flex-1 font-mono text-xs"
              placeholder="Select a local .apk file..."
              value={apkPath}
              onChange={(e) => setApkPath(e.target.value)}
            />
            <button type="button" className="btn btn-secondary" onClick={() => void pickApk()}>
              Browse...
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <label className="flex items-center gap-2 text-secondary">
              <input
                type="checkbox"
                checked={replaceExisting}
                onChange={(e) => setReplaceExisting(e.target.checked)}
              />
              Replace existing installation (<code className="font-mono">-r</code>)
            </label>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!selectedDeviceId || !apkPath.trim() || installing}
              onClick={() => void installApk()}
            >
              {installing ? 'Installing...' : 'Install APK'}
            </button>
          </div>
        </div>

        <div className="panel space-y-3 p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-primary">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Check Installation Status
          </h2>
          <div className="flex gap-2">
            <input
              className="input-base flex-1 font-mono text-xs"
              placeholder="e.g. com.example.myapp"
              value={checkPkg}
              onChange={(e) => setCheckPkg(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!selectedDeviceId || !checkPkg.trim()}
              onClick={() => void runCheck()}
            >
              Check
            </button>
          </div>
          {checkResult && <p className="text-xs text-primary">{checkResult}</p>}
        </div>
      </section>

      {/* Installed Packages Table */}
      <section className="panel p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-primary">
              <Package className="h-4 w-4 text-indigo-400" /> Installed Packages ({filtered.length})
            </h2>
            <label className="flex items-center gap-1.5 text-xs text-secondary">
              <input type="checkbox" checked={includeSystem} onChange={(e) => setIncludeSystem(e.target.checked)} />
              Include system packages
            </label>
          </div>
          <div className="relative w-64">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-muted" />
            <input
              className="input-base w-full pl-8"
              placeholder="Filter package name..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        {!selectedDeviceId ? (
          <p className="py-8 text-center text-xs text-muted">Start an emulator from All Devices or Emulator Manager to manage its applications.</p>
        ) : loading ? (
          <p className="py-8 text-center text-xs text-muted">Querying packages over ADB...</p>
        ) : filtered.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted">No matching packages found on this device.</p>
        ) : (
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-surface-2 text-[11px] uppercase text-muted">
                <tr className="border-b border-subtle">
                  <th className="px-3 py-2">Package Name</th>
                  <th className="px-3 py-2">Version</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filtered.map((a) => (
                  <tr key={a.packageName} className="hover-surface">
                    <td className="px-3 py-2 font-mono text-primary">{a.packageName}</td>
                    <td className="px-3 py-2 tabular-nums text-secondary">
                      {a.versionName ?? '-'}
                      {a.versionCode ? ` (${a.versionCode})` : ''}
                    </td>
                    <td className="px-3 py-2 text-muted">{a.isSystem ? 'System' : 'User'}</td>
                    <td className="px-3 py-2 text-right">
                      {!a.isSystem && (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => setUninstalling(a.packageName)}
                        >
                          <Trash2 className="h-3 w-3" /> Uninstall
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Installation Logs */}
      <section className="panel p-4">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-primary">
          <Terminal className="h-4 w-4 text-secondary" /> Installation & Action Logs
        </h2>
        {actionLogs.length === 0 ? (
          <p className="text-xs text-muted">Install or uninstall output will appear here.</p>
        ) : (
          <div className="space-y-2 text-xs">
            {actionLogs.map((entry, idx) => (
              <div key={idx} className="rounded bg-surface-2 p-2.5">
                <div className="flex items-center justify-between">
                  <span className={entry.ok ? 'font-medium text-emerald-400' : 'font-medium text-red-400'}>
                    {entry.message}
                  </span>
                  <span className="tabular-nums text-[11px] text-muted">{formatTimeShort(entry.ts)}</span>
                </div>
                {entry.output && (
                  <pre className="mt-1.5 overflow-x-auto font-mono text-[11px] text-secondary">{entry.output}</pre>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(uninstalling)}
        danger
        title="Uninstall Android Application?"
        message={`Uninstall package "${uninstalling ?? ''}" from the selected emulator?`}
        confirmLabel="Uninstall"
        onClose={() => setUninstalling(null)}
        onConfirm={() => void confirmUninstall()}
      />
    </div>
  );
};
