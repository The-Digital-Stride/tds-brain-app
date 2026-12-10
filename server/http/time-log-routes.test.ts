// The Log time, timer and project-link routes (plan docs/plans/2026-11-30-time-log-and-timer.md). Every request
// passes the real request gate (checkRequest) first, then handleApi, as server.ts runs them, with a fake TimeService.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import { type Identity, SESSION_COOKIE } from '../../shared/contract.ts';
import { TIME_ROUTES, type TimeService } from '../../shared/time-contract.ts';
import { handleApi, type RouteContext } from './routes.ts';
import { checkRequest, cookieValueFor } from './security.ts';

const PORT = 3877;
const TOKEN = 'time-log-token';
const ITEM = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const DAY = {
  workDate: '2026-11-28',
  status: 'not-confirmed',
  revision: 0,
  entries: [],
  totalMinutes: 0,
  totals: [],
  gaps: [],
  dayProblems: [],
  confirmBlocked: null,
  captureNotes: [],
  privateAllowed: true,
  taskRecords: [],
};

let role: Identity['role'];
let calls: Array<[string, ...unknown[]]>;
let failWith: unknown;

function fake(): TimeService {
  const rec =
    (name: string, answer: unknown) =>
    async (...args: unknown[]) => {
      calls.push([name, ...args]);
      if (failWith) throw failWith;
      return answer;
    };
  return {
    timer: rec('timer', { state: 'idle' }),
    startTimer: rec('startTimer', { state: 'idle' }),
    stopTimer: rec('stopTimer', { timer: { state: 'idle' }, saved: [], overlapsChat: false }),
    answerTimer: rec('answerTimer', { timer: { state: 'idle' }, saved: [], overlapsChat: false }),
    pauseTimer: rec('pauseTimer', { state: 'idle' }),
    resumeTimer: rec('resumeTimer', { state: 'idle' }),
    logTime: rec('logTime', { day: DAY, entryId: 'e1' }),
    projectLinks: rec('projectLinks', { projects: {} }),
    setProjectLink: rec('setProjectLink', { projects: {} }),
  } as unknown as TimeService;
}

beforeEach(() => {
  role = 'owner';
  calls = [];
  failWith = null;
});

async function call(path: string, method: string, body?: unknown, opts: { contentType?: string } = {}) {
  const headers: Record<string, string | undefined> = {
    host: `127.0.0.1:${PORT}`,
    cookie: `${SESSION_COOKIE}=${cookieValueFor(TOKEN)}`,
    'sec-fetch-site': 'same-origin',
    origin: `http://127.0.0.1:${PORT}`,
    ...(method === 'GET' ? {} : { 'content-type': opts.contentType ?? 'application/json' }),
  };
  const url = new URL(`http://127.0.0.1:${PORT}${path}`);
  const gate = checkRequest({ method, path: url.pathname, headers }, { port: PORT, launchToken: TOKEN });
  if (gate.action !== 'allow')
    return { gate: gate.action, status: gate.action === 'reject' ? gate.status : 0, json: null };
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
        name: 'Sam',
        slug: 'sam',
        email: null,
        role,
        knownMember: true,
      }),
    },
    time: fake(),
    log: () => {},
  } as unknown as RouteContext;
  await handleApi(req as unknown as IncomingMessage, res as unknown as ServerResponse, url, ctx);
  return {
    gate: 'allow',
    status: sent.status,
    json: (sent.body ? JSON.parse(sent.body) : null) as Record<string, unknown> | null,
  };
}

const START = { project: 'acme/seo', workItemId: ITEM, label: 'Report' };
const LOG = { date: '2026-11-28', start: '10:00', minutes: 25, description: 'Call', workItemId: ITEM };

describe('who may use them, through the real gate', () => {
  it.each([
    [TIME_ROUTES.timer, 'GET'],
    [TIME_ROUTES.timerStart, 'POST'],
    [TIME_ROUTES.timerStop, 'POST'],
    [TIME_ROUTES.timerAnswer, 'POST'],
    [TIME_ROUTES.timerPause, 'POST'],
    [TIME_ROUTES.timerResume, 'POST'],
    [TIME_ROUTES.log, 'POST'],
    [TIME_ROUTES.projectLinks, 'GET'],
  ])('%s answers 404 to a team member and calls nothing', async (path, method) => {
    role = 'team';
    expect((await call(path, method, method === 'GET' ? undefined : {})).status).toBe(404);
    expect(calls).toEqual([]);
  });

  it('a scout is allowed; a POST without a JSON type is stopped by the gate', async () => {
    role = 'scout';
    expect((await call(TIME_ROUTES.timer, 'GET')).status).toBe(200);
    const bad = await call(TIME_ROUTES.timerStart, 'POST', START, { contentType: 'text/plain' });
    expect(bad.gate).toBe('reject');
    expect(calls).toEqual([['timer']]);
  });
});

describe('the timer routes', () => {
  it('GET timer', async () => {
    const r = await call(TIME_ROUTES.timer, 'GET');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ state: 'idle' });
  });

  it('start passes a checked request to the service and refuses a bad one', async () => {
    expect((await call(TIME_ROUTES.timerStart, 'POST', START)).status).toBe(200);
    expect(calls[0]).toEqual([
      'startTimer',
      { project: 'acme/seo', workItemId: ITEM, taskId: null, label: 'Report' },
    ]);
    for (const body of [
      { ...START, label: '' },
      { ...START, label: 'x'.repeat(201) },
      { ...START, project: 'Not A Key' },
      { ...START, extra: 1 },
      { ...START, remember: 'yes' },
      'nope',
    ]) {
      expect((await call(TIME_ROUTES.timerStart, 'POST', body)).status).toBe(400);
    }
    expect(calls).toHaveLength(1);
  });

  it('stop and answer; a service refusal is a 400; GET is not allowed', async () => {
    expect((await call(TIME_ROUTES.timerStop, 'POST', {})).status).toBe(200);
    expect((await call(TIME_ROUTES.timerAnswer, 'POST', { action: 'shorten', minutes: 30 })).status).toBe(
      200,
    );
    expect(calls[1]).toEqual(['answerTimer', { action: 'shorten', minutes: 30 }]);
    for (const body of [
      { action: 'shorten' },
      { action: 'shorten', minutes: 0 },
      { action: 'nope' },
      { action: 'save', x: 1 },
    ]) {
      expect((await call(TIME_ROUTES.timerAnswer, 'POST', body)).status).toBe(400);
    }
    failWith = { code: 'bad-request', message: 'A timer is already running. Stop it first.' };
    expect((await call(TIME_ROUTES.timerStart, 'POST', START)).status).toBe(400);
    expect((await call(TIME_ROUTES.timerStop, 'GET')).status).toBe(405);
  });
});

describe('pause and resume routes (plan 2026-11-30-timer-chip-pause)', () => {
  it('pause and resume call the service and answer its state', async () => {
    expect((await call(TIME_ROUTES.timerPause, 'POST', {})).status).toBe(200);
    expect((await call(TIME_ROUTES.timerResume, 'POST', {})).json).toEqual({ state: 'idle' });
    expect(calls).toEqual([['pauseTimer'], ['resumeTimer']]);
  });

  it('a service refusal is a 400 with its plain message; GET is not allowed', async () => {
    failWith = { code: 'bad-request', message: 'There is no timer running.' };
    const r = await call(TIME_ROUTES.timerPause, 'POST', {});
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.json)).toContain('There is no timer running.');
    expect((await call(TIME_ROUTES.timerResume, 'POST', {})).status).toBe(400);
    failWith = null;
    expect((await call(TIME_ROUTES.timerPause, 'GET')).status).toBe(405);
    expect((await call(TIME_ROUTES.timerResume, 'GET')).status).toBe(405);
  });
});

describe('Log time and the project memory routes', () => {
  it('log passes a checked request and refuses bad ones', async () => {
    expect((await call(TIME_ROUTES.log, 'POST', { ...LOG, project: 'acme/seo' })).status).toBe(200);
    expect(calls[0]).toEqual(['logTime', { ...LOG, project: 'acme/seo', taskId: null }]);
    for (const body of [
      { ...LOG, date: '2026-13-40' },
      { ...LOG, minutes: 0 },
      { ...LOG, minutes: 1.5 },
      { ...LOG, start: '9:30' },
      { ...LOG, description: 'x'.repeat(1001) },
      { ...LOG, workItemId: 5 },
      { ...LOG, surprise: true },
    ]) {
      expect((await call(TIME_ROUTES.log, 'POST', body)).status).toBe(400);
    }
    expect(calls).toHaveLength(1);
  });

  it('reads and sets a project link', async () => {
    expect((await call(TIME_ROUTES.projectLinks, 'GET')).json).toEqual({ projects: {} });
    expect(
      (await call(TIME_ROUTES.projectLinks, 'POST', { project: 'acme/seo', workItemId: null })).status,
    ).toBe(200);
    expect(calls[1]).toEqual(['setProjectLink', { project: 'acme/seo', workItemId: null }]);
    expect((await call(TIME_ROUTES.projectLinks, 'POST', { project: 'bad', workItemId: null })).status).toBe(
      400,
    );
    expect((await call(TIME_ROUTES.projectLinks, 'POST', { workItemId: null })).status).toBe(400);
    expect((await call(TIME_ROUTES.projectLinks, 'PUT', {})).status).toBe(405);
  });
});
