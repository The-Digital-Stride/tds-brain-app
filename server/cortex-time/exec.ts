/**
 * Runs the programs Cortex Time's install needs (plan 2026-12-01-cortex-time-app, C2). `spawn` (what `execFile`
 * is built on, but it can start a process group) with a fixed argument array and no shell, a fixed environment (`HOME` and a system-only `PATH`), a timeout, and its own
 * process group so a timeout or a shutdown also stops what a build script started (swift, codesign).
 * Never rejects: a failure is a non-zero `code`.
 */
import { spawn } from 'node:child_process';

export interface ExecOptions {
  timeoutMs: number;
  /** Absolute folder to run in; defaults to the caller's. */
  cwd?: string;
}

export interface ExecResult {
  /** 0 on success; the exit code otherwise; 124 after a timeout; 127 when the program could not be started. */
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Injectable, so tests never start a process. */
export type Exec = (file: string, args: readonly string[], options: ExecOptions) => Promise<ExecResult>;

/** What every child gets, whatever the caller's environment holds: nothing can swap in another compiler or signer. */
export const FIXED_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';

/** Output kept per stream; the rest is dropped (a build can be chatty). */
const MAX_BUFFER = 16 * 1024 * 1024;

export interface RealExec {
  exec: Exec;
  /** Stops every process still running (the server is shutting down). */
  killAll(): void;
}

/** How long a process group gets after SIGTERM (so a script's traps can delete temporary key files) before SIGKILL. */
export const KILL_GRACE_MS = 3_000;

export interface RealExecOptions {
  /** Sends a signal to a process group. Injectable so a test can see the order. Defaults to `process.kill`. */
  kill?: (pid: number, signal: NodeJS.Signals | 0) => void;
  graceMs?: number;
}

export function createRealExec(home: string, opts: RealExecOptions = {}): RealExec {
  const live = new Set<number>();
  const send = opts.kill ?? ((pid, signal) => void process.kill(pid, signal));
  const grace = opts.graceMs ?? KILL_GRACE_MS;
  /** SIGTERM now, SIGKILL after the grace if anything in the group is still there. */
  const killGroup = (pid: number, keepAlive = false): void => {
    try {
      send(-pid, 'SIGTERM');
    } catch {
      return; // Already gone.
    }
    const t = setTimeout(() => {
      try {
        send(-pid, 0); // still there?
        send(-pid, 'SIGKILL');
      } catch {
        // Gone.
      }
    }, grace);
    if (!keepAlive) t.unref();
  };
  const exec: Exec = (file, args, options) =>
    new Promise((resolve) => {
      let timedOut = false;
      let done = false;
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let outSize = 0;
      let errSize = 0;
      // `detached` gives the child its own process group, so a timeout or a shutdown stops everything the build
      // script started (swift, codesign), not only the script.
      const child = spawn(file, [...args], {
        env: { HOME: home, PATH: FIXED_PATH },
        cwd: options.cwd,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const timer = setTimeout(() => {
        timedOut = true;
        if (child.pid !== undefined) killGroup(child.pid);
      }, options.timeoutMs);
      timer.unref();
      const finish = (code: number): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (child.pid !== undefined) live.delete(child.pid);
        resolve({
          code: timedOut ? 124 : code,
          stdout: Buffer.concat(out).toString('utf8'),
          stderr: Buffer.concat(err).toString('utf8'),
          timedOut,
        });
      };
      if (child.pid !== undefined) live.add(child.pid);
      child.stdout.on('data', (c: Buffer) => {
        if (outSize < MAX_BUFFER) out.push(c);
        outSize += c.length;
      });
      child.stderr.on('data', (c: Buffer) => {
        if (errSize < MAX_BUFFER) err.push(c);
        errSize += c.length;
      });
      // A program that cannot be started (not there, not allowed) is 127, like a shell would say.
      child.on('error', () => finish(127));
      child.on('close', (code, signal) => finish(code ?? (signal ? 128 : 1)));
    });
  return {
    exec,
    killAll() {
      for (const pid of live) killGroup(pid, true);
      live.clear();
    },
  };
}
