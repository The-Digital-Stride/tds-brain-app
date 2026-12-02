/**
 * The Cortex Time install (plan 2026-12-01-cortex-time-app, C2): check the tools, make the signing identity,
 * build and sign into a staging folder, swap the app into `~/Applications`, write the LaunchAgent and load it.
 * Every step is safe to repeat, and a failure at any step leaves the previous app where it was.
 *
 * Pure apart from what it is given: the programs it runs (`exec`), the files it touches (`fs`) and launchd
 * (`launchctl`) are all injected, so tests start nothing. Nothing here takes a value from a caller: the only
 * inputs are the home folder, the data folder, the app root and the port the server already holds.
 */
import { join } from 'node:path';
import {
  CORTEX_TIME_APP_PATH,
  CORTEX_TIME_BUILD_TIMEOUT_MS,
  CORTEX_TIME_DIR,
  CORTEX_TIME_EXIT_NO_IDENTITY,
  CORTEX_TIME_EXIT_SIGN_FAILED,
  CORTEX_TIME_LAUNCH_AGENT_LABEL,
  CORTEX_TIME_STAGE_SIGNING,
  CORTEX_TIME_VERSION_FILE,
  type CortexTimeFailure,
} from '../../shared/cortex-time-contract.ts';
import { TIMER_FILE } from '../../shared/time-contract.ts';
import type { Launchctl } from '../install/launchctl.ts';
import type { Exec, ExecResult } from './exec.ts';
import { type CortexTimeFs, writeAtomic } from './fs.ts';
import { renderCortexTimeAgent } from './plist.ts';

/** Plain UK sentences for each failure; the Settings tab and `doctor` show them as they are. */
export const FAILURE_TEXT: Record<CortexTimeFailure, string> = {
  'not-a-mac': 'Cortex Time is for Macs, so it was not installed.',
  'no-tools':
    'Apple\'s command line tools are not installed, so run "xcode-select --install" in Terminal, then press Install again.',
  'build-failed':
    'Cortex Time could not be built, so nothing was changed. Press Install to try again, and tell a scout if it keeps happening.',
  'signing-cancelled':
    'Cortex Time was not installed because the password prompt was cancelled or not answered. Press Install to try again.',
  'signing-failed':
    'Cortex Time could not be signed, so it was not installed. Press Install to try again, and tell a scout if it keeps happening.',
  'copy-failed':
    'Cortex Time was built but could not be put in your Applications folder. Press Install to try again.',
  'login-item-failed':
    'Cortex Time was installed but could not be set to start when you log in. Press Install to try again.',
  interrupted: 'The last Cortex Time update was interrupted. Press Try again.',
};

export interface CortexTimePaths {
  /** `<home>/Applications/Cortex Time.app` */
  bundle: string;
  /** The program inside the bundle. */
  executable: string;
  /** The bundle's `Info.plist`. */
  infoPlist: string;
  /** `<home>/Library/LaunchAgents/<label>.plist` */
  plist: string;
  /** `<dataDir>/time/timer.json`, the one file the app reads. */
  timerFile: string;
  /** Where each build is staged: `<dataDir>/cortex-time/staging`. Emptied before and after every build. */
  staging: string;
  /** `<appRoot>/cortex-time` */
  sourceDir: string;
  buildScript: string;
  identityScript: string;
  versionFile: string;
}

export function cortexTimePaths(home: string, dataDir: string, appRoot: string): CortexTimePaths {
  const bundle = join(home, CORTEX_TIME_APP_PATH);
  const sourceDir = join(appRoot, CORTEX_TIME_DIR);
  return {
    bundle,
    executable: join(bundle, 'Contents', 'MacOS', 'cortex-time'),
    infoPlist: join(bundle, 'Contents', 'Info.plist'),
    plist: join(home, 'Library', 'LaunchAgents', `${CORTEX_TIME_LAUNCH_AGENT_LABEL}.plist`),
    timerFile: join(dataDir, TIMER_FILE),
    staging: join(dataDir, CORTEX_TIME_DIR, 'staging'),
    sourceDir,
    buildScript: join(sourceDir, 'build.sh'),
    identityScript: join(sourceDir, 'make-signing-identity.sh'),
    versionFile: join(appRoot, CORTEX_TIME_VERSION_FILE),
  };
}

export interface InstallerDeps {
  platform: string;
  home: string;
  dataDir: string;
  appRoot: string;
  /** The server's port, handed to the app through its LaunchAgent when it is not the default. */
  port: number;
  exec: Exec;
  fs: CortexTimeFs;
  launchctl: Launchctl;
  /**
   * `press`: the person pressed Install, so the login item is switched on again if they had turned it off.
   * `startup`: the rebuild at start-up keeps their choice and only replaces the app.
   */
  mode: 'press' | 'startup';
  log: (line: string) => void;
}

export type InstallResult =
  | { ok: true; version: string | null }
  | { ok: false; failure: CortexTimeFailure; detail: string };

const SHELL = '/bin/zsh';
const STEP_TIMEOUT_MS = CORTEX_TIME_BUILD_TIMEOUT_MS;
const QUICK_TIMEOUT_MS = 30_000;

const fail = (failure: CortexTimeFailure, detail: string): InstallResult => ({ ok: false, failure, detail });

/** The last few lines of a program's output for the log, on one line. Never shown to the person. */
export function tailOf(r: Pick<ExecResult, 'stdout' | 'stderr'>): string {
  const text = `${r.stderr}\n${r.stdout}`.trim();
  return text.split('\n').slice(-6).join(' | ').slice(0, 400);
}

const DENIED = /cancel|denied|not allowed|InternalComponent/i;

/** Why `build.sh` did not finish, from its exit code and output. A timeout while signing means nobody answered. */
export function mapBuildFailure(r: ExecResult): { failure: CortexTimeFailure; detail: string } {
  const detail = `build.sh exit ${r.code}${r.timedOut ? ' (timed out)' : ''}: ${tailOf(r)}`;
  if (r.timedOut) {
    return {
      failure: r.stdout.includes(CORTEX_TIME_STAGE_SIGNING) ? 'signing-cancelled' : 'build-failed',
      detail,
    };
  }
  if (r.code === CORTEX_TIME_EXIT_NO_IDENTITY) return { failure: 'signing-failed', detail };
  if (r.code === CORTEX_TIME_EXIT_SIGN_FAILED) {
    return {
      failure: DENIED.test(`${r.stderr}\n${r.stdout}`) ? 'signing-cancelled' : 'signing-failed',
      detail,
    };
  }
  return { failure: 'build-failed', detail };
}

function readVersion(fs: CortexTimeFs, file: string): string | null {
  try {
    const v = fs.readFile(file).trim();
    return /^\d+\.\d+\.\d+$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

export async function runInstall(d: InstallerDeps): Promise<InstallResult> {
  const p = cortexTimePaths(d.home, d.dataDir, d.appRoot);
  const { fs } = d;

  if (d.platform !== 'darwin') return fail('not-a-mac', `platform ${d.platform}`);

  // `xcode-select -p` first: it never opens Apple's installer dialog, which `xcrun` can do when the tools are missing.
  const dev = await d.exec('/usr/bin/xcode-select', ['-p'], { timeoutMs: QUICK_TIMEOUT_MS });
  if (dev.code !== 0) return fail('no-tools', `xcode-select exit ${dev.code}`);
  const swift = await d.exec('/usr/bin/xcrun', ['--find', 'swift'], { timeoutMs: QUICK_TIMEOUT_MS });
  if (swift.code !== 0) return fail('no-tools', `xcrun exit ${swift.code}`);

  if (!fs.exists(p.buildScript) || !fs.exists(p.identityScript)) {
    return fail('build-failed', 'cortex-time scripts missing from the app folder');
  }
  const version = readVersion(fs, p.versionFile);

  // The identity: made once per Mac, then found and reused. It may ask the keychain, so it gets the long timeout.
  const identity = await d.exec(SHELL, [p.identityScript], { timeoutMs: STEP_TIMEOUT_MS, cwd: p.sourceDir });
  if (identity.code !== 0) {
    return fail(
      identity.timedOut ? 'signing-cancelled' : 'signing-failed',
      `identity exit ${identity.code}: ${tailOf(identity)}`,
    );
  }

  // Build and sign into a fresh staging folder. --require-identity: never ad hoc, which would lose the
  // keychain permission on every rebuild.
  const staged = join(p.staging, 'Cortex Time.app');
  try {
    fs.rm(p.staging);
    fs.mkdir(p.staging);
  } catch (err) {
    return fail('build-failed', `staging folder: ${(err as Error).message}`);
  }
  try {
    const build = await d.exec(SHELL, [p.buildScript, '--require-identity', p.staging], {
      timeoutMs: STEP_TIMEOUT_MS,
      cwd: p.sourceDir,
    });
    if (build.code !== 0 || build.timedOut) {
      const m = mapBuildFailure(build);
      return fail(m.failure, m.detail);
    }
    if (!fs.exists(join(staged, 'Contents', 'MacOS', 'cortex-time'))) {
      return fail('build-failed', 'build.sh finished but left no app');
    }

    // Swap: the new bundle is copied next to the old one (same folder, so the rename is atomic and never
    // crosses a volume), the old one is set aside, and the new one renamed into place. The old copy goes only
    // once the new one is in place, and comes back if the rename fails.
    const apps = join(p.bundle, '..');
    const incoming = join(apps, '.Cortex Time.app.incoming');
    const previous = join(apps, '.Cortex Time.app.previous');
    try {
      fs.mkdir(apps);
      fs.rm(incoming);
      fs.rm(previous);
    } catch (err) {
      return fail('copy-failed', `applications folder: ${(err as Error).message}`);
    }
    const copy = await d.exec('/usr/bin/ditto', [staged, incoming], { timeoutMs: QUICK_TIMEOUT_MS * 2 });
    if (copy.code !== 0) {
      fs.rm(incoming);
      return fail('copy-failed', `ditto exit ${copy.code}: ${tailOf(copy)}`);
    }
    const hadOld = fs.exists(p.bundle);
    try {
      if (hadOld) fs.rename(p.bundle, previous);
      fs.rename(incoming, p.bundle);
    } catch (err) {
      try {
        if (hadOld && !fs.exists(p.bundle)) fs.rename(previous, p.bundle);
        fs.rm(incoming);
      } catch {
        // Nothing more can be done; the failure below tells the person.
      }
      return fail('copy-failed', `rename: ${(err as Error).message}`);
    }
    try {
      fs.rm(previous);
    } catch {
      // A leftover hidden folder is harmless and is removed by the next install.
    }
  } finally {
    try {
      fs.rm(p.staging);
    } catch {
      // The next build empties it first.
    }
  }

  // The login item.
  try {
    fs.mkdir(join(p.plist, '..'));
    writeAtomic(
      fs,
      p.plist,
      renderCortexTimeAgent({
        label: CORTEX_TIME_LAUNCH_AGENT_LABEL,
        executable: p.executable,
        timerFile: p.timerFile,
        port: d.port,
      }),
    );
  } catch (err) {
    return fail('login-item-failed', `plist: ${(err as Error).message}`);
  }
  try {
    // The person's own "off" survives a rebuild at start-up; a press of Install switches it back on.
    if (d.mode === 'startup' && (await d.launchctl.isDisabled())) return { ok: true, version };
    // bootout first, so a second run replaces the loaded agent instead of failing on it.
    await d.launchctl.bootout();
    await d.launchctl.enable();
    await d.launchctl.bootstrap(p.plist);
  } catch (err) {
    return fail('login-item-failed', `launchctl: ${(err as Error).message}`);
  }
  return { ok: true, version };
}
