// The timer, Log time and the project memory (plan docs/plans/2026-11-30-time-log-and-timer.md), through the real
// TimeService with real day, links and timer files in a temp folder and a clock the test moves.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChatScope } from '../../shared/chat-places-contract.ts';
import {
  type DayDraft,
  TIME_DAYS_DIR,
  TIME_LINKS_FILE,
  TIMER_FILE,
  TIMER_LONG_MINUTES,
  type TimerFile,
  type TokenStore,
  type WireWorkItem,
} from '../../shared/time-contract.ts';
import { writeConnectionFile } from './connection.ts';
import { createDayStore } from './day-store.ts';
import { createTimeService, type TimeServiceDeps } from './index.ts';
import { createLinksStore } from './links.ts';
import { createTimer, londonClockInstant, rememberableItem, splitAtMidnight, timerEntryId } from './timer.ts';
import type { TranscriptTimes } from './transcript-times.ts';

const ORIGIN = 'http://localhost:3000';
const PROJECT_ITEM = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const TASK_ITEM = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const OTHER_ITEM = 'cccccccccccccccccccccccc';
const item = (id: string, over: Partial<WireWorkItem>): WireWorkItem => ({
  id,
  name: 'x',
  kind: 'project',
  cortexKey: null,
  clientId: null,
  parentId: null,
  month: null,
  ...over,
});
const ITEMS = [
  item(PROJECT_ITEM, { name: 'Acme: SEO', kind: 'retainer' }),
  item(TASK_ITEM, { name: 'November', kind: 'retainer', parentId: PROJECT_ITEM, month: '2026-11' }),
  item(OTHER_ITEM, { name: 'Admin', kind: 'internal' }),
];
const TOKEN = `tds_time_${'a'.repeat(64)}`;
const tokens: TokenStore = { read: async () => TOKEN, save: async () => {}, remove: async () => {} };
const fetchFn = (async (input: string | URL | Request) => {
  const url = new URL(String(input));
  const json = (status: number, value: unknown) =>
    new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
  if (url.pathname === '/api/time/work-items') return json(200, { items: ITEMS, merged: [] });
  if (url.pathname.startsWith('/api/time/days/')) {
    return json(200, { ok: true, day: { personId: 'p', workDate: 'x', revision: 0, entries: [] } });
  }
  return json(404, { error: 'not_found' });
}) as typeof fetch;

let dataDir: string;
let clock: number;
let chats: TranscriptTimes;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'time-timer-'));
  clock = Date.parse('2026-11-28T09:00:00.000Z'); // GMT: London time is UTC
  chats = { chats: [], notes: [] };
});
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});
const advance = (minutes: number) => {
  clock += minutes * 60_000;
};

/** Let time pass with the heartbeat beating every 5 minutes, as it does while the Mac is awake. */
async function ride(time: ReturnType<typeof service>, minutes: number) {
  for (let left = minutes; left > 0; left -= 5) {
    advance(Math.min(5, left));
    await time.timer();
  }
}

function service(over: Partial<TimeServiceDeps> = {}) {
  writeConnectionFile(dataDir, {
    version: 1,
    origin: ORIGIN,
    connectionId: 'c1',
    expiresAt: '2027-02-20T00:00:00.000Z',
    connectedAt: '2026-11-20T00:00:00.000Z',
  });
  let ids = 0;
  const places = new Map<string, ChatScope>([['chat-1', { client: 'acme', project: null }]]);
  return createTimeService({
    dataDir,
    brainRoot: '/brain',
    env: { TDS_TOOLBOX_URL: ORIGIN },
    port: 3877,
    personName: async () => 'Sam',
    readSettings: () => ({}),
    mergeSettings: () => {},
    chatPlaces: { all: async () => places },
    chatKinds: { personal: async () => new Set() },
    projectTitle: async () => null,
    clientNames: async () => new Map(),
    openBrowser: () => {},
    tokens,
    fetch: fetchFn,
    readTranscripts: async () => chats,
    now: () => new Date(clock),
    newId: () => {
      ids += 1;
      return `00000000-0000-4000-8000-${String(ids).padStart(12, '0')}`;
    },
    timerHeartbeatMs: 0,
    ...over,
  });
}

const timerPath = () => join(dataDir, TIMER_FILE);
const readTimer = (): TimerFile => JSON.parse(readFileSync(timerPath(), 'utf8'));
const readDay = (date: string): DayDraft =>
  JSON.parse(readFileSync(join(dataDir, TIME_DAYS_DIR, `${date}.json`), 'utf8'));
const liveEntries = (date: string) => readDay(date).entries.filter((e) => !e.deleted);
const START = { project: 'acme/seo', workItemId: PROJECT_ITEM, label: 'Report' };

describe('pure helpers', () => {
  it('splits a span at London midnight, in GMT and in BST', () => {
    const gmt = splitAtMidnight(Date.parse('2026-11-27T23:30:00Z'), Date.parse('2026-11-28T00:40:00Z'));
    expect(gmt.map((s) => [s.workDate, (s.end - s.start) / 60_000])).toEqual([
      ['2026-11-27', 30],
      ['2026-11-28', 40],
    ]);
    // 30 June 2026 is BST: London midnight is 23:00 UTC.
    const bst = splitAtMidnight(Date.parse('2026-06-30T22:30:00Z'), Date.parse('2026-06-30T23:40:00Z'));
    expect(bst.map((s) => [s.workDate, (s.end - s.start) / 60_000])).toEqual([
      ['2026-06-30', 30],
      ['2026-07-01', 40],
    ]);
  });

  it('derives the same entry id from a timer id and date, and different ids for different days', () => {
    expect(timerEntryId('t1', '2026-11-28')).toBe(timerEntryId('t1', '2026-11-28'));
    expect(timerEntryId('t1', '2026-11-28')).not.toBe(timerEntryId('t1', '2026-11-29'));
    expect(timerEntryId('t1', '2026-11-28')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('turns a London clock time into an instant, BST included, and refuses nonsense', () => {
    expect(londonClockInstant('2026-11-28', '09:30')).toBe(Date.parse('2026-11-28T09:30:00Z'));
    expect(londonClockInstant('2026-06-30', '09:30')).toBe(Date.parse('2026-06-30T08:30:00Z'));
    expect(londonClockInstant('2026-11-28', '25:00')).toBeNull();
    expect(londonClockInstant('2026-11-28', '9:30')).toBeNull();
  });

  it('remembers the project item, not a monthly task', () => {
    expect(rememberableItem(TASK_ITEM, ITEMS)).toBe(PROJECT_ITEM);
    expect(rememberableItem(PROJECT_ITEM, ITEMS)).toBe(PROJECT_ITEM);
    expect(rememberableItem('zzzzzzzzzzzzzzzzzzzzzzzz', ITEMS)).toBe('zzzzzzzzzzzzzzzzzzzzzzzz');
  });
});

describe('the timer: start and the status file', () => {
  it('writes timer.json (version 1, running, start, label), 0600, and shows it running', async () => {
    const time = service();
    const state = await time.startTimer({ ...START });
    expect(state).toMatchObject({
      state: 'running',
      label: 'Report',
      project: 'acme/seo',
      workItemId: PROJECT_ITEM,
    });
    const file = readTimer();
    expect(file).toMatchObject({
      version: 1,
      running: true,
      startedAt: '2026-11-28T09:00:00.000Z',
      label: 'Report',
      project: 'acme/seo',
      workItemId: PROJECT_ITEM,
    });
    expect(statSync(timerPath()).mode & 0o777).toBe(0o600);
    expect(existsSync(`${timerPath()}.${process.pid}.tmp`)).toBe(false);
  });

  it('allows one timer at a time', async () => {
    const time = service();
    await time.startTimer({ ...START });
    await expect(time.startTimer({ ...START, label: 'Other' })).rejects.toMatchObject({
      code: 'bad-request',
    });
    expect(readTimer().label).toBe('Report');
  });

  it('survives a restart: a new service reads the same running timer', async () => {
    await service().startTimer({ ...START });
    advance(5);
    expect(await service().timer()).toMatchObject({ state: 'running', label: 'Report' });
  });

  it('refuses an empty label, a bad project and a bad work item', async () => {
    const time = service();
    await expect(time.startTimer({ ...START, label: '  ' })).rejects.toMatchObject({ code: 'bad-request' });
    await expect(time.startTimer({ ...START, project: 'Not A Key' })).rejects.toMatchObject({
      code: 'bad-request',
    });
    await expect(time.startTimer({ ...START, workItemId: 'nope' })).rejects.toMatchObject({
      code: 'bad-request',
    });
    expect(existsSync(timerPath())).toBe(false);
  });

  it('keeps a damaged timer file aside and starts with no timer', async () => {
    mkdirSync(join(dataDir, 'time'), { recursive: true });
    writeFileSync(timerPath(), '{ not json');
    expect(await service().timer()).toEqual({ state: 'idle' });
    expect(existsSync(timerPath())).toBe(false);
  });
});

describe('the timer: stop', () => {
  it('adds a manual entry "Added by you" with the project item, and clears the timer', async () => {
    const time = service();
    await time.startTimer({ ...START });
    await ride(time, 45);
    const answer = await time.stopTimer();
    expect(answer.timer).toEqual({ state: 'idle' });
    expect(answer.saved).toHaveLength(1);
    expect(existsSync(timerPath())).toBe(false);
    const [entry] = liveEntries('2026-11-28');
    expect(entry).toMatchObject({
      id: answer.saved[0]?.entryId,
      source: 'manual',
      values: {
        startAt: '2026-11-28T09:00:00.000Z',
        minutes: 45,
        workItemId: PROJECT_ITEM,
        description: 'Report',
        billable: true,
      },
    });
  });

  it('uses the cortex-task source when started from a task card', async () => {
    const time = service();
    await time.startTimer({ ...START, taskId: 'task-1' });
    await ride(time, 10);
    await time.stopTimer();
    expect(liveEntries('2026-11-28')[0]?.source).toBe('cortex-task');
  });

  it('is safe to repeat: a second stop answers idle and adds nothing', async () => {
    const time = service();
    await time.startTimer({ ...START });
    await ride(time, 20);
    await time.stopTimer();
    await ride(time, 5);
    const again = await time.stopTimer();
    expect(again).toMatchObject({ timer: { state: 'idle' }, saved: [] });
    expect(liveEntries('2026-11-28')).toHaveLength(1);
  });

  it('survives a crash after the stop time was saved: the repeat writes the same entry once, same minutes', async () => {
    const time = service();
    await time.startTimer({ ...START });
    await ride(time, 30);
    // Cut the stop short: the day write fails once, as a crash would leave things.
    const dayFile = join(dataDir, TIME_DAYS_DIR);
    mkdirSync(dayFile, { recursive: true });
    mkdirSync(join(dayFile, '2026-11-28.json'));
    await expect(time.stopTimer()).rejects.toBeDefined();
    expect(readTimer()).toMatchObject({ running: false, stoppedAt: '2026-11-28T09:30:00.000Z' });
    rmSync(join(dayFile, '2026-11-28.json'), { recursive: true });
    advance(60); // a later repeat must not change the span
    const again = await service().stopTimer();
    expect(again.saved).toHaveLength(1);
    expect(again.saved[0]?.minutes).toBe(30);
    expect(liveEntries('2026-11-28')).toHaveLength(1);
    expect(existsSync(timerPath())).toBe(false);
  });

  it('does not bring back an entry the person removed, when a stop is repeated', async () => {
    const time = service();
    await time.startTimer({ ...START });
    await ride(time, 15);
    const first = await time.stopTimer();
    await time.deleteEntry('2026-11-28', first.saved[0]?.entryId as string, {});
    writeFileSync(timerPath(), JSON.stringify({ ...stoppedFile(first.saved[0]?.entryId as string) }));
    await service().stopTimer();
    expect(liveEntries('2026-11-28')).toHaveLength(0);
  });

  it('splits a timer across London midnight, one entry per day', async () => {
    clock = Date.parse('2026-11-27T23:30:00.000Z');
    const time = service();
    await time.startTimer({ ...START });
    await ride(time, 70);
    const answer = await time.stopTimer();
    expect(answer.saved.map((s) => [s.workDate, s.minutes])).toEqual([
      ['2026-11-27', 30],
      ['2026-11-28', 40],
    ]);
    expect(liveEntries('2026-11-27')[0]?.values.startAt).toBe('2026-11-27T23:30:00.000Z');
    expect(liveEntries('2026-11-28')[0]?.values.startAt).toBe('2026-11-28T00:00:00.000Z');
    expect(liveEntries('2026-11-28')[0]?.id).not.toBe(liveEntries('2026-11-27')[0]?.id);
  });

  it('warns when the timer entry overlaps a captured chat entry', async () => {
    chats = {
      chats: [
        {
          chatId: 'chat-1',
          marks: [
            { at: '2026-11-28T09:20:00.000Z', kind: 'prompt' },
            { at: '2026-11-28T09:21:00.000Z', kind: 'answer' },
          ],
        },
      ],
      notes: [],
    };
    const time = service();
    await time.startTimer({ ...START });
    await ride(time, 60);
    const answer = await time.stopTimer();
    expect(answer.overlapsChat).toBe(true);
    // Both entries are kept: the warning changes nothing.
    expect(liveEntries('2026-11-28')).toHaveLength(2);
  });

  it('gives no overlap warning when there is none', async () => {
    const time = service();
    await time.startTimer({ ...START });
    await ride(time, 10);
    expect((await time.stopTimer()).overlapsChat).toBe(false);
  });
});

describe('the timer: the clocks-go-back day', () => {
  it('saves a span over the 25-hour Sunday without error, no entry over a day', async () => {
    // Sat 24 Oct 23:30 BST to Mon 26 Oct 00:30 GMT: Sunday has 1500 minutes in London.
    clock = Date.parse('2026-10-24T22:30:00.000Z');
    const time = service();
    await time.startTimer({ ...START });
    await ride(time, 26 * 60);
    const asked = await time.stopTimer();
    expect(asked.timer).toMatchObject({ state: 'asking', reasons: ['long'] });
    const answer = await time.answerTimer({ action: 'save' });
    expect(answer.timer).toEqual({ state: 'idle' });
    expect(answer.saved.map((s) => s.workDate)).toEqual(['2026-10-24', '2026-10-25', '2026-10-26']);
    for (const s of answer.saved) expect(s.minutes).toBeLessThanOrEqual(1440);
    expect(liveEntries('2026-10-25')[0]?.values.minutes).toBe(1440);
    expect(existsSync(timerPath())).toBe(false);
  });

  it('does not stay stuck on a commit that is refused: discard and start still work', async () => {
    const days = createDayStore(dataDir, { now: () => new Date(clock), log: () => {} });
    const links = createLinksStore(dataDir, { now: () => new Date(clock), log: () => {} });
    const broken = true;
    const svc = createTimer({
      dataDir,
      days,
      links,
      workItems: async () => ITEMS,
      // A day whose date no longer matches the entry: the add is refused as a bad request.
      prepare: (d) => (broken ? { ...d, workDate: '2026-01-01' } : d),
      now: () => new Date(clock),
      heartbeatEveryMs: 0,
    });
    await svc.start({ ...START, label: 'Report' });
    for (let i = 0; i < 6; i += 1) {
      advance(5);
      await svc.state();
    }
    // The refusal is not thrown forever: the stop reports the timer as asking, with a reason.
    const first = await svc.stop();
    expect(first.timer).toMatchObject({ state: 'asking', reasons: ['refused'] });
    expect(first.saved).toEqual([]);
    // Reading the timer works and keeps asking (the commit is not re-run before every call).
    expect(await svc.state()).toMatchObject({ state: 'asking', reasons: ['refused'] });
    // A crash-style leftover (stop saved, commit never finished) settles the same way.
    writeFileSync(timerPath(), JSON.stringify({ ...readTimer(), ask: { reasons: [] } }));
    expect(await svc.state()).toMatchObject({ state: 'asking', reasons: ['refused'] });
    // Discard works, and a new timer can start.
    expect((await svc.answer({ action: 'discard' })).timer).toEqual({ state: 'idle' });
    expect(await svc.start({ ...START, label: 'Again' })).toMatchObject({ state: 'running' });
    svc.stopHeartbeat();
  });

  it('after a stop refused part-way, never reports time it did not save', async () => {
    clock = Date.parse('2026-11-27T23:30:00.000Z');
    const days = createDayStore(dataDir, { now: () => new Date(clock), log: () => {} });
    const links = createLinksStore(dataDir, { now: () => new Date(clock), log: () => {} });
    const svc = createTimer({
      dataDir,
      days,
      links,
      workItems: async () => ITEMS,
      // Only the second day is refused, so the first day's entry is already written.
      prepare: (d) => (d.workDate === '2026-11-28' ? { ...d, workDate: '2026-01-01' } : d),
      now: () => new Date(clock),
      heartbeatEveryMs: 0,
    });
    await svc.start({ ...START, label: 'Report' });
    for (let i = 0; i < 14; i += 1) {
      advance(5);
      await svc.state();
    }
    const first = await svc.stop();
    expect(first.timer).toMatchObject({ state: 'asking', reasons: ['refused'] });
    expect(liveEntries('2026-11-27')[0]?.values.minutes).toBe(30);
    // Shortening to 20 minutes rewrites nothing (Friday is already saved), so it reports nothing saved.
    const shortened = await svc.answer({ action: 'shorten', minutes: 20 });
    expect(shortened.saved).toEqual([]);
    expect(liveEntries('2026-11-27')[0]?.values.minutes).toBe(30);
    svc.stopHeartbeat();
  });
});

describe('the timer: a long or slept timer asks first', () => {
  const longStop = async (time: ReturnType<typeof service>) => {
    await time.startTimer({ ...START });
    // Beats along the way, so only the length is in question.
    for (let i = 0; i < 90; i += 1) {
      advance(8);
      await time.timer();
    }
    return time.stopTimer();
  };

  it('keeps a timer over 10 hours stopped and pending, and writes nothing yet', async () => {
    const time = service();
    const answer = await longStop(time);
    expect(answer.saved).toEqual([]);
    expect(answer.timer).toMatchObject({ state: 'asking', reasons: ['long'], minutes: 720 });
    expect(readTimer()).toMatchObject({ running: false, stoppedAt: '2026-11-28T21:00:00.000Z' });
    expect(existsSync(join(dataDir, TIME_DAYS_DIR, '2026-11-28.json'))).toBe(false);
    // A repeated stop keeps asking and the clock doesn't move the stop time.
    advance(30);
    expect((await time.stopTimer()).timer).toMatchObject({
      state: 'asking',
      stoppedAt: '2026-11-28T21:00:00.000Z',
    });
    expect(TIMER_LONG_MINUTES).toBe(600);
  });

  it('save writes the whole span; shorten writes the minutes asked; discard writes nothing', async () => {
    const a = service();
    await longStop(a);
    const saved = await a.answerTimer({ action: 'save' });
    expect(saved.saved.reduce((n, s) => n + s.minutes, 0)).toBe(720);
    expect(existsSync(timerPath())).toBe(false);

    rmSync(join(dataDir, TIME_DAYS_DIR), { recursive: true });
    clock = Date.parse('2026-11-28T00:30:00.000Z');
    const b = service();
    await longStop(b);
    const short = await b.answerTimer({ action: 'shorten', minutes: 90 });
    expect(short.saved).toHaveLength(1);
    expect(short.saved[0]?.minutes).toBe(90);

    clock = Date.parse('2026-11-28T00:30:00.000Z');
    const before = JSON.stringify(readDay('2026-11-28'));
    const c = service();
    await longStop(c);
    expect(await c.answerTimer({ action: 'discard' })).toMatchObject({ timer: { state: 'idle' }, saved: [] });
    expect(existsSync(timerPath())).toBe(false);
    expect(JSON.stringify(readDay('2026-11-28'))).toBe(before);
  });

  it('refuses a shorten longer than the timer ran, or under a minute', async () => {
    const time = service();
    await longStop(time);
    await expect(time.answerTimer({ action: 'shorten', minutes: 721 })).rejects.toMatchObject({
      code: 'bad-request',
    });
    await expect(time.answerTimer({ action: 'shorten', minutes: 0 })).rejects.toMatchObject({
      code: 'bad-request',
    });
    expect(readTimer().running).toBe(false);
  });

  it('answering with no timer, or repeating an answer, is harmless', async () => {
    const time = service();
    expect(await time.answerTimer({ action: 'save' })).toMatchObject({ timer: { state: 'idle' }, saved: [] });
    await longStop(time);
    await time.answerTimer({ action: 'save' });
    expect(await time.answerTimer({ action: 'save' })).toMatchObject({ saved: [] });
    expect(liveEntries('2026-11-28').length + 0).toBeGreaterThan(0);
  });

  it('refuses an answer while the timer still runs, and a new timer while one waits', async () => {
    const time = service();
    await time.startTimer({ ...START });
    await expect(time.answerTimer({ action: 'save' })).rejects.toMatchObject({ code: 'bad-request' });
    await time.stopTimer();
    const slow = service();
    await longStop(slow);
    await expect(slow.startTimer({ ...START })).rejects.toMatchObject({ code: 'bad-request' });
  });

  it('asks after a sleep: a gap of over 10 minutes between heartbeats', async () => {
    const time = service();
    await time.startTimer({ ...START });
    await ride(time, 5);
    advance(40); // the Mac slept: no beat
    const answer = await time.stopTimer();
    expect(answer.timer).toMatchObject({ state: 'asking', reasons: ['slept'] });
    expect(readTimer().slept).toBe(true);
  });

  it('does not ask when the beats keep coming, even over an hour', async () => {
    const time = service();
    await time.startTimer({ ...START });
    for (let i = 0; i < 8; i += 1) {
      advance(8);
      await time.timer();
    }
    expect((await time.stopTimer()).timer).toEqual({ state: 'idle' });
  });

  it('asks when Cortex was closed while the timer ran (a long gap before the next read)', async () => {
    await service().startTimer({ ...START });
    advance(120);
    const restarted = service();
    expect((await restarted.stopTimer()).timer).toMatchObject({ state: 'asking', reasons: ['slept'] });
  });
});

describe('the project memory', () => {
  it('starting with a project and item remembers it, and a later start uses it', async () => {
    const time = service();
    await time.startTimer({ ...START });
    expect((await time.projectLinks()).projects).toEqual({ 'acme/seo': PROJECT_ITEM });
    await time.stopTimer();
    advance(1);
    const next = await time.startTimer({ project: 'acme/seo', workItemId: null, label: 'Again' });
    expect(next).toMatchObject({ workItemId: PROJECT_ITEM });
  });

  it('remembers the project item when a monthly task was picked', async () => {
    const time = service();
    await time.startTimer({ project: 'acme/seo', workItemId: TASK_ITEM, label: 'Report' });
    expect(readTimer().workItemId).toBe(TASK_ITEM);
    expect((await time.projectLinks()).projects['acme/seo']).toBe(PROJECT_ITEM);
  });

  it('uses the project, never a monthly task, when a chat remembered a task for that project', async () => {
    // A chat's "Remember for" can store a task as it is; a later timer must not carry last month's task.
    const links = createLinksStore(dataDir, { now: () => new Date(clock), log: () => {} });
    await links.remember({ client: 'acme', project: 'acme/seo' }, TASK_ITEM);
    const time = service();
    const started = await time.startTimer({ project: 'acme/seo', workItemId: null, label: 'Report' });
    expect(started).toMatchObject({ workItemId: PROJECT_ITEM });
  });

  it('does not remember when asked not to', async () => {
    const time = service();
    await time.startTimer({ ...START, remember: false });
    expect((await time.projectLinks()).projects).toEqual({});
  });

  it('sets and forgets a link, through the links file, and refuses a bad project or item', async () => {
    const time = service();
    expect((await time.setProjectLink({ project: 'acme/seo', workItemId: OTHER_ITEM })).projects).toEqual({
      'acme/seo': OTHER_ITEM,
    });
    expect(JSON.parse(readFileSync(join(dataDir, TIME_LINKS_FILE), 'utf8')).projects).toEqual({
      'acme/seo': OTHER_ITEM,
    });
    expect((await time.setProjectLink({ project: 'acme/seo', workItemId: null })).projects).toEqual({});
    await expect(time.setProjectLink({ project: 'nope', workItemId: null })).rejects.toMatchObject({
      code: 'bad-request',
    });
    await expect(time.setProjectLink({ project: 'acme/seo', workItemId: 'short' })).rejects.toMatchObject({
      code: 'bad-request',
    });
  });

  it('a merge in Toolbox re-points the remembered item', async () => {
    const merged = (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
      if (url.pathname === '/api/time/work-items') {
        return json({
          items: ITEMS.filter((i) => i.id !== OTHER_ITEM),
          merged: [{ from: OTHER_ITEM, into: PROJECT_ITEM }],
        });
      }
      return json({ ok: true, day: { personId: 'p', workDate: 'x', revision: 0, entries: [] } });
    }) as typeof fetch;
    const time = service({ fetch: merged });
    await time.setProjectLink({ project: 'acme/seo', workItemId: OTHER_ITEM });
    await time.workItems(true);
    expect((await time.projectLinks()).projects).toEqual({ 'acme/seo': PROJECT_ITEM });
  });
});

describe('Log time', () => {
  const LOG = {
    date: '2026-11-28',
    start: '10:00',
    minutes: 25,
    description: 'Call',
    workItemId: PROJECT_ITEM,
  };

  it('adds a manual entry to that day with the start time, and remembers the project item', async () => {
    const time = service();
    const answer = await time.logTime({ ...LOG, project: 'acme/seo' });
    const entry = answer.day.entries.find((e) => e.id === answer.entryId);
    expect(entry).toMatchObject({
      source: 'manual',
      values: {
        startAt: '2026-11-28T10:00:00.000Z',
        minutes: 25,
        workItemId: PROJECT_ITEM,
        description: 'Call',
        billable: true,
      },
    });
    expect((await time.projectLinks()).projects).toEqual({ 'acme/seo': PROJECT_ITEM });
  });

  it('adds time with no clock time, and uses cortex-task for a task card', async () => {
    const time = service();
    const answer = await time.logTime({ ...LOG, start: null, taskId: 'task-1' });
    expect(answer.day.entries.find((e) => e.id === answer.entryId)).toMatchObject({
      source: 'cortex-task',
      values: { startAt: null },
    });
  });

  it('remembers the project, not the monthly task, and not at all with remember false or no project', async () => {
    const time = service();
    await time.logTime({ ...LOG, workItemId: TASK_ITEM, project: 'acme/seo' });
    expect((await time.projectLinks()).projects).toEqual({ 'acme/seo': PROJECT_ITEM });
    await time.setProjectLink({ project: 'acme/seo', workItemId: null });
    await time.logTime({ ...LOG, project: 'acme/seo', remember: false });
    await time.logTime({ ...LOG });
    expect((await time.projectLinks()).projects).toEqual({});
  });

  it('refuses a day out of range, bad minutes, a bad clock time and a bad item', async () => {
    const time = service();
    await expect(time.logTime({ ...LOG, date: '2026-11-29' })).rejects.toMatchObject({ code: 'bad-request' });
    await expect(time.logTime({ ...LOG, date: '2026-09-01' })).rejects.toMatchObject({ code: 'bad-request' });
    await expect(time.logTime({ ...LOG, minutes: 0 })).rejects.toMatchObject({ code: 'bad-request' });
    await expect(time.logTime({ ...LOG, start: '25:99' })).rejects.toMatchObject({ code: 'bad-request' });
    await expect(time.logTime({ ...LOG, workItemId: 'nope' })).rejects.toMatchObject({ code: 'bad-request' });
  });
});

/** A stopped timer file like the one a crashed stop leaves, for an entry that already exists. */
function stoppedFile(_entryId: string): TimerFile {
  return {
    version: 1,
    id: '00000000-0000-4000-8000-000000000001',
    running: false,
    startedAt: '2026-11-28T09:00:00.000Z',
    label: 'Report',
    project: 'acme/seo',
    workItemId: PROJECT_ITEM,
    taskId: null,
    description: 'Report',
    heartbeatAt: '2026-11-28T09:15:00.000Z',
    slept: false,
    stoppedAt: '2026-11-28T09:15:00.000Z',
    ask: { reasons: [] },
  };
}
