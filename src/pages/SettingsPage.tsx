import React, { useCallback, useEffect, useState } from 'react';
import {
  Save,
  RefreshCw,
  FolderOpen,
  Database,
  Shield,
  Sliders,
  Terminal,
  RotateCcw,
  Download,
} from 'lucide-react';
import type { AppSettings } from '@shared/settings';
import type { BackupFileDTO } from '@shared/types';
import { invoke } from '@/services/api';
import { useApp } from '@/context/AppContext';
import { ConfirmDialog } from '@/components/Modal';
import { errText, formatBytes, formatDateTime } from '@/utils/format';

export const SettingsPage: React.FC = () => {
  const { settings, updateSettings, sdk, refreshSdk, groups, appInfo, notify } = useApp();
  const [form, setForm] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [backups, setBackups] = useState<BackupFileDTO[]>([]);
  const [restoring, setRestoring] = useState<BackupFileDTO | null>(null);
  const [creatingBackup, setCreatingBackup] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const loadBackups = useCallback(async () => {
    try {
      setBackups(await invoke('backup.list'));
    } catch (err) {
      notify('error', errText(err));
    }
  }, [notify]);

  useEffect(() => {
    void loadBackups();
  }, [loadBackups]);

  function setField<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await updateSettings(form);
      notify('success', 'Settings saved and validated.');
    } catch (err) {
      notify('error', errText(err));
    } finally {
      setSaving(false);
    }
  }

  async function pickPath(field: 'sdkRoot' | 'adbPath' | 'emulatorPath', kind: 'sdkDir' | 'executable') {
    try {
      const picked = await invoke('dialog.pick', { kind, multi: false });
      if (picked[0]) setField(field, picked[0]);
    } catch (err) {
      notify('error', errText(err));
    }
  }

  async function createBackup() {
    setCreatingBackup(true);
    try {
      const b = await invoke('backup.create');
      notify('success', `Backup created: ${b.name}`);
      await loadBackups();
    } catch (err) {
      notify('error', errText(err));
    } finally {
      setCreatingBackup(false);
    }
  }

  async function confirmRestore() {
    if (!restoring) return;
    const name = restoring.name;
    setRestoring(null);
    try {
      await invoke('backup.restore', { name });
      notify('warning', `Restore scheduled from ${name}. Application will restart momentarily...`);
    } catch (err) {
      notify('error', errText(err));
    }
  }

  async function relocateDatabase() {
    try {
      const dirs = await invoke('dialog.pick', { kind: 'dir', multi: false });
      if (!dirs[0]) return;
      const res = await invoke('backup.relocate', { dir: dirs[0] });
      notify('warning', `Database copied to ${res.newPath}. Restarting application...`);
    } catch (err) {
      notify('error', errText(err));
    }
  }

  return (
    <form onSubmit={save} className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-primary">Settings</h1>
          <p className="text-xs text-secondary">Configure Android SDK paths, resource safety limits, UI preferences, and database backups.</p>
        </div>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          <Save className="h-4 w-4" /> {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </div>

      {/* Android SDK */}
      <section className="panel space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle pb-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-primary">
            <Terminal className="h-4 w-4 text-blue-400" /> Android SDK Configuration
          </h2>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              void refreshSdk().then((st) => {
                if (st) notify(st.detected ? 'success' : 'warning', st.detected ? 'Android SDK detected.' : 'Android SDK not found.');
              })
            }
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh SDK Detection
          </button>
        </div>

        <p className="text-xs text-muted">
          Leave fields blank to use automatic environment detection (<code className="font-mono">ANDROID_SDK_ROOT</code>,{' '}
          <code className="font-mono">ANDROID_HOME</code>, or default Android Studio install path).
        </p>

        <div className="space-y-3 text-xs">
          <PathField
            label="Android SDK Directory"
            value={form.sdkRoot}
            detected={sdk?.sdkRoot}
            onChange={(v) => setField('sdkRoot', v)}
            onBrowse={() => void pickPath('sdkRoot', 'sdkDir')}
          />
          <PathField
            label="ADB Executable (optional override)"
            value={form.adbPath}
            detected={sdk?.adbPath}
            onChange={(v) => setField('adbPath', v)}
            onBrowse={() => void pickPath('adbPath', 'executable')}
          />
          <PathField
            label="Emulator Executable (optional override)"
            value={form.emulatorPath}
            detected={sdk?.emulatorPath}
            onChange={(v) => setField('emulatorPath', v)}
            onBrowse={() => void pickPath('emulatorPath', 'executable')}
          />
        </div>
      </section>

      {/* Resource Management */}
      <section className="panel space-y-4 p-4">
        <h2 className="flex items-center gap-2 border-b border-subtle pb-3 text-sm font-semibold text-primary">
          <Shield className="h-4 w-4 text-emerald-400" /> Resource Protection & Emulator Limits
        </h2>
        <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <NumField
            label="Max Concurrent Emulators"
            value={form.maxConcurrentEmulators}
            min={1}
            max={16}
            onChange={(v) => setField('maxConcurrentEmulators', v)}
          />
          <NumField
            label="Startup Cooldown (sec)"
            value={form.startupCooldownSec}
            min={0}
            max={900}
            onChange={(v) => setField('startupCooldownSec', v)}
          />
          <NumField
            label="Boot Timeout (sec)"
            value={form.bootTimeoutSec}
            min={30}
            max={1800}
            onChange={(v) => setField('bootTimeoutSec', v)}
          />
          <label className="block space-y-1">
            <span className="font-medium text-secondary">Emulator GPU Mode</span>
            <select
              className="input-base w-full"
              value={form.emulatorGpu}
              onChange={(e) => setField('emulatorGpu', e.target.value as AppSettings['emulatorGpu'])}
            >
              <option value="auto">Auto</option>
              <option value="host">Host GPU (RTX / Hardware)</option>
              <option value="angle_indirect">ANGLE Indirect</option>
              <option value="swiftshader_indirect">SwiftShader (Software)</option>
            </select>
          </label>
          <NumField
            label="RAM Warning Threshold (%)"
            value={form.ramWarningPercent}
            min={10}
            max={99}
            onChange={(v) => setField('ramWarningPercent', v)}
          />
          <NumField
            label="RAM Critical Threshold (%)"
            value={form.ramCriticalPercent}
            min={15}
            max={100}
            onChange={(v) => setField('ramCriticalPercent', v)}
          />
          <NumField
            label="CPU Warning Threshold (%)"
            value={form.cpuWarningPercent}
            min={10}
            max={99}
            onChange={(v) => setField('cpuWarningPercent', v)}
          />
          <NumField
            label="CPU Critical Threshold (%)"
            value={form.cpuCriticalPercent}
            min={15}
            max={100}
            onChange={(v) => setField('cpuCriticalPercent', v)}
          />
        </div>
        <div className="flex flex-wrap gap-6 text-xs text-secondary">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.emulatorHeadless}
              onChange={(e) => setField('emulatorHeadless', e.target.checked)}
            />
            Launch emulators headless (<code className="font-mono">-no-window</code>)
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.emulatorColdBoot}
              onChange={(e) => setField('emulatorColdBoot', e.target.checked)}
            />
            Force cold boot (<code className="font-mono">-no-snapshot-load</code>)
          </label>
        </div>
      </section>

      {/* Interface */}
      <section className="panel space-y-4 p-4">
        <h2 className="flex items-center gap-2 border-b border-subtle pb-3 text-sm font-semibold text-primary">
          <Sliders className="h-4 w-4 text-indigo-400" /> Interface Preferences
        </h2>
        <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <label className="block space-y-1">
            <span className="font-medium text-secondary">Theme</span>
            <select
              className="input-base w-full"
              value={form.theme}
              onChange={(e) => setField('theme', e.target.value as AppSettings['theme'])}
            >
              <option value="dark">Dark Charcoal</option>
              <option value="light">Light</option>
            </select>
          </label>
          <NumField
            label="Dashboard Refresh (ms)"
            value={form.refreshIntervalMs}
            min={2000}
            max={60000}
            step={500}
            onChange={(v) => setField('refreshIntervalMs', v)}
          />
          <label className="block space-y-1">
            <span className="font-medium text-secondary">Default Device Group</span>
            <select
              className="input-base w-full"
              value={form.defaultGroupId ?? ''}
              onChange={(e) => setField('defaultGroupId', e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">First available group</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-secondary">Default Device View</span>
            <select
              className="input-base w-full"
              value={form.defaultDeviceView}
              onChange={(e) => setField('defaultDeviceView', e.target.value as AppSettings['defaultDeviceView'])}
            >
              <option value="table">Table View</option>
              <option value="grid">Grid View</option>
            </select>
          </label>
        </div>
      </section>

      {/* Database & Backups */}
      <section className="panel space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle pb-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-primary">
            <Database className="h-4 w-4 text-amber-400" /> Database & Backups
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void invoke('app.revealDataDir').catch((e) => notify('error', errText(e)))}
            >
              <FolderOpen className="h-3.5 w-3.5" /> Open Data Folder
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void relocateDatabase()}>
              Change Location...
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={creatingBackup}
              onClick={() => void createBackup()}
            >
              <Download className="h-3.5 w-3.5" /> {creatingBackup ? 'Backing up...' : 'Backup Database Now'}
            </button>
          </div>
        </div>

        <div className="rounded bg-surface-2 px-3 py-2 text-xs">
          <div className="text-[11px] text-muted">Active SQLite Database Path</div>
          <div className="mt-0.5 break-all font-mono text-primary">{appInfo?.dbPath ?? '-'}</div>
        </div>

        <div>
          <div className="mb-2 text-xs font-medium text-secondary">Available Backups ({backups.length})</div>
          {backups.length === 0 ? (
            <p className="text-xs text-muted">No backups created yet.</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] rounded border border-subtle">
              {backups.map((b) => (
                <div key={b.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div>
                    <div className="font-mono text-primary">{b.name}</div>
                    <div className="text-[11px] text-muted">
                      {formatBytes(b.size)} • {formatDateTime(b.createdAt)}
                    </div>
                  </div>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRestoring(b)}>
                    <RotateCcw className="h-3 w-3" /> Restore
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(restoring)}
        danger
        title="Restore Database Backup?"
        message={`Restore from "${restoring?.name ?? ''}"?\n\nA safety snapshot of your current database will be taken automatically, then Virtual Phone Farm will restart to load the restored database.`}
        confirmLabel="Restore & Restart"
        onClose={() => setRestoring(null)}
        onConfirm={() => void confirmRestore()}
      />
    </form>
  );
};

const PathField: React.FC<{
  label: string;
  value: string;
  detected: string | null | undefined;
  onChange: (v: string) => void;
  onBrowse: () => void;
}> = ({ label, value, detected, onChange, onBrowse }) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between">
      <span className="font-medium text-secondary">{label}</span>
      <span className="text-[11px] text-muted">Detected: {detected ?? 'None'}</span>
    </div>
    <div className="flex gap-2">
      <input
        className="input-base flex-1 font-mono text-xs"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Auto-detect"
      />
      <button type="button" className="btn btn-secondary" onClick={onBrowse}>
        Browse...
      </button>
    </div>
  </div>
);

const NumField: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}> = ({ label, value, min, max, step = 1, onChange }) => (
  <label className="block space-y-1">
    <span className="font-medium text-secondary">{label}</span>
    <input
      type="number"
      className="input-base w-full tabular-nums"
      value={value}
      min={min}
      max={max}
      step={step}
      onChange={(e) => onChange(Number(e.target.value))}
      required
    />
  </label>
);
