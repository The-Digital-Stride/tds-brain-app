// Share with client's own routes (plan 2026-12-07-share-with-clients, decisions 9, 19, 45 and the Tests rows for
// CX-1). Every request passes the REAL request gate (checkRequest) first, then handleApi, as server.ts runs them:
// a route test that called handleApi directly would miss a gate refusal (a 415 on every POST once passed all checks).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import { type Identity, type LibraryFile, type LibraryItem, SESSION_COOKIE } from '../../shared/contract.ts';
import { CORTEX_SHARE_ROUTES } from '../../shared/share-contract.ts';
import { TIME_ROUTES, type TimeService } from '../../shared/time-contract.ts';
import { createDemoShare, DEMO_SHARED } from '../share/demo.ts';
import { type CortexShareService, ShareServiceError } from '../share/service.ts';
import { handleApi, type RouteContext } from './routes.ts';
import { checkRequest, cookieValueFor } from './security.ts';

const PORT = 3877;
const TOKEN = 'share-routes-token';
const ITEM = 'client:acme-heating.0123456789abcdef';
const REQUEST_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const FOR_FILE = {
  shareable: true,
  client: null,
  contacts: [],
  shares: [],
  changedSinceShared: false,
  toolbox: 'ready',
};

let role: Identity['role'];
let knownMember: boolean;
let calls: Array<[string, ...unknown[]]>;
let failWith: unknown;
let service: CortexShareService | undefined;
let logged: string[];

function fakeShare(): CortexShareService {
  const rec =
    (name: string, answer: unknown) =>
    async (...args: unknown[]) => {
      calls.push([name, ...args]);
      if (failWith) throw failWith;
      return answer;
    };
  return {
    state: rec('state', { state: 'ready', person: { name: 'Sam', email: 'sam@tds.example' } }),
    forFile: rec('forFile', FOR_FILE),
    forScope: rec('forScope', { toolbox: 'ready', marks: [] }),
    send: rec('send', FOR_FILE),
    update: rec('update', FOR_FILE),
    addRecipients: rec('addRecipients', FOR_FILE),
    stop: rec('stop', FOR_FILE),
    linkOff: rec('linkOff', FOR_FILE),
    resend: rec('resend', FOR_FILE),
    linkUrl: rec('linkUrl', { url: 'https://toolbox.example.test/d/abc' }),
  } as unknown as CortexShareService;
}

function fakeTime(): TimeService {
  const rec =
    (name: string, answer: unknown) =>
    async (...args: unknown[]) => {
      calls.push([`time.${name}`, ...args]);
      return answer;
    };
  const status = {
    connection: { state: 'no-address' },
    address: { url: null, source: 'default' },
    earliest: 'x',
    today: 'y',
  };
  return {
    status: rec('status', status),
    connect: rec('connect', { url: 'http://localhost:3000/time-connect' }),
    disconnect: rec('disconnect', status),
    setAddress: rec('setAddress', status),
    workItems: rec('workItems', { items: [], stale: false, fetchedAt: null }),
    day: rec('day', {}),
    timer: rec('timer', { state: 'idle' }),
    logTime: rec('logTime', {}),
    projectLinks: rec('projectLinks', { projects: {} }),
  } as unknown as TimeService;
}

beforeEach(() => {
  role = 'team';
  knownMember = true;
  calls = [];
  failWith = null;
  service = fakeShare();
  logged = [];
});

interface Reply {
  gate: string;
  status: number;
  json: (Record<string, unknown> & { error?: { code: string; message: string } }) | null;
}

async function call(
  path: string,
  method: string,
  body?: unknown,
  opts: { contentType?: string; site?: string; cookie?: boolean } = {},
): Promise<Reply> {
  const headers: Record<string, string | undefined> = {
    host: `127.0.0.1:${PORT}`,
    ...(opts.cookie === false ? {} : { cookie: `${SESSION_COOKIE}=${cookieValueFor(TOKEN)}` }),
    'sec-fetch-site': opts.site ?? 'same-origin',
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
      identity: async (): Promise<Identity> => ({ name: 'Sam', slug: 'sam', email: null, role, knownMember }),
    },
    time: fakeTime(),
    share: service,
    log: (line: string) => logged.push(line),
  } as unknown as RouteContext;
  await handleApi(req as unknown as IncomingMessage, res as unknown as ServerResponse, url, ctx);
  return { gate: 'allow', status: sent.status, json: sent.body ? JSON.parse(sent.body) : null };
}

const SEND = {
  item: ITEM,
  requestId: REQUEST_ID,
  recipients: [{ email: 'Jo@Acme.example.co.uk', name: 'Jo' }],
  confirmedOffList: false,
  expiryDays: 90,
  allowResponse: true,
};

/** Every route with a body it accepts. */
const EVERY: Array<[string, string, unknown]> = [
  [CORTEX_SHARE_ROUTES.state, 'GET', undefined],
  [`${CORTEX_SHARE_ROUTES.forFile}?item=${encodeURIComponent(ITEM)}`, 'GET', undefined],
  [`${CORTEX_SHARE_ROUTES.forScope}?scope=client%3Aacme-heating`, 'GET', undefined],
  [CORTEX_SHARE_ROUTES.send, 'POST', SEND],
  [CORTEX_SHARE_ROUTES.update, 'POST', { item: ITEM, documentId: 'doc-1', notify: true }],
  [
    CORTEX_SHARE_ROUTES.addRecipients,
    'POST',
    { item: ITEM, documentId: 'doc-1', recipients: [{ email: 'a@b.co.uk' }], confirmedOffList: true },
  ],
  [CORTEX_SHARE_ROUTES.stop, 'POST', { item: ITEM, documentId: 'doc-1' }],
  [CORTEX_SHARE_ROUTES.linkOff, 'POST', { item: ITEM, linkId: 'link-1' }],
  [CORTEX_SHARE_ROUTES.resend, 'POST', { item: ITEM, linkId: 'link-1' }],
  [CORTEX_SHARE_ROUTES.linkUrl, 'POST', { linkId: 'link-1' }],
];

describe('who may share (decision 9, U1)', () => {
  it.each(['owner', 'scout', 'team'] as const)(
    'every route lets a %s in, through the real gate',
    async (r) => {
      role = r;
      for (const [path, method, body] of EVERY) {
        const reply = await call(path, method, body);
        expect(reply.gate, path).toBe('allow');
        expect(reply.status, path).toBe(200);
      }
      expect(calls).toHaveLength(EVERY.length);
    },
  );

  it('answers 404 to an unknown role or someone not in roles.json, and calls nothing', async () => {
    for (const [r, known] of [
      ['unknown', true],
      ['team', false],
      ['owner', false],
    ] as const) {
      role = r;
      knownMember = known;
      for (const [path, method, body] of EVERY)
        expect((await call(path, method, body)).status, path).toBe(404);
    }
    expect(calls).toEqual([]);
  });

  it('answers 404 when the build has no share service', async () => {
    service = undefined;
    expect((await call(CORTEX_SHARE_ROUTES.state, 'GET')).status).toBe(404);
  });

  it('the gate refuses a POST that is not JSON, another site, and no session', async () => {
    const notJson = await call(CORTEX_SHARE_ROUTES.send, 'POST', SEND, { contentType: 'text/plain' });
    expect(notJson).toMatchObject({ gate: 'reject', status: 415 });
    expect((await call(CORTEX_SHARE_ROUTES.send, 'POST', SEND, { site: 'cross-site' })).status).toBe(403);
    expect((await call(CORTEX_SHARE_ROUTES.state, 'GET', undefined, { cookie: false })).status).toBe(401);
    expect(calls).toEqual([]);
  });
});

describe('the Toolbox connection is open to the whole team; My day is not (decision 9)', () => {
  it('a team member may see the status, connect, disconnect and set the address', async () => {
    role = 'team';
    expect((await call(TIME_ROUTES.status, 'GET')).status).toBe(200);
    expect((await call(TIME_ROUTES.connect, 'POST', {})).status).toBe(200);
    expect((await call(TIME_ROUTES.disconnect, 'POST', {})).status).toBe(200);
    expect((await call(TIME_ROUTES.address, 'POST', { url: 'https://toolbox.example.test' })).status).toBe(
      200,
    );
    expect(calls.map((c) => c[0])).toEqual([
      'time.status',
      'time.connect',
      'time.disconnect',
      'time.setAddress',
    ]);
  });

  it('My day, the timer, Log time and work items stay owners and scouts', async () => {
    role = 'team';
    for (const [path, method] of [
      [TIME_ROUTES.workItems, 'GET'],
      [TIME_ROUTES.day('2026-12-07'), 'GET'],
      [TIME_ROUTES.timer, 'GET'],
      [TIME_ROUTES.log, 'POST'],
      [TIME_ROUTES.projectLinks, 'GET'],
    ] as const) {
      expect((await call(path, method, method === 'GET' ? undefined : {})).status, path).toBe(404);
    }
    expect(calls).toEqual([]);
    role = 'scout';
    expect((await call(TIME_ROUTES.workItems, 'GET')).status).toBe(200);
  });

  it('the connection routes still refuse an unknown role or someone not in roles.json', async () => {
    role = 'unknown';
    expect((await call(TIME_ROUTES.status, 'GET')).status).toBe(404);
    role = 'team';
    knownMember = false;
    expect((await call(TIME_ROUTES.connect, 'POST', {})).status).toBe(404);
    expect(calls).toEqual([]);
  });
});

describe('what the routes accept', () => {
  it('GETs only for reads, POSTs only for changes', async () => {
    expect((await call(CORTEX_SHARE_ROUTES.state, 'POST', {})).status).toBe(405);
    expect((await call(CORTEX_SHARE_ROUTES.send, 'GET')).status).toBe(405);
    expect((await call(CORTEX_SHARE_ROUTES.stop, 'PUT', {})).status).toBe(405);
    expect((await call('/api/share/nothing', 'GET')).status).toBe(404);
  });

  it('passes the item, scope and a cleaned send on, addresses trimmed, lower-cased and once each', async () => {
    await call(`${CORTEX_SHARE_ROUTES.forFile}?item=${encodeURIComponent(ITEM)}`, 'GET');
    const twice = { ...SEND, recipients: [...SEND.recipients, { email: ' jo@acme.example.co.uk ' }] };
    await call(CORTEX_SHARE_ROUTES.send, 'POST', { ...twice, message: 'Hello' });
    expect(calls[0]).toEqual(['forFile', ITEM]);
    expect(calls[1]).toEqual([
      'send',
      { ...SEND, recipients: [{ email: 'jo@acme.example.co.uk', name: 'Jo' }], message: 'Hello' },
    ]);
  });

  it('passes a title on trimmed, and a 160-character one is allowed', async () => {
    await call(CORTEX_SHARE_ROUTES.send, 'POST', { ...SEND, title: '  Your proposal ' });
    await call(CORTEX_SHARE_ROUTES.send, 'POST', { ...SEND, title: 'x'.repeat(160) });
    expect(calls[0]).toMatchObject(['send', { item: SEND.item, title: 'Your proposal' }]);
    expect(calls[1]).toMatchObject(['send', { title: 'x'.repeat(160) }]);
    await call(CORTEX_SHARE_ROUTES.send, 'POST', SEND);
    expect(calls[2]).toEqual(['send', expect.not.objectContaining({ title: expect.anything() })]);
  });

  it.each([
    ['no item', { ...SEND, item: undefined }],
    ['an unknown field', { ...SEND, colour: 'red' }],
    ['a request id that is not a UUID', { ...SEND, requestId: 'abc' }],
    ['no recipients', { ...SEND, recipients: [] }],
    [
      'six recipients',
      { ...SEND, recipients: Array.from({ length: 6 }, (_, i) => ({ email: `p${i}@acme.co.uk` })) },
    ],
    ['an address with no host', { ...SEND, recipients: [{ email: 'jo@' }] }],
    ['two addresses in one', { ...SEND, recipients: [{ email: 'a@b.co.uk,c@d.co.uk' }] }],
    ['a recipient field it does not know', { ...SEND, recipients: [{ email: 'a@b.co.uk', cc: 'x' }] }],
    ['a name too long', { ...SEND, recipients: [{ email: 'a@b.co.uk', name: 'x'.repeat(81) }] }],
    ['45 days', { ...SEND, expiryDays: 45 }],
    ['a message too long', { ...SEND, message: 'x'.repeat(1001) }],
    ['an empty title', { ...SEND, title: '   ' }],
    ['a title that is not text', { ...SEND, title: 7 }],
    ['a title too long', { ...SEND, title: 'x'.repeat(161) }],
    ['a title with a line break', { ...SEND, title: 'One\nTwo' }],
    ['a title with a control character', { ...SEND, title: 'One\x07Two' }],
    ['the tick as text', { ...SEND, confirmedOffList: 'yes' }],
    ['allowResponse missing', { ...SEND, allowResponse: undefined }],
  ])('refuses a send with %s', async (_label, body) => {
    const reply = await call(CORTEX_SHARE_ROUTES.send, 'POST', body);
    expect(reply.status).toBe(400);
    expect(reply.json?.error?.code).toBe('bad-request');
    expect(calls).toEqual([]);
  });

  it('refuses odd ids on the other routes', async () => {
    expect((await call(CORTEX_SHARE_ROUTES.stop, 'POST', { item: ITEM, documentId: '../x' })).status).toBe(
      400,
    );
    expect((await call(CORTEX_SHARE_ROUTES.linkUrl, 'POST', { linkId: '' })).status).toBe(400);
    expect((await call(CORTEX_SHARE_ROUTES.update, 'POST', { item: ITEM, documentId: 'doc-1' })).status).toBe(
      400,
    );
    expect((await call(CORTEX_SHARE_ROUTES.forFile, 'GET')).status).toBe(400);
    expect((await call(CORTEX_SHARE_ROUTES.forScope, 'GET')).status).toBe(400);
    expect(calls).toEqual([]);
  });
});

describe("the service's refusals", () => {
  it.each([
    [new ShareServiceError(400, 'share-off-list', 'Tick it.'), 400, 'share-off-list'],
    [
      new ShareServiceError(409, 'share-not-ready', "Sharing isn't switched on in Toolbox yet."),
      409,
      'share-not-ready',
    ],
    [new ShareServiceError(429, 'share-rate-limited', 'Busy.'), 429, 'share-rate-limited'],
    [new ShareServiceError(502, 'share-upload-failed', 'No.'), 502, 'share-upload-failed'],
    [new ShareServiceError(404, 'not-found', 'Gone.'), 404, 'not-found'],
  ])('passes %s on with its status and message', async (err, status, code) => {
    failWith = err;
    const reply = await call(CORTEX_SHARE_ROUTES.send, 'POST', SEND);
    expect(reply.status).toBe(status);
    expect(reply.json?.error).toEqual({ code, message: err.message });
  });

  it('answers 500 with no detail for anything else, and logs the route only', async () => {
    failWith = new Error('secret detail tds_time_abc');
    const reply = await call(CORTEX_SHARE_ROUTES.send, 'POST', SEND);
    expect(reply.status).toBe(500);
    expect(reply.json?.error?.code).toBe('internal');
    expect(JSON.stringify(reply.json)).not.toContain('secret');
    expect(logged.join(' ')).not.toContain('secret');
  });
});

describe("demo mode's fake answers every route (decision 45)", () => {
  it('through the real gate', async () => {
    const files: Record<string, LibraryItem> = {
      [ITEM]: {
        id: ITEM,
        kind: 'document',
        format: 'pdf',
        ext: 'pdf',
        group: 'Reports',
        name: 'x.pdf',
        title: 'X',
        path: DEMO_SHARED.approved,
        bytes: 10,
        modified: '2026-11-01T00:00:00Z',
        width: null,
        height: null,
        thumb: false,
        view: 'pdf',
      } as LibraryItem,
    };
    service = createDemoShare({
      brain: {
        libraryFile: async (id) =>
          files[id] ? ({ item: files[id], absPath: '/x', version: '1' } as LibraryFile) : null,
        libraryScopes: async () => [{ id: 'client:acme-heating', name: 'Acme Heating', kind: 'client' }],
        library: async (scope) => ({ scope, groups: [], truncated: false, items: Object.values(files) }),
      },
    });
    const live = await service.forFile(ITEM);
    const documentId = live.shares[0]?.id ?? '';
    const linkId = live.shares[0]?.links[0]?.id ?? '';
    const routes: Array<[string, string, unknown]> = [
      [CORTEX_SHARE_ROUTES.state, 'GET', undefined],
      [`${CORTEX_SHARE_ROUTES.forFile}?item=${encodeURIComponent(ITEM)}`, 'GET', undefined],
      [`${CORTEX_SHARE_ROUTES.forScope}?scope=client%3Aacme-heating`, 'GET', undefined],
      [CORTEX_SHARE_ROUTES.send, 'POST', { ...SEND, recipients: [{ email: 'jo.bloggs@acme-heating.test' }] }],
      [CORTEX_SHARE_ROUTES.update, 'POST', { item: ITEM, documentId, notify: true }],
      [
        CORTEX_SHARE_ROUTES.addRecipients,
        'POST',
        { item: ITEM, documentId, recipients: [{ email: 'a@b.co.uk' }], confirmedOffList: true },
      ],
      [CORTEX_SHARE_ROUTES.resend, 'POST', { item: ITEM, linkId }],
      [CORTEX_SHARE_ROUTES.linkUrl, 'POST', { linkId }],
      [CORTEX_SHARE_ROUTES.linkOff, 'POST', { item: ITEM, linkId }],
      [CORTEX_SHARE_ROUTES.stop, 'POST', { item: ITEM, documentId }],
    ];
    for (const [path, method, body] of routes) {
      const reply = await call(path, method, body);
      expect(reply.status, path).toBe(200);
    }
    expect(Object.keys(CORTEX_SHARE_ROUTES)).toHaveLength(routes.length);
  });
});
