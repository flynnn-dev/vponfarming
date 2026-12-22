import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Smartphone,
  PlayCircle,
  StopCircle,
  Loader2,
  AlertOctagon,
  Layers,
  Cpu,
  MemoryStick,
  HardDrive,
  Activity,
  AlertTriangle,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import type { DashboardSummary, MetricsSample } from '@shared/types';
import { invoke, subscribe } from '@/services/api';
import { useApp } from '@/context/AppContext';
import { LogLevelBadge, ResourceLevelBadge } from '@/components/StatusBadge';
import { errText, formatDateTime, formatMb, formatTimeShort } from '@/utils/format';

const STATUS_COLORS: Record<string, string> = {
  Running: '#22c55e',
  Starting: '#3b82f6',
  Booting: '#eab308',
  Stopping: '#f59e0b',
  Stopped: '#64748b',
  Registered: '#52525b',
  Error: '#ef4444',
  Unknown: '#71717a',
};

export const OverviewPage: React.FC = () => {
  const { metrics, sdk, notify } = useApp();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [history, setHistory] = useState<MetricsSample[]>([]);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    try {
      const [sum, hist] = await Promise.all([
        invoke('dashboard.summary'),
        invoke('monitoring.history', { minutes: 15 }),
      ]);
      setSummary(sum);
      setHistory(hist);
    } catch (err) {
      notify('error', `Failed to load dashboard: ${errText(err)}`);
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadData();
    const offs = [
      subscribe('device.updated', () => void invoke('dashboard.summary').then(setSummary).catch(() => undefined)),
      subscribe('devices.changed', () => void invoke('dashboard.summary').then(setSummary).catch(() => undefined)),
      subscribe('activity.new', (entry) => {
        setSummary((prev) =>
          prev ? { ...prev, recentActivity: [entry, ...prev.recentActivity].slice(0, 15) } : prev,
        );
      }),
      subscribe('metrics.update', (snap) => {
        setHistory((prev) => [...prev.slice(-179), snap.sample]);
        setSummary((prev) =>
          prev ? { ...prev, availableSlots: snap.guard.availableSlots, maxRunning: snap.guard.maxRunning } : prev,
        );
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [loadData]);

  const sample = metrics?.sample;
  const guard = metrics?.guard;

  const chartData = history.map((h) => ({
    time: formatTimeShort(h.ts),
    cpu: Number(h.cpuPercent.toFixed(1)),
    ram: Number(h.ramPercent.toFixed(1)),
    emulators: h.emulatorCount,
  }));

  const distribution = summary
    ? [
        { name: 'Running', value: summary.running },
        { name: 'Starting', value: summary.starting },
        { name: 'Booting', value: summary.booting },
        { name: 'Stopping', value: summary.stopping },
        { name: 'Stopped', value: summary.stopped },
        { name: 'Registered', value: summary.registered },
        { name: 'Error', value: summary.error },
        { name: 'Unknown', value: summary.unknown },
      ].filter((d) => d.value > 0)
    : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-primary">Overview Dashboard</h1>
          <p className="text-xs text-secondary">Real-time device fleet status, hardware telemetry, and recent operations.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void loadData()}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {sdk && !sdk.detected && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <div className="font-semibold text-amber-300">Android SDK Not Detected</div>
              <p className="mt-0.5 text-secondary">
                {sdk.problems[0] ?? 'Install Android Studio / SDK Platform-Tools & Emulator or set the SDK directory in Settings.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/emulators" className="btn btn-secondary btn-sm">
              Emulator Manager
            </Link>
            <Link to="/settings" className="btn btn-primary btn-sm">
              Configure SDK
            </Link>
          </div>
        </div>
      )}

      {/* Device Statistics Cards */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7">
        <StatCard
          label="Total Devices"
          value={summary?.total ?? (loading ? '...' : 0)}
          icon={<Smartphone className="h-4 w-4 text-blue-400" />}
        />
        <StatCard
          label="Running"
          value={summary?.running ?? 0}
          accent="text-emerald-400"
          icon={<PlayCircle className="h-4 w-4 text-emerald-400" />}
        />
        <StatCard
          label="Stopped / Reg"
          value={summary ? summary.stopped + summary.registered : 0}
          sub={summary ? `${summary.stopped} avd • ${summary.registered} reg` : undefined}
          icon={<StopCircle className="h-4 w-4 text-slate-400" />}
        />
        <StatCard
          label="Starting"
          value={summary?.starting ?? 0}
          accent="text-blue-400"
          icon={<Loader2 className="h-4 w-4 text-blue-400" />}
        />
        <StatCard
          label="Booting"
          value={summary?.booting ?? 0}
          accent="text-amber-400"
          icon={<Activity className="h-4 w-4 text-amber-400" />}
        />
        <StatCard
          label="Errors"
          value={summary?.error ?? 0}
          accent={summary && summary.error > 0 ? 'text-red-400' : undefined}
          icon={<AlertOctagon className="h-4 w-4 text-red-400" />}
        />
        <StatCard
          label="Available Slots"
          value={summary ? `${summary.availableSlots} / ${summary.maxRunning}` : '--'}
          accent={summary && summary.availableSlots === 0 ? 'text-amber-400' : 'text-emerald-400'}
          icon={<Layers className="h-4 w-4 text-blue-400" />}
        />
      </section>

      {/* System Monitoring Strip */}
      <section className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <div className="panel p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-medium text-secondary">
              <Cpu className="h-4 w-4 text-blue-400" /> CPU Usage
            </span>
            {guard && <ResourceLevelBadge level={guard.cpuLevel} />}
          </div>
          <div className="mt-2 text-2xl font-semibold tabular-nums text-primary">
            {sample ? `${sample.cpuPercent.toFixed(1)}%` : '--'}
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded bg-surface-2">
            <div
              className={`h-full ${
                guard?.cpuLevel === 'critical' ? 'bg-red-500' : guard?.cpuLevel === 'warning' ? 'bg-amber-500' : 'bg-blue-500'
              }`}
              style={{ width: `${Math.min(100, sample?.cpuPercent ?? 0)}%` }}
            />
          </div>
          <p className="mt-1.5 text-[11px] tabular-nums text-muted">
            Emulator CPU: {sample ? `${sample.emulatorCpuPercent.toFixed(1)}%` : '0%'}
          </p>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-medium text-secondary">
              <MemoryStick className="h-4 w-4 text-emerald-400" /> RAM Usage
            </span>
            {guard && <ResourceLevelBadge level={guard.ramLevel} />}
          </div>
          <div className="mt-2 text-2xl font-semibold tabular-nums text-primary">
            {sample ? `${sample.ramPercent.toFixed(1)}%` : '--'}
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded bg-surface-2">
            <div
              className={`h-full ${
                guard?.ramLevel === 'critical' ? 'bg-red-500' : guard?.ramLevel === 'warning' ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
              style={{ width: `${Math.min(100, sample?.ramPercent ?? 0)}%` }}
            />
          </div>
          <p className="mt-1.5 text-[11px] tabular-nums text-muted">
            {sample
              ? `${formatMb(sample.ramUsedMb)} used • ${formatMb(sample.ramAvailableMb)} free / ${formatMb(sample.ramTotalMb)}`
              : '--'}
          </p>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-medium text-secondary">
              <HardDrive className="h-4 w-4 text-indigo-400" /> Storage Utilization
            </span>
          </div>
          <div className="mt-2 text-2xl font-semibold tabular-nums text-primary">
            {sample ? `${sample.diskPercent.toFixed(1)}%` : '--'}
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded bg-surface-2">
            <div
              className="h-full bg-indigo-500"
              style={{ width: `${Math.min(100, sample?.diskPercent ?? 0)}%` }}
            />
          </div>
          <p className="mt-1.5 text-[11px] tabular-nums text-muted">
            {sample
              ? `${sample.diskUsedGb} GB used • ${sample.diskAvailableGb} GB free (App: ${formatMb(sample.appStorageMb)})`
              : '--'}
          </p>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-medium text-secondary">
              <Activity className="h-4 w-4 text-amber-400" /> Emulator Processes
            </span>
            <Link to="/resources" className="text-[11px] text-blue-400 hover:underline">
              Details
            </Link>
          </div>
          <div className="mt-2 text-2xl font-semibold tabular-nums text-primary">
            {sample ? sample.emulatorCount : 0}
          </div>
          <p className="mt-3 text-[11px] tabular-nums text-muted">
            Emulator RAM: {sample ? formatMb(sample.emulatorRamMb) : '0 MB'}
          </p>
          <p className="mt-0.5 text-[11px] text-muted">
            {metrics?.processMonitorOk === false ? 'Process monitor unavailable' : 'Live Windows process telemetry'}
          </p>
        </div>
      </section>

      {/* Charts */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="CPU Utilization History (%)" subtitle="Last 15 minutes">
          <ResponsiveContainer width="100%" height={200}>
            <AreaChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
              <XAxis dataKey="time" tick={{ fontSize: 10, fill: '#8b99ad' }} minTickGap={30} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: '#8b99ad' }} width={32} />
              <Tooltip
                contentStyle={{ backgroundColor: '#161b24', border: '1px solid #262f3f', borderRadius: 6, fontSize: 12 }}
              />
              <Area type="monotone" dataKey="cpu" name="CPU %" stroke="#3b82f6" fill="rgba(59,130,246,0.18)" strokeWidth={2} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="RAM Utilization History (%)" subtitle="Last 15 minutes">
          <ResponsiveContainer width="100%" height={200}>
            <AreaChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
              <XAxis dataKey="time" tick={{ fontSize: 10, fill: '#8b99ad' }} minTickGap={30} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: '#8b99ad' }} width={32} />
              <Tooltip
                contentStyle={{ backgroundColor: '#161b24', border: '1px solid #262f3f', borderRadius: 6, fontSize: 12 }}
              />
              <Area type="monotone" dataKey="ram" name="RAM %" stroke="#22c55e" fill="rgba(34,197,94,0.18)" strokeWidth={2} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Emulator Activity History" subtitle="Active emulator instances">
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={chartData.slice(-40)}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
              <XAxis dataKey="time" tick={{ fontSize: 10, fill: '#8b99ad' }} minTickGap={25} />
              <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#8b99ad' }} width={28} />
              <Tooltip
                contentStyle={{ backgroundColor: '#161b24', border: '1px solid #262f3f', borderRadius: 6, fontSize: 12 }}
              />
              <Bar dataKey="emulators" name="Running Emulators" fill="#eab308" radius={[3, 3, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Device Status Distribution" subtitle={`${summary?.total ?? 0} total registered profiles`}>
          <div className="flex h-[200px] items-center gap-4">
            <div className="h-full w-48 shrink-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={distribution}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={44}
                    outerRadius={76}
                    paddingAngle={2}
                    isAnimationActive={false}
                  >
                    {distribution.map((entry) => (
                      <Cell key={entry.name} fill={STATUS_COLORS[entry.name] ?? '#64748b'} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{ backgroundColor: '#161b24', border: '1px solid #262f3f', borderRadius: 6, fontSize: 12 }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="flex-1 space-y-1.5 text-xs">
              {distribution.map((d) => (
                <div key={d.name} className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-secondary">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: STATUS_COLORS[d.name] ?? '#64748b' }} />
                    {d.name}
                  </span>
                  <span className="font-semibold tabular-nums text-primary">{d.value}</span>
                </div>
              ))}
              {distribution.length === 0 && <p className="text-muted">No devices registered.</p>}
            </div>
          </div>
        </ChartCard>
      </section>

      {/* Recent Activity */}
      <section className="panel p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-primary">Recent Activity</h2>
            <p className="text-xs text-muted">Latest lifecycle, configuration, and resource events</p>
          </div>
          <Link to="/logs" className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:underline">
            View All Logs <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {!summary || summary.recentActivity.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted">No activity recorded yet.</p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {summary.recentActivity.map((log) => (
              <div key={log.id} className="flex flex-wrap items-center gap-3 py-2.5 text-xs">
                <LogLevelBadge level={log.status} />
                <span className="min-w-0 flex-1 text-primary">{log.message}</span>
                {log.deviceName && (
                  <span className="rounded bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-secondary">
                    {log.deviceName}
                  </span>
                )}
                <span className="tabular-nums text-[11px] text-muted">{formatDateTime(log.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

const StatCard: React.FC<{ label: string; value: number | string; sub?: string; accent?: string; icon: React.ReactNode }> = ({
  label,
  value,
  sub,
  accent,
  icon,
}) => (
  <div className="panel p-3.5">
    <div className="flex items-center justify-between">
      <span className="text-[11px] font-medium text-secondary">{label}</span>
      {icon}
    </div>
    <div className={`mt-2 text-2xl font-semibold tabular-nums ${accent ?? 'text-primary'}`}>{value}</div>
    {sub && <div className="mt-0.5 text-[10px] text-muted">{sub}</div>}
  </div>
);

const ChartCard: React.FC<{ title: string; subtitle: string; children: React.ReactNode }> = ({ title, subtitle, children }) => (
  <div className="panel p-4">
    <div className="mb-3 flex items-baseline justify-between">
      <h2 className="text-sm font-semibold text-primary">{title}</h2>
      <span className="text-[11px] text-muted">{subtitle}</span>
    </div>
    {children}
  </div>
);
