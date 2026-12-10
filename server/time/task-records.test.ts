import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type DayDraft,
  type DraftEntry,
  MAX_TASK_RECORDS_PER_DAY,
  TASK_RECORD_TITLE_MAX,
  type TaskRecordsFile,
  TIME_TASKS_DIR,
} from '../../shared/time-contract.ts';
import { emptyDraft } from './day-store.ts';
import {
  createTaskRecordStore,
  emptyRecords,
  noteRecord,
  parseRecords,
  removeRecord,
  shownRecords,
} from './task-records.ts';

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'tba-task-records-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const DAY = '2026-12-10';
const at = (hhmm: string) => new Date(`${DAY}T${hhmm}:00.000Z`);
const TASK = { taskId: 'call-acme.md', title: 'Call Acme', project: 'acme/web' };
const OTHER = { taskId: 'write-brief.md', title: 'Write the brief', project: 'acme/seo' };

/** noteRecord that must note: fails the test when it answers null. */
function note(
  file: TaskRecordsFile,
  facts: typeof TASK,
  how: 'opened' | 'created',
  now: Date,
): TaskRecordsFile {
  const next = noteRecord(file, facts, how, now);
  if (next === null) throw new Error('not noted');
  return next;
}

function entry(n: number, over: Partial<DraftEntry> = {}): DraftEntry {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    source: 'cortex-task',
    certainty: 'manual',
    values: { startAt: null, minutes: 30, workItemId: null, description: 'Call', billable: false },
    captured: null,
    edited: [],
    place: null,
    missing: false,
    fromToolbox: false,
    confirmed: null,
    deleted: false,
    ...over,
  };
}
const draft = (entries: DraftEntry[]): DayDraft => ({ ...emptyDraft(DAY, at('09:00')), entries });

describe('noteRecord', () => {
  it('notes a task once a day: a repeat refreshes title, project and lastAt only', () => {
    let file = note(emptyRecords(DAY), TASK, 'opened', at('09:00'));
    file = note(file, { ...TASK, title: 'Call Acme back', project: 'acme/seo' }, 'opened', at('10:30'));
    expect(file.records).toEqual([
      {
        taskId: 'call-acme.md',
        title: 'Call Acme back',
        project: 'acme/seo',
        how: 'opened',
        firstAt: at('09:00').toISOString(),
        lastAt: at('10:30').toISOString(),
        removed: false,
      },
    ]);
  });

  it('created wins over opened, in either order', () => {
    const openedFirst = note(
      note(emptyRecords(DAY), TASK, 'opened', at('09:00')),
      TASK,
      'created',
      at('09:05'),
    );
    expect(openedFirst.records[0]?.how).toBe('created');
    const createdFirst = note(
      note(emptyRecords(DAY), TASK, 'created', at('09:00')),
      TASK,
      'opened',
      at('09:05'),
    );
    expect(createdFirst.records[0]?.how).toBe('created');
    expect(createdFirst.records[0]?.firstAt).toBe(at('09:00').toISOString());
  });

  it('trims the title and cuts it to the limit', () => {
    const long = `  ${'x'.repeat(TASK_RECORD_TITLE_MAX + 50)}  `;
    const file = note(emptyRecords(DAY), { ...TASK, title: long }, 'opened', at('09:00'));
    expect(file.records[0]?.title).toBe('x'.repeat(TASK_RECORD_TITLE_MAX));
    const spaced = note(emptyRecords(DAY), { ...TASK, title: '  Call\nAcme  ' }, 'opened', at('09:00'));
    expect(spaced.records[0]?.title).toBe('Call Acme');
  });

  it('noting a removed record brings it back at the new time', () => {
    let file = note(emptyRecords(DAY), TASK, 'opened', at('09:00'));
    file = removeRecord(file, TASK.taskId, at('09:30'));
    expect(file.records[0]?.removed).toBe(true);
    file = note(file, TASK, 'opened', at('11:00'));
    expect(file.records[0]).toMatchObject({
      removed: false,
      firstAt: at('11:00').toISOString(),
      lastAt: at('11:00').toISOString(),
    });
    expect(file.records).toHaveLength(1);
  });

  it(`keeps at most ${MAX_TASK_RECORDS_PER_DAY} records a day, removed ones included`, () => {
    let file = emptyRecords(DAY);
    for (let i = 0; i < MAX_TASK_RECORDS_PER_DAY; i++) {
      file = note(file, { ...TASK, taskId: `task-${i}.md` }, 'opened', at('09:00'));
    }
    file = removeRecord(file, 'task-0.md', at('09:10'));
    expect(noteRecord(file, OTHER, 'opened', at('09:20'))).toBeNull();
    // A task already on the day can still be noted again, and a removed one brought back.
    expect(noteRecord(file, { ...TASK, taskId: 'task-5.md' }, 'created', at('09:20'))).not.toBeNull();
    expect(noteRecord(file, { ...TASK, taskId: 'task-0.md' }, 'opened', at('09:20'))).not.toBeNull();
  });

  it('never changes the file it was given', () => {
    const file = note(emptyRecords(DAY), TASK, 'opened', at('09:00'));
    const copy = structuredClone(file);
    note(file, TASK, 'created', at('10:00'));
    removeRecord(file, TASK.taskId, at('10:00'));
    expect(file).toEqual(copy);
  });
});

describe('removeRecord', () => {
  it('answers the same file for a task not on the day', () => {
    const file = note(emptyRecords(DAY), TASK, 'opened', at('09:00'));
    expect(removeRecord(file, 'nope.md', at('10:00'))).toBe(file);
    const removed = removeRecord(file, TASK.taskId, at('10:00'));
    expect(removeRecord(removed, TASK.taskId, at('10:05'))).toBe(removed);
  });
});

describe('shownRecords', () => {
  it('shows records not removed, oldest first', () => {
    let file = note(emptyRecords(DAY), OTHER, 'opened', at('11:00'));
    file = note(file, TASK, 'created', at('09:00'));
    file = note(file, { ...TASK, taskId: 'gone.md' }, 'opened', at('10:00'));
    file = removeRecord(file, 'gone.md', at('10:05'));
    expect(shownRecords(file, draft([])).map((r) => r.taskId)).toEqual(['call-acme.md', 'write-brief.md']);
  });

  it('hides a record while a live entry has its task, and shows it again once that entry is deleted', () => {
    const file = note(note(emptyRecords(DAY), TASK, 'opened', at('09:00')), OTHER, 'opened', at('09:10'));
    const timed = draft([entry(1, { taskId: TASK.taskId })]);
    expect(shownRecords(file, timed).map((r) => r.taskId)).toEqual(['write-brief.md']);
    const deleted = draft([entry(1, { taskId: TASK.taskId, deleted: true })]);
    expect(shownRecords(file, deleted).map((r) => r.taskId)).toEqual(['call-acme.md', 'write-brief.md']);
    // An entry with no task (or one saved before entries kept their task) hides nothing.
    expect(shownRecords(file, draft([entry(2), entry(3, { taskId: null })]))).toHaveLength(2);
  });
});

describe('parseRecords', () => {
  it('reads what the rules make, and refuses another day or a broken record', () => {
    const file = note(emptyRecords(DAY), TASK, 'opened', at('09:00'));
    expect(parseRecords(JSON.parse(JSON.stringify(file)), DAY)).toEqual(file);
    expect(parseRecords(file, '2026-12-09')).toBeNull();
    expect(parseRecords({ ...file, version: 2 }, DAY)).toBeNull();
    expect(parseRecords({ ...file, records: [{ ...file.records[0], how: 'peeked' }] }, DAY)).toBeNull();
    expect(parseRecords({ ...file, records: [{ ...file.records[0], removed: 'no' }] }, DAY)).toBeNull();
    expect(parseRecords(null, DAY)).toBeNull();
  });
});

describe('task record store', () => {
  it('reads an empty day for a day never saved, and writes nothing for it', async () => {
    const dir = tmp();
    const store = createTaskRecordStore(dir);
    expect(await store.read(DAY)).toEqual(emptyRecords(DAY));
    expect(existsSync(join(dir, TIME_TASKS_DIR))).toBe(false);
  });

  it('writes atomically with private permissions and reads it back', async () => {
    const dir = tmp();
    const store = createTaskRecordStore(dir);
    const saved = await store.update(DAY, (cur) => noteRecord(cur, TASK, 'opened', at('09:00')));
    const tasksDir = join(dir, TIME_TASKS_DIR);
    expect(statSync(join(dir, 'time')).mode & 0o777).toBe(0o700);
    expect(statSync(tasksDir).mode & 0o777).toBe(0o700);
    expect(statSync(join(tasksDir, `${DAY}.json`)).mode & 0o777).toBe(0o600);
    expect(readdirSync(tasksDir)).toEqual([`${DAY}.json`]);
    expect(await createTaskRecordStore(dir).read(DAY)).toEqual(saved);
  });

  it('update with null writes nothing', async () => {
    const dir = tmp();
    const store = createTaskRecordStore(dir);
    expect(await store.update(DAY, () => null)).toBeNull();
    expect(existsSync(join(dir, TIME_TASKS_DIR, `${DAY}.json`))).toBe(false);
  });

  it('runs notes to one day one at a time, each on the last saved file', async () => {
    const store = createTaskRecordStore(tmp());
    await Promise.all(
      [1, 2, 3, 4].map((n) =>
        store.update(DAY, (cur) => noteRecord(cur, { ...TASK, taskId: `t${n}.md` }, 'opened', at('09:00'))),
      ),
    );
    expect((await store.read(DAY)).records.map((r) => r.taskId)).toEqual([
      't1.md',
      't2.md',
      't3.md',
      't4.md',
    ]);
  });

  it('refuses a bad date before touching the disk', async () => {
    const store = createTaskRecordStore(tmp());
    await expect(store.read('../../etc')).rejects.toThrow();
    await expect(store.update('2026-02-30', () => null)).rejects.toThrow();
  });

  it('sets an unreadable file aside and starts the day again', async () => {
    const dir = tmp();
    const lines: string[] = [];
    const store = createTaskRecordStore(dir, { now: () => at('12:00'), log: (l) => lines.push(l) });
    await store.update(DAY, (cur) => noteRecord(cur, TASK, 'opened', at('09:00')));
    const file = join(dir, TIME_TASKS_DIR, `${DAY}.json`);
    writeFileSync(file, '{ not json');
    expect(await store.read(DAY)).toEqual(emptyRecords(DAY));
    const names = readdirSync(join(dir, TIME_TASKS_DIR));
    expect(names).toEqual([`${DAY}.json.bad-${at('12:00').getTime()}`]);
    expect(readFileSync(join(dir, TIME_TASKS_DIR, names[0] as string), 'utf8')).toBe('{ not json');
    expect(lines.join('\n')).not.toContain('Call Acme');
    // The day starts again; the kept copy is left alone.
    await store.update(DAY, (cur) => noteRecord(cur, OTHER, 'opened', at('12:05')));
    expect((await store.read(DAY)).records.map((r) => r.taskId)).toEqual(['write-brief.md']);
    expect(readdirSync(join(dir, TIME_TASKS_DIR)).sort()).toEqual([`${DAY}.json`, names[0]]);
  });

  it('deletes the files of days before a given day, and nothing else', async () => {
    const dir = tmp();
    const store = createTaskRecordStore(dir);
    for (const date of ['2026-10-01', '2026-10-08', '2026-10-09', DAY]) {
      await store.update(date, (cur) => noteRecord(cur, TASK, 'opened', new Date(`${date}T09:00:00Z`)));
    }
    const tasksDir = join(dir, TIME_TASKS_DIR);
    writeFileSync(join(tasksDir, '2026-10-02.json.bad-1'), '{');
    writeFileSync(join(tasksDir, 'notes.txt'), 'keep');
    mkdirSync(join(tasksDir, 'sub'));
    expect(await store.deleteBefore('2026-10-09')).toBe(3);
    expect(readdirSync(tasksDir).sort()).toEqual(['2026-10-09.json', `${DAY}.json`, 'notes.txt', 'sub']);
    // Nothing saved yet: nothing to delete.
    expect(await createTaskRecordStore(tmp()).deleteBefore(DAY)).toBe(0);
  });
});
