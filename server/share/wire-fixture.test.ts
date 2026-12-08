// Share with client: the wire fixtures (plan 2026-12-07-share-with-clients, decisions 5 and 48).
// `testdata/share-wire-document.json` is one document answer exactly as TDS Toolbox sends it; Toolbox keeps a
// byte-identical copy (apps/portal/__tests__/fixtures/share-wire-document.json) and pins that its code produces it.
// `testdata/share-presigned-put.txt` is an upload address made by Toolbox's real storage library (signature
// made up). These tests pin the reading side: Cortex accepts both. Change a shape and one side fails first; then
// change both copies and both sides together.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ShareDocumentWire } from '../../shared/share-contract.ts';
import type { TokenStore } from '../../shared/time-contract.ts';
import { createShareClient } from './toolbox-share-client.ts';
import { uploadPlace } from './upload.ts';

const ORIGIN = 'https://toolbox.example.test';
/** sha256 of share-wire-document.json: the same value is pinned in Toolbox's share-wire-fixture.test.ts. */
const FIXTURE_SHA256 = '8e1418982ed0e77b1c31af7c90e2ae785826f497d364061eb6818c51d43be347';
const read = (name: string) => readFileSync(new URL(`./testdata/${name}`, import.meta.url), 'utf8');
const tokens: TokenStore = {
  read: async () => `tds_time_${'e'.repeat(64)}`,
  save: async () => {},
  remove: async () => {},
};

function clientAnswering(body: string) {
  return createShareClient({
    fetch: (async () =>
      new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch,
    tokens,
    origin: () => ORIGIN,
  });
}

describe('share wire fixtures', () => {
  it("reads Toolbox's document answer whole", async () => {
    const text = read('share-wire-document.json');
    const fixture = JSON.parse(text) as ShareDocumentWire;
    const got = await clientAnswering(text).document(fixture.id);
    expect(got).toEqual({ ok: true, value: fixture });
    const listed = await clientAnswering(JSON.stringify({ documents: [fixture] })).list('acme-heating');
    expect(listed).toEqual({ ok: true, value: { documents: [fixture] } });
  });

  it('refuses the same answer with a field of the wrong kind', async () => {
    const fixture = JSON.parse(read('share-wire-document.json')) as Record<string, unknown>;
    const got = await clientAnswering(JSON.stringify({ ...fixture, links: 'none' })).document(
      String(fixture.id),
    );
    expect(got.ok).toBe(false);
  });

  it('is the same file Toolbox pins, so one copy is never edited alone', () => {
    expect(createHash('sha256').update(read('share-wire-document.json')).digest('hex')).toBe(FIXTURE_SHA256);
  });

  it("sends a file to the address Toolbox's storage library really makes, and nowhere near it", () => {
    const url = read('share-presigned-put.txt').trim();
    expect(uploadPlace(url, ORIGIN)?.place).toBe('blob');
    expect(
      uploadPlace(url.replace('https://vercel.com/', 'https://vercel.com.evil.test/'), ORIGIN),
    ).toBeNull();
    expect(uploadPlace(url.replace('/api/blob/', '/api/other/'), ORIGIN)).toBeNull();
  });
});
