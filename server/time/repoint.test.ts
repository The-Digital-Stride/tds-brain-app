import { describe, expect, it } from 'vitest';
import type {
  DayDraft,
  DaySubmission,
  DraftEntry,
  EntryValues,
  StoredDay,
  TimeLinksFile,
} from '../../shared/time-contract.ts';
import { emptyDraft } from './day-store.ts';
import {
  buildMergeMap,
  NO_MERGES,
  repointDraft,
  repointId,
  repointLinks,
  repointStored,
  repointValues,
} from './repoint.ts';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const C = 'cccccccccccccccccccccccc';
const D = 'dddddddddddddddddddddddd';
const E = 'eeeeeeeeeeeeeeeeeeeeeeee';
const DATE = '2026-11-27';
const NOW = new Date('2026-11-27T18:00:00.000Z');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const values = (over: Partial<EntryValues> = {}): EntryValues => ({
  startAt: '2026-11-27T09:00:00.000Z',
  minutes: 12,
  workItemId: A,
  description: 'Social posts',
  billable: true,
  ...over,
});

function entry(n: number, over: Partial<DraftEntry> = {}): DraftEntry {
  return {
    id: id(n),
    source: 'cortex-chat',
    certainty: 'certain',
    values: values(),
    captured: {
      ...values(),
      chatId: 'chat-a',
      captureKey: 'k',
      endAt: '2026-11-27T09:12:00.000Z',
      claudeMinutes: 3,
      prompts: 2,
    },
    edited: [],
    place: { client: 'hvac', project: null },
    missing: false,
    fromToolbox: false,
    confirmed: values(),
    deleted: false,
    ...over,
  };
}

const body = (workItemId: string): DaySubmission => ({
  version: 1,
  submissionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  workDate: DATE,
  baseRevision: 2,
  entries: [
    {
      id: id(1),
      ...values({ workItemId }),
      source: 'cortex-chat',
      certainty: 'certain',
    },
  ],
  changes: [],
});

const draft = (entries: DraftEntry[], over: Partial<DayDraft> = {}): DayDraft => ({
  ...emptyDraft(DATE, NOW),
  entries,
  revision: 2,
  status: 'confirmed',
  ...over,
});

describe('buildMergeMap', () => {
  it('maps each closed item to the one it went into', () => {
    const map = buildMergeMap([{ from: A, into: B }]);
    expect(map.get(A)).toBe(B);
    expect(map.size).toBe(1);
  });

  it('follows a chain to its end, whatever order the rows come in', () => {
    const map = buildMergeMap([
      { from: B, into: C },
      { from: A, into: B },
      { from: C, into: D },
    ]);
    expect(map.get(A)).toBe(D);
    expect(map.get(B)).toBe(D);
    expect(map.get(C)).toBe(D);
  });

  it('ignores a self-map and every item on a cycle, keeping the rest', () => {
    const map = buildMergeMap([
      { from: A, into: A },
      { from: B, into: C },
      { from: C, into: B },
      { from: E, into: B },
      { from: D, into: E },
    ]);
    expect(map.has(A)).toBe(false);
    expect(map.has(B)).toBe(false);
    expect(map.has(C)).toBe(false);
    // E leads into the cycle, so where it ends can't be told either.
    expect(map.has(E)).toBe(false);
    expect(map.has(D)).toBe(false);
    expect(
      buildMergeMap([
        { from: A, into: B },
        { from: B, into: A },
        { from: C, into: D },
      ]),
    ).toEqual(new Map([[C, D]]));
  });

  it('ignores an item said to go into two different places', () => {
    const map = buildMergeMap([
      { from: A, into: B },
      { from: A, into: C },
      { from: D, into: E },
      { from: D, into: E },
    ]);
    expect(map.has(A)).toBe(false);
    expect(map.get(D)).toBe(E);
  });
});

describe('repointId and repointValues', () => {
  const map = buildMergeMap([{ from: A, into: B }]);
  it('swaps a merged id and leaves the rest', () => {
    expect(repointId(A, map)).toBe(B);
    expect(repointId(C, map)).toBe(C);
    expect(repointId(null, map)).toBeNull();
  });
  it('returns the same object when nothing changes', () => {
    const v = values({ workItemId: C });
    expect(repointValues(v, map)).toBe(v);
    expect(repointValues(values(), map)).toEqual(values({ workItemId: B }));
  });
});

describe('repointDraft', () => {
  const map = buildMergeMap([{ from: A, into: B }]);

  it("re-points each entry's values, confirmed copy and captured values", () => {
    const { draft: next, changed } = repointDraft(draft([entry(1)]), map);
    expect(changed).toBe(true);
    const [e] = next.entries;
    expect(e?.values.workItemId).toBe(B);
    expect(e?.confirmed?.workItemId).toBe(B);
    expect(e?.captured?.workItemId).toBe(B);
    // Everything else on the entry is as it was.
    expect({ ...e, values: values(), confirmed: values(), captured: entry(1).captured }).toEqual(entry(1));
  });

  it('never touches the pending body', () => {
    const pending = { submissionId: body(A).submissionId, body: body(A) };
    const before = draft([entry(1)], { pending, status: 'not-sent' });
    const { draft: next } = repointDraft(before, map);
    expect(next.pending).toEqual({ submissionId: body(A).submissionId, body: body(A) });
    expect(next.pending?.body.entries[0]?.workItemId).toBe(A);
  });

  it('is not the person’s edit: status, Edited marks, changes and updatedAt stay', () => {
    const change = {
      entryId: id(1),
      at: '2026-11-27T10:00:00.000Z',
      action: 'update' as const,
      field: 'description' as const,
      oldValue: 'a',
      newValue: 'b',
      redacted: false,
    };
    // values on the closed item, confirmed already on the keeper: after the swap they match, yet the
    // day's status is left exactly as it was.
    const before = draft([entry(1, { confirmed: values({ workItemId: B }), edited: ['description'] })], {
      status: 'changed',
      changes: [change],
      revision: 0,
    });
    const { draft: next, changed } = repointDraft(before, map);
    expect(changed).toBe(true);
    expect(next.status).toBe('changed');
    expect(next.changes).toEqual([change]);
    expect(next.entries[0]?.edited).toEqual(['description']);
    expect(next.updatedAt).toBe(before.updatedAt);
    expect(next.revision).toBe(0);
  });

  it('answers the same draft, unchanged, when nothing names a merged item', () => {
    const before = draft([entry(1, { values: values({ workItemId: C }), confirmed: null, captured: null })]);
    const result = repointDraft(before, map);
    expect(result.changed).toBe(false);
    expect(result.draft).toBe(before);
    expect(repointDraft(draft([entry(1)]), NO_MERGES).changed).toBe(false);
  });

  it('re-points deleted entries too, so their confirmed copy stays right', () => {
    const { draft: next } = repointDraft(draft([entry(1, { deleted: true })]), map);
    expect(next.entries[0]?.confirmed?.workItemId).toBe(B);
  });
});

describe('repointStored', () => {
  it("re-points Toolbox's stored day for comparing", () => {
    const stored: StoredDay = {
      personId: 'p',
      workDate: DATE,
      revision: 3,
      entries: [
        { ...body(A).entries[0], personId: 'p', workDate: DATE, deleted: false } as StoredDay['entries'][0],
      ],
    };
    const map = buildMergeMap([{ from: A, into: B }]);
    expect(repointStored(stored, map).entries[0]?.workItemId).toBe(B);
    expect(repointStored(stored, NO_MERGES)).toBe(stored);
  });
});

describe('repointLinks', () => {
  it('re-points every remembered project and client link', () => {
    const links: TimeLinksFile = {
      version: 1,
      projects: { 'hvac/seo': A, 'hvac/web': C },
      clients: { hvac: A, acme: D },
    };
    const { links: next, changed } = repointLinks(links, buildMergeMap([{ from: A, into: B }]));
    expect(changed).toBe(true);
    expect(next).toEqual({
      version: 1,
      projects: { 'hvac/seo': B, 'hvac/web': C },
      clients: { hvac: B, acme: D },
    });
    // The input is left alone.
    expect(links.projects['hvac/seo']).toBe(A);
  });

  it('reports no change when nothing is merged', () => {
    const links: TimeLinksFile = { version: 1, projects: { 'hvac/web': C }, clients: {} };
    const result = repointLinks(links, buildMergeMap([{ from: A, into: B }]));
    expect(result).toEqual({ links, changed: false });
    expect(result.links).toBe(links);
  });
});
