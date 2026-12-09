import { useSyncExternalStore } from 'react';
import type { ProjectKey } from '../../../shared/projects-contract.ts';
import type {
  ProjectItemAnswer,
  TimerAnswerRequest,
  TimerStartRequest,
  TimerState,
  WorkItemOption,
} from '../../../shared/time-contract.ts';
import { api } from '../api.ts';
import { myDay } from '../apps/my-day/store.ts';
import { minutesWords } from './words.ts';

/**
 * Log time and the timer, shared by the timer bar, the Log time forms and the Start timer buttons (plan
 * 2026-11-30-time-log-and-timer). They sit in different places in the shell, so it lives outside React.
 * Owners and scouts only: nothing here is called for anyone else (`useTimePolling` is only mounted for them).
 */
export interface Notice {
  tone: 'ok' | 'warn' | 'error';
  text: string;
}

export interface TimeState {
  /** Toolbox is connected. Null until the first answer; false hides every control (no broken states). */
  connected: boolean | null;
  timer: TimerState;
  /** Today and the earliest day Log time offers (YYYY-MM-DD), from the status. */
  today: string | null;
  earliest: string | null;
  /** Cortex project key to Toolbox item (`links.projects`). */
  links: Record<string, string>;
  /** The links have been read at least once. Until then "Add to Toolbox" isn't offered: a link may exist. */
  linksLoaded: boolean;
  workItems: WorkItemOption[];
  workItemsLoaded: boolean;
  /** The last Log time success, and which control it was for (`at`), so only that one shows it. */
  logged: { at: string; text: string } | null;
  /** A start, stop or answer is on its way. */
  busy: boolean;
  /** After a stop or answer: what was saved, and the overlap warning. */
  notice: Notice | null;
  /** What a screen reader hears: start, pause, resume and stop only, never the ticking. */
  announce: string;
}

const initial = (): TimeState => ({
  connected: null,
  timer: { state: 'idle' },
  today: null,
  earliest: null,
  links: {},
  linksLoaded: false,
  workItems: [],
  workItemsLoaded: false,
  logged: null,
  busy: false,
  notice: null,
  announce: '',
});

let state = initial();
const listeners = new Set<() => void>();

function set(patch: Partial<TimeState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

const failureText = (err: unknown): string =>
  err instanceof Error && err.message ? err.message : 'Something went wrong. Try again.';

/**
 * The item to remember for a project (decision 23, as the server does): the project's own item, never a
 * monthly task, whose month moves on. A task with a month is swapped for the project it sits under.
 */
export function rememberableItem(workItemId: string, items: readonly WorkItemOption[]): string {
  const item = items.find((w) => w.id === workItemId);
  return item?.parentId && item.month !== null ? item.parentId : workItemId;
}

/** What a screen reader hears when the timer's state changes (start, pause, resume and stop only). */
function announceChange(before: TimerState, after: TimerState): string | null {
  if (before.state !== 'running' && after.state === 'running') return `Timer started: ${after.label}.`;
  if (before.state === 'running' && after.state === 'running' && before.id === after.id) {
    if (before.pausedAt === null && after.pausedAt !== null) return 'Timer paused.';
    if (before.pausedAt !== null && after.pausedAt === null) return 'Timer resumed.';
    return null;
  }
  if (before.state === 'running' && after.state === 'idle') return 'Timer stopped.';
  if (before.state === 'running' && after.state === 'asking') return 'Timer stopped. It needs an answer.';
  if (before.state === 'idle' && after.state === 'asking') return 'A timer is waiting for an answer.';
  return null;
}

function setTimer(next: TimerState): void {
  const said = announceChange(state.timer, next);
  set({ timer: next, ...(said ? { announce: said } : {}) });
}

/** Takes what My day's status says (`connected`, today, the earliest day); loads the links when newly connected. */
function followMyDay(): void {
  const status = myDay.get().status;
  if (!status) return;
  const connected = status.connection.state === 'connected';
  const became = connected && state.connected !== true;
  if (connected === state.connected && status.today === state.today && status.earliest === state.earliest)
    return;
  set({ connected, today: status.today, earliest: status.earliest });
  if (became) void time.loadLinks();
}
// Whoever reads the status (My day, Connect, Disconnect, the poll) updates both at once.
myDay.subscribe(followMyDay);

/** After time lands in a day, a My day that is already on screen (and not being edited) reads it again. */
function refreshMyDay(): void {
  const mine = myDay.get();
  if (mine.date && mine.editing === null && mine.status) void myDay.loadDay(mine.date);
}

export const time = {
  get: (): TimeState => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  reset(): void {
    state = initial();
    for (const l of listeners) l();
  },

  /**
   * Reads the status. There is one copy, in My day's store (which also reloads the work items and the day when
   * Toolbox becomes connected); `connected` follows it. A failure leaves what was known.
   */
  async loadStatus(): Promise<void> {
    await myDay.loadStatus();
    followMyDay();
  },

  /** `GET timer`: also the server's heartbeat, so it is called about every 30 seconds. */
  async loadTimer(): Promise<void> {
    try {
      setTimer(await api.timeTimer());
    } catch {
      // The bar keeps what it last knew.
    }
  },

  /**
   * One poll round: the status (whatever the state, so a lost connection is noticed), then the timer. The timer is read whatever the
   * connection, so a running timer always shows on the bar; only the Start timer and Log time buttons need Toolbox.
   */
  async poll(): Promise<void> {
    await time.loadStatus();
    await time.loadTimer();
  },

  async loadLinks(): Promise<void> {
    try {
      set({ links: (await api.timeProjectLinks()).projects, linksLoaded: true });
    } catch {
      // The form simply opens with nothing picked.
    }
  },

  async loadWorkItems(): Promise<void> {
    try {
      const answer = await api.timeWorkItems();
      set({ workItems: answer.items, workItemsLoaded: true });
    } catch {
      set({ workItemsLoaded: true });
    }
  },

  /**
   * "Add to Toolbox": the server makes (or finds) the project's work item and answers the list again, which goes
   * into both stores. Throws with the server's plain message when it is refused.
   */
  async addProject(project: ProjectKey): Promise<ProjectItemAnswer> {
    const answer = await api.timeProjectItem({ project });
    set({ workItems: answer.workItems.items, workItemsLoaded: true });
    myDay.applyWorkItems(answer.workItems);
    return answer;
  },

  /** Starts a timer; true when it is running. */
  async start(req: TimerStartRequest): Promise<boolean> {
    if (state.busy) return false;
    set({ busy: true, notice: null });
    try {
      setTimer(await api.timeTimerStart(req));
      if (req.project && req.workItemId && req.remember !== false) {
        time.rememberLink(req.project, req.workItemId);
      }
      return true;
    } catch (err) {
      set({ notice: { tone: 'error', text: failureText(err) } });
      void time.loadTimer();
      return false;
    } finally {
      set({ busy: false });
    }
  },

  async stop(): Promise<void> {
    if (state.busy) return;
    set({ busy: true, notice: null });
    try {
      const answer = await api.timeTimerStop();
      time.apply(answer);
    } catch (err) {
      set({ notice: { tone: 'error', text: failureText(err) } });
    } finally {
      set({ busy: false });
    }
  },

  /** Pause and Resume (plan 2026-11-30-timer-chip-pause): the timer keeps running; pauses aren't worked time. */
  async pause(): Promise<void> {
    await time.changePause(api.timeTimerPause);
  },

  async resume(): Promise<void> {
    await time.changePause(api.timeTimerResume);
  },

  /** One pause or resume at a time, like stop; a refusal shows as a notice and the bar reads the timer again. */
  async changePause(call: () => Promise<TimerState>): Promise<void> {
    if (state.busy) return;
    set({ busy: true, notice: null });
    try {
      setTimer(await call());
    } catch (err) {
      set({ notice: { tone: 'error', text: failureText(err) } });
      void time.loadTimer();
    } finally {
      set({ busy: false });
    }
  },

  async answer(req: TimerAnswerRequest): Promise<void> {
    if (state.busy) return;
    set({ busy: true, notice: null });
    try {
      time.apply(await api.timeTimerAnswer(req), req.action);
    } catch (err) {
      set({ notice: { tone: 'error', text: failureText(err) } });
    } finally {
      set({ busy: false });
    }
  },

  /** Takes what stop or answer said: the new state, and a notice when time was saved. */
  apply(answer: Awaited<ReturnType<typeof api.timeTimerStop>>, action?: TimerAnswerRequest['action']): void {
    setTimer(answer.timer);
    if (answer.saved.length > 0) {
      const total = answer.saved.reduce((sum, s) => sum + s.minutes, 0);
      const overlap = answer.overlapsChat
        ? ' It overlaps time Cortex counted from a chat. Check My day so it is not counted twice.'
        : '';
      set({
        notice: {
          tone: answer.overlapsChat ? 'warn' : 'ok',
          text: `Saved ${minutesWords(total)} to My day.${overlap}`,
        },
        announce: `Timer stopped. Saved ${minutesWords(total)} to My day.`,
      });
      refreshMyDay();
    } else if (action === 'discard') {
      set({
        notice: { tone: 'ok', text: 'Timer discarded. Nothing was saved.' },
        announce: 'Timer discarded.',
      });
    }
  },

  /** A manual entry was added by a Log time form: remember the pick locally so the next form is prefilled. */
  rememberLink(project: ProjectKey, workItemId: string): void {
    set({ links: { ...state.links, [project]: rememberableItem(workItemId, state.workItems) } });
  },

  setLogged: (logged: TimeState['logged']) => set({ logged }),
  dismissNotice: () => set({ notice: null }),
  refreshMyDay,
};

export function useTime(): TimeState {
  return useSyncExternalStore(time.subscribe, time.get);
}
