import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { LOG_LEVELS, type LogLevel } from '@shared/constants';
import type { ActivityLogDTO, DeviceDTO } from '@shared/types';
import { invoke, subscribe } from '@/services/api';
import { useApp } from '@/context/AppContext';
import { LogLevelBadge } from '@/components/StatusBadge';
import { errText, formatDateTime } from '@/utils/format';

const PAGE_SIZE = 100;

export const ActivityLogsPage: React.FC = () => {
  const { notify } = useApp();
  const [logs, setLogs] = useState<ActivityLogDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [devices, setDevices] = useState<DeviceDTO[]>([]);
  const [level, setLevel] = useState<string>('');
  const [deviceId, setDeviceId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await invoke('logs.list', {
        level: (level || undefined) as LogLevel | undefined,
        deviceId: deviceId ? Number(deviceId) : undefined,
        search: search.trim() || undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      });
      setLogs(res.items);
      setTotal(res.total);
    } catch (err) {
      notify('error', `Failed to load activity logs: ${errText(err)}`);
    } finally {
      setLoading(false);
    }
  }, [level, deviceId, search, page, notify]);

  useEffect(() => {
    void invoke('devices.list', { sortBy: 'name', sortDir: 'asc' })
      .then((r) => setDevices(r.items))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    return subscribe('activity.new', (entry) => {
      if (page !== 0) return;
      if (level && entry.status !== level) return;
      if (deviceId && entry.deviceId !== Number(deviceId)) return;
      if (search.trim() && !entry.message.toLowerCase().includes(search.trim().toLowerCase())) return;
      setLogs((prev) => [entry, ...prev].slice(0, PAGE_SIZE));
      setTotal((t) => t + 1);
    });
  }, [page, level, deviceId, search]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-primary">Activity Logs</h1>
          <p className="text-xs text-secondary">{total} logged operations and system events.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void load()}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="panel flex flex-wrap items-center gap-2.5 p-3">
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={`btn btn-sm ${level === '' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => {
              setLevel('');
              setPage(0);
            }}
          >
            All
          </button>
          {LOG_LEVELS.map((lv) => (
            <button
              key={lv}
              type="button"
              className={`btn btn-sm ${level === lv ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => {
                setLevel(lv);
                setPage(0);
              }}
            >
              {lv === 'info' ? 'Information' : lv.charAt(0).toUpperCase() + lv.slice(1)}
            </button>
          ))}
        </div>

        <select
          className="input-base"
          value={deviceId}
          onChange={(e) => {
            setDeviceId(e.target.value);
            setPage(0);
          }}
        >
          <option value="">All Devices</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>

        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-muted" />
          <input
            className="input-base w-full pl-8"
            placeholder="Search log messages or actions..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        </div>
      </div>

      {/* Logs Table */}
      <div className="panel overflow-x-auto">
        {loading ? (
          <p className="p-8 text-center text-xs text-muted">Loading logs...</p>
        ) : logs.length === 0 ? (
          <p className="p-8 text-center text-xs text-muted">No activity logs match your filters.</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-subtle bg-surface-2 text-[11px] uppercase text-muted">
                <th className="px-3 py-2.5">Timestamp</th>
                <th className="px-3 py-2.5">Level</th>
                <th className="px-3 py-2.5">Device</th>
                <th className="px-3 py-2.5">Action</th>
                <th className="px-3 py-2.5">Message</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {logs.map((l) => (
                <tr key={l.id} className="hover-surface">
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] tabular-nums text-muted">
                    {formatDateTime(l.createdAt)}
                  </td>
                  <td className="px-3 py-2">
                    <LogLevelBadge level={l.status} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-secondary">
                    {l.deviceName ?? (l.deviceId ? `#${l.deviceId}` : '-')}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-muted">{l.action}</td>
                  <td className="px-3 py-2 text-primary">{l.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-secondary">
          <span>
            Page {page + 1} of {totalPages}
          </span>
          <div className="flex gap-2">
            <button type="button" className="btn btn-secondary btn-sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              Previous
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={page + 1 >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
