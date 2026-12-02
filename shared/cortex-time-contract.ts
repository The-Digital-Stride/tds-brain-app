/**
 * Cortex Time, the menu bar app (plan docs/plans/2026-12-01-cortex-time-app.md): the contract between the
 * install route, the Settings tab, `doctor`, the update engine and the Swift app. Types and constants only.
 *
 * Section 1 is the install and status API. Section 2 is how the app reads `timer.json`: the Swift app mirrors
 * these rules, and its tests use the same cases. The `TimerFile` type itself lives in `time-contract.ts` and is
 * not changed here.
 */

import type { TimerFile } from './time-contract.ts';

// ─── 1. Install and status API ────────────────────────────────────────────────────────────────────────

/**
 * Both routes sit behind the app's request gate (session cookie, same origin) and are for owners and scouts
 * only, like the rest of the time tools. Anyone else, or a build that is not on a Mac, gets the same 404 as an
 * address that does not exist.
 */
export const CORTEX_TIME_ROUTES = {
  /** `GET` → `CortexTimeStatus`. `no-store`. Never builds anything. */
  status: '/api/cortex-time',
  /** `POST` with no body and no parameters → `CortexTimeInstallResponse`. Decision 24: nothing is chosen by the caller. */
  install: '/api/cortex-time/install',
} as const;

/** Where the app is installed, relative to the home folder. */
export const CORTEX_TIME_APP_PATH = 'Applications/Cortex Time.app';
/** Display name; also the folder name inside the bundle's `Contents/MacOS` is `cortex-time`. */
export const CORTEX_TIME_APP_NAME = 'Cortex Time';
/** The app's own bundle id (a TDS one; the old id is never reused). */
export const CORTEX_TIME_BUNDLE_ID = 'uk.co.thedigitalstride.cortex-time';
/** The LaunchAgent that starts it at login. A user LaunchAgent, label in the same family as the server's. */
export const CORTEX_TIME_LAUNCH_AGENT_LABEL = 'uk.co.thedigitalstride.cortex-time';
/** The repo folder holding the Swift package, its scripts and `VERSION`. */
export const CORTEX_TIME_DIR = 'cortex-time';
/** `<repo>/cortex-time/VERSION`: one line, `x.y.z`, Cortex Time's own version (not Cortex's). */
export const CORTEX_TIME_VERSION_FILE = 'cortex-time/VERSION';
/** The same version, stamped into the installed bundle's Info.plist under this key at build time. */
export const CORTEX_TIME_PLIST_VERSION_KEY = 'CFBundleShortVersionString';
/** The `doctor` check id. The server builder adds it to `DoctorCheck` in `install-contract.ts`. */
export const CORTEX_TIME_DOCTOR_CHECK = 'cortex-time';
/**
 * The most one build step may run, in ms: 15 minutes, because the person answers a keychain prompt (the first
 * `codesign` asks once per Mac, C2-1). The route answers at once and the build runs on.
 */
export const CORTEX_TIME_BUILD_TIMEOUT_MS = 15 * 60_000;
/** `<dataDir>/cortex-time/state.json`: the last result (version tried, last error, finished at). Atomic writes. */
export const CORTEX_TIME_STATE_FILE = 'cortex-time/state.json';
/** The argument the LaunchAgent passes the app: `--timer-file <dataDir>/time/timer.json`. */
export const CORTEX_TIME_TIMER_ARG = '--timer-file';
/** `build.sh --require-identity` exit codes: no signing identity (it never signs ad hoc then), and `codesign` failed. */
export const CORTEX_TIME_EXIT_NO_IDENTITY = 64;
export const CORTEX_TIME_EXIT_SIGN_FAILED = 65;
/** `build.sh` prints this line just before `codesign`, so a timeout can be told apart from a slow compile. */
export const CORTEX_TIME_STAGE_SIGNING = 'CT-STAGE signing';
/** The slow poll the app falls back on when its file watch misses a change, in seconds. */
export const CORTEX_TIME_POLL_SECONDS = 5;

/** Why a build or install did not finish. Plain sentences for each live in the server, in UK English. */
export type CortexTimeFailure =
  | 'not-a-mac' // not macOS
  | 'no-tools' // Apple's command line tools are missing
  | 'build-failed' // swift build or the tests failed
  | 'signing-cancelled' // the person cancelled the signing-identity prompt
  | 'signing-failed' // the identity could not be made or trusted
  | 'copy-failed' // the app could not be put in ~/Applications
  | 'login-item-failed' // the LaunchAgent could not be loaded
  | 'interrupted'; // a start-up rebuild was cut short (restart, shutdown) and never finished

/** What the login item looks like to launchd. */
export type CortexTimeLoginItem =
  | 'on' // the agent is loaded and not switched off in System Settings
  | 'off' // not installed, or not loaded
  | 'disabled'; // the person switched it off in System Settings, Login Items

/** `GET CORTEX_TIME_ROUTES.status`. */
export interface CortexTimeStatus {
  /** The bundle exists at `~/Applications/Cortex Time.app` and its executable is in place. */
  installed: boolean;
  /** The version inside the installed bundle, or null when not installed or unreadable. */
  version: string | null;
  /** The version in this Cortex's `cortex-time/VERSION`, or null when the folder is missing (an older Cortex). */
  available: string | null;
  /** True when installed and `version` differs from `available`: the next update, or Reinstall, rebuilds it. */
  outOfDate: boolean;
  /** A build is running now. Only one runs at a time. */
  building: boolean;
  /** Plain UK sentence for the last failed build or update rebuild, or null. Cleared by the next good build. */
  lastError: string | null;
  lastFailure: CortexTimeFailure | null;
  loginItem: CortexTimeLoginItem;
  /** ISO instant of the last good install or rebuild, or null. */
  installedAt: string | null;
  /** False off a Mac (and then everything above is the empty answer): the tab shows a plain note. */
  supported: boolean;
}

/** `POST CORTEX_TIME_ROUTES.install`: always an empty body. Anything else is a 400. */
export type CortexTimeInstallRequest = Record<string, never>;

/**
 * 202 when a build was started, 200 when nothing needed doing (installed, same version, login item on): the
 * route is idempotent, so a second press never builds twice and never errors.
 */
export interface CortexTimeInstallResponse {
  /** What this call did. */
  outcome: 'started' | 'already-installed' | 'already-building' | 'launched';
  status: CortexTimeStatus;
}

/** What the update engine reports about Cortex Time next to its own result. It never changes the update's result. */
export interface CortexTimeUpdateNote {
  /** `skipped`: not installed, or `VERSION` did not change. `rebuilt`: built and swapped in. `failed`: warning only. */
  result: 'skipped' | 'rebuilt' | 'failed';
  /** Set for `failed`: a plain UK sentence shown as a warning beside the update's success. */
  warning: string | null;
}

// ─── 2. Reading timer.json (documented rules; the Swift app mirrors them) ────────────────────────────

/** What the icon shows. One state at a time. */
export type CortexTimeIconState = 'idle' | 'running' | 'paused' | 'asking';

/** What the app has made of one read of the file. */
export interface TimerReading {
  state: CortexTimeIconState;
  /** The timer's one-line label, or null when idle. */
  label: string | null;
  /** Worked milliseconds at `at`, or null when idle or asking (asking shows no clock). */
  workedMs: number | null;
  /** The read instant. */
  at: string;
}

/**
 * The reading rules. A reader may see the old or the new file but never half of one (the server writes a
 * temporary file and renames it), so a parse failure is rare and is treated as "keep the last state".
 *
 *  1. No file (ENOENT) is `idle`.
 *  2. A file that is empty, not JSON, or not an object, or whose `version` is not a number the app knows, keeps
 *     the previous state for up to TIMER_STALE_KEEP_SECONDS and then falls to `idle`. It never crashes and
 *     never shows a half state. A newer `version` than the app knows is read for the fields below when they are
 *     present, since the server only adds fields.
 *  3. `running: false` is `asking` (stopped, waiting for an answer) only when `ask.reasons` is a non-empty array
 *     AND `stoppedAt` is set, as the server's own view decides. No clock is shown.
 *  4. Any other `running: false` (`ask` null, `reasons` empty as on an ordinary stop, or no `stoppedAt`) is `idle`: Cortex Time never treats a stopped timer as running.
 *  5. `running: true` with `pausedAt` set (a non-empty string) is `paused`. `running: true` with `pausedAt`
 *     null, or absent in an older file, is `running`.
 *  6. Worked time = (now − startedAt) − sum(pauses.to − pauses.from) − (now − pausedAt, only while paused). Absent
 *     `pauses` reads as []. It is never negative, and a `startedAt` in the future reads as 0.
 *  7. The app never writes `timer.json` and never calls Cortex to change it. It only reads.
 *  8. The elapsed time shown is worked time, so a paused timer's clock holds still.
 */
export const TIMER_STALE_KEEP_SECONDS = 10;

/** The fields of `TimerFile` the app reads. Everything else in the file is ignored. */
export type TimerFileFields = Pick<
  TimerFile,
  'version' | 'running' | 'startedAt' | 'label' | 'pausedAt' | 'pauses' | 'ask'
>;

/**
 * Motion rules for the icon. The app follows the system setting "Reduce motion" (NSWorkspace
 * accessibilityDisplayShouldReduceMotion) and reacts when it changes.
 */
export const ICON_MOTION: Record<
  CortexTimeIconState,
  { pulse: 'slow' | 'none'; periodSeconds: number | null }
> = {
  idle: { pulse: 'none', periodSeconds: null },
  /** A slow pulse; with Reduce motion on, a steady icon in the running colour instead. */
  running: { pulse: 'slow', periodSeconds: 2.4 },
  paused: { pulse: 'none', periodSeconds: null },
  asking: { pulse: 'none', periodSeconds: null },
};

// ─── 3. Capture ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Capture is off on a fresh install (decision 16). The app's preference key and its default. With it false the
 * app takes no screenshot, never calls the Screen Recording permission check or request, and never reads an
 * Anthropic key. The only way to turn it on is the app's own first-run explanation, which asks first.
 */
export const CAPTURE_PREF_KEY = 'captureEnabled';
export const CAPTURE_DEFAULT = false;
