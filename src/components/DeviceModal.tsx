import React, { useEffect, useState } from 'react';
import { DEFAULT_DEVICE_PROFILE } from '@shared/constants';
import type { AvdInfo, DeviceDTO, GroupDTO, SystemImageInfo } from '@shared/types';
import { Modal } from './Modal';
import { invoke } from '@/services/api';
import { errText } from '@/utils/format';

interface DeviceModalProps {
  open: boolean;
  editing: DeviceDTO | null;
  groups: GroupDTO[];
  defaultGroupId: number | null;
  onClose: () => void;
  onSaved: (device: DeviceDTO) => void;
}

const RESOLUTIONS = ['1080x2400', '1080x1920', '720x1600', '720x1280', '1440x3120'];

export const DeviceModal: React.FC<DeviceModalProps> = ({ open, editing, groups, defaultGroupId, onClose, onSaved }) => {
  const [name, setName] = useState('');
  const [avdName, setAvdName] = useState('');
  const [groupId, setGroupId] = useState<number>(groups[0]?.id ?? 1);
  const [androidVersion, setAndroidVersion] = useState<string>(DEFAULT_DEVICE_PROFILE.androidVersion);
  const [apiLevel, setApiLevel] = useState<string>(String(DEFAULT_DEVICE_PROFILE.apiLevel));
  const [systemImage, setSystemImage] = useState<string>(DEFAULT_DEVICE_PROFILE.systemImage);
  const [ramMb, setRamMb] = useState<number>(DEFAULT_DEVICE_PROFILE.ramMb);
  const [storageGb, setStorageGb] = useState<number>(DEFAULT_DEVICE_PROFILE.storageGb);
  const [resolution, setResolution] = useState<string>(DEFAULT_DEVICE_PROFILE.resolution);
  const [density, setDensity] = useState<number>(DEFAULT_DEVICE_PROFILE.density);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [installedImages, setInstalledImages] = useState<SystemImageInfo[]>([]);
  const [existingAvds, setExistingAvds] = useState<AvdInfo[]>([]);

  useEffect(() => {
    if (!open) return;
    void invoke('sdk.systemImages').then(setInstalledImages).catch(() => setInstalledImages([]));
    void invoke('sdk.avds').then(setExistingAvds).catch(() => setExistingAvds([]));
    setError(null);
    if (editing) {
      setName(editing.name);
      setAvdName(editing.avdName);
      setGroupId(editing.groupId);
      setAndroidVersion(editing.androidVersion);
      setApiLevel(editing.apiLevel != null ? String(editing.apiLevel) : '');
      setSystemImage(editing.systemImage);
      setRamMb(editing.ramMb);
      setStorageGb(editing.storageGb);
      setResolution(editing.resolution);
      setDensity(editing.density);
    } else {
      setName('');
      setAvdName('');
      setGroupId(defaultGroupId ?? groups[0]?.id ?? 1);
      setAndroidVersion(DEFAULT_DEVICE_PROFILE.androidVersion);
      setApiLevel(String(DEFAULT_DEVICE_PROFILE.apiLevel));
      setSystemImage(DEFAULT_DEVICE_PROFILE.systemImage);
      setRamMb(DEFAULT_DEVICE_PROFILE.ramMb);
      setStorageGb(DEFAULT_DEVICE_PROFILE.storageGb);
      setResolution(DEFAULT_DEVICE_PROFILE.resolution);
      setDensity(DEFAULT_DEVICE_PROFILE.density);
    }
  }, [open, editing, groups, defaultGroupId]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const parsedApi = apiLevel.trim() ? Number(apiLevel) : null;
      const payload = {
        name: name.trim(),
        avdName: (avdName.trim() || name.trim()).replace(/\s+/g, '_'),
        groupId: Number(groupId),
        androidVersion: androidVersion.trim(),
        apiLevel: parsedApi,
        systemImage: systemImage.trim(),
        ramMb: Number(ramMb),
        storageGb: Number(storageGb),
        resolution: resolution.trim(),
        density: Number(density),
      };
      const saved = editing
        ? await invoke('devices.update', { id: editing.id, patch: payload })
        : await invoke('devices.create', payload);
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(errText(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title={editing ? `Edit ${editing.name}` : 'Create Virtual Device Profile'}
      subtitle="Registers a managed Android device profile in SQLite. Create or link its AVD from Emulator Manager or Device Details."
      onClose={onClose}
      widthClass="max-w-xl"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="device-profile-form" className="btn btn-primary" disabled={saving}>
            {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Profile'}
          </button>
        </>
      }
    >
      <form id="device-profile-form" onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-400">{error}</div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-secondary">Device Name *</span>
            <input
              className="input-base w-full"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. VPHONE-051"
              required
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-secondary">AVD Name (defaults to Device Name)</span>
            <input
              list="vpf-existing-avds"
              className="input-base w-full font-mono"
              value={avdName}
              onChange={(e) => setAvdName(e.target.value)}
              placeholder="VPHONE-051"
            />
            <datalist id="vpf-existing-avds">
              {existingAvds.map((a) => (
                <option key={a.name} value={a.name} />
              ))}
            </datalist>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-secondary">Group *</span>
            <select
              className="input-base w-full"
              value={groupId}
              onChange={(e) => setGroupId(Number(e.target.value))}
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-secondary">Android Ver</span>
              <input
                className="input-base w-full"
                value={androidVersion}
                onChange={(e) => setAndroidVersion(e.target.value)}
                required
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-secondary">API Level</span>
              <input
                type="number"
                className="input-base w-full tabular-nums"
                value={apiLevel}
                onChange={(e) => setApiLevel(e.target.value)}
                min={16}
                max={60}
              />
            </label>
          </div>
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-medium text-secondary">System Image ID</span>
          <input
            list="vpf-installed-images"
            className="input-base w-full font-mono text-xs"
            value={systemImage}
            onChange={(e) => setSystemImage(e.target.value)}
            required
          />
          <datalist id="vpf-installed-images">
            {installedImages.map((img) => (
              <option key={img.id} value={img.id} />
            ))}
          </datalist>
          {installedImages.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {installedImages.map((img) => (
                <button
                  key={img.id}
                  type="button"
                  onClick={() => {
                    setSystemImage(img.id);
                    setApiLevel(String(img.apiLevel));
                  }}
                  className="rounded border border-subtle bg-surface-2 px-2 py-0.5 font-mono text-[10px] text-secondary hover:border-blue-500/50 hover:text-primary"
                >
                  Use API {img.apiLevel} ({img.tag})
                </button>
              ))}
            </div>
          )}
        </label>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-secondary">RAM (MB)</span>
            <input
              type="number"
              className="input-base w-full tabular-nums"
              value={ramMb}
              onChange={(e) => setRamMb(Number(e.target.value))}
              min={512}
              max={16384}
              step={256}
              required
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-secondary">Storage (GB)</span>
            <input
              type="number"
              className="input-base w-full tabular-nums"
              value={storageGb}
              onChange={(e) => setStorageGb(Number(e.target.value))}
              min={2}
              max={256}
              required
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-secondary">Resolution</span>
            <input
              list="vpf-resolutions"
              className="input-base w-full tabular-nums"
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
              required
            />
            <datalist id="vpf-resolutions">
              {RESOLUTIONS.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-secondary">Density (DPI)</span>
            <input
              type="number"
              className="input-base w-full tabular-nums"
              value={density}
              onChange={(e) => setDensity(Number(e.target.value))}
              min={120}
              max={640}
              required
            />
          </label>
        </div>
      </form>
    </Modal>
  );
};
