/**
 * The timer (plan docs/plans/2026-11-30-time-log-and-timer.md; brain plan alpha-live-plan.md decisions 9, 11, 21).
 * One timer at a time, held in `<dataDir>/time/timer.json` (0600, written atomically) so it survives reloads,
 * windows and restarts, and so Cortex Time can read it.
 *
 * Stopping is safe to repeat: the stop time is saved first, entry ids are derived from the timer id and the
 * date, each entry is written inside its day's queue (skipped when that id is already there), and the timer
 * file is removed last. A crash or a double click therefore can't lose or double the time.
 * Nothing here logs labels, descriptions or ids.
 *
 * Pause (plan docs/plans/2026-11-30-timer-chip-pause.md) keeps the timer running: the file notes when the
 * current pause began and the finished pauses, and every count of time uses worked time, with pauses left out.
 */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { parseProjectKey } from '../../shared/projects.ts';
import {
  type ChatPlace,
  type DayDraft,
  type DraftEntry,
  type EntryValues,
  type LogTimeRequest,
  MINUTES_PER_DAY,
  TIME_DIR,
  TIMER_FILE,
  TIMER_LONG_MINUTES,
  TIMER_MAX_PAUSES,
  TIMER_SLEEP_GAP_MINUTES,
  TIMER_VERSION,
  type TimerAnswer,
  type TimerAnswerRequest,
  type TimerFile,
  type TimerPause,
  type TimerReason,
  type TimerSaved,
  type TimerStartRequest,
  type TimerState,
  type TimeServiceError,
  type WireWorkItem,
} from '../../shared/time-contract.ts';
import { addEntry, defaultBillable } from './changes.ts';
import { type DayStore, emptyDraft, londonDate, londonDayBounds } from './day-store.ts';
import type { LinksStore } from './links.ts';

const MINUTE = 60_000;
const WORK_ITEM_ID = /^[0-9a-f]{24}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_LABEL = 200;
const MAX_TASK_ID = 200;

const MSG_RUNNING = 'A timer is already running. Stop it first.';
const MSG_ASKING = 'Your last timer is waiting for an answer. Save, shorten or discard it first.';
const MSG_LABEL = `Say what the timer is for, in ${MAX_LABEL} characters or fewer.`;
const MSG_ITEM = 'That Toolbox project or task was not understood.';
const MSG_PROJECT = 'That project was not understood.';
const MSG_NOT_STOPPED = 'The timer is still running. Stop it first.';
const MSG_SHORTEN = 'Pick a number of minutes from 1 up to the time the timer ran.';
const MSG_DESCRIPTION = 'The description is too long or was not understood.';
const MSG_NO_TIMER = 'There is no timer running.';
const MSG_PAUSES = `This timer has been paused ${TIMER_MAX_PAUSES} times, the most it can be. Stop it and start a new one.`;

const badRequest = (message: string): TimeServiceError => ({ code: 'bad-request', message });

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** `<timer id>` + date → a stable lower-case UUID, so a repeated stop writes the same entry ids. */
export function timerEntryId(timerId: string, workDate: string): string {
  const h = createHash('sha256').update(`${timerId}|${workDate}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The instants of each London day a span touches, split at London midnight (23, 24 or 25 hour days). */
export function splitAtMidnight(
  startMs: number,
  endMs: number,
): Array<{ workDate: string; start: number; end: number }> {
  const out: Array<{ workDate: string; start: number; end: number }> = [];
  let cur = startMs;
  while (cur < endMs) {
    const workDate = londonDate(cur);
    const bounds = londonDayBounds(workDate);
    const end = Math.min(endMs, bounds.end);
    out.push({ workDate, start: cur, end });
    cur = end;
  }
  return out;
}

/**
 * The worked parts of a timer from its start up to `endMs`: the span with every pause taken out, the open one
 * included. A pause that begins at or after `endMs` (a shortened stop) takes nothing out.
 */
export function workedSpans(
  t: Pick<TimerFile, 'startedAt' | 'pausedAt' | 'pauses'>,
  endMs: number,
): Array<{ start: number; end: number }> {
  const gaps = t.pauses.map((p) => [Date.parse(p.from), Date.parse(p.to)] as const);
  if (t.pausedAt !== null) gaps.push([Date.parse(t.pausedAt), endMs]);
  gaps.sort((a, b) => a[0] - b[0]);
  const out: Array<{ start: number; end: number }> = [];
  let cur = Date.parse(t.startedAt);
  for (const [from, to] of gaps) {
    if (from >= endMs) break;
    if (from > cur) out.push({ start: cur, end: from });
    cur = Math.max(cur, to);
  }
  if (cur < endMs) out.push({ start: cur, end: endMs });
  return out;
}

/** Worked time (ms) from the start up to `endMs`. */
/** @internal for cortex-time fixtures */
export function workedMs(t: Pick<TimerFile, 'startedAt' | 'pausedAt' | 'pauses'>, endMs: number): number {
  return workedSpans(t, endMs).reduce((n, s) => n + s.end - s.start, 0);
}

/** The instant the first `minutes` worked minutes end (for Shorten), or `endMs` if they run past it. */
function endOfWorked(t: TimerFile, endMs: number, minutes: number): number {
  let left = minutes * MINUTE;
  for (const s of workedSpans(t, endMs)) {
    if (s.end - s.start >= left) return s.start + left;
    left -= s.end - s.start;
  }
  return endMs;
}

/**
 * The item to remember for a project (decision 23): the project's own item, never a monthly task (a task
 * with a month), whose month moves on. A monthly task is swapped for the project it sits under.
 */
export function rememberableItem(workItemId: string, list: readonly WireWorkItem[]): string {
  const item = list.find((w) => w.id === workItemId);
  return item && item.parentId !== null && item.month !== null ? item.parentId : workItemId;
}

/** A project's place: its client, or none for a personal project (plan 2026-12-09-cortex-projects-in-toolbox). */
export function placeOfProject(project: string | null): ChatPlace | null {
  const parsed = project === null ? null : parseProjectKey(project);
  if (project === null || parsed === null) return null;
  return { client: parsed.client === 'personal' ? null : parsed.client, project };
}

/** The listed top-level work item whose Toolbox key is this project (decision 11), or null. */
export function keyedItem(project: string, list: readonly WireWorkItem[]): string | null {
  return list.find((w) => w.parentId === null && w.cortexKey === project)?.id ?? null;
}

/** A London clock time `HH:MM` on a date as an instant (ms), or null when it doesn't exist that day. */
export function londonClockInstant(workDate: string, hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) return null;
  const [y, mo, d] = workDate.split('-').map(Number) as [number, number, number];
  const utc = Date.UTC(y, mo - 1, d, Number(m[1]), Number(m[2]));
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  for (const offsetHours of [0, 1]) {
    const t = utc - offsetHours * 3_600_000;
    if (londonDate(t) === workDate && clock.format(t) === hhmm) return t;
  }
  return null;
}

/** @internal for cortex-time fixtures */
export function parseTimer(raw: unknown): TimerFile | null {
  if (!isObj(raw) || raw.version !== TIMER_VERSION) return null;
  const str = (v: unknown): v is string => typeof v === 'string';
  const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';
  if (!str(raw.id) || !UUID.test(raw.id) || typeof raw.running !== 'boolean') return null;
  if (!str(raw.startedAt) || Number.isNaN(Date.parse(raw.startedAt))) return null;
  if (!str(raw.label) || !str(raw.description) || !str(raw.heartbeatAt)) return null;
  if (!strOrNull(raw.project) || !strOrNull(raw.workItemId) || !strOrNull(raw.taskId)) return null;
  if (raw.project !== null && parseProjectKey(raw.project) === null) return null;
  if (raw.workItemId !== null && !WORK_ITEM_ID.test(raw.workItemId)) return null;
  if (!strOrNull(raw.stoppedAt)) return null;
  let ask: TimerFile['ask'] = null;
  if (raw.ask !== null && raw.ask !== undefined) {
    if (!isObj(raw.ask) || !Array.isArray(raw.ask.reasons)) return null;
    ask = {
      reasons: raw.ask.reasons.filter(
        (r): r is TimerReason => r === 'long' || r === 'slept' || r === 'refused',
      ),
    };
  }
  if (!raw.running && (raw.stoppedAt === null || ask === null)) return null;
  // Files written before Pause have neither field: never paused.
  const instant = (v: unknown): v is string => str(v) && !Number.isNaN(Date.parse(v));
  if (raw.pausedAt !== undefined && raw.pausedAt !== null && !instant(raw.pausedAt)) return null;
  const pauses: TimerPause[] = [];
  if (raw.pauses !== undefined) {
    if (!Array.isArray(raw.pauses)) return null;
    for (const p of raw.pauses) {
      if (!isObj(p) || !instant(p.from) || !instant(p.to)) return null;
      pauses.push({ from: p.from, to: p.to });
    }
  }
  // Pauses must be in order, inside the timer and apart, so the paused time shown (pausedMs) and the worked
  // time saved (workedSpans) always agree. Anything else was not written by this app: set it aside.
  let edge = Date.parse(raw.startedAt);
  for (const p of pauses) {
    const from = Date.parse(p.from);
    const to = Date.parse(p.to);
    if (from < edge || to < from) return null;
    edge = to;
  }
  if (typeof raw.pausedAt === 'string' && Date.parse(raw.pausedAt) < edge) return null;
  return {
    version: TIMER_VERSION,
    id: raw.id,
    running: raw.running,
    startedAt: raw.startedAt,
    label: raw.label,
    project: raw.project,
    workItemId: raw.workItemId,
    taskId: raw.taskId,
    description: raw.description,
    heartbeatAt: raw.heartbeatAt,
    slept: raw.slept === true,
    stoppedAt: raw.stoppedAt,
    ask,
    pausedAt: raw.pausedAt ?? null,
    pauses,
  };
}

export interface TimerDeps {
  dataDir: string;
  days: DayStore;
  links: LinksStore;
  /** The known work items (for the billable default). */
  workItems: () => Promise<WireWorkItem[]>;
  /** The day as the service wants it before a change (merged items re-pointed). */
  prepare?: (draft: DayDraft) => DayDraft;
  /** Reads a day's capture first, so an overlap with a chat entry can be seen. Failures are ignored. */
  warm?: (workDate: string) => Promise<void>;
  now?: () => Date;
  newId?: () => string;
  log?: (line: string) => void;
  /** Heartbeat period; 0 turns the timed heartbeat off (tests). Default one minute. */
  heartbeatEveryMs?: number;
}

export interface TimerService {
  state(): Promise<TimerState>;
  start(req: TimerStartRequest): Promise<TimerState>;
  stop(): Promise<TimerAnswer>;
  answer(req: TimerAnswerRequest): Promise<TimerAnswer>;
  /** Pausing a paused timer answers it unchanged; no timer, or one asking, is a bad request. */
  pause(): Promise<TimerState>;
  /** Resuming a ticking timer answers it unchanged; no timer, or one asking, is a bad request. */
  resume(): Promise<TimerState>;
  /** Stops the heartbeat timer (the app closing, tests). */
  stopHeartbeat(): void;
}

/** @internal for cortex-time fixtures */
export function viewOf(file: TimerFile | null): TimerState {
  if (!file) return { state: 'idle' };
  const common = {
    id: file.id,
    startedAt: file.startedAt,
    label: file.label,
    project: file.project,
    workItemId: file.workItemId,
    taskId: file.taskId,
  };
  if (file.running) {
    const pausedMs = file.pauses.reduce((n, p) => n + Math.max(0, Date.parse(p.to) - Date.parse(p.from)), 0);
    return { state: 'running', ...common, pausedAt: file.pausedAt, pausedMs };
  }
  if (file.ask && file.ask.reasons.length > 0 && file.stoppedAt) {
    return {
      state: 'asking',
      ...common,
      stoppedAt: file.stoppedAt,
      reasons: file.ask.reasons,
      minutes: Math.round(workedMs(file, Date.parse(file.stoppedAt)) / MINUTE),
    };
  }
  return { state: 'idle' };
}

export function createTimer(deps: TimerDeps): TimerService {
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const log = deps.log ?? (() => {});
  const file = join(deps.dataDir, TIMER_FILE);
  const beatMs = deps.heartbeatEveryMs ?? MINUTE;
  let queue: Promise<unknown> = Promise.resolve();
  let beat: ReturnType<typeof setInterval> | null = null;

  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = queue.then(job, job);
    queue = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  async function load(): Promise<TimerFile | null> {
    let text: string;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
    try {
      const parsed = parseTimer(JSON.parse(text));
      if (parsed) return parsed;
    } catch {
      // set aside below
    }
    await fs.rename(file, `${file}.bad-${now().getTime()}`);
    log('The saved timer could not be read. A copy was kept and there is no timer.');
    return null;
  }

  async function save(t: TimerFile): Promise<void> {
    const dir = join(deps.dataDir, TIME_DIR);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.chmod(dir, 0o700);
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      await fs.writeFile(tmp, `${JSON.stringify(t, null, 2)}\n`, { mode: 0o600 });
      await fs.rename(tmp, file);
      await fs.chmod(file, 0o600);
    } catch (err) {
      await fs.rm(tmp, { force: true });
      throw err;
    }
  }

  const clear = () => fs.rm(file, { force: true });

  /**
   * Record that the server is alive; a long gap since the last beat means the Mac slept. A paused timer has no
   * beat (a Mac asleep through a lunch break isn't a question); Resume starts it again from now.
   */
  function beaten(t: TimerFile): TimerFile {
    if (!t.running || t.pausedAt !== null) return t;
    const at = now();
    const gap = at.getTime() - Date.parse(t.heartbeatAt);
    return { ...t, heartbeatAt: at.toISOString(), slept: t.slept || gap > TIMER_SLEEP_GAP_MINUTES * MINUTE };
  }

  function stopBeat(): void {
    if (beat) clearInterval(beat);
    beat = null;
  }

  function ensureBeat(running: boolean): void {
    if (!running) {
      stopBeat();
      return;
    }
    if (beat || beatMs <= 0) return;
    beat = setInterval(() => {
      void enqueue(async () => {
        const t = await load();
        if (!t?.running || t.pausedAt !== null) {
          stopBeat();
          return;
        }
        await save(beaten(t));
      }).catch(() => log('The timer heartbeat could not be saved.'));
    }, beatMs);
    beat.unref();
  }

  function overlapsChat(draft: DayDraft, values: EntryValues, id: string): boolean {
    if (values.startAt === null) return false;
    const s = Date.parse(values.startAt);
    const e = s + values.minutes * MINUTE;
    return draft.entries.some((x: DraftEntry) => {
      if (x.deleted || x.id === id || x.source !== 'cortex-chat' || x.values.startAt === null) return false;
      const xs = Date.parse(x.values.startAt);
      return xs < e && s < xs + x.values.minutes * MINUTE;
    });
  }

  /**
   * Write the worked time up to `endMs`, one entry per London day, each inside its day's queue. Safe to repeat.
   * A day's entry starts at its first worked instant and holds that day's worked minutes.
   */
  async function commit(
    t: TimerFile,
    endMs: number,
  ): Promise<{ saved: TimerSaved[]; overlapsChat: boolean }> {
    const byDay = new Map<string, { start: number; ms: number }>();
    for (const worked of workedSpans(t, endMs)) {
      for (const s of splitAtMidnight(worked.start, worked.end)) {
        const day = byDay.get(s.workDate);
        if (day) day.ms += s.end - s.start;
        else byDay.set(s.workDate, { start: s.start, ms: s.end - s.start });
      }
    }
    let spans = [...byDay].map(([workDate, d]) => ({ workDate, start: d.start, ms: d.ms }));
    if (spans.length > 1) spans = spans.filter((s) => Math.round(s.ms / MINUTE) >= 1);
    if (spans.length === 0) {
      const first = workedSpans(t, endMs)[0]?.start ?? Date.parse(t.startedAt);
      spans = [{ workDate: londonDate(first), start: first, ms: MINUTE }];
    }
    const list = await deps.workItems().catch(() => [] as WireWorkItem[]);
    const billable = defaultBillable(t.workItemId, list);
    // The entry keeps the timer's project (decision 9), so the row names it and "Remember for" is offered.
    const place = placeOfProject(t.project);
    const saved: TimerSaved[] = [];
    let overlap = false;
    for (const span of spans) {
      await deps.warm?.(span.workDate).catch(() => {});
      const id = timerEntryId(t.id, span.workDate);
      const dayEnd = londonDayBounds(span.workDate).end;
      // A day can be 25 hours long (clocks go back), but one entry never goes over MINUTES_PER_DAY.
      const minutes = Math.max(
        1,
        Math.min(Math.round(span.ms / MINUTE), Math.floor((dayEnd - span.start) / MINUTE), MINUTES_PER_DAY),
      );
      const values: EntryValues = {
        startAt: new Date(span.start).toISOString(),
        minutes,
        workItemId: t.workItemId,
        description: t.description,
        billable,
      };
      const problem: { message: string | null; already: boolean } = { message: null, already: false };
      await deps.days.update(span.workDate, (cur) => {
        const draft = (deps.prepare ?? ((d) => d))(cur ?? emptyDraft(span.workDate, now()));
        // Already written by an earlier stop (even if the person has since removed it): leave it alone, and
        // don't report it as saved now (after a stop refused part-way, a shorten would claim new minutes).
        if (draft.entries.some((e) => e.id === id)) {
          problem.already = true;
          return null;
        }
        const result = addEntry(draft, values, now(), () => id, place);
        if (!result.ok) {
          problem.message = result.message;
          return null;
        }
        const entries = result.draft.entries.map((e) =>
          // The entry keeps its task (plan 2026-12-10-task-records-in-my-day, decision 7).
          e.id === id && t.taskId !== null ? { ...e, source: 'cortex-task' as const, taskId: t.taskId } : e,
        );
        return { ...result.draft, entries };
      });
      if (problem.message !== null) throw badRequest(problem.message);
      if (problem.already) continue;
      const after = await deps.days.read(span.workDate);
      if (after.draft && overlapsChat(after.draft, values, id)) overlap = true;
      saved.push({ workDate: span.workDate, entryId: id, minutes });
    }
    return { saved, overlapsChat: overlap };
  }

  /** Stop time is saved first, so a repeat commits the same span; the file goes last. */
  async function finish(t: TimerFile, endMs: number): Promise<TimerAnswer> {
    const stopped: TimerFile = {
      ...t,
      running: false,
      stoppedAt: new Date(endMs).toISOString(),
      ask: { reasons: [] },
    };
    await save(stopped);
    let done: Awaited<ReturnType<typeof commit>>;
    try {
      done = await commit(stopped, endMs);
    } catch (err) {
      // A commit refused as a bad request will never succeed on a repeat: park the timer as asking, with a
      // reason, so the person can shorten or discard it. A disk error is thrown and retried next time.
      if (!(isObj(err) && err.code === 'bad-request')) throw err;
      const refused: TimerFile = { ...stopped, ask: { reasons: ['refused'] } };
      await save(refused);
      log('A timer stop was refused and is waiting for an answer.');
      return { timer: viewOf(refused), saved: [], overlapsChat: false };
    }
    await clear();
    return { timer: { state: 'idle' }, saved: done.saved, overlapsChat: done.overlapsChat };
  }

  /** A stop that was cut short by a crash is completed before anything else is answered. */
  async function settle(
    t: TimerFile | null,
  ): Promise<{ file: TimerFile | null; answer: TimerAnswer | null }> {
    if (t && !t.running && t.stoppedAt && t.ask && t.ask.reasons.length === 0) {
      const answer = await finish(t, Date.parse(t.stoppedAt));
      // Refused: the timer stays, asking, so every caller sees it rather than an idle bar.
      return answer.timer.state === 'asking' ? { file: await load(), answer: null } : { file: null, answer };
    }
    return { file: t, answer: null };
  }

  const idle = (answer: TimerAnswer | null): TimerAnswer =>
    answer ?? { timer: { state: 'idle' }, saved: [], overlapsChat: false };

  return {
    stopHeartbeat: stopBeat,

    state() {
      return enqueue(async () => {
        const { file: t } = await settle(await load());
        if (!t) {
          ensureBeat(false);
          return viewOf(null);
        }
        if (!t.running) return viewOf(t);
        if (t.pausedAt !== null) {
          ensureBeat(false);
          return viewOf(t);
        }
        const next = beaten(t);
        await save(next);
        ensureBeat(true);
        return viewOf(next);
      });
    },

    start(req) {
      return enqueue(async () => {
        const { file: t } = await settle(await load());
        if (t) throw badRequest(t.running ? MSG_RUNNING : MSG_ASKING);
        const label = typeof req.label === 'string' ? req.label.trim() : '';
        if (label === '' || label.length > MAX_LABEL) throw badRequest(MSG_LABEL);
        const project = req.project ?? null;
        const parsed = project === null ? null : parseProjectKey(project);
        if (project !== null && parsed === null) throw badRequest(MSG_PROJECT);
        let workItemId = req.workItemId ?? null;
        if (workItemId !== null && !(typeof workItemId === 'string' && WORK_ITEM_ID.test(workItemId))) {
          throw badRequest(MSG_ITEM);
        }
        const taskId = req.taskId ?? null;
        if (taskId !== null && (typeof taskId !== 'string' || taskId === '' || taskId.length > MAX_TASK_ID)) {
          throw badRequest('That task was not understood.');
        }
        const description = req.description === undefined ? label : req.description;
        if (typeof description !== 'string' || description.length > 1000) throw badRequest(MSG_DESCRIPTION);
        if (project !== null && parsed !== null) {
          if (workItemId === null) {
            const known = (await deps.links.read()).projects;
            const remembered = Object.hasOwn(known, project) ? (known[project] ?? null) : null;
            const list = await deps.workItems().catch(() => [] as WireWorkItem[]);
            // A chat's "Remember for" can hold a monthly task: use its project, so last month's task never
            // follows into this month. With nothing remembered on this Mac, a work item Toolbox holds for the
            // project (its key) is used (plan 2026-12-09-cortex-projects-in-toolbox, decision 11).
            workItemId = remembered === null ? keyedItem(project, list) : rememberableItem(remembered, list);
          } else if (req.remember !== false) {
            const list = await deps.workItems().catch(() => [] as WireWorkItem[]);
            await deps.links.remember(
              { client: parsed.client === 'personal' ? null : parsed.client, project },
              rememberableItem(workItemId, list),
            );
          }
        }
        const at = now().toISOString();
        const fresh: TimerFile = {
          version: TIMER_VERSION,
          id: newId().toLowerCase(),
          running: true,
          startedAt: at,
          label,
          project,
          workItemId,
          taskId,
          description: description.trim() === '' ? label : description.trim(),
          heartbeatAt: at,
          slept: false,
          stoppedAt: null,
          ask: null,
          pausedAt: null,
          pauses: [],
        };
        await save(fresh);
        ensureBeat(true);
        return viewOf(fresh);
      });
    },

    stop() {
      return enqueue(async () => {
        const { file: loaded, answer } = await settle(await load());
        if (answer) return answer;
        if (!loaded) return idle(null);
        if (!loaded.running) return { timer: viewOf(loaded), saved: [], overlapsChat: false };
        // A stop while paused ends the work when the pause began; the pause was not work, and no beat is
        // taken (the gap since the last one is the pause, not a sleep).
        const t = loaded.pausedAt !== null ? { ...loaded, pausedAt: null } : beaten(loaded);
        ensureBeat(false);
        const stopMs = loaded.pausedAt !== null ? Date.parse(loaded.pausedAt) : now().getTime();
        const minutes = Math.round(workedMs(t, stopMs) / MINUTE);
        const reasons: TimerReason[] = [];
        if (minutes > TIMER_LONG_MINUTES) reasons.push('long');
        if (t.slept) reasons.push('slept');
        if (reasons.length === 0) return finish(t, stopMs);
        const asking: TimerFile = {
          ...t,
          running: false,
          stoppedAt: new Date(stopMs).toISOString(),
          ask: { reasons },
        };
        await save(asking);
        log('A timer stop is waiting for an answer.');
        return { timer: viewOf(asking), saved: [], overlapsChat: false };
      });
    },

    answer(req) {
      return enqueue(async () => {
        const { file: loaded, answer } = await settle(await load());
        if (answer) return answer;
        if (!loaded) return idle(null);
        if (loaded.running) throw badRequest(MSG_NOT_STOPPED);
        const t = loaded;
        const stopMs = Date.parse(t.stoppedAt ?? t.startedAt);
        if (!isObj(req)) throw badRequest('That answer was not understood.');
        if (req.action === 'discard') {
          await clear();
          return idle(null);
        }
        if (req.action === 'save') return finish(t, stopMs);
        if (req.action === 'shorten') {
          const ran = Math.round(workedMs(t, stopMs) / MINUTE);
          const m = req.minutes;
          if (typeof m !== 'number' || !Number.isInteger(m) || m < 1 || m > ran)
            throw badRequest(MSG_SHORTEN);
          // Keep the first m worked minutes: the work ends where they run out, pauses skipped.
          return finish(t, endOfWorked(t, stopMs, m));
        }
        throw badRequest('That answer was not understood.');
      });
    },

    pause() {
      return enqueue(async () => {
        const { file: loaded } = await settle(await load());
        if (!loaded) throw badRequest(MSG_NO_TIMER);
        if (!loaded.running) throw badRequest(MSG_ASKING);
        if (loaded.pausedAt !== null) return viewOf(loaded);
        if (loaded.pauses.length >= TIMER_MAX_PAUSES) throw badRequest(MSG_PAUSES);
        // Beat first, so a sleep while it ticked is still seen; from here no beats until Resume.
        const t = beaten(loaded);
        const next: TimerFile = { ...t, pausedAt: now().toISOString() };
        await save(next);
        ensureBeat(false);
        return viewOf(next);
      });
    },

    resume() {
      return enqueue(async () => {
        const { file: loaded } = await settle(await load());
        if (!loaded) throw badRequest(MSG_NO_TIMER);
        if (!loaded.running) throw badRequest(MSG_ASKING);
        if (loaded.pausedAt === null) return viewOf(loaded);
        const at = now();
        const to = new Date(Math.max(at.getTime(), Date.parse(loaded.pausedAt))).toISOString();
        // The heartbeat starts again from now, so the pause is never read as a sleep.
        const next: TimerFile = {
          ...loaded,
          pausedAt: null,
          pauses: [...loaded.pauses, { from: loaded.pausedAt, to }],
          heartbeatAt: at.toISOString(),
        };
        await save(next);
        ensureBeat(true);
        return viewOf(next);
      });
    },
  };
}

/** Checks a Log time request; the values to add and the instant of its start, or a plain message. */
export function checkLogTime(
  req: LogTimeRequest,
  list: readonly WireWorkItem[],
): { startAt: string | null; billable: boolean } | string {
  if (!isObj(req)) return 'That entry was not understood.';
  let startAt: string | null = null;
  if (req.start !== null && req.start !== undefined) {
    const t = typeof req.start === 'string' ? londonClockInstant(req.date, req.start) : null;
    if (t === null) return 'The start time was not understood. Use the form 09:30.';
    startAt = new Date(t).toISOString();
  }
  return { startAt, billable: defaultBillable(req.workItemId, list) };
}
