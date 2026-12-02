import { useEffect, useRef, useState } from 'react';
import type { CortexTimeFailure, CortexTimeStatus } from '../../../shared/cortex-time-contract.ts';
import { api } from '../api.ts';

/** How often the status is read while a build runs. */
export const CORTEX_TIME_POLL_MS = 2000;

/** The plain sentence for each failure the person can act on. Others show the server's own sentence. */
const FAILURE_TEXT: Partial<Record<CortexTimeFailure, string>> = {
  'signing-cancelled':
    'The keychain request was cancelled. Press Try again, enter your Mac password and choose Always Allow.',
  'no-tools':
    "Apple's command line tools are needed. Install them with xcode-select --install, then try again.",
};
const FALLBACK_FAILURE = 'Cortex Time could not be installed. Press Try again.';

const LOGIN_TEXT = {
  on: 'It starts when you log in.',
  off: 'It is not set to start when you log in.',
  disabled: 'It is switched off in System Settings, under Login Items.',
} as const;

export function failureText(status: CortexTimeStatus): string {
  return (
    (status.lastFailure ? FAILURE_TEXT[status.lastFailure] : undefined) ??
    status.lastError ??
    FALLBACK_FAILURE
  );
}

/** Reads the status once. Off a Mac, or on a 404, the setting hides. */
async function load(
  setStatus: (s: CortexTimeStatus) => void,
  setHidden: (h: boolean) => void,
  live: () => boolean,
  setLoadFailed?: (f: boolean) => void,
) {
  try {
    const s = await api.cortexTimeStatus();
    if (!live()) return;
    if (!s.supported) setHidden(true);
    else {
      setStatus(s);
      setLoadFailed?.(false);
    }
  } catch (err) {
    if (!live()) return;
    if ((err as { status?: number } | null)?.status === 404) setHidden(true);
    else setLoadFailed?.(true);
  }
}

/**
 * Settings: the Cortex Time menu bar app (plan 2026-12-01-cortex-time-app, C2). Owners and scouts only; the caller
 * decides that. Hidden off a Mac, or when this build has no such route (a 404).
 */
export function CortexTimeSetting() {
  const [status, setStatus] = useState<CortexTimeStatus | null>(null);
  const [hidden, setHidden] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const pressed = useRef(false);

  useEffect(() => {
    let live = true;
    void load(setStatus, setHidden, () => live, setLoadFailed);
    return () => {
      live = false;
    };
  }, []);

  const building = status?.building === true;
  useEffect(() => {
    if (!building) return;
    let live = true;
    const id = setInterval(() => void load(setStatus, setHidden, () => live), CORTEX_TIME_POLL_MS);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [building]);

  if (hidden) return null;
  // The first read failed for a reason other than "no such route": say so rather than hide the setting.
  if (!status && loadFailed) {
    return (
      <div className="setting">
        <div>
          <p className="setting-label">Cortex Time</p>
          <p className="error" role="alert">
            Cortex Time can't be loaded right now. Close Settings and open it again to retry.
          </p>
        </div>
      </div>
    );
  }
  if (!status) return null;

  const install = async () => {
    if (pressed.current || status.building) return;
    pressed.current = true;
    setSendFailed(false);
    try {
      const res = await api.cortexTimeInstall();
      setStatus(res.status);
    } catch (err) {
      if ((err as { status?: number } | null)?.status === 404) setHidden(true);
      else setSendFailed(true);
    } finally {
      pressed.current = false;
    }
  };

  const failed = !status.building && (status.lastFailure !== null || status.lastError !== null);
  let state: string;
  if (status.building) state = 'Building Cortex Time. This can take a few minutes.';
  else if (failed) state = '';
  else if (status.installed)
    state = `Installed${status.version ? `, version ${status.version}` : ''}. ${LOGIN_TEXT[status.loginItem]}`;
  else state = 'Not installed.';

  return (
    <div className="setting">
      <div>
        <p className="setting-label">Cortex Time</p>
        <p className="setting-help">
          A timer in your menu bar. It shows when a Cortex timer is running, paused or waiting for you.
        </p>
        {!status.installed && !status.building ? (
          <p className="setting-help">
            macOS asks for your Mac password once. This is macOS's own window, and Cortex never sees your
            password. Choose Always Allow.
          </p>
        ) : null}
        {/* Always present and filled afterwards, so a change of state is announced politely. */}
        <div role="status" aria-live="polite">
          {state ? <p className="setting-help">{state}</p> : null}
          {status.installed && status.outOfDate && !status.building && !failed ? (
            <p className="setting-help">An update is ready. It installs when Cortex next restarts.</p>
          ) : null}
        </div>
        {failed ? (
          <p
            className="notice"
            data-shape="box"
            data-level={status.lastFailure === 'interrupted' ? 'warn' : 'error'}
            role="alert"
          >
            {failureText(status)}
          </p>
        ) : null}
        {sendFailed ? (
          <p className="error" role="alert">
            Cortex could not start the install. Try again.
          </p>
        ) : null}
      </div>
      <div>
        <button
          type="button"
          className="btn"
          data-variant={status.installed || failed ? undefined : 'primary'}
          aria-disabled={status.building || undefined}
          onClick={() => void install()}
        >
          {failed ? (
            <>
              Try again<span className="visually-hidden">: install Cortex Time</span>
            </>
          ) : status.installed ? (
            <>
              Reinstall <span className="visually-hidden">Cortex Time</span>
            </>
          ) : (
            'Install Cortex Time'
          )}
        </button>
      </div>
    </div>
  );
}
