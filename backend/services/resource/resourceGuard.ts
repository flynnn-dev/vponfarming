import type { AppSettings } from '@shared/settings';
import type { GuardDecision, GuardReason, GuardStatus } from '@shared/types';
import { classifyLevel, worstLevel } from './resourceMath';

export type GuardThresholds = Pick<
  AppSettings,
  | 'maxConcurrentEmulators'
  | 'cpuWarningPercent'
  | 'cpuCriticalPercent'
  | 'ramWarningPercent'
  | 'ramCriticalPercent'
  | 'startupCooldownSec'
>;

export const MAX_SIMULTANEOUS_BOOTS = 1;

export interface LaunchContext {
  thresholds: GuardThresholds;
  sdkDetected: boolean;
  avdExists: boolean;
  /** The device already has a live (starting/booting/running/stopping) emulator. */
  deviceActive: boolean;
  /** PIDs of emulator processes already running for the same AVD name. */
  duplicateProcessPids: number[];
  /** Emulator instances currently occupying a slot (max of tracked devices and OS processes). */
  activeSlots: number;
  bootingCount: number;
  /** Smoothed overall CPU %. */
  cpuPercent: number;
  ramPercent: number;
  ramTotalMb: number;
  ramUsedMb: number;
  /** RAM the new emulator is configured to use. */
  deviceRamMb: number;
  /** Epoch ms when the last boot finished (or failed); null when none yet. */
  lastBootEndAt: number | null;
  now: number;
  portAvailable: boolean;
}

/**
 * Pure decision function behind every emulator launch. Returns every blocking reason (not just the
 * first) so the UI can give a complete explanation.
 */
export function evaluateLaunch(ctx: LaunchContext): GuardDecision {
  const reasons: GuardReason[] = [];
  const warnings: string[] = [];
  const t = ctx.thresholds;

  if (!ctx.sdkDetected) {
    reasons.push({ code: 'sdk_missing', transient: false, message: 'Android SDK (adb and emulator) was not detected. Configure it in Settings.' });
  }
  if (ctx.sdkDetected && !ctx.avdExists) {
    reasons.push({ code: 'avd_missing', transient: false, message: 'The AVD for this profile does not exist yet. Create the AVD first.' });
  }
  if (ctx.deviceActive) {
    reasons.push({ code: 'already_active', transient: false, message: 'This device already has an emulator starting, running or stopping.' });
  }
  if (ctx.duplicateProcessPids.length > 0) {
    reasons.push({
      code: 'duplicate_process',
      transient: false,
      message: `An emulator process for this AVD is already running (PID ${ctx.duplicateProcessPids.join(', ')}). Duplicate launches are blocked.`,
    });
  }
  if (ctx.activeSlots >= t.maxConcurrentEmulators) {
    reasons.push({
      code: 'max_running',
      transient: false,
      message: `Concurrent emulator limit reached (${ctx.activeSlots}/${t.maxConcurrentEmulators}). Stop a device or raise the limit in Settings.`,
    });
  }
  if (ctx.bootingCount >= MAX_SIMULTANEOUS_BOOTS) {
    reasons.push({ code: 'boot_in_progress', transient: true, message: 'Another emulator is still booting. Only one boot operation is allowed at a time.' });
  }
  if (ctx.lastBootEndAt != null && t.startupCooldownSec > 0) {
    const remaining = Math.ceil((ctx.lastBootEndAt + t.startupCooldownSec * 1000 - ctx.now) / 1000);
    if (remaining > 0) {
      reasons.push({ code: 'cooldown', transient: true, message: `Startup cooldown active: wait ${remaining}s before launching another emulator.` });
    }
  }
  if (ctx.ramPercent >= t.ramCriticalPercent) {
    reasons.push({
      code: 'ram_critical',
      transient: false,
      message: `RAM usage is critical (${ctx.ramPercent.toFixed(0)}% >= ${t.ramCriticalPercent}%). Close applications or stop emulators first.`,
    });
  } else if (ctx.ramTotalMb > 0) {
    const projected = ((ctx.ramUsedMb + ctx.deviceRamMb) / ctx.ramTotalMb) * 100;
    if (projected >= t.ramCriticalPercent) {
      reasons.push({
        code: 'ram_projected',
        transient: false,
        message: `Starting this emulator (${ctx.deviceRamMb} MB) would push RAM usage to ${projected.toFixed(0)}% (critical limit ${t.ramCriticalPercent}%).`,
      });
    } else if (ctx.ramPercent >= t.ramWarningPercent) {
      warnings.push(`RAM usage is above the warning threshold (${ctx.ramPercent.toFixed(0)}% >= ${t.ramWarningPercent}%).`);
    }
  }
  if (ctx.cpuPercent >= t.cpuCriticalPercent) {
    reasons.push({
      code: 'cpu_critical',
      transient: false,
      message: `CPU usage is critical (${ctx.cpuPercent.toFixed(0)}% >= ${t.cpuCriticalPercent}%). Wait for load to drop.`,
    });
  } else if (ctx.cpuPercent >= t.cpuWarningPercent) {
    warnings.push(`CPU usage is above the warning threshold (${ctx.cpuPercent.toFixed(0)}% >= ${t.cpuWarningPercent}%).`);
  }
  if (!ctx.portAvailable) {
    reasons.push({ code: 'no_port', transient: false, message: 'No free emulator console port is available.' });
  }
  return { allowed: reasons.length === 0, reasons, warnings };
}

export function buildGuardStatus(input: {
  thresholds: GuardThresholds;
  cpuPercent: number;
  ramPercent: number;
  activeSlots: number;
  runningCount: number;
  bootingCount: number;
  lastBootEndAt: number | null;
  now: number;
}): GuardStatus {
  const t = input.thresholds;
  const cpuLevel = classifyLevel(input.cpuPercent, t.cpuWarningPercent, t.cpuCriticalPercent);
  const ramLevel = classifyLevel(input.ramPercent, t.ramWarningPercent, t.ramCriticalPercent);
  const cooldownRemainingSec =
    input.lastBootEndAt == null ? 0 : Math.max(0, Math.ceil((input.lastBootEndAt + t.startupCooldownSec * 1000 - input.now) / 1000));
  const messages: string[] = [];
  if (ramLevel !== 'ok') messages.push(`RAM usage ${ramLevel}: ${input.ramPercent.toFixed(0)}%`);
  if (cpuLevel !== 'ok') messages.push(`CPU usage ${cpuLevel}: ${input.cpuPercent.toFixed(0)}%`);
  if (input.activeSlots >= t.maxConcurrentEmulators) messages.push('All emulator slots are in use');
  if (cooldownRemainingSec > 0) messages.push(`Startup cooldown: ${cooldownRemainingSec}s`);
  return {
    level: worstLevel(cpuLevel, ramLevel),
    cpuLevel,
    ramLevel,
    runningCount: input.runningCount,
    maxRunning: t.maxConcurrentEmulators,
    bootingCount: input.bootingCount,
    maxBooting: MAX_SIMULTANEOUS_BOOTS,
    availableSlots: Math.max(0, t.maxConcurrentEmulators - input.activeSlots),
    cooldownRemainingSec,
    messages,
  };
}
