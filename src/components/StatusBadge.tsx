import React from 'react';
import { CONTENT_STATUS_LABELS, type ContentStatus, type DeviceStatus, type LogLevel } from '@shared/constants';
import type { ResourceLevel } from '@shared/types';

const DEVICE_STYLES: Record<DeviceStatus, { bg: string; dot: string; label: string }> = {
  running: { bg: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30', dot: 'bg-emerald-400', label: 'Running' },
  starting: { bg: 'bg-blue-500/15 text-blue-400 border-blue-500/30', dot: 'bg-blue-400', label: 'Starting' },
  booting: { bg: 'bg-amber-500/15 text-amber-400 border-amber-500/30', dot: 'bg-amber-400', label: 'Booting' },
  stopping: { bg: 'bg-amber-500/15 text-amber-300 border-amber-500/30', dot: 'bg-amber-300', label: 'Stopping' },
  stopped: { bg: 'bg-slate-500/15 text-slate-300 border-slate-500/30', dot: 'bg-slate-400', label: 'Stopped' },
  registered: { bg: 'bg-zinc-500/15 text-zinc-400 border-zinc-500/30', dot: 'bg-zinc-400', label: 'Registered' },
  error: { bg: 'bg-red-500/15 text-red-400 border-red-500/30', dot: 'bg-red-400', label: 'Error' },
  unknown: { bg: 'bg-zinc-500/15 text-zinc-400 border-zinc-500/30', dot: 'bg-zinc-500', label: 'Unknown' },
};

export const DeviceStatusBadge: React.FC<{ status: DeviceStatus }> = ({ status }) => {
  const s = DEVICE_STYLES[status] ?? DEVICE_STYLES.unknown;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${s.bg}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
      {s.label}
    </span>
  );
};

const LOG_STYLES: Record<LogLevel, string> = {
  info: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
  success: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  warning: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  error: 'bg-red-500/15 text-red-400 border-red-500/30',
};

export const LogLevelBadge: React.FC<{ level: LogLevel }> = ({ level }) => (
  <span className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase ${LOG_STYLES[level]}`}>
    {level}
  </span>
);

const CONTENT_STYLES: Record<ContentStatus, string> = {
  draft: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30',
  in_preparation: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
  ready: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  published: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30',
  archived: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
};

export const ContentStatusBadge: React.FC<{ status: ContentStatus }> = ({ status }) => (
  <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${CONTENT_STYLES[status]}`}>
    {CONTENT_STATUS_LABELS[status]}
  </span>
);

const RESOURCE_STYLES: Record<ResourceLevel, string> = {
  ok: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  warning: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  critical: 'bg-red-500/15 text-red-400 border-red-500/30',
};

export const ResourceLevelBadge: React.FC<{ level: ResourceLevel; label?: string }> = ({ level, label }) => (
  <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium uppercase ${RESOURCE_STYLES[level]}`}>
    {label ?? level}
  </span>
);
