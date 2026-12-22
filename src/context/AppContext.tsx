import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { DEFAULT_SETTINGS, type AppSettings } from '@shared/settings';
import type { AppInfo, GroupDTO, LaunchQueueItem, MetricsSnapshot, SdkStatus } from '@shared/types';
import { invoke, subscribe } from '@/services/api';
import { errText } from '@/utils/format';

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

interface AppContextValue {
  ready: boolean;
  appInfo: AppInfo | null;
  settings: AppSettings;
  sdk: SdkStatus | null;
  metrics: MetricsSnapshot | null;
  queue: LaunchQueueItem[];
  groups: GroupDTO[];
  toasts: Toast[];
  notify: (kind: Toast['kind'], message: string) => void;
  dismissToast: (id: number) => void;
  refreshGroups: () => Promise<void>;
  refreshSdk: () => Promise<SdkStatus | null>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [ready, setReady] = useState(false);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [sdk, setSdk] = useState<SdkStatus | null>(null);
  const [metrics, setMetrics] = useState<MetricsSnapshot | null>(null);
  const [queue, setQueue] = useState<LaunchQueueItem[]>([]);
  const [groups, setGroups] = useState<GroupDTO[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeq = useRef(1);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((kind: Toast['kind'], message: string) => {
    const id = toastSeq.current++;
    setToasts((prev) => [...prev.slice(-4), { id, kind, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, kind === 'error' ? 6500 : 4000);
  }, []);

  const refreshGroups = useCallback(async () => {
    try {
      setGroups(await invoke('groups.list'));
    } catch (err) {
      notify('error', `Failed to load groups: ${errText(err)}`);
    }
  }, [notify]);

  const refreshSdk = useCallback(async () => {
    try {
      const next = await invoke('sdk.refresh');
      setSdk(next);
      return next;
    } catch (err) {
      notify('error', `SDK detection failed: ${errText(err)}`);
      return null;
    }
  }, [notify]);

  const updateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    const next = await invoke('settings.update', patch as Record<string, unknown>);
    setSettings(next);
    return next;
  }, []);

  // Sync theme to document root.
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
  }, [settings.theme]);

  // Initial load + push event subscriptions.
  useEffect(() => {
    let active = true;
    async function loadInitial() {
      try {
        const [info, s, sdkSt, snap, q, grps] = await Promise.all([
          invoke('app.info'),
          invoke('settings.get'),
          invoke('sdk.status'),
          invoke('monitoring.snapshot'),
          invoke('devices.queue'),
          invoke('groups.list'),
        ]);
        if (!active) return;
        setAppInfo(info);
        setSettings(s);
        setSdk(sdkSt);
        setMetrics(snap);
        setQueue(q);
        setGroups(grps);
      } catch (err) {
        if (active) notify('error', `Initialization error: ${errText(err)}`);
      } finally {
        if (active) setReady(true);
      }
    }
    void loadInitial();

    const offs = [
      subscribe('metrics.update', (snap) => setMetrics(snap)),
      subscribe('sdk.changed', (st) => setSdk(st)),
      subscribe('settings.changed', (s) => setSettings(s)),
      subscribe('queue.update', (q) => setQueue(q)),
      subscribe('devices.changed', () => {
        void invoke('groups.list').then(setGroups).catch(() => undefined);
      }),
      subscribe('device.updated', () => {
        void invoke('groups.list').then(setGroups).catch(() => undefined);
      }),
    ];
    return () => {
      active = false;
      offs.forEach((off) => off());
    };
  }, [notify]);

  return (
    <AppContext.Provider
      value={{
        ready,
        appInfo,
        settings,
        sdk,
        metrics,
        queue,
        groups,
        toasts,
        notify,
        dismissToast,
        refreshGroups,
        refreshSdk,
        updateSettings,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
