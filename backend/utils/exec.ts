import { spawn, type ChildProcess } from 'node:child_process';

export interface ExecOptions {
  timeoutMs?: number;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  maxOutputBytes?: number;
  /** Optional abort signal for cooperative cancellation. */
  signal?: AbortSignal;
  /** Text written to stdin before it is closed (e.g. answering an interactive prompt). */
  input?: string;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  /** Set when the process could not even be spawned (ENOENT, EACCES ...). */
  spawnError?: string;
}

/** Function signature used by every service so tests can inject a fake process runner. */
export type ProcessRunner = (file: string, args: readonly string[], options?: ExecOptions) => Promise<ExecResult>;

const DEFAULT_TIMEOUT = 30_000;
const DEFAULT_MAX_OUTPUT = 8 * 1024 * 1024;
const SAFE_BATCH_ARG = /^[A-Za-z0-9 _.,;:=\\/@+\-()[\]]*$/;

/** Kills a process and its children (Windows needs taskkill /T, others use SIGKILL). */
export function killProcessTree(pid: number | undefined | null): void {
  if (!pid || pid <= 0) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => undefined);
    killer.unref();
  } else {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

function resolveSpawn(file: string, args: readonly string[]): { file: string; args: string[]; verbatim: boolean } {
  if (process.platform === 'win32' && /\.(bat|cmd)$/i.test(file)) {
    for (const a of args) {
      if (!SAFE_BATCH_ARG.test(a)) throw new Error(`Refusing unsafe batch-file argument: ${JSON.stringify(a)}`);
    }
    if (file.includes('"')) throw new Error('Refusing unsafe batch-file path');
    const line = [`"${file}"`, ...args.map((a) => `"${a}"`)].join(' ');
    return { file: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
  }
  return { file, args: [...args], verbatim: false };
}

/**
 * Runs an executable with an argument vector (never through a shell), enforcing a timeout and an
 * output cap. Never rejects: failures are reported through the result object.
 */
export const runProcess: ProcessRunner = (file, args, options = {}) =>
  new Promise<ExecResult>((resolve) => {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT;
    const maxOut = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let child: ChildProcess;

    const finish = (result: ExecResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    let spec: ReturnType<typeof resolveSpawn>;
    try {
      spec = resolveSpawn(file, args);
      child = spawn(spec.file, spec.args, {
        cwd: options.cwd,
        env: options.env ?? process.env,
        windowsHide: true,
        windowsVerbatimArguments: spec.verbatim,
        stdio: [options.input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
        shell: false,
      });
    } catch (err) {
      resolve({ stdout: '', stderr: '', exitCode: null, timedOut: false, spawnError: (err as Error).message });
      return;
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child.pid);
    }, timeoutMs);

    const onAbort = () => killProcessTree(child.pid);
    options.signal?.addEventListener('abort', onAbort, { once: true });

    if (options.input !== undefined && child.stdin) {
      child.stdin.on('error', () => undefined);
      child.stdin.end(options.input);
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < maxOut) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < maxOut) stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => finish({ stdout, stderr, exitCode: null, timedOut, spawnError: err.message }));
    child.on('close', (code) => finish({ stdout, stderr, exitCode: code, timedOut }));
  });

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });
}
