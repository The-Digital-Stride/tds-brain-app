// Task records in My day (plan 2026-12-10-task-records-in-my-day): a note travels through the real request gate
// (checkRequest), handleApi and a real TimeService on a temp data folder, with a made-up `taskFacts`, then the day
// is read and holds the record. This proves the path the browser uses, which the route tests (fake service) and the
// client tests (mocked api) each only half cover.
import { mkdtempSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Identity, SESSION_COOKIE } from '../../shared/contract.ts';
import { TIME_ROUTES, type TokenStore } from '../../shared/time-contract.ts';
import { writeConnectionFile } from '../time/connection.ts';
import { createTimeService } from '../time/index.ts';
import { handleApi, type RouteContext } from './routes.ts';
import { checkRequest, cookieValueFor } from './security.ts';

const PORT = 3877;
const TOKEN = 'task-records-token';
const ORIGIN = 'http://localhost:3000';
const DAY = '2026-11-28';
const NOW = new Date('2026-11-28T17:00:00.000Z');
const TASK = '20261128-check-the-quote.md';
const PROJECT = 'acme-heating/boiler-quote-pack';

const tokens: TokenStore = {
  read: async () => `tds_time_${'a'.repeat(64)}`,
  save: async () => {},
  remove: async () => {},
};

// Toolbox has nothing stored for the day and no work items; nothing here is ever sent to it.
const fetchFn = (async (input: string | URL | Request) => {
  const url = new URL(String(input));
  const json = (value: unknown) =>
    new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
  if (url.pathname === '/api/time/work-items') return json({ items: [], merged: [] });
  if (url.pathname.startsWith('/api/time/days/')) {
    return json({ ok: true, day: { personId: 'p', workDate: DAY, revision: 0, entries: [] } });
  }
  return new Response('{}', { status: 404 });
}) as typeof fetch;

let dataDir: string;
let role: Identity['role'];
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'task-records-gate-'));
  role = 'scout';
  writeConnectionFile(dataDir, {
    version: 1,
    origin: ORIGIN,
    connectionId: 'c1',
    expiresAt: '2027-02-20T00:00:00.000Z',
    connectedAt: '2026-11-20T00:00:00.000Z',
  });
});
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

function realService() {
  let ids = 0;
  return createTimeService({
    dataDir,
    brainRoot: '/brain',
    env: { TDS_TOOLBOX_URL: ORIGIN },
    port: PORT,
    personName: async () => 'Sam Example',
    readSettings: () => ({}),
    mergeSettings: () => {},
    chatPlaces: { all: async () => new Map() },
    chatKinds: { personal: async () => new Set() },
    projectTitle: async (key) => (key === PROJECT ? 'Boiler quote pack' : null),
    clientNames: async () => new Map(),
    openBrowser: () => {},
    tokens,
    readTranscripts: async () => ({ chats: [], notes: [] }),
    fetch: fetchFn,
    now: () => NOW,
    newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`,
    taskFacts: async (id: string) =>
      id === TASK ? { title: 'Check the quote figures', project: PROJECT } : null,
  });
}

/** Every request passes the real gate first, with the headers the browser's request() builds. */
function caller() {
  const time = realService();
  return async (path: string, method: string, body?: unknown) => {
    const headers: Record<string, string | undefined> = {
      host: `127.0.0.1:${PORT}`,
      cookie: `${SESSION_COOKIE}=${cookieValueFor(TOKEN)}`,
      'sec-fetch-site': 'same-origin',
      origin: `http://127.0.0.1:${PORT}`,
      ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
    };
    const url = new URL(`http://127.0.0.1:${PORT}${path}`);
    const gate = checkRequest({ method, path: url.pathname, headers }, { port: PORT, launchToken: TOKEN });
    if (gate.action !== 'allow') return { gate: gate.action, status: 0, json: null };
    const raw = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
    const req = Object.assign(Readable.from(raw), { method, headers });
    const sent = { status: 0, body: '' };
    const res = {
      headersSent: false,
      setHeader: () => {},
      writeHead: (status: number) => {
        sent.status = status;
      },
      end: (text: string) => {
        sent.body = text;
      },
    };
    const ctx = {
      brain: {
        identity: async (): Promise<Identity> => ({
          name: 'Sam Example',
          slug: 'sam-example',
          email: null,
          role,
          knownMember: true,
        }),
      },
      time,
      log: () => {},
    } as unknown as RouteContext;
    await handleApi(req as unknown as IncomingMessage, res as unknown as ServerResponse, url, ctx);
    return {
      gate: 'allow',
      status: sent.status,
      json: (sent.body ? JSON.parse(sent.body) : null) as Record<string, unknown> | null,
    };
  };
}

describe('a task note through the real gate and a real service', () => {
  it('shows the record on that day, then Remove takes it off', async () => {
    const call = caller();
    const before = await call(TIME_ROUTES.day(DAY), 'GET');
    expect(before.json?.taskRecords).toEqual([]);

    const noted = await call(TIME_ROUTES.taskRecords, 'POST', { taskId: TASK, how: 'opened' });
    expect(noted).toMatchObject({ gate: 'allow', status: 200, json: { noted: true } });

    const day = await call(TIME_ROUTES.day(DAY), 'GET');
    expect(day.json?.taskRecords).toEqual([
      expect.objectContaining({
        taskId: TASK,
        title: 'Check the quote figures',
        project: PROJECT,
        projectLabel: 'Boiler quote pack',
        how: 'opened',
      }),
    ]);
    // A record is a prompt, not time.
    expect(day.json?.totalMinutes).toBe(0);
    expect(day.json?.entries).toEqual([]);

    const removed = await call(TIME_ROUTES.taskRecordRemove(DAY), 'POST', { taskId: TASK });
    expect(removed.status).toBe(200);
    expect(removed.json?.taskRecords).toEqual([]);
    expect((await call(TIME_ROUTES.day(DAY), 'GET')).json?.taskRecords).toEqual([]);
  });

  it('time logged from the line onto another day takes the line off the day it was listed on', async () => {
    const call = caller();
    const other = '2026-11-27';
    await call(TIME_ROUTES.taskRecords, 'POST', { taskId: TASK, how: 'opened' });
    const entry = { start: null, minutes: 30, description: 'Check the quote figures', workItemId: null };

    // Without `listedOn` (the task card, the timer): time on another day leaves this day's line alone.
    const plain = await call(TIME_ROUTES.log, 'POST', { ...entry, date: other, taskId: TASK });
    expect(plain).toMatchObject({ gate: 'allow', status: 200 });
    expect((await call(TIME_ROUTES.day(DAY), 'GET')).json?.taskRecords).toHaveLength(1);

    const logged = await call(TIME_ROUTES.log, 'POST', {
      ...entry,
      date: other,
      taskId: TASK,
      listedOn: DAY,
    });
    expect(logged).toMatchObject({ gate: 'allow', status: 200 });
    expect(logged.json?.day).toMatchObject({ workDate: other, entries: [{}, {}] });
    const day = await call(TIME_ROUTES.day(DAY), 'GET');
    expect(day.json?.taskRecords).toEqual([]);
    // The time is on the other day only.
    expect(day.json?.entries).toEqual([]);
  });

  it('time put on the day the line is listed on leaves the record be: deleting the entry brings the line back', async () => {
    const call = caller();
    await call(TIME_ROUTES.taskRecords, 'POST', { taskId: TASK, how: 'opened' });
    const logged = await call(TIME_ROUTES.log, 'POST', {
      date: DAY,
      start: null,
      minutes: 30,
      description: 'Check the quote figures',
      workItemId: null,
      taskId: TASK,
      listedOn: DAY,
    });
    expect(logged.status).toBe(200);
    // The entry hides the line; the record itself is untouched.
    expect((await call(TIME_ROUTES.day(DAY), 'GET')).json?.taskRecords).toEqual([]);
    const gone = await call(TIME_ROUTES.entry(DAY, String(logged.json?.entryId)), 'DELETE');
    expect(gone.status).toBe(200);
    expect(gone.json?.taskRecords).toHaveLength(1);
  });

  it('refuses a listedOn that is not a date, and saves nothing', async () => {
    const call = caller();
    await call(TIME_ROUTES.taskRecords, 'POST', { taskId: TASK, how: 'opened' });
    const bad = await call(TIME_ROUTES.log, 'POST', {
      date: DAY,
      start: null,
      minutes: 30,
      description: 'x',
      workItemId: null,
      taskId: TASK,
      listedOn: '../2026-11-27',
    });
    expect(bad.status).toBe(400);
    const day = await call(TIME_ROUTES.day(DAY), 'GET');
    expect(day.json?.entries).toEqual([]);
    expect(day.json?.taskRecords).toHaveLength(1);
  });

  it('notes nothing for a task the brain does not know, and nothing for a team member', async () => {
    const call = caller();
    const unknown = await call(TIME_ROUTES.taskRecords, 'POST', { taskId: 'unknown-task.md', how: 'opened' });
    expect(unknown).toMatchObject({ status: 200, json: { noted: false } });
    role = 'team';
    expect((await call(TIME_ROUTES.taskRecords, 'POST', { taskId: TASK, how: 'opened' })).status).toBe(404);
    role = 'scout';
    expect((await call(TIME_ROUTES.day(DAY), 'GET')).json?.taskRecords).toEqual([]);
  });
});
