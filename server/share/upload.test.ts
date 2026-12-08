// Cortex's upload of a shared file (plan 2026-12-07-share-with-clients, decisions 48, 49 and 61): only two places
// are ever allowed, redirects are refused, and the bearer token never goes to vercel.com.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ShareUploadTarget } from '../../shared/share-contract.ts';
import { putFile, UPLOAD_TIMEOUT_MS, uploadPlace } from './upload.ts';

const TB = 'https://toolbox.example.test';
const TOKEN = `tds_time_${'d'.repeat(64)}`;
const BYTES = Buffer.from('%PDF-1.7 test');

const target = (url: string, headers: Record<string, string> = {}): ShareUploadTarget => ({
  url,
  method: 'PUT',
  headers,
  expiresAt: '2026-12-07T10:10:00.000Z',
});

describe('the allow-list (decision 48)', () => {
  it.each([
    ['https://vercel.com/api/blob/?pathname=share%2Fdoc-1%2Fv1.pdf', 'blob'],
    ['https://vercel.com:443/api/blob/?pathname=x', 'blob'],
    [`${TB}/api/share/uploads/ticket-1`, 'toolbox'],
  ])('allows %s', (url, place) => {
    expect(uploadPlace(url, TB)?.place).toBe(place);
  });

  it.each([
    'https://vercel.com.evil.com/api/blob/?pathname=x',
    'https://evil.vercel.com/api/blob/',
    'https://evilvercel.com/api/blob/',
    'http://vercel.com/api/blob/?pathname=x',
    'https://vercel.com/api/blobs/',
    'https://vercel.com/api/blob',
    'https://vercel.com/other/api/blob/',
    'https://vercel.com/api/blob/../../steal',
    'https://vercel.com:8443/api/blob/',
    'https://user:pw@vercel.com/api/blob/',
    'https://store.public.blob.vercel-storage.com/x',
    `${TB}/api/share/other`,
    `${TB}/api/share/uploads`,
    `${TB}.evil.com/api/share/uploads/x`,
    'https://toolbox.example.test:444/api/share/uploads/x',
    'http://toolbox.example.test/api/share/uploads/x',
    'javascript:alert(1)',
    'not a url',
    '',
  ])('refuses %s', (url) => {
    expect(uploadPlace(url, TB)).toBeNull();
  });

  it('refuses the Toolbox path when nothing is connected', () => {
    expect(uploadPlace(`${TB}/api/share/uploads/x`, null)).toBeNull();
  });
});

function fakeFetch(answer: () => Response | Promise<Response>) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(input), init: init ?? {} });
    return answer();
  }) as typeof fetch;
  return { fn, seen };
}

describe('putFile', () => {
  it('sends the bytes to vercel.com with the target headers only, never the bearer token', async () => {
    const f = fakeFetch(() => new Response('{}', { status: 200 }));
    let asked = 0;
    const r = await putFile({
      target: target('https://vercel.com/api/blob/?pathname=x', {
        'x-content-type': 'application/pdf',
        Authorization: 'Bearer planted',
        cookie: 'a=b',
      }),
      data: BYTES,
      toolboxOrigin: TB,
      token: async () => {
        asked++;
        return TOKEN;
      },
      fetch: f.fn,
    });
    expect(r).toEqual({ ok: true, maybeThere: false });
    expect(asked).toBe(0);
    const { init } = f.seen[0] as { init: RequestInit };
    const headers = init.headers as Record<string, string>;
    expect(init.method).toBe('PUT');
    expect(init.redirect).toBe('error');
    expect(init.credentials).toBe('omit');
    expect(headers['x-content-type']).toBe('application/pdf');
    expect(Object.keys(headers).map((h) => h.toLowerCase())).not.toContain('authorization');
    expect(Object.keys(headers).map((h) => h.toLowerCase())).not.toContain('cookie');
    expect(JSON.stringify(init)).not.toContain(TOKEN);
    expect(Buffer.from(init.body as Uint8Array).equals(BYTES)).toBe(true);
  });

  it('sends the bearer to the Toolbox upload route', async () => {
    const f = fakeFetch(() => new Response(null, { status: 204 }));
    const r = await putFile({
      target: target(`${TB}/api/share/uploads/t1`),
      data: BYTES,
      toolboxOrigin: TB,
      token: async () => TOKEN,
      fetch: f.fn,
    });
    expect(r.ok).toBe(true);
    expect((f.seen[0]?.init.headers as Record<string, string> | undefined)?.Authorization).toBe(
      `Bearer ${TOKEN}`,
    );
  });

  it('refuses an address off the list before any request', async () => {
    const f = fakeFetch(() => new Response('{}', { status: 200 }));
    const r = await putFile({
      target: target('https://vercel.com.evil.com/api/blob/?pathname=x'),
      data: BYTES,
      toolboxOrigin: TB,
      token: async () => TOKEN,
      fetch: f.fn,
    });
    expect(r).toEqual({ ok: false, reason: 'refused-address' });
    expect(f.seen).toEqual([]);
  });

  it('has its own five-minute timeout', () => {
    expect(UPLOAD_TIMEOUT_MS).toBe(5 * 60_000);
  });

  it('reads a refused PUT that says it already exists as maybe-there [49]', async () => {
    const f = fakeFetch(
      () =>
        new Response(
          JSON.stringify({
            error: { code: 'bad_request', message: 'This blob already exists, use allowOverwrite' },
          }),
          {
            status: 400,
          },
        ),
    );
    const r = await putFile({
      target: target('https://vercel.com/api/blob/?pathname=x'),
      data: BYTES,
      toolboxOrigin: TB,
      token: async () => TOKEN,
      fetch: f.fn,
    });
    expect(r).toEqual({ ok: true, maybeThere: true });
  });

  it.each([400, 403, 500])('fails on any other %s', async (status) => {
    const f = fakeFetch(() => new Response('{"error":{"code":"forbidden"}}', { status }));
    const r = await putFile({
      target: target('https://vercel.com/api/blob/?pathname=x'),
      data: BYTES,
      toolboxOrigin: TB,
      token: async () => TOKEN,
      fetch: f.fn,
    });
    expect(r).toEqual({ ok: false, reason: 'failed' });
  });
});

describe('a real redirect is refused (decision 48)', () => {
  let server: Server;
  let origin: string;
  const hits: string[] = [];
  beforeAll(async () => {
    server = createServer((req, res) => {
      hits.push(req.url ?? '');
      if (req.url?.startsWith('/api/share/uploads/')) {
        res.writeHead(307, { Location: '/elsewhere' });
        res.end();
        return;
      }
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((done) => server.close(done));
  });

  it('never follows it', async () => {
    const r = await putFile({
      target: target(`${origin}/api/share/uploads/t1`),
      data: BYTES,
      toolboxOrigin: origin,
      token: async () => TOKEN,
    });
    expect(r).toEqual({ ok: false, reason: 'failed' });
    expect(hits).toEqual(['/api/share/uploads/t1']);
  });
});
