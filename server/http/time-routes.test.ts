// My day's routes (plan 2026-11-28-time-my-day, decision 14), sent over real HTTP to `handleApi` with a fake
// TimeService. The request gate is tested elsewhere (security.test.ts); here only the routes' own rules.
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type Identity, SESSION_COOKIE } from '../../shared/contract.ts';
import { type DayView, TIME_ROUTES, type TimeService } from '../../shared/time-contract.ts';
import { handleApi, type RouteContext } from './routes.ts';
import { checkRequest, cookieValueFor } from './security.ts';

const ID = '3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b';
const DATE = '2026-11-27';

const DAY: DayView = {
  workDate: DATE,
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
const STATUS = {
  connection: { state: 'no-address' },
  address: { url: null, source: 'default' },
  earliest: '2026-09-26',
  today: '2026-11-28',
};

let role: Identity['role'];
let calls: Array<[string, ...unknown[]]>;
let failWith: unknown;
let withService: boolean;

function fake(): TimeService {
  const rec =
    <T>(name: string, answer: T) =>
    async (...args: unknown[]) => {
      calls.push([name, ...args]);
      if (failWith) throw failWith;
      return answer;
    };
  return {
    status: rec('status', STATUS),
    connect: rec('connect', { url: 'http://localhost:3000/time-connect' }),
    disconnect: rec('disconnect', STATUS),
    setAddress: rec('setAddress', STATUS),
    callback: rec('callback', { ok: true }),
    workItems: rec('workItems', { items: [], stale: false, fetchedAt: null }),
    day: rec('day', DAY),
    refresh: rec('refresh', DAY),
    addEntry: rec('addEntry', DAY),
    changeEntry: rec('changeEntry', DAY),
    deleteEntry: rec('deleteEntry', DAY),
    confirm: rec('confirm', { outcome: 'confirmed', day: DAY, repeated: false }),
    suggest: rec('suggest', { suggestion: 'Planned the launch' }),
    noteTask: rec('noteTask', { noted: true }),
    removeTaskRecord: rec('removeTaskRecord', DAY),
    projectItem: rec('projectItem', {
      workItemId: 'f'.repeat(24),
      workItems: { items: [], stale: false, fetchedAt: null },
      message: 'Added Website rebuild to Toolbox.',
    }),
  } as unknown as TimeService;
}

let server: Server;
let port: number;
const logged: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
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
      time: withService ? fake() : undefined,
      log: (line: string) => logged.push(line),
    } as unknown as RouteContext;
    void handleApi(req, res, new URL(req.url ?? '/', 'http://127.0.0.1'), ctx);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  await new Promise((done) => server.close(done));
});
beforeEach(() => {
  role = 'owner';
  calls = [];
  failWith = null;
  withService = true;
  logged.length = 0;
});

interface Reply {
  status: number;
  cache: string | undefined;
  json: Record<string, unknown> & { error?: { code: string; message: string } };
}
function send(path: string, method = 'GET', body?: unknown): Promise<Reply> {
  return new Promise<Reply>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        let json: Reply['json'] = {};
        try {
          json = JSON.parse(Buffer.concat(chunks).toString());
        } catch {}
        resolve({ status: res.statusCode ?? 0, cache: res.headers['cache-control'], json });
      });
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const VALUES = {
  startAt: '2026-11-27T09:00:00+00:00',
  minutes: 30,
  workItemId: 'wi-1',
  description: 'Planning',
  billable: true,
};

describe('who may use the time routes', () => {
  it('answers 404 for an unknown role', async () => {
    role = 'unknown';
    const reply = await send(TIME_ROUTES.status);
    expect(reply.status).toBe(404);
    expect(reply.json.error?.code).toBe('not-found');
    expect(calls).toEqual([]);
  });

  // Share with clients, decision 9: the connection is the whole team's; My day stays owners and scouts.
  it('lets a team member see the connection, but not a day or the work items', async () => {
    role = 'team';
    expect((await send(TIME_ROUTES.status)).status).toBe(200);
    expect((await send(TIME_ROUTES.day(DATE))).status).toBe(404);
    expect((await send(TIME_ROUTES.workItems)).status).toBe(404);
    expect(calls.map((c) => c[0])).toEqual(['status']);
  });

  it('answers 404 when the build has no TimeService', async () => {
    withService = false;
    expect((await send(TIME_ROUTES.status)).status).toBe(404);
  });

  it.each(['owner', 'scout'] as const)('lets a %s in, with no caching', async (r) => {
    role = r;
    const reply = await send(TIME_ROUTES.status);
    expect(reply.status).toBe(200);
    expect(reply.cache).toBe('no-store');
    expect(reply.json.today).toBe('2026-11-28');
  });
});

describe('the happy paths', () => {
  it('connects, disconnects and sets the address', async () => {
    expect((await send(TIME_ROUTES.connect, 'POST', {})).json.url).toContain('time-connect');
    expect((await send(TIME_ROUTES.disconnect, 'POST', {})).status).toBe(200);
    expect((await send(TIME_ROUTES.address, 'POST', { url: ' https://toolbox.example ' })).status).toBe(200);
    expect((await send(TIME_ROUTES.address, 'POST', { url: null })).status).toBe(200);
    expect(calls.map((c) => c[0])).toEqual(['connect', 'disconnect', 'setAddress', 'setAddress']);
    expect(calls[2]?.[1]).toBe('https://toolbox.example');
    expect(calls[3]?.[1]).toBeNull();
  });

  it('lists work items, with refresh only on ?refresh=1', async () => {
    await send(TIME_ROUTES.workItems);
    await send(`${TIME_ROUTES.workItems}?refresh=1`);
    expect(calls).toEqual([
      ['workItems', false],
      ['workItems', true],
    ]);
  });

  it('reads, refreshes and confirms a day', async () => {
    expect((await send(TIME_ROUTES.day(DATE))).json.workDate).toBe(DATE);
    expect((await send(TIME_ROUTES.refresh(DATE), 'POST', {})).status).toBe(200);
    expect((await send(TIME_ROUTES.confirm(DATE), 'POST', {})).json.outcome).toBe('confirmed');
    expect(calls.map((c) => c[0])).toEqual(['day', 'refresh', 'confirm']);
  });

  it('adds, changes and deletes an entry', async () => {
    expect((await send(TIME_ROUTES.entries(DATE), 'POST', { values: VALUES })).status).toBe(200);
    const patch = { description: 'New', minutes: 45, remember: false, privateEdit: true };
    expect((await send(TIME_ROUTES.entry(DATE, ID), 'PATCH', patch)).status).toBe(200);
    expect((await send(TIME_ROUTES.entry(DATE, ID), 'DELETE')).status).toBe(200);
    expect((await send(`${TIME_ROUTES.entry(DATE, ID)}?private=1`, 'DELETE')).status).toBe(200);
    expect(calls).toEqual([
      ['addEntry', DATE, { values: VALUES }],
      ['changeEntry', DATE, ID, patch],
      ['deleteEntry', DATE, ID, { private: false }],
      ['deleteEntry', DATE, ID, { private: true }],
    ]);
  });

  it('accepts a null start time and a null work item', async () => {
    const values = { ...VALUES, startAt: null, workItemId: null };
    expect((await send(TIME_ROUTES.entries(DATE), 'POST', { values })).status).toBe(200);
    expect(
      (await send(TIME_ROUTES.entry(DATE, ID), 'PATCH', { startAt: null, workItemId: null })).status,
    ).toBe(200);
  });
});

describe('bad input', () => {
  it.each(['2026-13-01', '2026-02-30'])('refuses the date %s', async (d) => {
    const reply = await send(TIME_ROUTES.day(d));
    expect(reply.status).toBe(400);
    expect(reply.json.error?.code).toBe('bad-request');
  });

  it('refuses an entry id that is not a lower-case UUID', async () => {
    expect((await send(TIME_ROUTES.entry(DATE, 'nope'), 'PATCH', { minutes: 5 })).status).toBe(400);
    expect((await send(TIME_ROUTES.entry(DATE, ID.toUpperCase()), 'DELETE')).status).toBe(400);
  });

  it.each([
    ['minutes 0', { ...VALUES, minutes: 0 }],
    ['minutes 1441', { ...VALUES, minutes: 1441 }],
    ['minutes 1.5', { ...VALUES, minutes: 1.5 }],
    ['minutes as text', { ...VALUES, minutes: '30' }],
    ['description 1001 long', { ...VALUES, description: 'x'.repeat(1001) }],
    ['start with no offset', { ...VALUES, startAt: '2026-11-27T09:00:00' }],
    ['start that is not a date', { ...VALUES, startAt: 'yesterday' }],
    ['work item as a number', { ...VALUES, workItemId: 7 }],
    ['billable as text', { ...VALUES, billable: 'yes' }],
  ])('refuses a new entry with %s', async (_label, values) => {
    const reply = await send(TIME_ROUTES.entries(DATE), 'POST', { values });
    expect(reply.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('refuses a new entry with no values', async () => {
    expect((await send(TIME_ROUTES.entries(DATE), 'POST', {})).status).toBe(400);
  });

  it.each([
    ['nothing to change', {}],
    ['an unknown field', { colour: 'red' }],
    ['description over the limit', { description: 'x'.repeat(1001) }],
    ['minutes out of range', { minutes: 2000 }],
    ['remember as text', { remember: 'yes' }],
    ['privateEdit as text', { privateEdit: 1 }],
  ])('refuses a change with %s', async (_label, patch) => {
    expect((await send(TIME_ROUTES.entry(DATE, ID), 'PATCH', patch)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('refuses a delete query it does not know', async () => {
    expect((await send(`${TIME_ROUTES.entry(DATE, ID)}?private=2`, 'DELETE')).status).toBe(400);
  });

  it('refuses an address that is not text or null', async () => {
    expect((await send(TIME_ROUTES.address, 'POST', { url: 5 })).status).toBe(400);
    expect((await send(TIME_ROUTES.address, 'POST', {})).status).toBe(400);
  });

  it('refuses the wrong method', async () => {
    expect((await send(TIME_ROUTES.status, 'POST', {})).status).toBe(405);
    expect((await send(TIME_ROUTES.confirm(DATE), 'GET')).status).toBe(405);
  });

  it('answers 404 for an unknown time address', async () => {
    expect((await send('/api/time/nothing')).status).toBe(404);
    expect((await send(`/api/time/day/${DATE}/other`)).status).toBe(404);
  });
});

describe('errors from the service', () => {
  it('maps bad-request to 400 and not-found to 404, keeping the message', async () => {
    failWith = { code: 'bad-request', message: 'That day is too far back.' };
    const a = await send(TIME_ROUTES.day(DATE));
    expect(a.status).toBe(400);
    expect(a.json.error).toEqual({ code: 'bad-request', message: 'That day is too far back.' });
    failWith = { code: 'not-found', message: 'That entry is not on this day.' };
    const b = await send(TIME_ROUTES.entry(DATE, ID), 'PATCH', { minutes: 5 });
    expect(b.status).toBe(404);
    expect(b.json.error?.code).toBe('not-found');
  });

  it('answers 500 with no detail for anything else, and logs the route only', async () => {
    failWith = new Error('secret detail: token tds_time_abc');
    const reply = await send(TIME_ROUTES.day(DATE));
    expect(reply.status).toBe(500);
    expect(reply.json.error?.code).toBe('internal');
    expect(JSON.stringify(reply.json)).not.toContain('secret');
    expect(logged.join(' ')).not.toContain('secret');
    expect(logged.join(' ')).not.toContain(DATE);
  });
});

describe('Suggest from chat (decision 33)', () => {
  it('answers the suggestion for an owner or scout, through the service only', async () => {
    for (const r of ['owner', 'scout'] as const) {
      role = r;
      calls = [];
      const reply = await send(TIME_ROUTES.suggest(DATE, ID), 'POST');
      expect(reply.status).toBe(200);
      expect(reply.cache).toBe('no-store');
      expect(reply.json).toEqual({ suggestion: 'Planned the launch' });
      expect(calls).toEqual([['suggest', DATE, ID]]);
    }
    // Never logged.
    expect(logged.join(' ')).not.toContain('Planned');
  });

  it.each(['team', 'unknown'] as const)('answers 404 for a %s and never asks', async (r) => {
    role = r;
    expect((await send(TIME_ROUTES.suggest(DATE, ID), 'POST')).status).toBe(404);
    expect(calls).toEqual([]);
  });

  it('refuses a bad date or id, the wrong method, and suggest on anything but an entry', async () => {
    expect((await send(TIME_ROUTES.suggest('2026-02-30', ID), 'POST')).status).toBe(400);
    expect((await send(TIME_ROUTES.suggest(DATE, 'nope'), 'POST')).status).toBe(400);
    expect((await send(TIME_ROUTES.suggest(DATE, ID.toUpperCase()), 'POST')).status).toBe(400);
    expect((await send(TIME_ROUTES.suggest(DATE, ID), 'GET')).status).toBe(405);
    expect((await send(`/api/time/day/${DATE}/refresh/${ID}/suggest`, 'POST')).status).toBe(404);
    expect((await send(`${TIME_ROUTES.suggest(DATE, ID)}/more`, 'POST')).status).toBe(404);
    expect(calls).toEqual([]);
  });

  it('maps busy to 409 and failed to 500, keeping the plain message and logging nothing', async () => {
    failWith = { code: 'busy', message: 'Claude is still working in this chat.' };
    const busy = await send(TIME_ROUTES.suggest(DATE, ID), 'POST');
    expect(busy.status).toBe(409);
    expect(busy.json.error).toEqual({ code: 'busy', message: 'Claude is still working in this chat.' });
    failWith = { code: 'failed', message: "Claude couldn't suggest a description this time. Try again." };
    const failed = await send(TIME_ROUTES.suggest(DATE, ID), 'POST');
    expect(failed.status).toBe(500);
    expect(failed.json.error?.message).toBe("Claude couldn't suggest a description this time. Try again.");
    failWith = { code: 'bad-request', message: 'This chat is personal or in a restricted project.' };
    expect((await send(TIME_ROUTES.suggest(DATE, ID), 'POST')).status).toBe(400);
    expect(logged).toEqual([]);
  });
});

// Plan 2026-12-09-cortex-projects-in-toolbox: "Add to Toolbox". The browser sends the project key and nothing else.
describe('add a project to Toolbox (POST project-item)', () => {
  it('passes only the project key to the service and answers its result', async () => {
    const reply = await send(TIME_ROUTES.projectItem, 'POST', { project: 'acme/web' });
    expect(reply.status).toBe(200);
    expect(reply.json.message).toBe('Added Website rebuild to Toolbox.');
    expect(calls).toEqual([['projectItem', { project: 'acme/web' }]]);
  });

  it.each([
    ['a name', { project: 'acme/web', name: 'Made up' }],
    ['a kind', { project: 'acme/web', kind: 'internal' }],
    ['a client name', { project: 'acme/web', clientName: 'Acme' }],
    ['no project', {}],
    ['a null project', { project: null }],
    ['a key that is not one', { project: 'Not A Key' }],
    ['a project as a number', { project: 7 }],
    ['a list', ['acme/web']],
  ])('refuses a body with %s, calling nothing', async (_label, body) => {
    const reply = await send(TIME_ROUTES.projectItem, 'POST', body);
    expect(reply.status).toBe(400);
    expect(reply.json.error?.code).toBe('bad-request');
    expect(calls).toEqual([]);
  });

  it('is POST only', async () => {
    expect((await send(TIME_ROUTES.projectItem, 'GET')).status).toBe(405);
    expect(calls).toEqual([]);
  });

  it('is for owners and scouts only: anyone else gets the same 404 as no route', async () => {
    for (const r of ['team', 'unknown'] as const) {
      role = r;
      expect((await send(TIME_ROUTES.projectItem, 'POST', { project: 'acme/web' })).status).toBe(404);
    }
    role = 'scout';
    expect((await send(TIME_ROUTES.projectItem, 'POST', { project: 'acme/web' })).status).toBe(200);
    expect(calls).toHaveLength(1);
  });

  it('a refusal from the service is a 400 with its plain message', async () => {
    failWith = { code: 'bad-request', message: "A personal project can't be added to Toolbox." };
    const reply = await send(TIME_ROUTES.projectItem, 'POST', { project: 'personal/notes' });
    expect(reply.status).toBe(400);
    expect(reply.json.error).toEqual({
      code: 'bad-request',
      message: "A personal project can't be added to Toolbox.",
    });
  });

  it('passes the real request gate: a same-origin JSON POST is let through, a cross-site or non-JSON one is not', () => {
    const PORT = 3877;
    const TOKEN = 'project-item-token';
    const gate = (headers: Record<string, string | undefined>) =>
      checkRequest(
        { method: 'POST', path: TIME_ROUTES.projectItem, headers },
        { port: PORT, launchToken: TOKEN },
      ).action;
    const good = {
      host: `127.0.0.1:${PORT}`,
      cookie: `${SESSION_COOKIE}=${cookieValueFor(TOKEN)}`,
      'sec-fetch-site': 'same-origin',
      origin: `http://127.0.0.1:${PORT}`,
      'content-type': 'application/json',
    };
    expect(gate(good)).toBe('allow');
    expect(gate({ ...good, 'content-type': 'text/plain' })).toBe('reject');
    expect(gate({ ...good, 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' })).toBe('reject');
  });
});

describe('task records (plan 2026-12-10-task-records-in-my-day)', () => {
  const TASK = '20261110-send-the-quote.md';

  it('notes a task with exactly { taskId, how }', async () => {
    const reply = await send(TIME_ROUTES.taskRecords, 'POST', { taskId: TASK, how: 'opened' });
    expect(reply.status).toBe(200);
    expect(reply.json.noted).toBe(true);
    expect((await send(TIME_ROUTES.taskRecords, 'POST', { taskId: TASK, how: 'created' })).status).toBe(200);
    expect(calls).toEqual([
      ['noteTask', { taskId: TASK, how: 'opened' }],
      ['noteTask', { taskId: TASK, how: 'created' }],
    ]);
  });

  it('accepts a task name of exactly 100 characters', async () => {
    const hundred = `a${'b'.repeat(96)}.md`;
    expect(hundred).toHaveLength(100);
    expect((await send(TIME_ROUTES.taskRecords, 'POST', { taskId: hundred, how: 'opened' })).status).toBe(
      200,
    );
  });

  it('removes a record from a day with exactly { taskId }', async () => {
    const reply = await send(TIME_ROUTES.taskRecordRemove(DATE), 'POST', { taskId: TASK });
    expect(reply.status).toBe(200);
    expect(reply.json.workDate).toBe(DATE);
    expect(calls).toEqual([['removeTaskRecord', DATE, { taskId: TASK }]]);
  });

  it('refuses a bad body with 400 and calls nothing', async () => {
    const tooLong = `a${'b'.repeat(97)}.md`;
    expect(tooLong).toHaveLength(101);
    const bodies: unknown[] = [
      { taskId: TASK },
      { taskId: TASK, how: 'seen' },
      { taskId: TASK, how: 'opened', extra: 1 },
      { how: 'opened' },
      { taskId: 5, how: 'opened' },
      { taskId: '../secret.md', how: 'opened' },
      { taskId: 'personal/x.md', how: 'opened' },
      { taskId: '.hidden.md', how: 'opened' },
      { taskId: 'notes.txt', how: 'opened' },
      { taskId: tooLong, how: 'opened' },
      [],
      null,
    ];
    for (const body of bodies) {
      expect((await send(TIME_ROUTES.taskRecords, 'POST', body)).status).toBe(400);
    }
    for (const body of [{}, { taskId: TASK, how: 'opened' }, { taskId: '../x.md' }, { taskId: tooLong }]) {
      expect((await send(TIME_ROUTES.taskRecordRemove(DATE), 'POST', body)).status).toBe(400);
    }
    expect((await send(TIME_ROUTES.taskRecordRemove('2026-13-45'), 'POST', { taskId: TASK })).status).toBe(
      400,
    );
    expect(calls).toEqual([]);
  });

  it('answers a team member 404 and a wrong method 405', async () => {
    role = 'team';
    expect((await send(TIME_ROUTES.taskRecords, 'POST', { taskId: TASK, how: 'opened' })).status).toBe(404);
    expect((await send(TIME_ROUTES.taskRecordRemove(DATE), 'POST', { taskId: TASK })).status).toBe(404);
    role = 'scout';
    expect((await send(TIME_ROUTES.taskRecords)).status).toBe(405);
    expect((await send(TIME_ROUTES.taskRecordRemove(DATE), 'GET')).status).toBe(405);
    expect((await send(TIME_ROUTES.taskRecordRemove(DATE), 'DELETE')).status).toBe(405);
    expect(calls).toEqual([]);
  });
});
