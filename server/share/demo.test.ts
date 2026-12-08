// Demo mode's made-up Share with client (decision 45): ready, two files already shared, every action changes
// memory only. No fetch exists in this test: a network call would throw.
import { describe, expect, it } from 'vitest';
import type { LibraryFile, LibraryItem, LibraryScope } from '../../shared/contract.ts';
import { createDemoShare, DEMO_SHARED } from './demo.ts';
import { ShareServiceError } from './service.ts';

const APPROVED = 'client:acme-heating.aaaaaaaaaaaaaaaa';
const WAITING = 'client:northwind.bbbbbbbbbbbbbbbb';
const FRESH = 'client:acme-heating.cccccccccccccccc';

const item = (id: string, path: string, ext: string): LibraryItem =>
  ({
    id,
    kind: 'document',
    format: ext,
    ext,
    group: 'Reports',
    name: path.split('/').pop(),
    title: 'A file',
    path,
    bytes: 100,
    modified: '2026-11-01T00:00:00Z',
    width: null,
    height: null,
    thumb: false,
    view: 'pdf',
  }) as LibraryItem;

const ITEMS: Record<string, LibraryItem> = {
  [APPROVED]: item(APPROVED, DEMO_SHARED.approved, 'pdf'),
  [WAITING]: item(WAITING, DEMO_SHARED.waiting, 'html'),
  [FRESH]: item(FRESH, 'clients/acme-heating/reports/new.html', 'html'),
};
const SCOPES: LibraryScope[] = [
  { id: 'personal', name: 'My personal files', kind: 'personal' },
  { id: 'client:acme-heating', name: 'Acme Heating', kind: 'client' },
  { id: 'client:northwind', name: 'Northwind', kind: 'client' },
];

function demo() {
  return createDemoShare({
    brain: {
      libraryFile: async (id) =>
        ITEMS[id] ? ({ item: ITEMS[id], absPath: '/x', version: '1' } as LibraryFile) : null,
      libraryScopes: async () => SCOPES,
      library: async (scope) => ({
        scope,
        groups: [],
        truncated: false,
        items: Object.values(ITEMS).filter((i) => i.id.startsWith(`${scope}.`)),
      }),
    },
    now: () => new Date('2026-12-07T10:00:00Z'),
  });
}

describe('demo share service', () => {
  it('is ready, with two files already shared: one approved, one not opened', async () => {
    const s = demo();
    expect((await s.state()).state).toBe('ready');
    const approved = await s.forFile(APPROVED);
    expect(approved.shares[0]?.links[0]?.response?.decision).toBe('approved');
    expect(approved.contacts.length).toBeGreaterThan(0);
    const waiting = await s.forFile(WAITING);
    expect(waiting.shares[0]?.links[0]?.openCount).toBe(0);
    expect((await s.forScope('client:acme-heating')).marks).toEqual([
      { path: DEMO_SHARED.approved, mark: 'approved' },
    ]);
    expect((await s.forScope('client:northwind')).marks).toEqual([
      { path: DEMO_SHARED.waiting, mark: 'shared' },
    ]);
  });

  it('send, update, add people, send again, switch off, copy link and stop all change its memory', async () => {
    const s = demo();
    const jo = { email: 'jo.bloggs@acme-heating.test', name: 'Jo Bloggs' };
    const sent = await s.send({
      item: FRESH,
      requestId: 'r',
      recipients: [jo],
      confirmedOffList: false,
      expiryDays: 90,
      allowResponse: true,
    });
    const doc = sent.shares[0];
    expect(doc?.links).toHaveLength(1);
    const id = doc?.id ?? '';
    const linkId = doc?.links[0]?.id ?? '';
    expect((await s.update({ item: FRESH, documentId: id, notify: true })).shares[0]?.version).toBe(2);
    const more = await s.addRecipients({
      item: FRESH,
      documentId: id,
      recipients: [{ email: 'someone@else.test' }],
      confirmedOffList: true,
    });
    expect(more.shares[0]?.links).toHaveLength(2);
    expect((await s.resend({ item: FRESH, linkId })).shares[0]?.links[0]?.emailState).toBe('sent');
    expect((await s.linkOff({ item: FRESH, linkId })).shares[0]?.links[0]?.status).toBe('off');
    expect((await s.linkUrl({ linkId })).url).toMatch(/^https:\/\//);
    expect((await s.stop({ item: FRESH, documentId: id })).shares[0]?.status).toBe('stopped');
    // An approval on an older copy shows as Shared [O10].
    const approved = await s.forFile(APPROVED);
    await s.update({ item: APPROVED, documentId: approved.shares[0]?.id ?? '', notify: true });
    expect((await s.forScope('client:acme-heating')).marks).toEqual([
      { path: DEMO_SHARED.approved, mark: 'shared' },
    ]);
  });

  it('keeps the same rules: off-list tick, unknown file, unknown link', async () => {
    const s = demo();
    const off = s.send({
      item: FRESH,
      requestId: 'r',
      recipients: [{ email: 'x@other.test' }],
      confirmedOffList: false,
      expiryDays: 30,
      allowResponse: false,
    });
    await expect(off).rejects.toMatchObject({ code: 'share-off-list' });
    await expect(s.forFile('client:acme-heating.ffffffffffffffff')).rejects.toBeInstanceOf(ShareServiceError);
    await expect(s.linkOff({ item: FRESH, linkId: 'demo-link-1' })).rejects.toMatchObject({
      code: 'not-found',
    });
  });
});
