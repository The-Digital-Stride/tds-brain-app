/**
 * The timer (plan docs/plans/2026-11-30-time-log-and-timer.md; brain plan alpha-live-plan.md decisions 9, 11, 21).
 * One timer at a time, held in `<dataDir>/time/timer.json` (0600, written atomically) so it survives reloads,
 * windows and restarts, and so Cortex Time can read it.
 *
 * Stopping is safe to repeat: the stop time is saved first, entry ids are derived from the timer id and the
 * date, each entry is written inside its day's queue (skipped when that id is already there), and the timer
 * file is removed last. A crash or a double click therefore can't lose or double the time.
 * Nothing here logs labels, descriptions or ids.
 */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { parseProjectKey } from '../../shared/projects.ts';
import {
  type DayDraft,
  type DraftEntry,
  type EntryValues,
  type LogTimeRequest,
  MINUTES_PER_DAY,
  TIME_DIR,
  TIMER_FILE,
  TIMER_LONG_MINUTES,
  TIMER_SLEEP_GAP_MINUTES,
  TIMER_VERSION,
  type TimerAnswer,
  type TimerAnswerRequest,
  type TimerFile,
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
 * The item to remember for a project (decision 23): the project's own item, never a monthly task (a task
 * with a month), whose month moves on. A monthly task is swapped for the project it sits under.
 */
export function rememberableItem(workItemId: string, list: readonly WireWorkItem[]): string {
  const item = list.find((w) => w.id === workItemId);
  return item && item.parentId !== null && item.month !== null ? item.parentId : workItemId;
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

function parseTimer(raw: unknown): TimerFile | null {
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
  /** Stops the heartbeat timer (the app closing, tests). */
  stopHeartbeat(): void;
}

function viewOf(file: TimerFile | null): TimerState {
  if (!file) return { state: 'idle' };
  const common = {
    id: file.id,
    startedAt: file.startedAt,
    label: file.label,
    project: file.project,
    workItemId: file.workItemId,
    taskId: file.taskId,
  };
  if (file.running) return { state: 'running', ...common };
  if (file.ask && file.ask.reasons.length > 0 && file.stoppedAt) {
    return {
      state: 'asking',
      ...common,
      stoppedAt: file.stoppedAt,
      reasons: file.ask.reasons,
      minutes: Math.round((Date.parse(file.stoppedAt) - Date.parse(file.startedAt)) / MINUTE),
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

  /** Record that the server is alive; a long gap since the last beat means the Mac slept. */
  function beaten(t: TimerFile): TimerFile {
    if (!t.running) return t;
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
        if (!t?.running) {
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

  /** Write the entries for a span, one per London day, each inside its day's queue. Safe to repeat. */
  async function commit(
    t: TimerFile,
    endMs: number,
  ): Promise<{ saved: TimerSaved[]; overlapsChat: boolean }> {
    const startMs = Date.parse(t.startedAt);
    let spans = splitAtMidnight(startMs, endMs);
    if (spans.length > 1) spans = spans.filter((s) => Math.round((s.end - s.start) / MINUTE) >= 1);
    if (spans.length === 0)
      spans = [{ workDate: londonDate(startMs), start: startMs, end: startMs + MINUTE }];
    const list = await deps.workItems().catch(() => [] as WireWorkItem[]);
    const billable = defaultBillable(t.workItemId, list);
    const saved: TimerSaved[] = [];
    let overlap = false;
    for (const span of spans) {
      await deps.warm?.(span.workDate).catch(() => {});
      const id = timerEntryId(t.id, span.workDate);
      const dayEnd = londonDayBounds(span.workDate).end;
      // A day can be 25 hours long (clocks go back), but one entry never goes over MINUTES_PER_DAY.
      const minutes = Math.max(
        1,
        Math.min(
          Math.round((span.end - span.start) / MINUTE),
          Math.floor((dayEnd - span.start) / MINUTE),
          MINUTES_PER_DAY,
        ),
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
        const result = addEntry(draft, values, now(), () => id);
        if (!result.ok) {
          problem.message = result.message;
          return null;
        }
        const entries = result.draft.entries.map((e) =>
          e.id === id && t.taskId !== null ? { ...e, source: 'cortex-task' as const } : e,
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
            // A chat's "Remember for" can hold a monthly task: use its project, so last month's task never
            // follows into this month.
            workItemId =
              remembered === null
                ? null
                : rememberableItem(remembered, await deps.workItems().catch(() => [] as WireWorkItem[]));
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
        const t = beaten(loaded);
        ensureBeat(false);
        const stopMs = now().getTime();
        const minutes = Math.round((stopMs - Date.parse(t.startedAt)) / MINUTE);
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
          const ran = Math.round((stopMs - Date.parse(t.startedAt)) / MINUTE);
          const m = req.minutes;
          if (typeof m !== 'number' || !Number.isInteger(m) || m < 1 || m > ran)
            throw badRequest(MSG_SHORTEN);
          return finish(t, Date.parse(t.startedAt) + m * MINUTE);
        }
        throw badRequest('That answer was not understood.');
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
