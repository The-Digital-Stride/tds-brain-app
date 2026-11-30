import { useEffect, useRef, useState } from 'react';
import type { TimeStatus } from '../../../shared/time-contract.ts';
import { myDay } from '../apps/my-day/store.ts';
import { WAITING_NOTICE } from '../apps/my-day/words.ts';
import { useStore } from '../store.tsx';

/** The strip's id: My day's Confirm day button points at it to say why a day can't be sent. */
export const CONNECTION_STRIP_ID = 'toolbox-connection-strip';

/** Shown in the strip when Connect or Reconnect could not start. */
export const CONNECT_FAILED = "Couldn't start the connection. Try again.";

/** What the strip says for each state of the connection. */
export type StripKind = 'lost' | 'not-connected' | 'waiting' | 'no-address' | 'expiring';

export const STRIP_WORDS: Record<StripKind, string> = {
  lost: "Cortex has lost its Toolbox connection, so your time isn't being sent.",
  'not-connected': "Cortex isn't connected to Toolbox, so your time isn't being sent.",
  waiting: WAITING_NOTICE,
  'no-address': 'Add the Toolbox address in Settings to record time.',
  expiring: 'Your Toolbox connection runs out soon.',
};

/** Which strip the status calls for; null when connected normally, or before the first answer. */
export function stripKind(status: TimeStatus | null): StripKind | null {
  const c = status?.connection;
  if (!c) return null;
  switch (c.state) {
    case 'lost':
      return 'lost';
    case 'no-address':
      return 'no-address';
    case 'not-connected':
      return c.pending ? 'waiting' : 'not-connected';
    case 'connected':
      return c.reconnectSoon ? 'expiring' : null;
  }
}

/**
 * The Toolbox connection strip: an amber band in the timer zone, on every screen, whenever Cortex is not sending
 * time to Toolbox (or soon will not be). No dismiss: it goes when the connection is right. It never takes focus
 * by itself; the sentence is announced by the live region in TimerBar, only when the state changes. The one time
 * it moves focus: a keyboard user pressed its button and the button went (Connect becomes "waiting", which has
 * none), so focus goes to the message instead of dropping to the page.
 */
export function ConnectionStrip({ kind, connectUrl }: { kind: StripKind; connectUrl: string | null }) {
  const { openSettings } = useStore();
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const section = useRef<HTMLElement>(null);
  const message = useRef<HTMLSpanElement>(null);
  // Whether the keyboard was inside the strip (same pattern as the timer bar).
  const inside = useRef(false);
  const connect = async () => {
    setWorking(true);
    setFailed(false);
    const ok = await myDay.connect();
    setFailed(!ok);
    setWorking(false);
  };

  useEffect(() => {
    const el = section.current;
    if (!el) return;
    const onIn = () => {
      inside.current = true;
    };
    const onOut = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null;
      if (next && !el.contains(next)) inside.current = false;
    };
    el.addEventListener('focusin', onIn);
    el.addEventListener('focusout', onOut);
    return () => {
      el.removeEventListener('focusin', onIn);
      el.removeEventListener('focusout', onOut);
    };
  }, []);

  // The strip stays but its focused button went (a new state): focus the message.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the state changes.
  useEffect(() => {
    setFailed(false);
    if (!inside.current) return;
    const at = document.activeElement;
    if (!at || at === document.body) message.current?.focus({ preventScroll: true });
  }, [kind]);

  // The strip goes while the keyboard is in it (the timer bar, if it stays, hands focus on to its own control).
  useEffect(
    () => () => {
      if (!inside.current) return;
      inside.current = false;
      requestAnimationFrame(() => {
        const a = document.activeElement;
        if (a && a !== document.body) return;
        const next =
          document.querySelector<HTMLElement>('[data-timer-stop]') ??
          document.querySelector<HTMLElement>('[data-timer-start]') ??
          document.getElementById('main');
        next?.focus({ preventScroll: true });
      });
    },
    [],
  );

  const button = (label: string, onClick: () => void, busy = false) => (
    <button
      type="button"
      className="btn"
      data-size="small"
      aria-disabled={busy || undefined}
      onClick={() => {
        if (!busy) onClick();
      }}
    >
      {label}
    </button>
  );
  const canConnect = kind === 'lost' || kind === 'expiring' || kind === 'not-connected';
  return (
    <section
      className="conn-strip"
      id={CONNECTION_STRIP_ID}
      data-kind={kind}
      aria-label="Toolbox connection"
      ref={section}
    >
      <span className="conn-text" ref={message} tabIndex={-1}>
        {STRIP_WORDS[kind]}
      </span>
      {failed && canConnect ? (
        <span className="conn-text" role="alert">
          {CONNECT_FAILED}
        </span>
      ) : null}
      {kind === 'lost' || kind === 'expiring' ? button('Reconnect', () => void connect(), working) : null}
      {kind === 'not-connected' ? button('Connect to Toolbox', () => void connect(), working) : null}
      {kind === 'no-address'
        ? button('Open Settings', () => openSettings('general', 'toolbox-address'))
        : null}
      {kind === 'waiting' && connectUrl ? (
        <a className="conn-link" href={connectUrl} target="_blank" rel="noreferrer">
          Open Toolbox yourself
        </a>
      ) : null}
    </section>
  );
}
