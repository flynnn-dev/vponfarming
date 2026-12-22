import React, { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  LayoutDashboard,
  Smartphone,
  FolderKanban,
  Cpu,
  Activity,
  Package,
  Film,
  ScrollText,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  AlertTriangle,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { ToastContainer } from '@/components/ToastContainer';
import { formatMb } from '@/utils/format';

const NAV_ITEMS = [
  { to: '/', label: 'Overview Dashboard', icon: LayoutDashboard, end: true },
  { to: '/devices', label: 'All Devices', icon: Smartphone },
  { to: '/groups', label: 'Device Groups', icon: FolderKanban },
  { to: '/emulators', label: 'Emulator Manager', icon: Cpu },
  { to: '/resources', label: 'Resource Monitor', icon: Activity },
  { to: '/apps', label: 'Application Manager', icon: Package },
  { to: '/content', label: 'Content Workspace', icon: Film },
  { to: '/logs', label: 'Activity Logs', icon: ScrollText },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export const MainLayout: React.FC = () => {
  const { metrics, sdk, appInfo } = useApp();
  const [collapsed, setCollapsed] = useState(false);

  const sample = metrics?.sample;
  const guard = metrics?.guard;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-app text-primary">
      {/* Sidebar */}
      <aside
        className={`flex shrink-0 flex-col border-r border-subtle bg-sidebar transition-[width] duration-150 ${
          collapsed ? 'w-16' : 'w-60'
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-subtle px-3.5">
          {!collapsed && (
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold tracking-tight text-primary">Virtual Phone Farm</div>
              <div className="truncate text-[11px] text-muted">v{appInfo?.version ?? '1.0.0'} • Local Control</div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="rounded p-1.5 text-secondary hover-surface hover:text-primary"
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label="Toggle sidebar"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              title={collapsed ? label : undefined}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-md px-2.5 py-2 text-[13px] font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-600/18 text-blue-400'
                    : 'text-secondary hover-surface hover:text-primary'
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="truncate">{label}</span>}
            </NavLink>
          ))}
        </nav>

        {/* Bottom SDK indicator */}
        <div className="border-t border-subtle p-3">
          <div className={`flex items-center gap-2 text-xs ${collapsed ? 'justify-center' : ''}`}>
            {sdk?.detected ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0 text-amber-400" />
            )}
            {!collapsed && (
              <div className="min-w-0">
                <div className="truncate font-medium text-primary">
                  {sdk?.detected ? 'Android SDK Ready' : 'Android SDK Missing'}
                </div>
                <div className="truncate text-[11px] text-muted">
                  {sdk?.detected ? `ADB ${sdk.adbVersion ?? 'ok'}` : 'Configure in Settings'}
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Live Telemetry Strip */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-subtle bg-sidebar px-5">
          <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
            <div className="flex items-center gap-1.5">
              <span className="text-muted">CPU</span>
              <span
                className={`font-semibold ${
                  guard?.cpuLevel === 'critical'
                    ? 'text-red-400'
                    : guard?.cpuLevel === 'warning'
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                }`}
              >
                {sample ? `${sample.cpuPercent.toFixed(1)}%` : '--'}
              </span>
            </div>
            <div className="h-3.5 w-px bg-border-subtle" />
            <div className="flex items-center gap-1.5">
              <span className="text-muted">RAM</span>
              <span
                className={`font-semibold ${
                  guard?.ramLevel === 'critical'
                    ? 'text-red-400'
                    : guard?.ramLevel === 'warning'
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                }`}
              >
                {sample ? `${sample.ramPercent.toFixed(1)}%` : '--'}
              </span>
              {sample && (
                <span className="hidden text-muted sm:inline">
                  ({formatMb(sample.ramUsedMb)} / {formatMb(sample.ramTotalMb)})
                </span>
              )}
            </div>
            <div className="h-3.5 w-px bg-border-subtle" />
            <div className="flex items-center gap-1.5">
              <span className="text-muted">Slots</span>
              <span className="font-semibold text-primary">
                {guard ? `${guard.maxRunning - guard.availableSlots} / ${guard.maxRunning}` : '--'}
              </span>
            </div>
            {guard && guard.cooldownRemainingSec > 0 && (
              <>
                <div className="h-3.5 w-px bg-border-subtle" />
                <span className="text-amber-400">Cooldown {guard.cooldownRemainingSec}s</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs">
            {guard && guard.level !== 'ok' && (
              <div
                className={`flex items-center gap-1.5 rounded border px-2.5 py-1 font-medium ${
                  guard.level === 'critical'
                    ? 'border-red-500/40 bg-red-500/15 text-red-400'
                    : 'border-amber-500/40 bg-amber-500/15 text-amber-400'
                }`}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>{guard.messages[0] ?? `Resource ${guard.level}`}</span>
              </div>
            )}
          </div>
        </header>

        {/* Active Page */}
        <main className="flex-1 overflow-y-auto p-5">
          <Outlet />
        </main>
      </div>

      <ToastContainer />
    </div>
  );
};
