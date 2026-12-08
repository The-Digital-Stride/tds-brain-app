// The share service (plan 2026-12-07-share-with-clients, decisions 4, 9, 18, 19, 40, 43, 44, 48, 49, 61, O10, O11)
// against a pretend Toolbox (fetch) and a pretend library. Nothing here touches a real network or the brain.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { LibraryFile, LibraryItem, LibraryScope } from '../../shared/contract.ts';
import { SHARE_LIMITS, type ShareDocumentWire } from '../../shared/share-contract.ts';
import type { ConnectionState, TokenStore } from '../../shared/time-contract.ts';
import { doc, link, SHA_A } from './fixtures.ts';
import { createShareService, requestIdFor, type ShareServiceDeps, ShareServiceError } from './service.ts';

const ORIGIN = 'https://toolbox.example.test';
const TOKEN = `tds_time_${'e'.repeat(64)}`;
const REQUEST_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const PDF = Buffer.from('%PDF-1.7 a real pdf');
const PDF_SHA = createHash('sha256').update(PDF).digest('hex');
const PATH = 'clients/acme-heating/reports/2026-10-summary.pdf';
const ITEM_ID = 'client:acme-heating.0123456789abcdef';

function item(over: Partial<LibraryItem> = {}): LibraryItem {
  return {
    id: ITEM_ID,
    kind: 'document',
    format: 'pdf',
    ext: 'pdf',
    group: 'Reports',
    name: '2026-10-summary.pdf',
    title: 'October summary',
    path: PATH,
    bytes: PDF.length,
    modified: '2026-12-01T10:00:00.000Z',
    width: null,
    height: null,
    thumb: false,
    view: 'pdf',
    ...over,
  } as LibraryItem;
}

const SCOPES: LibraryScope[] = [
  { id: 'personal', name: 'My personal files', kind: 'personal' },
  { id: 'client:acme-heating', name: 'Acme Heating', kind: 'client' },
];

interface Seen {
  method: string;
  path: string;
  body: unknown;
  auth: string | undefined;
}

type Handler = (body: unknown, url: URL) => { status: number; json?: unknown } | 'throw';

interface Setup {
  connection?: ConnectionState;
  items?: Record<string, LibraryItem>;
  bytes?: Buffer;
  routes?: Record<string, Handler>;
  listed?: string[];
}

function setup(opts: Setup = {}) {
  const seen: Seen[] = [];
  const puts: Buffer[] = [];
  const lost: string[] = [];
  let reads = 0;
  const items = opts.items ?? { [ITEM_ID]: item() };
  const routes: Record<string, Handler> = {
    'GET /api/share/status': () => ({
      status: 200,
      json: {
        apiVersion: 1,
        person: { name: 'Sam Example', email: 'sam@tds.example', admin: false },
        limits: SHARE_LIMITS,
      },
    }),
    'GET /api/share/documents': () => ({ status: 200, json: { documents: [] } }),
    'POST /api/share/documents': () => ({
      status: 201,
      json: {
        documentId: 'doc-1',
        version: 1,
        upload: {
          url: `${ORIGIN}/api/share/uploads/t1`,
          method: 'PUT',
          headers: { 'x-content-type': 'application/pdf' },
          expiresAt: '2026-12-07T10:10:00Z',
        },
      },
    }),
    'POST /api/share/documents/doc-1/send': () => ({ status: 200, json: { document: doc(), sent: [] } }),
    ...opts.routes,
  };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (method === 'PUT') {
      puts.push(Buffer.from(init?.body as Uint8Array));
      const h = routes[`PUT ${url.pathname}`];
      const out = h ? h(null, url) : { status: 200 };
      if (out === 'throw') throw new TypeError('fetch failed');
      return new Response(JSON.stringify(out.json ?? {}), { status: out.status });
    }
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    seen.push({ method, path: url.pathname, body, auth: headers.Authorization });
    const h = routes[`${method} ${url.pathname}`];
    if (!h) return new Response('{"error":"not_found","message":"no"}', { status: 404 });
    const out = h(body, url);
    if (out === 'throw') throw new TypeError('fetch failed');
    return new Response(JSON.stringify(out.json ?? {}), { status: out.status });
  }) as typeof fetch;
  const tokens: TokenStore = { read: async () => TOKEN, save: async () => {}, remove: async () => {} };
  let connection: ConnectionState = opts.connection ?? {
    state: 'connected',
    origin: ORIGIN,
    expiresAt: '2027-03-01T00:00:00.000Z',
    reconnectSoon: false,
  };
  const deps: ShareServiceDeps = {
    toolbox: {
      state: () => connection,
      connectedOrigin: () => (connection.state === 'connected' ? ORIGIN : null),
      tokens,
      markLost: async (cause) => {
        lost.push(cause);
        connection = { state: 'lost', origin: ORIGIN, reason: 'revoked' };
      },
    },
    fetch: fetchFn,
    brain: {
      libraryFile: async (id) => {
        const it = items[id];
        return it ? ({ item: it, absPath: `/brain/${it.path}`, version: '1' } as LibraryFile) : null;
      },
      libraryScopes: async () => SCOPES,
      library: async (scope) =>
        scope === 'client:acme-heating'
          ? {
              scope,
              groups: ['Reports'],
              truncated: false,
              items: (opts.listed ?? [PATH]).map((p, i) =>
                item({ id: `client:acme-heating.${String(i).padStart(16, '0')}`, path: p }),
              ),
            }
          : null,
    },
    contacts: async (slug) =>
      slug === 'acme-heating' ? [{ name: 'Jo Bloggs', email: 'Jo@Acme.example.co.uk', main: true }] : [],
    read: async (_file, max) => {
      reads++;
      const data = opts.bytes ?? PDF;
      return { data: data.subarray(0, max), truncated: data.length > max };
    },
    newId: () => REQUEST_ID,
  };
  const service = createShareService(deps);
  return {
    service,
    seen,
    puts,
    lost,
    reads: () => reads,
    toolboxCalls: () => seen.map((s) => `${s.method} ${s.path}`),
    setConnection: (c: ConnectionState) => {
      connection = c;
    },
  };
}

async function refusal(p: Promise<unknown>): Promise<ShareServiceError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof ShareServiceError) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

const SEND = {
  item: ITEM_ID,
  requestId: REQUEST_ID,
  recipients: [{ email: 'jo@acme.example.co.uk', name: 'Jo' }],
  confirmedOffList: false,
  expiryDays: 90 as const,
  allowResponse: true,
};

describe('state (decision 40)', () => {
  it('no address, and not connected (never, or lost)', async () => {
    expect(await setup({ connection: { state: 'no-address' } }).service.state()).toEqual({
      state: 'no-address',
    });
    const s = setup({ connection: { state: 'not-connected', origin: ORIGIN, pending: false } });
    expect(await s.service.state()).toEqual({ state: 'not-connected' });
    const l = setup({ connection: { state: 'lost', origin: ORIGIN, reason: 'expired' } });
    expect(await l.service.state()).toEqual({ state: 'not-connected' });
    expect(l.seen).toEqual([]);
  });

  it('ready, with the Toolbox person, and cached for a few seconds', async () => {
    const t = setup();
    expect(await t.service.state()).toEqual({
      state: 'ready',
      person: { name: 'Sam Example', email: 'sam@tds.example' },
    });
    await t.service.state();
    expect(t.toolboxCalls()).toEqual(['GET /api/share/status']);
    expect(t.seen[0]?.auth).toBe(`Bearer ${TOKEN}`);
  });

  it.each([
    [404, { error: 'not_found', message: 'x' }, 'off'],
    [403, { error: 'scope_missing', message: 'x' }, 'reconnect'],
    [500, { error: 'server_error', message: 'x' }, 'unreachable'],
    [429, { error: 'rate_limited', message: 'x' }, 'unreachable'],
  ])('status %s reads as %s', async (status, json, want) => {
    const t = setup({ routes: { 'GET /api/share/status': () => ({ status, json }) } });
    expect((await t.service.state()).state).toBe(want);
  });

  it('401 marks the connection lost (same handling as My day)', async () => {
    const t = setup({
      routes: { 'GET /api/share/status': () => ({ status: 401, json: { error: 'unauthorised' } }) },
    });
    expect((await t.service.state()).state).toBe('not-connected');
    expect(t.lost).toEqual(['unauthorised']);
  });
});

describe('forFile (decisions 4, 18, 19, 42, 43)', () => {
  it('a hidden or restricted file is not found, and nothing is read', async () => {
    const t = setup({ items: {} });
    const err = await refusal(t.service.forFile(ITEM_ID));
    expect(err.code).toBe('not-found');
    expect(err.status).toBe(404);
    expect(t.reads()).toBe(0);
    expect(t.seen).toEqual([]);
  });

  it('a personal file, an image or a Word file is not shareable, and Toolbox is not asked about it', async () => {
    const personal = 'personal.0123456789abcdef';
    const word = 'client:acme-heating.1111111111111111';
    const t = setup({
      items: {
        [personal]: item({ id: personal, path: 'personal/x.pdf' }),
        [word]: item({ id: word, ext: 'docx', format: 'docx' as never, path: 'clients/acme-heating/x.docx' }),
      },
    });
    for (const id of [personal, word]) {
      const answer = await t.service.forFile(id);
      expect(answer.shareable).toBe(false);
      expect(answer.shares).toEqual([]);
    }
    expect(t.toolboxCalls().filter((c) => c !== 'GET /api/share/status')).toEqual([]);
  });

  it('too big for its kind: not shareable, with a reason', async () => {
    const big = item({ bytes: SHARE_LIMITS.pdfMaxBytes + 1 });
    const html = item({
      id: 'client:acme-heating.2222222222222222',
      ext: 'html',
      path: 'clients/acme-heating/a.html',
      bytes: SHARE_LIMITS.htmlMaxBytes + 1,
    });
    const t = setup({ items: { [ITEM_ID]: big, [html.id]: html } });
    const a = await t.service.forFile(ITEM_ID);
    expect(a.shareable).toBe(false);
    expect(a.reason).toMatch(/25 MB/);
    expect((await t.service.forFile(html.id)).reason).toMatch(/5 MB/);
  });

  it("a client's PDF: contacts, this person's shares of this path only, newest first", async () => {
    const mineOld = doc({
      id: 'old',
      createdAt: '2026-11-01T00:00:00Z',
      status: 'stopped',
      source: { path: PATH, sha256: SHA_A, bytes: 1 },
    });
    const mineNew = doc({
      id: 'new',
      createdAt: '2026-12-02T00:00:00Z',
      source: { path: PATH, sha256: PDF_SHA, bytes: PDF.length },
    });
    const theirs = doc({ id: 'theirs', mine: false, source: { path: PATH, sha256: PDF_SHA, bytes: 1 } });
    const other = doc({
      id: 'other',
      source: { path: 'clients/acme-heating/other.pdf', sha256: PDF_SHA, bytes: 1 },
    });
    const t = setup({
      routes: {
        'GET /api/share/documents': () => ({
          status: 200,
          json: { documents: [mineOld, theirs, other, mineNew] },
        }),
      },
    });
    const a = await t.service.forFile(ITEM_ID);
    expect(a.shareable).toBe(true);
    expect(a.toolbox).toBe('ready');
    expect(a.client).toEqual({ slug: 'acme-heating', name: 'Acme Heating' });
    expect(a.contacts).toEqual([{ name: 'Jo Bloggs', email: 'Jo@Acme.example.co.uk', main: true }]);
    expect(a.shares.map((d) => d.id)).toEqual(['new', 'old']);
    expect(a.changedSinceShared).toBe(false);
    const listCall = t.seen.find((s) => s.path === '/api/share/documents');
    expect(listCall).toBeDefined();
  });

  it('changedSinceShared compares the file now with the newest live share', async () => {
    const t = setup({
      routes: {
        'GET /api/share/documents': () => ({
          status: 200,
          json: { documents: [doc({ source: { path: PATH, sha256: SHA_A, bytes: 9 } })] },
        }),
      },
    });
    expect((await t.service.forFile(ITEM_ID)).changedSinceShared).toBe(true);
  });

  it('when Toolbox is off: what Cortex knows, and the state', async () => {
    const t = setup({ routes: { 'GET /api/share/status': () => ({ status: 404, json: {} }) } });
    const a = await t.service.forFile(ITEM_ID);
    expect(a).toMatchObject({ shareable: true, toolbox: 'off', shares: [], changedSinceShared: false });
  });
});

describe('forScope marks (decision 42, O10)', () => {
  const answered = (decision: 'approved' | 'changes', version: number, at = '2026-12-03T00:00:00Z') =>
    link({ response: { decision, name: 'Jo', comment: null, version, at } });

  it('approved or changes only on the current version; a stopped share, someone else’s or a hidden path gives none', async () => {
    const at = (n: string) => `clients/acme-heating/reports/${n}.pdf`;
    const docs: ShareDocumentWire[] = [
      doc({ id: 'a', source: { path: at('a'), sha256: SHA_A, bytes: 1 }, links: [answered('approved', 1)] }),
      doc({
        id: 'b',
        version: 2,
        source: { path: at('b'), sha256: SHA_A, bytes: 1 },
        links: [answered('approved', 1)],
      }),
      doc({
        id: 'c',
        source: { path: at('c'), sha256: SHA_A, bytes: 1 },
        links: [
          answered('approved', 1, '2026-12-01T00:00:00Z'),
          answered('changes', 1, '2026-12-04T00:00:00Z'),
        ],
      }),
      doc({ id: 'd', status: 'stopped', source: { path: at('d'), sha256: SHA_A, bytes: 1 } }),
      doc({ id: 'e', status: 'expired', source: { path: at('e'), sha256: SHA_A, bytes: 1 } }),
      doc({ id: 'f', mine: false, source: { path: at('f'), sha256: SHA_A, bytes: 1 } }),
      doc({ id: 'g', source: { path: at('hidden'), sha256: SHA_A, bytes: 1 } }),
      doc({ id: 'h', source: { path: at('h'), sha256: SHA_A, bytes: 1 } }),
    ];
    const t = setup({
      routes: { 'GET /api/share/documents': () => ({ status: 200, json: { documents: docs } }) },
      listed: ['a', 'b', 'c', 'd', 'e', 'f', 'h'].map(at),
    });
    const a = await t.service.forScope('client:acme-heating');
    expect(a.toolbox).toBe('ready');
    expect(a.marks).toEqual([
      { path: at('a'), mark: 'approved' },
      { path: at('b'), mark: 'shared' },
      { path: at('c'), mark: 'changes' },
      { path: at('h'), mark: 'shared' },
    ]);
  });

  it('an unlisted scope is not found; a personal scope has no marks and asks nothing', async () => {
    const t = setup();
    expect((await refusal(t.service.forScope('client:nobody'))).code).toBe('not-found');
    expect((await t.service.forScope('personal')).marks).toEqual([]);
    expect(t.toolboxCalls().filter((c) => c !== 'GET /api/share/status')).toEqual([]);
  });
});

describe('send (decisions 11, 18, 19, 48, 49, 61, O11)', () => {
  it("hashes and sizes the server's own read, uploads those same bytes, then sends", async () => {
    const t = setup({ items: { [ITEM_ID]: item({ bytes: 999_999 }) } });
    const a = await t.service.send(SEND);
    expect(t.reads()).toBe(1);
    const create = t.seen.find((s) => s.method === 'POST' && s.path === '/api/share/documents');
    expect(create?.body).toMatchObject({
      requestId: requestIdFor(REQUEST_ID, `${PDF_SHA}:October summary`),
      client: { slug: 'acme-heating', name: 'Acme Heating' },
      file: {
        name: '2026-10-summary.pdf',
        title: 'October summary',
        kind: 'pdf',
        bytes: PDF.length,
        sha256: PDF_SHA,
        path: PATH,
      },
      recipients: [{ email: 'jo@acme.example.co.uk', name: 'Jo' }],
      expiryDays: 90,
      allowResponse: true,
    });
    expect(t.puts).toHaveLength(1);
    expect(t.puts[0]?.equals(PDF)).toBe(true);
    expect(t.seen.find((s) => s.path === '/api/share/documents/doc-1/send')?.body).toEqual({ version: 1 });
    expect(a.shareable).toBe(true);
  });

  it('the checked read refuses a file the library did not hand out', async () => {
    const t = setup();
    const service = createShareService({
      ...({} as ShareServiceDeps),
      toolbox: {
        state: () => ({
          state: 'connected',
          origin: ORIGIN,
          expiresAt: '2027-01-01T00:00:00Z',
          reconnectSoon: false,
        }),
        connectedOrigin: () => ORIGIN,
        tokens: { read: async () => TOKEN, save: async () => {}, remove: async () => {} },
        markLost: async () => {},
      },
      fetch: (async () =>
        new Response(JSON.stringify({ apiVersion: 1, person: { name: 'a', email: 'b', admin: false } }), {
          status: 200,
        })) as typeof fetch,
      brain: {
        libraryFile: async () => ({ item: item(), absPath: '/nowhere', version: '1' }) as LibraryFile,
        libraryScopes: async () => SCOPES,
        library: async () => null,
      },
      contacts: async () => [{ name: null, email: 'jo@acme.example.co.uk', main: true }],
    });
    const err = await refusal(service.send(SEND));
    expect(err.code).toBe('not-found');
    expect(t.puts).toEqual([]);
  });

  it('refuses an address off the contact list unless ticked (decision 19)', async () => {
    const t = setup();
    const off = { ...SEND, recipients: [{ email: 'someone@other.example.com' }] };
    const err = await refusal(t.service.send(off));
    expect(err.code).toBe('share-off-list');
    expect(err.status).toBe(400);
    expect(t.toolboxCalls()).not.toContain('POST /api/share/documents');
    await t.service.send({ ...off, confirmedOffList: true });
    expect(t.toolboxCalls()).toContain('POST /api/share/documents');
  });

  it('refuses when sharing is not ready, before anything is read or sent', async () => {
    const t = setup({
      routes: { 'GET /api/share/status': () => ({ status: 403, json: { error: 'scope_missing' } }) },
    });
    const err = await refusal(t.service.send(SEND));
    expect(err.code).toBe('share-not-ready');
    expect(err.message).toMatch(/Connect/);
    expect(t.reads()).toBe(0);
  });

  it('refuses a file that is not shareable', async () => {
    const t = setup({ items: { [ITEM_ID]: item({ path: 'clients/acme-heating/a.docx', ext: 'docx' }) } });
    expect((await refusal(t.service.send(SEND))).code).toBe('share-not-shareable');
  });

  it('refuses a .pdf that is not a PDF', async () => {
    const t = setup({ bytes: Buffer.from('<html>not a pdf</html>') });
    expect((await refusal(t.service.send(SEND))).code).toBe('share-not-shareable');
    expect(t.toolboxCalls()).not.toContain('POST /api/share/documents');
  });

  it('never sends when the upload address is off the list', async () => {
    const t = setup({
      routes: {
        'POST /api/share/documents': () => ({
          status: 201,
          json: {
            documentId: 'doc-1',
            version: 1,
            upload: {
              url: 'https://vercel.com.evil.com/api/blob/?pathname=x',
              method: 'PUT',
              headers: {},
              expiresAt: '2026-12-07T10:10:00Z',
            },
          },
        }),
      },
    });
    const err = await refusal(t.service.send(SEND));
    expect(err.code).toBe('share-upload-failed');
    expect(t.puts).toEqual([]);
    expect(t.toolboxCalls()).not.toContain('POST /api/share/documents/doc-1/send');
  });

  it('goes on to send when the store says the file is already there (decision 49)', async () => {
    const t = setup({
      routes: { 'PUT /api/share/uploads/t1': () => ({ status: 409, json: { message: 'already exists' } }) },
    });
    await t.service.send(SEND);
    expect(t.toolboxCalls()).toContain('POST /api/share/documents/doc-1/send');
  });

  it('the title the sharer typed reaches create; without one the display name is used', async () => {
    const t = setup();
    await t.service.send({ ...SEND, title: '  Your October summary ' });
    const create = () =>
      t.seen
        .filter((s) => s.method === 'POST' && s.path === '/api/share/documents')
        .map((s) => s.body as { file: { title: string } });
    expect(create()[0]?.file.title).toBe('Your October summary');
    await t.service.send(SEND);
    expect(create()[1]?.file.title).toBe('October summary');
    await t.service.send({ ...SEND, title: 'x'.repeat(300) });
    expect(create()[2]?.file.title).toHaveLength(160);
  });

  it('the same press and bytes with a changed title is a different request; an unchanged title is the same', async () => {
    const t = setup({ routes: { 'PUT /api/share/uploads/t1': () => ({ status: 500 }) } });
    const ids = () =>
      t.seen
        .filter((s) => s.method === 'POST' && s.path === '/api/share/documents')
        .map((s) => (s.body as { requestId: string }).requestId);
    await refusal(t.service.send({ ...SEND, title: 'First' }));
    await refusal(t.service.send({ ...SEND, title: 'First' }));
    await refusal(t.service.send({ ...SEND, title: 'Second' }));
    expect(ids()[1]).toBe(ids()[0]);
    expect(ids()[2]).not.toBe(ids()[0]);
    expect(ids()[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('a retry of the same press on the same bytes reuses its request id; changed bytes get a new one', async () => {
    // Toolbox answers a repeated requestId with the first share, declared under the first hash. So a retry after
    // the file changed must not reuse it, or the old bytes could be the ones emailed (decision 61).
    const opts: Setup = { routes: { 'PUT /api/share/uploads/t1': () => ({ status: 500 }) } };
    const t = setup(opts);
    const ids = () =>
      t.seen
        .filter((s) => s.method === 'POST' && s.path === '/api/share/documents')
        .map((s) => (s.body as { requestId: string }).requestId);
    await refusal(t.service.send(SEND));
    await refusal(t.service.send(SEND));
    expect(ids()[1]).toBe(ids()[0]);
    opts.bytes = Buffer.from('%PDF-1.7 the same report with a typo fixed');
    await refusal(t.service.send(SEND));
    expect(ids()[2]).not.toBe(ids()[0]);
    // Still the lower-case UUID (version 4) shape Toolbox accepts.
    for (const id of ids())
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    // A different press (another id from the browser) on the same bytes is a different request too.
    await refusal(t.service.send({ ...SEND, requestId: '7c9e6679-7425-40de-944b-e07fc1f90ae7' }));
    expect(ids()[3]).not.toBe(ids()[2]);
  });

  it('a failed upload is share-upload-failed, and nothing is sent', async () => {
    const t = setup({ routes: { 'PUT /api/share/uploads/t1': () => ({ status: 500 }) } });
    expect((await refusal(t.service.send(SEND))).code).toBe('share-upload-failed');
    expect(t.toolboxCalls()).not.toContain('POST /api/share/documents/doc-1/send');
  });

  it('already shared (409 with documentId): adds the people to that share instead [O11]', async () => {
    const live = doc({ id: 'doc-7', source: { path: PATH, sha256: PDF_SHA, bytes: PDF.length } });
    const t = setup({
      routes: {
        'POST /api/share/documents': () => ({
          status: 409,
          json: { error: 'conflict', message: 'Already shared.', documentId: 'doc-7' },
        }),
        'GET /api/share/documents/doc-7': () => ({ status: 200, json: live }),
        'POST /api/share/documents/doc-7/recipients': () => ({
          status: 200,
          json: { document: live, sent: [] },
        }),
      },
    });
    await t.service.send({ ...SEND, message: 'Here it is' });
    const add = t.seen.find((s) => s.path === '/api/share/documents/doc-7/recipients');
    expect(add?.body).toEqual({
      requestId: requestIdFor(REQUEST_ID, PDF_SHA),
      recipients: SEND.recipients,
      message: 'Here it is',
    });
    expect(t.puts).toEqual([]);
  });

  it('already shared but the file has changed since: asks for Update shared copy first [O11]', async () => {
    const live = doc({ id: 'doc-7', source: { path: PATH, sha256: SHA_A, bytes: 1 } });
    const t = setup({
      routes: {
        'POST /api/share/documents': () => ({
          status: 409,
          json: { error: 'conflict', documentId: 'doc-7' },
        }),
        'GET /api/share/documents/doc-7': () => ({ status: 200, json: live }),
      },
    });
    const err = await refusal(t.service.send(SEND));
    expect(err.code).toBe('share-file-changed');
    expect(err.message).toMatch(/Update shared copy/);
    expect(t.toolboxCalls()).not.toContain('POST /api/share/documents/doc-7/recipients');
  });

  it("Toolbox's refusal is passed on; 429 is rate limited", async () => {
    const a = setup({
      routes: {
        'POST /api/share/documents': () => ({
          status: 422,
          json: { error: 'invalid_request', message: 'That address is not valid.' },
        }),
      },
    });
    const e1 = await refusal(a.service.send(SEND));
    expect(e1.code).toBe('share-refused');
    expect(e1.message).toBe('That address is not valid.');
    const b = setup({
      routes: {
        'POST /api/share/documents': () => ({
          status: 429,
          json: { error: 'rate_limited', message: 'Too many emails this hour.' },
        }),
      },
    });
    const e2 = await refusal(b.service.send(SEND));
    expect(e2.code).toBe('share-rate-limited');
    expect(e2.status).toBe(429);
  });
});

describe('update and the pass-through actions', () => {
  const live = doc({ id: 'doc-1', source: { path: PATH, sha256: SHA_A, bytes: 1 } });
  const routes: Record<string, Handler> = {
    'GET /api/share/documents/doc-1': () => ({ status: 200, json: live }),
    'GET /api/share/documents': () => ({ status: 200, json: { documents: [live] } }),
    'POST /api/share/documents/doc-1/versions': () => ({
      status: 201,
      json: {
        documentId: 'doc-1',
        version: 2,
        upload: {
          url: 'https://vercel.com/api/blob/?pathname=x',
          method: 'PUT',
          headers: { 'x-content-type': 'application/pdf' },
          expiresAt: '2026-12-07T10:10:00Z',
        },
      },
    }),
    'PUT /api/blob/': () => ({ status: 200 }),
    'POST /api/share/documents/doc-1/versions/2/ready': () => ({ status: 200, json: live }),
    'POST /api/share/documents/doc-1/stop': () => ({ status: 200, json: live }),
    'POST /api/share/links/link-1/off': () => ({ status: 200, json: live }),
    'POST /api/share/links/link-1/resend': () => ({ status: 200, json: { document: live, sent: [] } }),
    'POST /api/share/links/link-1/url': () => ({
      status: 200,
      json: { url: 'https://toolbox.example.test/d/abc' },
    }),
    'POST /api/share/documents/doc-1/recipients': () => ({ status: 200, json: { document: live, sent: [] } }),
  };

  it('update: a new version of the bytes read now, uploaded, then ready with notify', async () => {
    const t = setup({ routes });
    await t.service.update({ item: ITEM_ID, documentId: 'doc-1', notify: true });
    const asked = t.seen.find((s) => s.path === '/api/share/documents/doc-1/versions')?.body as {
      requestId: string;
    };
    expect(asked).toEqual({ requestId: asked.requestId, file: { bytes: PDF.length, sha256: PDF_SHA } });
    // Pressing Update again for the same bytes on the same shared version is the same request to Toolbox, so a
    // retry on a bad connection can't store a second copy; a random id each press would.
    await t.service.update({ item: ITEM_ID, documentId: 'doc-1', notify: true });
    const all = t.seen
      .filter((s) => s.path === '/api/share/documents/doc-1/versions')
      .map((s) => (s.body as { requestId: string }).requestId);
    expect(all).toHaveLength(2);
    expect(all[1]).toBe(all[0]);
    expect(all[0]).not.toBe(REQUEST_ID);
    expect(all[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(t.puts[0]?.equals(PDF)).toBe(true);
    expect(t.seen.find((s) => s.path === '/api/share/documents/doc-1/versions/2/ready')?.body).toEqual({
      notify: true,
    });
  });

  it("refuses a document that is not this file's", async () => {
    const t = setup({
      routes: {
        ...routes,
        'GET /api/share/documents/doc-1': () => ({
          status: 200,
          json: doc({ source: { path: 'clients/acme-heating/x.pdf', sha256: SHA_A, bytes: 1 } }),
        }),
      },
    });
    expect((await refusal(t.service.update({ item: ITEM_ID, documentId: 'doc-1', notify: true }))).code).toBe(
      'not-found',
    );
    expect((await refusal(t.service.stop({ item: ITEM_ID, documentId: 'doc-1' }))).code).toBe('not-found');
    expect(t.toolboxCalls()).not.toContain('POST /api/share/documents/doc-1/stop');
  });

  it('stop, switch off, send again and copy link reach Toolbox', async () => {
    const t = setup({ routes });
    await t.service.stop({ item: ITEM_ID, documentId: 'doc-1' });
    await t.service.linkOff({ item: ITEM_ID, linkId: 'link-1' });
    await t.service.resend({ item: ITEM_ID, linkId: 'link-1' });
    expect(await t.service.linkUrl({ linkId: 'link-1' })).toEqual({
      url: 'https://toolbox.example.test/d/abc',
    });
    expect(t.toolboxCalls()).toEqual(
      expect.arrayContaining([
        'POST /api/share/documents/doc-1/stop',
        'POST /api/share/links/link-1/off',
        'POST /api/share/links/link-1/resend',
        'POST /api/share/links/link-1/url',
      ]),
    );
  });

  it("refuses a link that is not on this file's share", async () => {
    const t = setup({ routes });
    expect((await refusal(t.service.linkOff({ item: ITEM_ID, linkId: 'link-9' }))).code).toBe('not-found');
    expect(t.toolboxCalls()).not.toContain('POST /api/share/links/link-9/off');
  });

  it('add people: the off-list tick is enforced here too', async () => {
    const t = setup({ routes });
    const req = {
      item: ITEM_ID,
      documentId: 'doc-1',
      recipients: [{ email: 'x@other.example.com' }],
      confirmedOffList: false,
    };
    expect((await refusal(t.service.addRecipients(req))).code).toBe('share-off-list');
    await t.service.addRecipients({ ...req, confirmedOffList: true });
    expect(t.toolboxCalls()).toContain('POST /api/share/documents/doc-1/recipients');
  });
});
