import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cpu, MemoryStick, HardDrive, ShieldCheck, ShieldAlert, Square, Activity } from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import type { MetricsSample } from '@shared/types';
import { invoke, subscribe } from '@/services/api';
import { useApp } from '@/context/AppContext';
import { ResourceLevelBadge } from '@/components/StatusBadge';
import { errText, formatMb, formatTimeShort, formatUptime } from '@/utils/format';

const WINDOWS = [
  { label: '5 min', minutes: 5 },
  { label: '15 min', minutes: 15 },
  { label: '1 hour', minutes: 60 },
  { label: '6 hours', minutes: 360 },
  { label: '24 hours', minutes: 1440 },
];

export const ResourceMonitorPage: React.FC = () => {
  const { metrics, settings, appInfo, notify } = useApp();
  const [minutes, setMinutes] = useState(15);
  const [history, setHistory] = useState<MetricsSample[]>([]);

  const loadHistory = useCallback(async (mins: number) => {
    try {
      setHistory(await invoke('monitoring.history', { minutes: mins }));
    } catch (err) {
      notify('error', `Failed to load resource history: ${errText(err)}`);
    }
  }, [notify]);

  useEffect(() => {
    void loadHistory(minutes);
  }, [minutes, loadHistory]);

  useEffect(() => {
    return subscribe('metrics.update', (snap) => {
      setHistory((prev) => {
        const cutoff = snap.sample.ts - minutes * 60_000;
        return [...prev.filter((p) => p.ts >= cutoff), snap.sample];
      });
    });
  }, [minutes]);

  const sample = metrics?.sample;
  const guard = metrics?.guard;
  const processes = metrics?.processes ?? [];

  const chartData = history.map((h) => ({
    time: formatTimeShort(h.ts),
    cpu: Number(h.cpuPercent.toFixed(1)),
    emuCpu: Number(h.emulatorCpuPercent.toFixed(1)),
    ram: Number(h.ramPercent.toFixed(1)),
    emuRamGb: Number((h.emulatorRamMb / 1024).toFixed(2)),
  }));

  async function stopDevice(deviceId: number, name: string) {
    try {
      await invoke('devices.stop', { id: deviceId });
      notify('success', `Stop requested for ${name}`);
    } catch (err) {
      notify('error', errText(err));
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-primary">Resource Monitor</h1>
          <p className="text-xs text-secondary">
            {appInfo ? `${appInfo.cpuModel} (${appInfo.cpuThreads} threads) • ${formatMb(appInfo.totalMemoryMb)} RAM` : 'Live host telemetry'}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {WINDOWS.map((w) => (
            <button
              key={w.minutes}
              type="button"
              onClick={() => setMinutes(w.minutes)}
              className={`btn btn-sm ${minutes === w.minutes ? 'btn-primary' : 'btn-secondary'}`}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>

      {/* Live Metric Cards */}
      <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="panel p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-medium text-secondary">
              <Cpu className="h-4 w-4 text-blue-400" /> CPU Utilization
            </span>
            {guard && <ResourceLevelBadge level={guard.cpuLevel} />}
          </div>
          <div className="mt-2 text-3xl font-semibold tabular-nums text-primary">
            {sample ? `${sample.cpuPercent.toFixed(1)}%` : '--'}
          </div>
          <div className="mt-3 space-y-1 text-xs tabular-nums text-secondary">
            <div className="flex justify-between">
              <span className="text-muted">Emulator processes CPU</span>
              <span>{sample ? `${sample.emulatorCpuPercent.toFixed(1)}%` : '0%'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Warning / Critical limits</span>
              <span>
                {settings.cpuWarningPercent}% / {settings.cpuCriticalPercent}%
              </span>
            </div>
          </div>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-medium text-secondary">
              <MemoryStick className="h-4 w-4 text-emerald-400" /> Physical Memory (RAM)
            </span>
            {guard && <ResourceLevelBadge level={guard.ramLevel} />}
          </div>
          <div className="mt-2 text-3xl font-semibold tabular-nums text-primary">
            {sample ? `${sample.ramPercent.toFixed(1)}%` : '--'}
          </div>
          <div className="mt-3 space-y-1 text-xs tabular-nums text-secondary">
            <div className="flex justify-between">
              <span className="text-muted">Used / Available / Total</span>
              <span>
                {sample ? `${formatMb(sample.ramUsedMb)} / ${formatMb(sample.ramAvailableMb)} / ${formatMb(sample.ramTotalMb)}` : '--'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Emulator processes RAM</span>
              <span>{sample ? formatMb(sample.emulatorRamMb) : '0 MB'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Warning / Critical limits</span>
              <span>
                {settings.ramWarningPercent}% / {settings.ramCriticalPercent}%
              </span>
            </div>
          </div>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-medium text-secondary">
              <HardDrive className="h-4 w-4 text-indigo-400" /> Storage
            </span>
          </div>
          <div className="mt-2 text-3xl font-semibold tabular-nums text-primary">
            {sample ? `${sample.diskPercent.toFixed(1)}%` : '--'}
          </div>
          <div className="mt-3 space-y-1 text-xs tabular-nums text-secondary">
            <div className="flex justify-between">
              <span className="text-muted">Disk Used / Free / Total</span>
              <span>
                {sample ? `${sample.diskUsedGb} / ${sample.diskAvailableGb} / ${sample.diskTotalGb} GB` : '--'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Application Data Storage</span>
              <span>{sample ? formatMb(sample.appStorageMb) : '0 MB'}</span>
            </div>
          </div>
        </div>
      </section>

      {/* Resource Guard Summary */}
      <section className="panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {guard?.level === 'ok' ? (
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-amber-400" />
            )}
            <h2 className="text-sm font-semibold text-primary">Resource Protection Guard</h2>
            {guard && <ResourceLevelBadge level={guard.level} />}
          </div>
          <Link to="/settings" className="text-xs text-blue-400 hover:underline">
            Adjust Thresholds
          </Link>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
          <GuardMetric label="Max Concurrent" value={`${settings.maxConcurrentEmulators}`} />
          <GuardMetric label="Available Slots" value={`${guard?.availableSlots ?? 0}`} />
          <GuardMetric label="Active Boots" value={`${guard?.bootingCount ?? 0} / ${guard?.maxBooting ?? 1}`} />
          <GuardMetric label="Startup Cooldown" value={`${settings.startupCooldownSec}s`} />
          <GuardMetric label="Cooldown Active" value={guard && guard.cooldownRemainingSec > 0 ? `${guard.cooldownRemainingSec}s` : 'Ready'} />
        </div>
      </section>

      {/* Historical Charts */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <h2 className="mb-3 text-sm font-semibold text-primary">CPU Utilization (%)</h2>
          <ResponsiveContainer width="100%" height={230}>
            <AreaChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
              <XAxis dataKey="time" tick={{ fontSize: 10, fill: '#8b99ad' }} minTickGap={30} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: '#8b99ad' }} width={32} />
              <Tooltip contentStyle={{ backgroundColor: '#161b24', border: '1px solid #262f3f', borderRadius: 6, fontSize: 12 }} />
              <Area type="monotone" dataKey="cpu" name="Host CPU %" stroke="#3b82f6" fill="rgba(59,130,246,0.18)" strokeWidth={2} isAnimationActive={false} />
              <Area type="monotone" dataKey="emuCpu" name="Emulator CPU %" stroke="#eab308" fill="rgba(234,179,8,0.12)" strokeWidth={1.5} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        <div className="panel p-4">
          <h2 className="mb-3 text-sm font-semibold text-primary">RAM Utilization (%)</h2>
          <ResponsiveContainer width="100%" height={230}>
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
              <XAxis dataKey="time" tick={{ fontSize: 10, fill: '#8b99ad' }} minTickGap={30} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: '#8b99ad' }} width={32} />
              <Tooltip contentStyle={{ backgroundColor: '#161b24', border: '1px solid #262f3f', borderRadius: 6, fontSize: 12 }} />
              <Line type="monotone" dataKey="ram" name="Host RAM %" stroke="#22c55e" strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Running Emulator Processes */}
      <section className="panel p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-primary">
            <Activity className="h-4 w-4 text-emerald-400" /> Running Emulator Processes ({processes.length})
          </h2>
          {metrics?.processMonitorOk === false && (
            <span className="text-xs text-amber-400">OS process monitor encountered an error (check Activity Logs)</span>
          )}
        </div>
        {processes.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted">No QEMU / Android Emulator processes are currently running.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-subtle text-[11px] uppercase text-muted">
                  <th className="py-2 pr-3">PID</th>
                  <th className="py-2 pr-3">Process</th>
                  <th className="py-2 pr-3">AVD / Device</th>
                  <th className="py-2 pr-3">Memory</th>
                  <th className="py-2 pr-3">CPU</th>
                  <th className="py-2 pr-3">Uptime</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {processes.map((p) => (
                  <tr key={p.pid} className="hover-surface">
                    <td className="py-2 pr-3 font-mono tabular-nums text-primary">{p.pid}</td>
                    <td className="py-2 pr-3 font-mono text-secondary">{p.name}</td>
                    <td className="py-2 pr-3">
                      <span className="font-medium text-primary">{p.deviceName ?? p.avdName ?? 'Unknown'}</span>
                      {p.avdName && p.deviceName && <span className="ml-1.5 font-mono text-[11px] text-muted">({p.avdName})</span>}
                    </td>
                    <td className="py-2 pr-3 tabular-nums text-primary">{formatMb(p.memoryMb)}</td>
                    <td className="py-2 pr-3 tabular-nums text-secondary">{p.cpuPercent.toFixed(1)}%</td>
                    <td className="py-2 pr-3 tabular-nums text-secondary">{formatUptime(p.uptimeSec)}</td>
                    <td className="py-2 text-right">
                      {p.deviceId && (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => void stopDevice(p.deviceId!, p.deviceName ?? `PID ${p.pid}`)}
                        >
                          <Square className="h-3 w-3" /> Stop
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
    </div>
  );
};

const GuardMetric: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded bg-surface-2 px-3 py-2">
    <div className="text-[11px] text-muted">{label}</div>
    <div className="mt-0.5 font-semibold tabular-nums text-primary">{value}</div>
  </div>
);
