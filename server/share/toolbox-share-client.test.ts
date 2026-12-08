// The Toolbox share client (plan 2026-12-07-share-with-clients, decisions 6, 11, 47, O11): transport rules,
// failure mapping (401 lost, 403 scope_missing reconnect, 404 off, 429/5xx/network unreachable, 409 conflict) and
// shape checks, against a pretend Toolbox.
import { describe, expect, it, vi } from 'vitest';
import { SHARE_LIMITS, SHARE_PATHS } from '../../shared/share-contract.ts';
import type { TokenStore } from '../../shared/time-contract.ts';
import { doc, link } from './fixtures.ts';
import {
  createShareClient,
  MAX_LINKS,
  SHARE_SLOW_TIMEOUT_MS,
  SHARE_TIMEOUT_MS,
} from './toolbox-share-client.ts';

const ORIGIN = 'https://toolbox.example.test';
const TOKEN = `tds_time_${'c'.repeat(64)}`;

interface Seen {
  url: string;
  init: RequestInit;
}

function setup(answer: (url: URL) => Response | Promise<Response>, opts: { token?: string | null } = {}) {
  const seen: Seen[] = [];
  const lost: string[] = [];
  const logs: string[] = [];
  const tokens: TokenStore = {
    read: async () => (opts.token === undefined ? TOKEN : opts.token),
    save: async () => {},
    remove: async () => {},
  };
  const client = createShareClient({
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(input), init: init ?? {} });
      return answer(new URL(String(input)));
    }) as typeof fetch,
    tokens,
    origin: () => ORIGIN,
    onUnauthorised: (cause) => {
      lost.push(cause);
    },
    log: (l) => logs.push(l),
  });
  return { client, seen, lost, logs };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const STATUS_OK = {
  apiVersion: 1,
  person: { name: 'Sam Example', email: 'sam@tds.example', admin: false },
  limits: { ...SHARE_LIMITS, recipientsPerSend: 500 },
};

describe('transport', () => {
  it('sends the bearer, JSON accept, no redirects, no cookies, and a timeout', async () => {
    const t = setup(() => json(200, STATUS_OK));
    const r = await t.client.status();
    expect(r.ok).toBe(true);
    const { url, init } = t.seen[0] as Seen;
    expect(url).toBe(`${ORIGIN}${SHARE_PATHS.status}`);
    expect(init.redirect).toBe('error');
    expect(init.credentials).toBe('omit');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    expect((init.headers as Record<string, string>).Accept).toBe('application/json');
  });

  it('waits 30 s for ordinary calls and 65 s where Toolbox checks a file or sends email before answering', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    try {
      const t = setup(() => json(200, {}));
      const ID = '64b7f0c2a1b2c3d4e5f60718';
      await t.client.status();
      await t.client.list('acme');
      await t.client.create({} as never);
      await t.client.stop(ID);
      await t.client.linkUrl(ID);
      expect(spy.mock.calls.map((c) => c[0])).toEqual([30_000, 30_000, 30_000, 30_000, 30_000]);
      spy.mockClear();
      await t.client.send(ID, { version: 1 });
      await t.client.versionReady(ID, 2, {} as never);
      await t.client.addRecipients(ID, {} as never);
      await t.client.linkResend(ID);
      expect(spy.mock.calls.map((c) => c[0])).toEqual([65_000, 65_000, 65_000, 65_000]);
      expect(SHARE_TIMEOUT_MS).toBe(30_000);
      expect(SHARE_SLOW_TIMEOUT_MS).toBe(65_000);
    } finally {
      spy.mockRestore();
    }
  });

  it("never trusts Toolbox's limits", async () => {
    const t = setup(() => json(200, STATUS_OK));
    const r = await t.client.status();
    expect(r.ok && r.value.limits.recipientsPerSend).toBe(SHARE_LIMITS.recipientsPerSend);
  });

  it('lists by client slug, escaped', async () => {
    const t = setup(() => json(200, { documents: [doc()] }));
    await t.client.list('acme heating&x=1');
    expect(t.seen[0]?.url).toBe(`${ORIGIN}/api/share/documents?client=acme%20heating%26x%3D1`);
  });

  it('never logs the token or a body', async () => {
    const t = setup(() => json(500, { message: 'secret body text' }));
    await t.client.status();
    expect(t.logs.join(' ')).not.toContain(TOKEN);
    expect(t.logs.join(' ')).not.toContain('secret');
  });

  it('caps the answer at 2 MB, read from the stream', async () => {
    const big = 'x'.repeat(2 * 1024 * 1024 + 10);
    const t = setup(() => new Response(big, { status: 200 }));
    expect(await t.client.status()).toMatchObject({ ok: false, kind: 'unreachable' });
  });
});

describe('failure mapping', () => {
  it('401 marks the connection lost', async () => {
    const t = setup(() => json(401, { error: 'unauthorised', message: 'no' }));
    expect(await t.client.status()).toEqual({ ok: false, kind: 'lost' });
    expect(t.lost).toEqual(['unauthorised']);
  });

  it('no token in the Keychain marks it lost without a call', async () => {
    const t = setup(() => json(200, STATUS_OK), { token: null });
    expect(await t.client.status()).toEqual({ ok: false, kind: 'lost' });
    expect(t.lost).toEqual(['missing-token']);
    expect(t.seen).toEqual([]);
  });

  it('403 scope_missing asks to reconnect; another 403 is passed on', async () => {
    let body: unknown = { error: 'scope_missing', message: 'Connect again.' };
    const t = setup(() => json(403, body));
    expect(await t.client.status()).toEqual({ ok: false, kind: 'reconnect' });
    body = { error: 'forbidden', message: 'Not your share.' };
    expect(await t.client.stop('doc-1')).toEqual({
      ok: false,
      kind: 'refused',
      code: 'forbidden',
      status: 403,
      message: 'Not your share.',
    });
    expect(t.lost).toEqual([]);
  });

  it('404 is off', async () => {
    const t = setup(() => json(404, { error: 'not_found', message: 'x' }));
    expect(await t.client.status()).toEqual({ ok: false, kind: 'off' });
  });

  it.each([429, 500, 502, 503])('%s is unreachable', async (status) => {
    const t = setup(() => json(status, { error: 'rate_limited', message: 'Slow down.' }));
    const r = await t.client.status();
    expect(r).toMatchObject({ ok: false, kind: 'unreachable', rateLimited: status === 429 });
  });

  it('a network failure (or a refused redirect) is unreachable', async () => {
    const t = setup(() => {
      throw new TypeError('fetch failed');
    });
    expect(await t.client.status()).toMatchObject({ ok: false, kind: 'unreachable', rateLimited: false });
  });

  it('409 passes on the documentId of the live share [O11]', async () => {
    const t = setup(() => json(409, { error: 'conflict', message: 'Already shared.', documentId: 'doc-9' }));
    const r = await t.client.create({} as never);
    expect(r).toEqual({ ok: false, kind: 'conflict', documentId: 'doc-9', message: 'Already shared.' });
  });

  it("other refusals pass Toolbox's message on, cleaned and capped", async () => {
    const t = setup(() => json(422, { error: 'file_rejected', message: `Bad\nfile ${'y'.repeat(400)}` }));
    const r = await t.client.send('doc-1', { version: 1 });
    expect(r).toMatchObject({ ok: false, kind: 'refused', code: 'file_rejected', status: 422 });
    const message = r.ok ? '' : 'message' in r ? (r.message ?? '') : '';
    expect(message.startsWith('Bad file')).toBe(true);
    expect(message.length).toBeLessThanOrEqual(300);
  });

  it('an unknown error code reads as invalid_request', async () => {
    const t = setup(() => json(400, { error: '$where', message: 'no' }));
    expect(await t.client.stop('d')).toMatchObject({ kind: 'refused', code: 'invalid_request' });
  });
});

describe('shape checks', () => {
  it('reads a good document and refuses a bad one', async () => {
    let body: unknown = doc();
    const t = setup(() => json(200, body));
    expect(await t.client.document('doc-1')).toEqual({ ok: true, value: doc() });
    for (const bad of [
      doc({ title: 'x'.repeat(SHARE_LIMITS.titleMax + 1) }),
      { ...doc(), source: { path: 'a', sha256: 'nothex', bytes: 1 } },
      { ...doc(), kind: 'docx' },
      { ...doc(), links: Array.from({ length: MAX_LINKS + 1 }, (_, i) => link({ id: `l${i}` })) },
      {
        ...doc(),
        links: [
          {
            ...link(),
            response: { decision: 'maybe', name: 'x', comment: null, version: 1, at: '2026-12-01T00:00:00Z' },
          },
        ],
      },
      { ...doc(), links: [{ ...link(), openCount: -1 }] },
      'not an object',
    ]) {
      body = bad;
      expect(await t.client.document('doc-1')).toMatchObject({ ok: false, kind: 'unreachable' });
    }
  });

  it('leaves a malformed document out of a list, keeping the good ones', async () => {
    const t = setup(() => json(200, { documents: [doc(), { id: 5 }, doc({ id: 'doc-2' })] }));
    const r = await t.client.list('acme-heating');
    expect(r.ok && r.value.documents.map((d) => d.id)).toEqual(['doc-1', 'doc-2']);
  });

  it('checks the upload target: PUT only, headers plain', async () => {
    const upload = {
      url: 'https://vercel.com/api/blob/?pathname=x',
      method: 'PUT',
      headers: { 'x-content-type': 'application/pdf' },
      expiresAt: '2026-12-07T10:10:00Z',
    };
    let body: unknown = { documentId: 'doc-1', version: 1, upload };
    const t = setup(() => json(201, body));
    expect(await t.client.create({} as never)).toMatchObject({ ok: true, value: { documentId: 'doc-1' } });
    body = { documentId: 'doc-1', version: 1, upload: { ...upload, method: 'POST' } };
    expect(await t.client.create({} as never)).toMatchObject({ ok: false, kind: 'unreachable' });
    body = {
      documentId: 'doc-1',
      version: 1,
      upload: { ...upload, headers: { 'x-a': 'one\r\nInjected: yes' } },
    };
    expect(await t.client.create({} as never)).toMatchObject({ ok: false, kind: 'unreachable' });
  });

  it('accepts only an https (or local http) secret link', async () => {
    let body: unknown = { url: 'https://toolbox.example.test/d/abc' };
    const t = setup(() => json(200, body));
    expect(await t.client.linkUrl('l1')).toEqual({
      ok: true,
      value: { url: 'https://toolbox.example.test/d/abc' },
    });
    body = { url: 'http://localhost:3000/d/abc' };
    expect((await t.client.linkUrl('l1')).ok).toBe(true);
    for (const url of ['javascript:alert(1)', 'http://evil.example/d/x', 'https://u:p@x.example/d']) {
      body = { url };
      expect((await t.client.linkUrl('l1')).ok).toBe(false);
    }
  });
});
