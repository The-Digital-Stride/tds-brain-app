import { useEffect, useId, useRef, useState } from 'react';
import type { TimerState } from '../../../shared/time-contract.ts';
import { useMyDay } from '../apps/my-day/store.ts';
import { Confirm } from '../shell/Confirm.tsx';
import { useNow } from '../shell/useNow.ts';
import { useTimeAllowed } from './access.ts';
import { ConnectionStrip, STRIP_WORDS, stripKind } from './ConnectionStrip.tsx';
import { time, useTime } from './store.ts';
import { askReasons, clockWords, minutesWords, SHORTEN_ERROR } from './words.ts';

/** How often the timer is read: it is also the server's heartbeat, so a sleeping Mac is noticed. */
export const TIMER_POLL_MS = 30_000;

/** While Cortex waits for Allow in Toolbox: the status is read this often, for up to this long. */
export const PENDING_POLL_MS = 2000;
export const PENDING_POLL_FOR_MS = 10 * 60 * 1000;

/**
 * Reads the status and the timer about every 30 seconds, and again when the window is used, whatever the
 * connection (so one that runs out, is revoked or moves is noticed). While waiting for Allow in Toolbox the
 * status is read every 2 seconds, for up to 10 minutes. Both are local and cheap.
 */
function useTimePolling(enabled: boolean): void {
  const status = useMyDay().status;
  const pending = status?.connection.state === 'not-connected' && status.connection.pending;
  useEffect(() => {
    if (!enabled || !pending) return;
    const until = Date.now() + PENDING_POLL_FOR_MS;
    const timer = setInterval(() => {
      if (Date.now() > until) clearInterval(timer);
      else void time.loadStatus();
    }, PENDING_POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, pending]);
  useEffect(() => {
    if (!enabled) return;
    void time.poll();
    const id = setInterval(() => void time.poll(), TIMER_POLL_MS);
    const onFocus = () => void time.poll();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void time.poll();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled]);
}

/** How long the zone stays on screen after the timer goes, so its slide-out can play (time.css: .34s). */
export const LEAVE_MS = 340;

type Running = Extract<TimerState, { state: 'running' }>;
type Notice = ReturnType<typeof useTime>['notice'];

/**
 * The timer zone (decisions 6 to 8, plan 2026-11-30-timer-chip-pause). Shown on every screen while a timer runs or
 * waits for an answer. It sits in the column right of the rail, above the drawers and the page, and tells the
 * desk its height (`--timer-bar-h`), so the floating panels start below it. Only the start and stop are announced.
 * When the timer goes the zone stays a moment, so its slide-out can play.
 */
export function TimerBar({ inert }: { inert?: boolean }) {
  const allowed = useTimeAllowed();
  useTimePolling(allowed);
  const s = useTime();
  const zone = useRef<HTMLDivElement>(null);
  // Whether the keyboard was inside the bar, so that when the bar goes (stopped, answered, dismissed) focus
  // is handed on instead of dropping to the page's top.
  const inside = useRef(false);
  const mine = useMyDay();
  const strip = allowed ? stripKind(mine.status) : null;
  const shown = allowed && (s.timer.state !== 'idle' || s.notice !== null || strip !== null);

  // What the zone held while it was shown, so the slide-out still has something to show.
  const last = useRef<{ timer: Running | null; notice: Notice; strip: typeof strip }>({
    timer: null,
    notice: null,
    strip: null,
  });
  if (shown) {
    last.current = {
      timer: s.timer.state === 'running' ? s.timer : null,
      notice: s.notice,
      strip,
    };
  }
  const held = shown
    ? { timer: s.timer.state === 'running' ? s.timer : null, notice: s.notice, strip }
    : last.current;

  // Mounted while shown and for LEAVE_MS after; open is the slide's end state (closed for a frame on the way in).
  const [mounted, setMounted] = useState(shown);
  const [open, setOpen] = useState(shown);
  useEffect(() => {
    if (shown) {
      setMounted(true);
      let inner = 0;
      const outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => setOpen(true));
      });
      return () => {
        cancelAnimationFrame(outer);
        cancelAnimationFrame(inner);
      };
    }
    setOpen(false);
    const id = setTimeout(() => setMounted(false), LEAVE_MS);
    return () => clearTimeout(id);
  }, [shown]);
  const present = shown || mounted;

  // Tells the desk how tall the zone is, so the floating panels start below it. The height follows the slide.
  useEffect(() => {
    const el = zone.current;
    const root = document.documentElement;
    if (!present || !el) {
      root.style.removeProperty('--timer-bar-h');
      return;
    }
    const onIn = () => {
      inside.current = true;
    };
    const onOut = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null;
      if (next && !el.contains(next)) inside.current = false;
    };
    el.addEventListener('focusin', onIn);
    el.addEventListener('focusout', onOut);
    const gone = () => {
      if (!inside.current) return;
      inside.current = false;
      // To the control that can start the next timer, when one is on screen; else the page's main area.
      requestAnimationFrame(() => {
        const a = document.activeElement;
        if (a && a !== document.body) return;
        const next =
          document.querySelector<HTMLElement>('[data-timer-start]') ?? document.getElementById('main');
        next?.focus({ preventScroll: true });
      });
    };
    const measure = () => root.style.setProperty('--timer-bar-h', `${el.offsetHeight}px`);
    measure();
    const watcher = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    watcher?.observe(el);
    return () => {
      watcher?.disconnect();
      el.removeEventListener('focusin', onIn);
      el.removeEventListener('focusout', onOut);
      root.style.removeProperty('--timer-bar-h');
      gone();
    };
  }, [present]);

  if (!allowed) return null;
  return (
    <>
      {present ? (
        <div
          className="timer-zone"
          data-open={open && shown ? 'true' : 'false'}
          ref={zone}
          inert={inert || !shown}
        >
          <div className="timer-zone-in">
            {held.strip ? <ConnectionStrip kind={held.strip} connectUrl={mine.connectUrl} /> : null}
            {held.timer ? <RunningChip timer={held.timer} /> : null}
            {shown && s.timer.state === 'asking' ? <Asking /> : null}
            {held.notice ? (
              <div className="notice" data-shape="strip" data-level={held.notice.tone}>
                <span>{held.notice.text}</span>
                <button
                  type="button"
                  className="btn"
                  data-variant="quiet"
                  data-size="small"
                  onClick={time.dismissNotice}
                >
                  Dismiss
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

/**
 * The two visually-hidden status lines: the start and stop sentence, and the connection sentence. They stay
 * outside the desk (App.tsx), which is inert behind the palette, the viewer and the tour, so they are still announced.
 */
export function TimerStatus() {
  const allowed = useTimeAllowed();
  const s = useTime();
  const mine = useMyDay();
  const strip = allowed ? stripKind(mine.status) : null;
  if (!allowed) return null;
  return (
    <>
      {/* Always on the page, so a screen reader announces the sentence when it arrives. */}
      <p className="visually-hidden" role="status" data-testid="timer-status">
        {s.announce}
      </p>
      {/* Says the connection sentence when it changes (and nothing when it is right); the strip itself is silent. */}
      <p className="visually-hidden" role="status" data-testid="connection-status">
        {strip ? STRIP_WORDS[strip] : ''}
      </p>
    </>
  );
}

/** The clock: two hands, which turn only while the timer ticks (time.css). */
function Clock({ ticking }: { ticking: boolean }) {
  return (
    <svg className="timer-clock-face" data-ticking={ticking} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="2" />
      <line
        className="timer-hand timer-hand-short"
        x1="12"
        y1="12"
        x2="12"
        y2="7.5"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <line
        className="timer-hand timer-hand-long"
        x1="12"
        y1="12"
        x2="12"
        y2="4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" />
    </svg>
  );
}

function RunningChip({ timer }: { timer: Running }) {
  const s = useTime();
  const now = useNow(1000);
  const paused = timer.pausedAt !== null;
  // Worked time: leaves out finished pauses and the one in progress, so it holds still while paused.
  const pausedFor = timer.pausedMs + (timer.pausedAt ? Math.max(0, now - Date.parse(timer.pausedAt)) : 0);
  const elapsed = now - Date.parse(timer.startedAt) - pausedFor;
  return (
    <section className="timer-chip" aria-label="Timer" data-paused={paused}>
      <Clock ticking={!paused} />
      {/* Not a live region: the ticking is never announced. */}
      <span className="timer-clock" data-testid="timer-clock">
        {clockWords(elapsed)}
      </span>
      <span className="timer-for">{timer.label}</span>
      <span className="timer-chip-btns">
        <button
          type="button"
          className="btn timer-swap"
          data-size="small"
          aria-disabled={s.busy || undefined}
          onClick={() => void (paused ? time.resume() : time.pause())}
        >
          {/* Both words stay, stacked in one cell, so the button is as wide as "Resume" whichever shows. */}
          <span aria-hidden={paused || undefined} data-unused={paused || undefined}>
            Pause
          </span>
          <span aria-hidden={!paused || undefined} data-unused={!paused || undefined}>
            Resume
          </span>
        </button>
        <button
          type="button"
          className="btn"
          data-size="small"
          data-timer-stop="true"
          aria-disabled={s.busy || undefined}
          onClick={() => void time.stop()}
        >
          Stop
        </button>
      </span>
    </section>
  );
}

/** Stopped, and waiting: a timer left over 10 hours, or across a sleep, is never saved without an answer. */
function Asking() {
  const s = useTime();
  const id = useId();
  const [shortening, setShortening] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLParagraphElement>(null);
  const t = s.timer;
  const shortenBtn = useRef<HTMLButtonElement>(null);
  const discardBtn = useRef<HTMLButtonElement>(null);
  const back = useRef<'shorten' | 'discard' | null>(null);
  // The question is announced politely (the status line says so). It moves the keyboard only when the person
  // is not in the middle of something: focus on the page's top, or on the bar itself (they just pressed Stop).
  useEffect(() => {
    const at = document.activeElement;
    if (!at || at === document.body || at.closest('.timer-zone'))
      heading.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (shortening) box.current?.focus();
  }, [shortening]);
  // Back and Keep it return to the button that opened them.
  useEffect(() => {
    if (shortening || discarding || back.current === null) return;
    (back.current === 'shorten' ? shortenBtn : discardBtn).current?.focus();
    back.current = null;
  }, [shortening, discarding]);
  if (t.state !== 'asking') return null;
  const max = t.minutes;
  const saveShort = () => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > max) {
      setError(SHORTEN_ERROR(max));
      box.current?.focus();
      return;
    }
    void time.answer({ action: 'shorten', minutes: n });
  };
  return (
    <section className="timer-bar timer-ask" aria-label="Timer needs an answer" data-asking="true">
      <p className="timer-ask-text" ref={heading} tabIndex={-1} id={`${id}-text`}>
        Your timer for <strong>{t.label}</strong> stopped after {minutesWords(max)}.{askReasons(t.reasons)}{' '}
        What should Cortex do with the time?
      </p>
      {discarding ? (
        <Confirm
          label="Discard this time"
          text={`Discard ${minutesWords(max)}? Nothing will be saved.`}
          action="Discard time"
          safe="Keep it"
          variant="danger"
          busy={s.busy}
          onConfirm={() => void time.answer({ action: 'discard' })}
          onCancel={() => {
            back.current = 'discard';
            setDiscarding(false);
          }}
        />
      ) : shortening ? (
        <form
          className="timer-short"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (!s.busy) saveShort();
          }}
        >
          <label htmlFor={`${id}-mins`}>Minutes to keep</label>
          <input
            id={`${id}-mins`}
            ref={box}
            type="number"
            className="field"
            min={1}
            max={max}
            step={1}
            inputMode="numeric"
            value={value}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-err` : undefined}
            onChange={(e) => {
              setValue(e.target.value);
              setError('');
            }}
          />
          <button
            type="submit"
            className="btn"
            data-variant="primary"
            data-size="small"
            aria-disabled={s.busy || undefined}
          >
            Save shortened time
          </button>
          <button
            type="button"
            className="btn"
            data-size="small"
            onClick={() => {
              back.current = 'shorten';
              setShortening(false);
            }}
          >
            Back
          </button>
          {error ? (
            <p className="error" id={`${id}-err`} role="alert">
              {error}
            </p>
          ) : null}
        </form>
      ) : (
        <div className="timer-ask-actions">
          <button
            type="button"
            className="btn"
            data-variant="primary"
            data-size="small"
            aria-disabled={s.busy || undefined}
            onClick={() => void time.answer({ action: 'save' })}
          >
            Save
          </button>
          <button
            type="button"
            className="btn"
            data-size="small"
            ref={shortenBtn}
            onClick={() => {
              setValue(String(max));
              setShortening(true);
            }}
          >
            Shorten
          </button>
          <button
            type="button"
            className="btn"
            data-size="small"
            ref={discardBtn}
            onClick={() => setDiscarding(true)}
          >
            Discard
          </button>
        </div>
      )}
    </section>
  );
}
