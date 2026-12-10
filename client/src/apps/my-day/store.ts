import { useSyncExternalStore } from 'react';
import type {
  AddEntryRequest,
  ConfirmAnswer,
  DayView,
  EntryPatchRequest,
  TimeStatus,
  WorkItemOption,
  WorkItemsAnswer,
} from '../../../../shared/time-contract.ts';
import { api } from '../../api.ts';

/** What the My day sheet and its edit panel share. They are mounted in different places in the shell, so it lives outside React. */
export interface Notice {
  tone: 'ok' | 'warn' | 'error';
  text: string;
}

export interface MyDayState {
  status: TimeStatus | null;
  statusError: string | null;
  /** The day on show (YYYY-MM-DD); null until the status says what today is. */
  date: string | null;
  day: DayView | null;
  dayState: 'idle' | 'loading' | 'ready' | 'error';
  dayError: string | null;
  workItems: WorkItemOption[];
  /** The last fetch failed, so `workItems` is the copy saved at `workItemsFetchedAt`. */
  workItemsStale: boolean;
  workItemsFetchedAt: string | null;
  /** An entry id, 'new' for the add form, or null. Shown in the panel. */
  editing: string | null;
  /** A change, a refresh or a confirm is on its way. */
  busy: boolean;
  notice: Notice | null;
  /** The Toolbox address Cortex opened (kept so it can be shown as a link). */
  connectUrl: string | null;
  /** Where focus goes once the screen has drawn: a `data-focus` value ("myday:<id>" or "myday:add"). */
  focusTo: string | null;
}

const initial = (): MyDayState => ({
  status: null,
  statusError: null,
  date: null,
  day: null,
  dayState: 'idle',
  dayError: null,
  workItems: [],
  workItemsStale: false,
  workItemsFetchedAt: null,
  editing: null,
  busy: false,
  notice: null,
  connectUrl: null,
  focusTo: null,
});

export const CONFIRM_NOTICES = {
  conflict: 'This day was changed somewhere else. Check it, then confirm again.',
  invalid: 'Toolbox could not accept some entries. Check the notes on each one.',
  locked: 'This month is closed in Toolbox.',
  forbidden: 'Toolbox did not accept this. Only admins can send time for now.',
  notSent: 'Not sent. Your day is kept on this Mac; try again.',
  confirmed: 'Day confirmed.',
} as const;

const failureText = (err: unknown): string =>
  err instanceof Error && err.message ? err.message : 'Something went wrong. Try again.';

let state = initial();
const listeners = new Set<() => void>();
let dayToken = 0;
let shown = false;
let statusRead: Promise<boolean> | null = null;

async function readStatus(): Promise<boolean> {
  try {
    // Known and not connected (not-connected, pending or lost): only a change from that counts as newly connected.
    const was = state.status !== null && !connected(state.status);
    try {
      const status = await api.timeStatus();
      set({ status, statusError: null });
      if (!(was && connected(status))) return false;
      await myDay.loadWorkItems(true);
      if (!shown || !state.date) return false;
      await myDay.loadDay(state.date);
      return true;
    } catch (err) {
      set({ statusError: failureText(err) });
      return false;
    }
  } finally {
    statusRead = null;
  }
}

function set(patch: Partial<MyDayState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

/** The status says whether Toolbox is connected, which decides whether work items can be read. */
function connected(s: TimeStatus | null): boolean {
  return s?.connection.state === 'connected';
}

export const myDay = {
  get: (): MyDayState => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  reset(): void {
    dayToken++;
    shown = false;
    statusRead = null;
    state = initial();
    for (const l of listeners) l();
  },

  /** Tells the store whether the My day screen is on show (the day is only reloaded for a screen that is). */
  setOpen(open: boolean): void {
    shown = open;
  },

  /**
   * Reads the status; true when it also reloaded the day on show. One read runs at a time: a second caller
   * shares it (`fresh` waits for it and reads again, for after a change such as Connect). The global poll
   * never chooses the day; `open` (My day opening) does, defaulting to today. A change from a known
   * not-connected, lost or pending state to connected reloads the work items, and the day only when My day is on show.
   */
  async loadStatus(opts: { open?: boolean; fresh?: boolean } = {}): Promise<boolean> {
    if (statusRead && opts.fresh) await statusRead;
    if (!statusRead) statusRead = readStatus();
    const reloaded = await statusRead;
    if (opts.open && state.date === null && state.status) set({ date: state.status.today });
    return reloaded;
  },

  /** Takes a work items list another screen already has (the answer to an "Add to Toolbox"). */
  applyWorkItems(answer: WorkItemsAnswer): void {
    set({
      workItems: answer.items,
      workItemsStale: answer.stale === true,
      workItemsFetchedAt: answer.fetchedAt ?? null,
    });
  },

  /**
   * Reads the open day again without closing the panel (other entries for a project just added to Toolbox fill
   * in on the server). A failure leaves the day as it was.
   */
  async reloadDay(): Promise<void> {
    const date = state.date;
    if (!date) return;
    try {
      const day = await api.timeDay(date);
      if (state.date === date) set({ day });
    } catch {
      // The day on screen stays.
    }
  },

  async loadWorkItems(refresh = false): Promise<void> {
    if (!connected(state.status)) return;
    try {
      const answer = await api.timeWorkItems(refresh);
      set({
        workItems: answer.items,
        workItemsStale: answer.stale === true,
        workItemsFetchedAt: answer.fetchedAt ?? null,
      });
    } catch {
      // The day still shows; names fall back to "Closed in Toolbox".
    }
  },

  async loadDay(date: string): Promise<void> {
    const token = ++dayToken;
    set({ date, dayState: 'loading', dayError: null, editing: null, notice: null });
    try {
      const day = await api.timeDay(date);
      if (token !== dayToken) return;
      set({ day, dayState: 'ready' });
      // An empty list while connected usually means the last fetch failed (a Toolbox slow to answer just after
      // Allow, for one): ask again rather than leave Work item with only "None" (live test, 2026-11-28).
      if (connected(state.status) && state.workItems.length === 0) await myDay.loadWorkItems();
    } catch (err) {
      if (token !== dayToken) return;
      set({ day: null, dayState: 'error', dayError: failureText(err) });
    }
  },

  /** Re-reads the day's chats (hidden for a confirmed day), and the work items. */
  async refresh(): Promise<void> {
    const date = state.date;
    if (!date || state.busy) return;
    set({ busy: true, notice: null });
    try {
      const [day] = await Promise.all([api.timeRefresh(date), myDay.loadWorkItems(true)]);
      if (state.date === date) set({ day });
    } catch (err) {
      set({ notice: { tone: 'error', text: failureText(err) } });
    } finally {
      set({ busy: false });
    }
  },

  /** Runs one change on the day; the server answers with the whole day. True when it worked. */
  async change(run: (date: string) => Promise<DayView>): Promise<boolean> {
    const date = state.date;
    if (!date || state.busy) return false;
    set({ busy: true, notice: null });
    try {
      const day = await run(date);
      if (state.date === date) set({ day });
      return true;
    } catch (err) {
      set({ notice: { tone: 'error', text: failureText(err) } });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  addEntry: (req: AddEntryRequest) => myDay.change((d) => api.timeAddEntry(d, req)),
  saveEntry: (id: string, req: EntryPatchRequest) => myDay.change((d) => api.timeChangeEntry(d, id, req)),
  deleteEntry: (id: string, asPrivate: boolean) => myDay.change((d) => api.timeDeleteEntry(d, id, asPrivate)),
  /** Takes a task's line off the day ("Tasks with no time yet"). The answer is the whole day. */
  removeTaskRecord: (taskId: string) => myDay.change((d) => api.timeRemoveTaskRecord(d, { taskId })),

  /**
   * "Suggest from chat" (plan decision 33): Claude's one-line suggestion for an entry, or the plain reason
   * there isn't one. Changes nothing, here or on the server; the edit form decides what to do with it.
   */
  async suggest(id: string): Promise<{ suggestion: string } | { error: string }> {
    const date = state.date;
    if (!date) return { error: 'Something went wrong. Try again.' };
    try {
      const { suggestion } = await api.timeSuggest(date, id);
      return { suggestion };
    } catch (err) {
      return { error: failureText(err) };
    }
  },

  async confirm(): Promise<void> {
    const date = state.date;
    if (!date || state.busy) return;
    set({ busy: true, notice: null });
    try {
      const answer: ConfirmAnswer = await api.timeConfirm(date);
      if (state.date !== date) return;
      const day = answer.day;
      switch (answer.outcome) {
        case 'confirmed':
          set({ day, notice: { tone: 'ok', text: CONFIRM_NOTICES.confirmed } });
          break;
        case 'conflict':
          set({ day, notice: { tone: 'warn', text: CONFIRM_NOTICES.conflict } });
          break;
        case 'invalid':
          set({ day, notice: { tone: 'warn', text: CONFIRM_NOTICES.invalid } });
          break;
        case 'locked':
          set({ day, notice: { tone: 'warn', text: CONFIRM_NOTICES.locked } });
          break;
        case 'forbidden':
          set({ day, notice: { tone: 'warn', text: CONFIRM_NOTICES.forbidden } });
          break;
        case 'not-connected':
          set({ day, notice: { tone: 'warn', text: answer.message } });
          void myDay.loadStatus({ fresh: true });
          break;
        default:
          set({ day, notice: { tone: 'warn', text: CONFIRM_NOTICES.notSent } });
      }
    } catch (err) {
      set({ notice: { tone: 'error', text: failureText(err) } });
    } finally {
      set({ busy: false });
    }
  },

  /** Asks Toolbox for a connection; true when it started. A failure is also put on My day as a notice. */
  async connect(): Promise<boolean> {
    set({ notice: null });
    try {
      const { url } = await api.timeConnect();
      set({ connectUrl: url });
      await myDay.loadStatus({ fresh: true });
      return true;
    } catch (err) {
      set({ notice: { tone: 'error', text: failureText(err) } });
      return false;
    }
  },

  async disconnect(): Promise<void> {
    set({ notice: null });
    try {
      await myDay.disconnected(await api.timeDisconnect());
    } catch (err) {
      set({ notice: { tone: 'error', text: failureText(err) } });
    }
  },

  /** After Toolbox was disconnected elsewhere (Settings): the same clearing as Disconnect here, then the day reloads. */
  async disconnected(status: TimeStatus): Promise<void> {
    set({ status, workItems: [], workItemsStale: false, workItemsFetchedAt: null, connectUrl: null });
    if (state.date) await myDay.loadDay(state.date);
  },

  setStatus: (status: TimeStatus) => set({ status }),
  edit: (editing: string | null) => set({ editing }),
  /** Closes the edit form and asks for focus to go to `focusTo` (a `data-focus` value). */
  leave: (focusTo: string | null) => set({ editing: null, focusTo }),
  clearFocus: () => set({ focusTo: null }),
  dismissNotice: () => set({ notice: null }),
};

export function useMyDay(): MyDayState {
  return useSyncExternalStore(myDay.subscribe, myDay.get);
}
