import type { ProcessRunner } from '../../utils/exec';
import { runProcess } from '../../utils/exec';

export interface RawProcess {
  pid: number;
  ppid: number;
  name: string;
  commandLine: string;
  workingSetBytes: number;
  cpuTimeMs: number;
  startMs: number | null;
}

const PS_SCRIPT = [
  "$ErrorActionPreference='Stop';",
  "Get-CimInstance Win32_Process -Filter \"Name like 'qemu-system%' or Name like 'emulator%'\" |",
  'ForEach-Object { [pscustomobject]@{',
  'pid=[int]$_.ProcessId; ppid=[int]$_.ParentProcessId; name=[string]$_.Name; cmd=[string]$_.CommandLine;',
  'ws=[double]$_.WorkingSetSize; cpu=([double]$_.KernelModeTime + [double]$_.UserModeTime)/10000;',
  'start=$(if($_.CreationDate){[DateTimeOffset]::new($_.CreationDate).ToUnixTimeMilliseconds()}else{$null}) } } |',
  'ConvertTo-Json -Compress',
].join(' ');

/** Parses the JSON produced by the PowerShell script (single object or array). */
export function parseProcessJson(stdout: string): RawProcess[] {
  const text = stdout.trim();
  if (!text) return [];
  const parsed: unknown = JSON.parse(text);
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  return arr
    .filter((o): o is Record<string, unknown> => typeof o === 'object' && o !== null)
    .map((o) => ({
      pid: Number(o.pid),
      ppid: Number(o.ppid),
      name: String(o.name ?? ''),
      commandLine: String(o.cmd ?? ''),
      workingSetBytes: Number(o.ws ?? 0),
      cpuTimeMs: Number(o.cpu ?? 0),
      startMs: o.start == null ? null : Number(o.start),
    }))
    .filter((p) => Number.isInteger(p.pid) && p.pid > 0);
}

export function extractAvdName(commandLine: string): string | null {
  const m = /(?:\s-avd\s+|\s@)"?([A-Za-z0-9][A-Za-z0-9._-]*)"?/.exec(commandLine);
  return m?.[1] ?? null;
}

export function isEmulatorInstance(name: string): boolean {
  return /^qemu-system/i.test(name);
}

export interface ProcessScanner {
  scan(): Promise<RawProcess[]>;
}

/**
 * Reads real emulator processes from the OS. On Windows it queries Win32_Process through a single
 * PowerShell invocation (command line, working set and CPU time in one shot).
 */
export class ProcessMonitor implements ProcessScanner {
  lastError: string | null = null;

  constructor(private readonly runner: ProcessRunner = runProcess) {}

  async scan(): Promise<RawProcess[]> {
    if (process.platform !== 'win32') return this.scanPosix();
    const res = await this.runner('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', PS_SCRIPT], { timeoutMs: 20_000 });
    if (res.spawnError || res.timedOut || res.exitCode !== 0) {
      this.lastError = res.spawnError ?? (res.timedOut ? 'process query timed out' : res.stderr.trim().slice(0, 300) || `exit ${res.exitCode}`);
      throw new Error(`Process monitor failed: ${this.lastError}`);
    }
    try {
      const list = parseProcessJson(res.stdout);
      this.lastError = null;
      return list;
    } catch (err) {
      this.lastError = `unparseable process list: ${(err as Error).message}`;
      throw new Error(`Process monitor failed: ${this.lastError}`);
    }
  }

  private async scanPosix(): Promise<RawProcess[]> {
    const res = await this.runner('ps', ['-eo', 'pid=,ppid=,rss=,etimes=,comm=,args='], { timeoutMs: 10_000 });
    if (res.spawnError || res.exitCode !== 0) {
      this.lastError = res.spawnError ?? res.stderr.trim();
      throw new Error(`Process monitor failed: ${this.lastError}`);
    }
    const out: RawProcess[] = [];
    for (const line of res.stdout.split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
      if (!m || !/^(qemu-system|emulator)/.test(m[5] as string)) continue;
      out.push({
        pid: Number(m[1]),
        ppid: Number(m[2]),
        name: m[5] as string,
        commandLine: m[6] as string,
        workingSetBytes: Number(m[3]) * 1024,
        cpuTimeMs: 0,
        startMs: Date.now() - Number(m[4]) * 1000,
      });
    }
    this.lastError = null;
    return out;
  }
}
