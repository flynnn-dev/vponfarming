import type { ResourceLevel } from '@shared/types';

export interface CpuTimes {
  idle: number;
  total: number;
}

/** Reduces `os.cpus()` into aggregate idle/total tick counters. */
export function aggregateCpuTimes(cpus: { times: { user: number; nice: number; sys: number; idle: number; irq: number } }[]): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

/** CPU busy percentage between two aggregate snapshots (0-100). */
export function cpuPercentBetween(prev: CpuTimes, curr: CpuTimes): number {
  const totalDelta = curr.total - prev.total;
  const idleDelta = curr.idle - prev.idle;
  if (totalDelta <= 0) return 0;
  return clamp(((totalDelta - idleDelta) / totalDelta) * 100, 0, 100);
}

/** CPU usage of one process as a percentage of the whole machine (all logical cores). */
export function processCpuPercent(prevCpuMs: number, currCpuMs: number, elapsedMs: number, logicalCores: number): number {
  if (elapsedMs <= 0 || logicalCores <= 0) return 0;
  const used = Math.max(0, currCpuMs - prevCpuMs);
  return clamp((used / (elapsedMs * logicalCores)) * 100, 0, 100);
}

export interface RamStats {
  totalMb: number;
  usedMb: number;
  availableMb: number;
  percent: number;
}

export function ramStats(totalBytes: number, freeBytes: number): RamStats {
  const total = Math.max(totalBytes, 1);
  const free = clamp(freeBytes, 0, total);
  const used = total - free;
  return {
    totalMb: Math.round(total / 1048576),
    usedMb: Math.round(used / 1048576),
    availableMb: Math.round(free / 1048576),
    percent: round1((used / total) * 100),
  };
}

export function classifyLevel(value: number, warning: number, critical: number): ResourceLevel {
  if (value >= critical) return 'critical';
  if (value >= warning) return 'warning';
  return 'ok';
}

export function worstLevel(...levels: ResourceLevel[]): ResourceLevel {
  if (levels.includes('critical')) return 'critical';
  if (levels.includes('warning')) return 'warning';
  return 'ok';
}

export function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

export function bytesToGb(bytes: number): number {
  return round1(bytes / 1073741824);
}
