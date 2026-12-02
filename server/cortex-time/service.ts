/**
 * The Cortex Time service (plan 2026-12-01-cortex-time-app, C2): the status the Settings tab and `doctor` read,
 * the install the button starts, and the rebuild at start-up.
 *
 * One build runs at a time, held by an in-process flag (no lock file), so a second press, or a start-up
 * rebuild beside a press, never builds twice and a restart can never leave "Installing..." stuck. The last
 * result is kept in `<dataDir>/cortex-time/state.json`. `install()` answers at once and the build runs on.
 */
import {
  CORTEX_TIME_PLIST_VERSION_KEY,
  type CortexTimeInstallResponse,
  type CortexTimeLoginItem,
  type CortexTimeStatus,
} from '../../shared/cortex-time-contract.ts';
import type { Launchctl } from '../install/launchctl.ts';
import type { Exec } from './exec.ts';
import { type CortexTimeFs, realFs } from './fs.ts';
import {
  cortexTimePaths,
  FAILURE_TEXT,
  type InstallerDeps,
  type InstallResult,
  runInstall,
} from './installer.ts';
import { type CortexTimeState, readState, writeState } from './state.ts';

export interface CortexTimeServiceDeps {
  /** `process.platform`. Anything but `darwin` is "not supported": the empty status, and no install. */
  platform: string;
  home: string;
  dataDir: string;
  appRoot: string;
  port: number;
  exec: Exec;
  fs?: CortexTimeFs;
  launchctl: Launchctl;
  now?: () => Date;
  log: (line: string) => void;
}

export interface CortexTimeService {
  /** False off a Mac. The routes answer an empty status for it and 404 for install. */
  readonly supported: boolean;
  status(): Promise<CortexTimeStatus>;
  /** Starts a build in the background when one is needed. Never waits for it. */
  install(): Promise<CortexTimeInstallResponse>;
  /**
   * Service start-up only. Empties a crashed build's staging folder, then, when the app is installed and its
   * version is not this Cortex's `cortex-time/VERSION` and not the version last tried, records that version
   * and rebuilds in the background. Never blocks, never throws.
   */
  rebuildIfStale(): Promise<'started' | 'skipped'>;
  /** Resolves when no build is running. For tests and a clean shutdown. */
  idle(): Promise<void>;
  /** The few facts `doctor` needs. Never builds anything. */
  doctorFacts(): Promise<{ installed: boolean; loginItem: CortexTimeLoginItem; lastError: string | null }>;
}

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

export function createCortexTimeService(deps: CortexTimeServiceDeps): CortexTimeService {
  const fs = deps.fs ?? realFs;
  const now = deps.now ?? (() => new Date());
  const supported = deps.platform === 'darwin';
  const paths = cortexTimePaths(deps.home, deps.dataDir, deps.appRoot);
  /** True from the moment a build is claimed until it has finished and its result is saved. */
  let busy = false;
  let current: Promise<void> | null = null;

  const available = (): string | null => {
    try {
      const v = fs.readFile(paths.versionFile).trim();
      return VERSION_PATTERN.test(v) ? v : null;
    } catch {
      return null;
    }
  };

  const installedVersion = async (): Promise<string | null> => {
    const r = await deps.exec(
      '/usr/bin/plutil',
      ['-extract', CORTEX_TIME_PLIST_VERSION_KEY, 'raw', '-o', '-', paths.infoPlist],
      { timeoutMs: 10_000 },
    );
    const v = r.stdout.trim();
    return r.code === 0 && VERSION_PATTERN.test(v) ? v : null;
  };

  const loginItem = async (): Promise<CortexTimeLoginItem> => {
    try {
      if (await deps.launchctl.isDisabled()) return 'disabled';
      return (await deps.launchctl.isLoaded()) ? 'on' : 'off';
    } catch {
      return 'off';
    }
  };

  const safeWrite = (state: CortexTimeState): void => {
    try {
      writeState(fs, deps.dataDir, state);
    } catch {
      deps.log('Cortex Time: could not save the build result.');
    }
  };

  async function status(): Promise<CortexTimeStatus> {
    if (!supported) {
      return {
        installed: false,
        version: null,
        available: null,
        outOfDate: false,
        building: false,
        lastError: null,
        lastFailure: null,
        loginItem: 'off',
        installedAt: null,
        supported: false,
      };
    }
    const state = readState(fs, deps.dataDir);
    const avail = available();
    const installed = fs.exists(paths.executable);
    const version = installed ? await installedVersion() : null;
    return {
      installed,
      version,
      available: avail,
      outOfDate: installed && avail !== null && version !== avail,
      building: busy,
      lastError: state.lastError,
      lastFailure: state.lastFailure,
      loginItem: installed ? await loginItem() : 'off',
      installedAt: state.installedAt,
      supported: true,
    };
  }

  /** Runs the build with `busy` already set. Records the version tried first and the result after. */
  function startBuild(mode: InstallerDeps['mode'], version: string | null): void {
    const before = readState(fs, deps.dataDir);
    safeWrite({ ...before, lastTriedVersion: version ?? before.lastTriedVersion, finishedAt: null });
    current = (async () => {
      let result: InstallResult;
      try {
        result = await runInstall({ ...deps, fs, mode });
      } catch (err) {
        // runInstall reports its own failures; reaching here is a bug in it. Nothing escapes.
        deps.log(`Cortex Time: the install stopped unexpectedly (${(err as Error).message}).`);
        result = { ok: false, failure: 'build-failed', detail: 'unexpected' };
      }
      const at = now().toISOString();
      const state = readState(fs, deps.dataDir);
      if (result.ok) {
        deps.log(`Cortex Time ${result.version ?? ''} is installed.`);
        safeWrite({ ...state, lastError: null, lastFailure: null, installedAt: at, finishedAt: at });
      } else {
        deps.log(`Cortex Time: ${result.failure} (${result.detail}).`);
        safeWrite({
          ...state,
          lastError: FAILURE_TEXT[result.failure],
          lastFailure: result.failure,
          finishedAt: at,
        });
      }
    })().finally(() => {
      busy = false;
      current = null;
    });
  }

  return {
    supported,
    status,
    async install() {
      if (!supported) throw new Error('Cortex Time is not supported on this computer.');
      // The flag is taken before any await, so two presses in the same moment cannot both start a build.
      if (busy) return { outcome: 'already-building', status: await status() };
      busy = true;
      try {
        const before = await status();
        const nothingToDo =
          before.installed &&
          !before.outOfDate &&
          before.loginItem === 'on' &&
          before.available !== null &&
          before.lastError === null;
        if (nothingToDo) {
          // KeepAlive is off, so after a quit the agent stays loaded and nothing runs: start it (no -k, so a
          // running app is left alone). If that fails, fall through to a full reinstall, which repairs it.
          try {
            await deps.launchctl.start();
            busy = false;
            return { outcome: 'launched', status: { ...before, building: false } };
          } catch (err) {
            deps.log(`Cortex Time: could not start the app (${(err as Error).message}). Reinstalling.`);
            startBuild('press', before.available);
            return { outcome: 'started', status: await status() };
          }
        }
        startBuild('press', before.available);
        return { outcome: 'started', status: await status() };
      } catch (err) {
        if (!current) busy = false;
        throw err;
      }
    },
    async rebuildIfStale() {
      if (!supported || busy) return 'skipped';
      try {
        // A crash mid-build can leave its staging folder behind. Nothing is "building" after a restart.
        fs.rm(paths.staging);
        const avail = available();
        if (avail === null || !fs.exists(paths.executable)) return 'skipped';
        const version = await installedVersion();
        if (version === avail) return 'skipped';
        const tried = readState(fs, deps.dataDir);
        if (tried.lastTriedVersion === avail) {
          // Tried but never finished: a restart or shutdown cut the build short. Say so once; no auto-retry.
          if (tried.finishedAt === null && tried.lastFailure !== 'interrupted') {
            safeWrite({ ...tried, lastError: FAILURE_TEXT.interrupted, lastFailure: 'interrupted' });
          }
          return 'skipped';
        }
        if (busy) return 'skipped';
        busy = true;
        startBuild('startup', avail);
        return 'started';
      } catch (err) {
        deps.log(`Cortex Time: the start-up check failed (${(err as Error).message}).`);
        return 'skipped';
      }
    },
    async idle() {
      while (busy) await (current ?? new Promise<void>((r) => setTimeout(r, 5)));
    },
    async doctorFacts() {
      const s = await status();
      return { installed: s.installed, loginItem: s.loginItem, lastError: s.lastError };
    },
  };
}
