/**
 * `<dataDir>/cortex-time/state.json`: the last result of a Cortex Time build (plan 2026-12-01-cortex-time-app,
 * C2). Whether a build is running is held in memory only (no lock file), so a restart can never leave
 * "Installing..." stuck. Written atomically; a missing or damaged file reads as the empty state.
 */
import { join } from 'node:path';
import { CORTEX_TIME_STATE_FILE, type CortexTimeFailure } from '../../shared/cortex-time-contract.ts';
import { type CortexTimeFs, writeAtomic } from './fs.ts';

export const CORTEX_TIME_STATE_VERSION = 1;

const FAILURES: readonly CortexTimeFailure[] = [
  'not-a-mac',
  'no-tools',
  'build-failed',
  'signing-cancelled',
  'signing-failed',
  'copy-failed',
  'login-item-failed',
  'interrupted',
];

export interface CortexTimeState {
  version: typeof CORTEX_TIME_STATE_VERSION;
  /** The `cortex-time/VERSION` last built (or being built), so a failed version is never retried at start-up. */
  lastTriedVersion: string | null;
  lastError: string | null;
  lastFailure: CortexTimeFailure | null;
  /** ISO instant of the last good build. */
  installedAt: string | null;
  /** ISO instant the last build, good or bad, finished. */
  finishedAt: string | null;
}

export const EMPTY_STATE: CortexTimeState = {
  version: CORTEX_TIME_STATE_VERSION,
  lastTriedVersion: null,
  lastError: null,
  lastFailure: null,
  installedAt: null,
  finishedAt: null,
};

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

export const stateFile = (dataDir: string): string => join(dataDir, CORTEX_TIME_STATE_FILE);

export function readState(fs: CortexTimeFs, dataDir: string): CortexTimeState {
  try {
    const raw: unknown = JSON.parse(fs.readFile(stateFile(dataDir)));
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ...EMPTY_STATE };
    const o = raw as Record<string, unknown>;
    const failure = FAILURES.find((f) => f === o.lastFailure) ?? null;
    return {
      version: CORTEX_TIME_STATE_VERSION,
      lastTriedVersion: str(o.lastTriedVersion),
      lastError: str(o.lastError),
      lastFailure: failure,
      installedAt: str(o.installedAt),
      finishedAt: str(o.finishedAt),
    };
  } catch {
    return { ...EMPTY_STATE };
  }
}

/** Throws on a write failure; the caller logs it and carries on, as the build's result matters more. */
export function writeState(fs: CortexTimeFs, dataDir: string, state: CortexTimeState): void {
  writeAtomic(fs, stateFile(dataDir), `${JSON.stringify(state, null, 2)}\n`);
}
