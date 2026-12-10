/**
 * Task records (plan docs/plans/2026-12-10-task-records-in-my-day.md, decisions 1, 2, 3, 8 and 12): the project
 * tasks a person opened or added on a day, one file per London day, `<dataDir>/time/tasks/<YYYY-MM-DD>.json`.
 * A record is a prompt to add time, never time: it has no minutes, is never sent and never counted.
 *
 * Kept like the day drafts (`day-store.ts`): folders 0700, files 0600, each write a temp file renamed over the
 * old one, one queue per day. A file that can't be read is renamed `.bad-<time>` and the day's records start
 * again. Nothing here logs a title, a task name or a path.
 */
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import type { ProjectKey } from '../../shared/projects-contract.ts';
import {
  type DayDraft,
  MAX_TASK_RECORDS_PER_DAY,
  TASK_RECORD_TITLE_MAX,
  TASK_RECORDS_VERSION,
  type TaskRecord,
  type TaskRecordHow,
  type TaskRecordsFile,
  TIME_DIR,
  TIME_TASKS_DIR,
} from '../../shared/time-contract.ts';
import { isWorkDate } from './day-store.ts';

/** What a record is made from: the task's file name and what the brain says of it. */
export interface TaskRecordFacts {
  taskId: string;
  title: string;
  project: ProjectKey;
}

export function emptyRecords(workDate: string): TaskRecordsFile {
  return { version: TASK_RECORDS_VERSION, workDate, records: [] };
}

/** A title as stored: one line, no control characters, trimmed, at most TASK_RECORD_TITLE_MAX characters. */
function cleanTitle(title: string): string {
  const flat = title
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.length > TASK_RECORD_TITLE_MAX ? flat.slice(0, TASK_RECORD_TITLE_MAX).trimEnd() : flat;
}

/**
 * Note a task on the day (decision 3). Pure. A task already on the day keeps its one record: the title,
 * project and `lastAt` are refreshed, and `created` wins over `opened` in either order. A removed record comes
 * back as new, at `now`. Answers null when the day is full (MAX_TASK_RECORDS_PER_DAY, removed ones counted)
 * and the task isn't on it yet.
 */
export function noteRecord(
  file: TaskRecordsFile,
  facts: TaskRecordFacts,
  how: TaskRecordHow,
  now: Date,
): TaskRecordsFile | null {
  const at = now.toISOString();
  const title = cleanTitle(facts.title);
  const i = file.records.findIndex((r) => r.taskId === facts.taskId);
  if (i < 0) {
    if (file.records.length >= MAX_TASK_RECORDS_PER_DAY) return null;
    const record: TaskRecord = {
      taskId: facts.taskId,
      title,
      project: facts.project,
      how,
      firstAt: at,
      lastAt: at,
      removed: false,
    };
    return { ...file, records: [...file.records, record] };
  }
  const old = file.records[i] as TaskRecord;
  const next: TaskRecord = old.removed
    ? { ...old, title, project: facts.project, how, firstAt: at, lastAt: at, removed: false }
    : {
        ...old,
        title,
        project: facts.project,
        how: old.how === 'created' || how === 'created' ? 'created' : 'opened',
        lastAt: at,
      };
  return { ...file, records: file.records.map((r, n) => (n === i ? next : r)) };
}

/**
 * Take a task's record off the day (decision 11). Pure. Answers the same file when the task isn't on the day
 * or is already removed, so a caller can tell nothing changed. `now` is kept for the callers' shape.
 */
export function removeRecord(file: TaskRecordsFile, taskId: string, _now: Date): TaskRecordsFile {
  const i = file.records.findIndex((r) => r.taskId === taskId && !r.removed);
  if (i < 0) return file;
  return { ...file, records: file.records.map((r, n) => (n === i ? { ...r, removed: true } : r)) };
}

/**
 * The records My day shows (decision 8): not removed, and no live (not deleted) entry of the day has the
 * task. Oldest first by `firstAt`.
 */
export function shownRecords(file: TaskRecordsFile, draft: DayDraft): TaskRecord[] {
  const timed = new Set<string>();
  for (const e of draft.entries) if (!e.deleted && typeof e.taskId === 'string') timed.add(e.taskId);
  return file.records
    .filter((r) => !r.removed && !timed.has(r.taskId))
    .sort((a, b) => Date.parse(a.firstAt) - Date.parse(b.firstAt));
}

// ─── Shape check ───────────────────────────────────────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

function isRecord(v: unknown): v is TaskRecord {
  return (
    isObj(v) &&
    isStr(v.taskId) &&
    isStr(v.title) &&
    isStr(v.project) &&
    (v.how === 'opened' || v.how === 'created') &&
    isStr(v.firstAt) &&
    !Number.isNaN(Date.parse(v.firstAt)) &&
    isStr(v.lastAt) &&
    typeof v.removed === 'boolean'
  );
}

/** The records file, checked, or null when it isn't one for `workDate`. */
export function parseRecords(raw: unknown, workDate: string): TaskRecordsFile | null {
  if (!isObj(raw)) return null;
  const ok =
    raw.version === TASK_RECORDS_VERSION &&
    raw.workDate === workDate &&
    Array.isArray(raw.records) &&
    raw.records.every(isRecord);
  return ok ? (raw as unknown as TaskRecordsFile) : null;
}

// ─── The store ─────────────────────────────────────────────────────────────────────────────────────────

export interface TaskRecordStore {
  /** The day's records, empty when none are saved (or the file was unreadable and kept aside). */
  read(workDate: string): Promise<TaskRecordsFile>;
  /**
   * Read, change and save in the day's queue. `change` gets the saved records (empty when none) and answers
   * the file to save, or null to save nothing. Resolves to what is saved, or null.
   */
  update(
    workDate: string,
    change: (current: TaskRecordsFile) => TaskRecordsFile | null,
  ): Promise<TaskRecordsFile | null>;
  /** Delete the files (and kept-aside copies) of days before `workDate`. Answers how many were deleted. */
  deleteBefore(workDate: string): Promise<number>;
}

export interface TaskRecordStoreDeps {
  now?: () => Date;
  /** Status lines only: never a path, a task name or a title. */
  log?: (line: string) => void;
}

function checkDate(workDate: unknown): string {
  if (!isWorkDate(workDate)) throw new Error('not a work date');
  return workDate;
}

/** `<date>.json` or a kept-aside `<date>.json.bad-<time>`: the date, else null. */
function dateOfName(name: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})\.json(?:\.bad-\d+)?$/.exec(name);
  return m && isWorkDate(m[1]) ? (m[1] as string) : null;
}

export function createTaskRecordStore(dataDir: string, deps: TaskRecordStoreDeps = {}): TaskRecordStore {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? (() => {});
  const tasksDir = join(dataDir, TIME_TASKS_DIR);
  const queues = new Map<string, Promise<unknown>>();

  const fileOf = (workDate: string) => join(tasksDir, `${workDate}.json`);

  function enqueue<T>(workDate: string, job: () => Promise<T>): Promise<T> {
    const prev = queues.get(workDate) ?? Promise.resolve();
    const run = prev.then(job, job);
    const settled = run.then(
      () => {},
      () => {},
    );
    queues.set(workDate, settled);
    void settled.then(() => {
      if (queues.get(workDate) === settled) queues.delete(workDate);
    });
    return run;
  }

  async function ensureDirs(): Promise<void> {
    for (const dir of [join(dataDir, TIME_DIR), tasksDir]) {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      await fs.chmod(dir, 0o700);
    }
  }

  async function readNow(workDate: string): Promise<TaskRecordsFile> {
    const file = fileOf(workDate);
    let text: string;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return emptyRecords(workDate);
      throw err;
    }
    let records: TaskRecordsFile | null = null;
    try {
      records = parseRecords(JSON.parse(text), workDate);
    } catch {
      records = null;
    }
    if (records) return records;
    await fs.rename(file, `${file}.bad-${now().getTime()}`);
    log("A day's task records could not be read. They were kept aside and the day's list starts again.");
    return emptyRecords(workDate);
  }

  async function writeNow(records: TaskRecordsFile): Promise<void> {
    await ensureDirs();
    const file = fileOf(records.workDate);
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      await fs.writeFile(tmp, `${JSON.stringify(records, null, 2)}\n`, { mode: 0o600 });
      await fs.rename(tmp, file);
      await fs.chmod(file, 0o600);
    } catch (err) {
      await fs.rm(tmp, { force: true });
      throw err;
    }
  }

  return {
    async read(workDate) {
      const date = checkDate(workDate);
      return enqueue(date, () => readNow(date));
    },
    async update(workDate, change) {
      const date = checkDate(workDate);
      return enqueue(date, async () => {
        const next = change(await readNow(date));
        if (next === null) return null;
        if (next.workDate !== date) throw new Error('records are for another day');
        await writeNow(next);
        return next;
      });
    },
    async deleteBefore(workDate) {
      const cutoff = checkDate(workDate);
      let names: string[];
      try {
        names = await fs.readdir(tasksDir);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0;
        throw err;
      }
      let deleted = 0;
      for (const name of names) {
        const date = dateOfName(name);
        if (date === null || date >= cutoff) continue;
        // In the day's queue, so a write to that day can't land half-way through.
        await enqueue(date, () => fs.rm(join(tasksDir, name), { force: true }));
        deleted++;
      }
      return deleted;
    },
  };
}
