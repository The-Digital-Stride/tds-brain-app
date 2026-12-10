import { describe, expect, it } from 'vitest';
import {
  type DayDraft,
  type DayResult,
  type DraftEntry,
  type EntryValues,
  type LocalChange,
  MAX_CHANGES_PER_SUBMISSION,
  type StoredDay,
  type StoredEntry,
  type ToolboxCall,
} from '../../shared/time-contract.ts';
import { emptyDraft } from './day-store.ts';
import { buildMergeMap } from './repoint.ts';
import {
  adoptForResend,
  adoptLanded,
  adoptStoredDay,
  applyResult,
  buildSubmission,
  markPending,
  mergeOnlyConflict,
  SUBMISSION_BYTE_LIMIT,
} from './submit.ts';

const NOW = new Date('2026-11-20T18:00:00.000Z');
const DATE = '2026-11-20';
const SUB = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SUB2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const WI = 'aaaaaaaaaaaaaaaaaaaaaaaa';

const values = (over: Partial<EntryValues> = {}): EntryValues => ({
  startAt: '2026-11-20T09:00:00.000Z',
  minutes: 30,
  workItemId: null,
  description: 'Planning',
  billable: false,
  ...over,
});

function entry(n: number, over: Partial<DraftEntry> = {}): DraftEntry {
  return {
    id: id(n),
    source: 'manual',
    certainty: 'manual',
    values: values(),
    captured: null,
    edited: [],
    place: null,
    missing: false,
    fromToolbox: false,
    confirmed: null,
    deleted: false,
    ...over,
  };
}

function captured(n: number, v: EntryValues, over: Partial<DraftEntry> = {}): DraftEntry {
  return entry(n, {
    source: 'cortex-chat',
    certainty: 'unassigned',
    values: v,
    captured: {
      ...v,
      chatId: 'chat-a',
      captureKey: 'k',
      endAt: '2026-11-20T09:30:00.000Z',
      claudeMinutes: 3,
      prompts: 2,
    },
    place: { client: 'acme', project: null },
    ...over,
  });
}

const day = (entries: DraftEntry[], over: Partial<DayDraft> = {}): DayDraft => ({
  ...emptyDraft(DATE, NOW),
  entries,
  ...over,
});

const change = (entryId: string, over: Partial<LocalChange> = {}): LocalChange => ({
  entryId,
  at: '2026-11-20T10:00:00.000Z',
  action: 'create',
  field: null,
  oldValue: null,
  newValue: null,
  redacted: false,
  ...over,
});

function storedEntry(n: number, v: EntryValues, over: Partial<StoredEntry> = {}): StoredEntry {
  return {
    id: id(n),
    ...v,
    source: 'manual',
    certainty: 'manual',
    personId: 'p',
    workDate: DATE,
    deleted: false,
    ...over,
  };
}
const storedDay = (revision: number, entries: StoredEntry[]): StoredDay => ({
  personId: 'p',
  workDate: DATE,
  revision,
  entries,
});

const okCall = (value: DayResult): ToolboxCall<DayResult> => ({ ok: true, value });

describe('buildSubmission', () => {
  it('sends live entries with their changes while never confirmed', () => {
    const d = day(
      [
        entry(1, { values: values({ description: '  Planning ', startAt: '2026-11-20T09:00:00+00:00' }) }),
        entry(2, { deleted: true }),
      ],
      { changes: [change(id(1)), change(id(2)), change(id(2), { action: 'delete' })] },
    );
    const body = buildSubmission(d, () => SUB, NOW);
    expect(body).toEqual({
      version: 1,
      submissionId: SUB,
      workDate: DATE,
      baseRevision: 0,
      entries: [
        {
          id: id(1),
          startAt: '2026-11-20T09:00:00.000Z',
          minutes: 30,
          workItemId: null,
          description: 'Planning',
          billable: false,
          source: 'manual',
          certainty: 'manual',
        },
      ],
      changes: d.changes,
    });
  });

  it('sends no changes once the day has a revision', () => {
    const d = day([entry(1)], { revision: 4, changes: [change(id(1))] });
    const body = buildSubmission(d, () => SUB, NOW);
    expect(body.baseRevision).toBe(4);
    expect(body.changes).toEqual([]);
  });

  it('a pending body is sent again unchanged', () => {
    const pendingBody = buildSubmission(day([entry(1)]), () => SUB, NOW);
    const d = markPending(day([entry(1, { values: values({ minutes: 99 }) })]), pendingBody, NOW);
    expect(d.pending).toEqual({ submissionId: SUB, body: pendingBody });
    expect(buildSubmission(d, () => SUB2, NOW)).toBe(pendingBody);
  });

  it('drops changes more than 60 days old or ahead of the clock', () => {
    const old = change(id(1), { at: '2026-09-20T10:00:00.000Z' });
    const ahead = change(id(1), { at: '2026-11-20T18:30:00.000Z', action: 'delete' });
    const fine = change(id(1), { at: '2026-10-01T10:00:00.000Z' });
    const body = buildSubmission(day([entry(1)], { changes: [old, fine, ahead] }), () => SUB, NOW);
    expect(body.changes).toEqual([fine]);
  });

  it('collapses changes to fit the count limit', () => {
    const many: LocalChange[] = [];
    for (let i = 0; i < MAX_CHANGES_PER_SUBMISSION + 500; i++) {
      many.push(
        change(id(1), {
          action: 'update',
          field: 'minutes',
          oldValue: String((i % 1000) + 1),
          newValue: String(((i + 1) % 1000) + 1),
        }),
      );
    }
    const body = buildSubmission(day([entry(1)], { changes: many }), () => SUB, NOW);
    expect(body.changes.length).toBeLessThanOrEqual(MAX_CHANGES_PER_SUBMISSION);
    expect(body.changes).toHaveLength(1);
    expect(body.changes[0]).toMatchObject({ oldValue: '1', newValue: String((2500 % 1000) + 1) });
  });

  it('keeps the body under 900 KB', () => {
    const long = 'x'.repeat(1000);
    const many: LocalChange[] = [];
    for (let i = 0; i < 1500; i++) {
      many.push(
        change(id(i % 200), {
          action: 'update',
          field: 'description',
          oldValue: `${long}${i}`,
          newValue: `${long}${i + 1}`,
        }),
      );
    }
    const entries = Array.from({ length: 200 }, (_, i) =>
      entry(i, { values: values({ description: long }) }),
    );
    const body = buildSubmission(day(entries, { changes: many }), () => SUB, NOW);
    expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThanOrEqual(SUBMISSION_BYTE_LIMIT);
    expect(body.changes.length).toBeGreaterThan(0);
  });
});

describe('applyResult', () => {
  const sent = (d: DayDraft) => {
    const body = buildSubmission(d, () => SUB, NOW);
    return { body, draft: markPending(d, body, NOW) };
  };

  it('ok: revision set, snapshots taken, changes and pending cleared, confirmed', () => {
    const { body, draft } = sent(day([entry(1), entry(2, { deleted: true })], { changes: [change(id(1))] }));
    const out = applyResult(draft, body, okCall({ ok: true, revision: 1, repeated: false }), null, NOW);
    expect(out.revision).toBe(1);
    expect(out.status).toBe('confirmed');
    expect(out.changes).toEqual([]);
    expect(out.pending).toBeNull();
    expect(out.problems).toEqual([]);
    expect(out.entries[0]?.confirmed).toEqual(values());
    expect(out.entries[1]).toMatchObject({ deleted: true, confirmed: null });
  });

  it('ok after a repeat is the same', () => {
    const { body, draft } = sent(day([entry(1)]));
    const out = applyResult(draft, body, okCall({ ok: true, revision: 2, repeated: true }), null, NOW);
    expect(out).toMatchObject({ revision: 2, status: 'confirmed', pending: null });
  });

  it('ok with edits made since the body was built: changed', () => {
    const { body, draft } = sent(day([entry(1), entry(3)]));
    const edited: DayDraft = {
      ...draft,
      entries: [
        { ...(draft.entries[0] as DraftEntry), values: values({ minutes: 45 }) },
        { ...(draft.entries[1] as DraftEntry), deleted: true },
        entry(2),
      ],
    };
    const out = applyResult(edited, body, okCall({ ok: true, revision: 1, repeated: false }), null, NOW);
    expect(out.status).toBe('changed');
    expect(out.entries[0]?.confirmed).toEqual(values());
    expect(out.entries[1]?.confirmed).toEqual(values());
    expect(out.entries[2]?.confirmed).toBeNull();
  });

  it('invalid: problems mapped to entries through the body, pending cleared', () => {
    const { body, draft } = sent(day([entry(1), entry(2)]));
    const out = applyResult(
      draft,
      body,
      okCall({
        ok: false,
        code: 'invalid',
        problems: [
          { path: 'entries[1].billable', message: 'Billable time needs a client or project.' },
          { path: 'changes[0].at', message: 'The change time is ahead of the server’s clock.' },
        ],
      }),
      null,
      NOW,
    );
    expect(out.pending).toBeNull();
    expect(out.status).toBe('not-confirmed');
    expect(out.problems).toEqual([
      { entryId: id(2), message: 'Billable time needs a client or project.' },
      { entryId: '', message: 'The change time is ahead of the server’s clock.' },
    ]);
  });

  it('locked and forbidden: a day problem, pending cleared', () => {
    for (const code of ['locked', 'forbidden'] as const) {
      const { body, draft } = sent(day([entry(1)]));
      const out = applyResult(draft, body, okCall({ ok: false, code, problems: [] }), null, NOW);
      expect(out.pending).toBeNull();
      expect(out.problems).toHaveLength(1);
      expect(out.problems[0]?.entryId).toBe('');
    }
  });

  it('401, network, server, rate limit and tool off keep the exact body and say not sent', () => {
    for (const kind of ['unauthorised', 'network', 'server', 'rate-limited', 'off'] as const) {
      const { body, draft } = sent(day([entry(1)]));
      const out = applyResult(draft, body, { ok: false, kind }, null, NOW);
      expect(out.pending).toEqual({ submissionId: SUB, body });
      expect(out.status).toBe('not-sent');
      expect(out.problems).toHaveLength(1);
      expect(buildSubmission(out, () => SUB2, NOW)).toBe(body);
    }
  });

  it('too large or refused outright: pending cleared so the next confirm rebuilds', () => {
    const calls: ToolboxCall<DayResult>[] = [
      { ok: false, kind: 'too-large' },
      { ok: false, kind: 'error', code: 'invalid_request', status: 400 },
    ];
    for (const call of calls) {
      const { body, draft } = sent(day([entry(1)]));
      const out = applyResult(draft, body, call, null, NOW);
      expect(out.pending).toBeNull();
      expect(out.status).toBe('not-sent');
    }
  });

  describe('conflict', () => {
    const conflict = okCall({ ok: false, code: 'conflict', problems: [] });

    it('unions with the stored day: stored-only entries join from Toolbox', () => {
      const { body, draft } = sent(day([entry(1)], { changes: [change(id(1))] }));
      const stored = storedDay(3, [
        storedEntry(9, values({ startAt: '2026-11-20T14:00:00.000Z', minutes: 60 })),
      ]);
      const out = applyResult(draft, body, conflict, stored, NOW);
      expect(out.revision).toBe(3);
      expect(out.changes).toEqual([]);
      expect(out.pending).toBeNull();
      expect(out.status).toBe('conflict');
      expect(out.problems[0]?.entryId).toBe('');
      expect(out.entries.map((e) => e.id)).toEqual([id(1), id(9)]);
      expect(out.entries[1]).toMatchObject({
        fromToolbox: true,
        confirmed: values({ startAt: '2026-11-20T14:00:00.000Z', minutes: 60 }),
      });
    });

    it('where both hold an entry, local values win only if changed since confirmed', () => {
      const d = day(
        [
          entry(1, { confirmed: values(), values: values({ minutes: 45 }) }),
          entry(2, { confirmed: values() }),
          entry(3, { confirmed: values(), deleted: true }),
        ],
        { revision: 1 },
      );
      const { body, draft } = sent(d);
      const elsewhere = values({ description: 'From the other Mac' });
      const stored = storedDay(2, [
        storedEntry(1, elsewhere),
        storedEntry(2, elsewhere),
        storedEntry(3, elsewhere),
      ]);
      const out = applyResult(draft, body, conflict, stored, NOW);
      expect(out.entries[0]).toMatchObject({ values: values({ minutes: 45 }), confirmed: elsewhere });
      expect(out.entries[1]).toMatchObject({ values: elsewhere, confirmed: elsewhere });
      expect(out.entries[2]).toMatchObject({ deleted: true, confirmed: elsewhere });
    });

    it('an untouched captured entry with the same start and length as a stored one is replaced by it', () => {
      const v = values({ startAt: '2026-11-20T09:00:00.000Z', minutes: 30, description: '' });
      const { body, draft } = sent(day([captured(1, v)]));
      const stored = storedDay(1, [
        storedEntry(
          7,
          values({ startAt: '2026-11-20T09:00:00+00:00', minutes: 30, description: 'Acme call' }),
          {
            source: 'cortex-chat',
          },
        ),
      ]);
      const out = applyResult(draft, body, conflict, stored, NOW);
      expect(out.entries).toHaveLength(1);
      expect(out.entries[0]).toMatchObject({
        id: id(7),
        fromToolbox: true,
        values: values({ minutes: 30, description: 'Acme call' }),
        edited: ['description'],
      });
      expect(out.entries[0]?.captured?.chatId).toBe('chat-a');
    });

    it('a touched captured entry is not replaced', () => {
      const v = values({ description: '' });
      const { body, draft } = sent(day([captured(1, v, { edited: ['description'] })]));
      const stored = storedDay(1, [storedEntry(7, values())]);
      const out = applyResult(draft, body, conflict, stored, NOW);
      expect(out.entries.map((e) => e.id)).toEqual([id(1), id(7)]);
    });

    it('a confirmed entry Toolbox no longer holds: removed if untouched, kept if changed', () => {
      const d = day(
        [
          entry(1, { confirmed: values() }),
          entry(2, { confirmed: values(), values: values({ minutes: 50 }) }),
        ],
        { revision: 1 },
      );
      const { body, draft } = sent(d);
      const out = applyResult(
        draft,
        body,
        conflict,
        storedDay(2, [storedEntry(5, values(), { deleted: true })]),
        NOW,
      );
      expect(out.entries[0]).toMatchObject({ deleted: true, confirmed: null });
      expect(out.entries[1]).toMatchObject({
        deleted: false,
        confirmed: null,
        values: values({ minutes: 50 }),
      });
      expect(out.entries).toHaveLength(2);
    });

    it('without the stored day it says so and clears the pending body', () => {
      const { body, draft } = sent(day([entry(1)]));
      const out = applyResult(draft, body, conflict, null, NOW);
      expect(out.status).toBe('conflict');
      expect(out.pending).toBeNull();
      expect(out.revision).toBe(0);
    });
  });
});

// Plan 2026-12-10-task-records-in-my-day, decision 7: an entry's task stays on this Mac.
describe('the task an entry was timed from', () => {
  it('is never in the body sent to Toolbox', () => {
    const d = day([entry(1, { source: 'cortex-task', taskId: 'call-acme.md' }), entry(2, { taskId: null })]);
    const body = buildSubmission(d, () => SUB, NOW);
    expect(body.entries).toHaveLength(2);
    for (const e of body.entries) expect(Object.keys(e)).not.toContain('taskId');
    expect(JSON.stringify(body)).not.toContain('call-acme.md');
  });

  it('is kept on an entry Toolbox also holds, and an entry rebuilt from Toolbox has none (known, accepted)', () => {
    const kept = entry(1, { source: 'cortex-task', taskId: 'call-acme.md', confirmed: values() });
    const d = day([kept], { revision: 1, status: 'confirmed' });
    const out = adoptStoredDay(d, storedDay(2, [storedEntry(1, values(), { source: 'cortex-task' })]), NOW);
    expect(out.entries[0]?.taskId).toBe('call-acme.md');
    // A lost draft: the entry comes back from Toolbox's copy without its task, so its record may show again.
    const lost = adoptStoredDay(
      day([]),
      storedDay(2, [storedEntry(1, values(), { source: 'cortex-task' })]),
      NOW,
    );
    expect(lost.entries).toHaveLength(1);
    expect(lost.entries[0]?.source).toBe('cortex-task');
    expect(lost.entries[0]?.taskId).toBeUndefined();
  });
});

describe('adoptStoredDay', () => {
  it('a never-confirmed stored day only notes the read', () => {
    const d = day([entry(1)], { changes: [change(id(1))] });
    const out = adoptStoredDay(d, storedDay(0, []), NOW);
    expect(out).toEqual({ ...d, storedReadAt: NOW.toISOString() });
  });

  it('at local revision 0 a confirmed stored day is merged in (a lost draft gets no duplicates)', () => {
    const v = values({ description: '' });
    const d = day([captured(1, v), entry(2)], { changes: [change(id(1)), change(id(2))] });
    const stored = storedDay(2, [
      storedEntry(7, values({ description: 'Acme call' })),
      storedEntry(8, values({ minutes: 5 })),
    ]);
    const out = adoptStoredDay(d, stored, NOW);
    expect(out.revision).toBe(2);
    expect(out.changes).toEqual([]);
    expect(out.entries.map((e) => e.id)).toEqual([id(7), id(2), id(8)]);
    expect(out.status).toBe('changed');
    expect(out.storedReadAt).toBe(NOW.toISOString());
  });

  it('ignores a stored day for another date', () => {
    const d = day([entry(1)]);
    expect(adoptStoredDay(d, { ...storedDay(3, []), workDate: '2026-11-19' }, NOW)).toBe(d);
  });

  it('a work item edited elsewhere comes through on an untouched entry', () => {
    const d = day([entry(1, { confirmed: values() })], { revision: 1, status: 'confirmed' });
    const out = adoptStoredDay(
      d,
      storedDay(2, [storedEntry(1, values({ workItemId: WI, billable: true }))]),
      NOW,
    );
    expect(out.entries[0]?.values).toEqual(values({ workItemId: WI, billable: true }));
    expect(out.status).toBe('confirmed');
  });
});

// ─── Following merges (plan 2026-11-29-time-monday-cortex, decisions 12 and 13) ─────────────────────────

describe('merges', () => {
  const OLD = 'eeeeeeeeeeeeeeeeeeeeeeee';
  const KEEP = 'ffffffffffffffffffffffff';
  const map = buildMergeMap([{ from: OLD, into: KEEP }]);
  const onOld = values({ workItemId: OLD, billable: true });
  const onKeep = values({ workItemId: KEEP, billable: true });
  const conflict = okCall({ ok: false, code: 'conflict', problems: [] });
  const sent = (d: DayDraft, sub = SUB) => {
    const body = buildSubmission(d, () => sub, NOW);
    return { body, draft: markPending(d, body, NOW) };
  };

  describe('accepted', () => {
    it('re-points the confirmed copy taken from a body that still named the closed item', () => {
      // The body went with the old id; the day was re-pointed while it was in flight.
      const { body, draft } = sent(day([entry(1, { values: onOld })], { revision: 2 }));
      const during: DayDraft = {
        ...draft,
        entries: [{ ...(draft.entries[0] as DraftEntry), values: onKeep }],
      };
      const out = applyResult(
        during,
        body,
        okCall({ ok: true, revision: 3, repeated: false }),
        null,
        NOW,
        map,
      );
      expect(out.entries[0]?.confirmed).toEqual(onKeep);
      expect(out.entries[0]?.edited).toEqual([]);
      expect(out.status).toBe('confirmed');
    });

    it('without the map it would read as changed (the case this guards)', () => {
      const { body, draft } = sent(day([entry(1, { values: onOld })], { revision: 2 }));
      const during: DayDraft = {
        ...draft,
        entries: [{ ...(draft.entries[0] as DraftEntry), values: onKeep }],
      };
      const out = applyResult(during, body, okCall({ ok: true, revision: 3, repeated: false }), null, NOW);
      expect(out.status).toBe('changed');
    });

    it("a conflict merges Toolbox's stored day re-pointed", () => {
      const { body, draft } = sent(day([entry(1, { values: onKeep, confirmed: onKeep })], { revision: 1 }));
      const out = applyResult(draft, body, conflict, storedDay(3, [storedEntry(1, onOld)]), NOW, map);
      expect(out.entries[0]?.confirmed).toEqual(onKeep);
      expect(out.status).toBe('conflict');
    });
  });

  describe('mergeOnlyConflict', () => {
    it('stored equals the body sent (re-pointed): it already landed', () => {
      const { body, draft } = sent(day([entry(1, { values: onOld, confirmed: onOld })], { revision: 2 }));
      expect(mergeOnlyConflict(draft, body, storedDay(3, [storedEntry(1, onKeep)]), map)).toBe('landed');
    });

    it('stored equals the confirmed copies and the day has a revision: re-send', () => {
      const d = day([entry(1, { values: values({ ...onKeep, minutes: 45 }), confirmed: onOld })], {
        revision: 2,
      });
      const { body, draft } = sent(d);
      expect(mergeOnlyConflict(draft, body, storedDay(3, [storedEntry(1, onKeep)]), map)).toBe('resend');
    });

    it('counts an entry deleted here but still confirmed as one Toolbox holds', () => {
      const d = day(
        [entry(1, { values: onKeep, confirmed: onKeep }), entry(2, { confirmed: onOld, deleted: true })],
        { revision: 2 },
      );
      const { body, draft } = sent(d);
      const stored = storedDay(3, [storedEntry(1, onKeep), storedEntry(2, onKeep)]);
      expect(mergeOnlyConflict(draft, body, stored, map)).toBe('resend');
    });

    it('revision 0 is an ordinary conflict, even with nothing else different', () => {
      const d = day([entry(1, { values: values({ ...onKeep, minutes: 45 }) })]);
      const { body, draft } = sent(d);
      expect(mergeOnlyConflict(draft, body, storedDay(3, [storedEntry(1, onKeep)]), map)).toBeNull();
    });

    it('any real difference is an ordinary conflict', () => {
      const d = day([entry(1, { values: values({ ...onKeep, minutes: 45 }), confirmed: onOld })], {
        revision: 2,
      });
      const { body, draft } = sent(d);
      const changedElsewhere = storedDay(3, [
        storedEntry(1, values({ ...onKeep, description: 'Other Mac' })),
      ]);
      expect(mergeOnlyConflict(draft, body, changedElsewhere, map)).toBeNull();
      const extra = storedDay(3, [storedEntry(1, onKeep), storedEntry(9, onKeep)]);
      expect(mergeOnlyConflict(draft, body, extra, map)).toBeNull();
      const removed = storedDay(3, [storedEntry(1, onKeep, { deleted: true })]);
      expect(mergeOnlyConflict(draft, body, removed, map)).toBeNull();
    });

    it('a stored day that is not newer, or for another date, is ordinary', () => {
      const { body, draft } = sent(day([entry(1, { values: onOld, confirmed: onOld })], { revision: 2 }));
      expect(mergeOnlyConflict(draft, body, storedDay(2, [storedEntry(1, onKeep)]), map)).toBeNull();
      const other = { ...storedDay(3, [storedEntry(1, onKeep)]), workDate: '2026-11-19' };
      expect(mergeOnlyConflict(draft, body, other, map)).toBeNull();
    });
  });

  it('adoptLanded: confirmed at the stored revision, nothing pending, no Edited mark', () => {
    const { body, draft } = sent(day([entry(1, { values: onOld, confirmed: onOld })], { revision: 2 }));
    const repointed: DayDraft = {
      ...draft,
      entries: [{ ...(draft.entries[0] as DraftEntry), values: onKeep, confirmed: onKeep }],
    };
    const out = adoptLanded(repointed, body, storedDay(3, [storedEntry(1, onKeep)]), NOW, map);
    expect(out).toMatchObject({ revision: 3, pending: null, status: 'confirmed', problems: [] });
    expect(out.entries[0]).toMatchObject({ confirmed: onKeep, values: onKeep, edited: [] });
    expect(out.storedReadAt).toBe(NOW.toISOString());
  });

  it('adoptForResend: the stored revision, nothing pending, so the next body is fresh', () => {
    const edited = values({ ...onKeep, minutes: 45 });
    const { draft } = sent(
      day([entry(1, { values: edited, confirmed: onKeep, edited: ['minutes'] })], { revision: 2 }),
    );
    const out = adoptForResend(draft, storedDay(3, [storedEntry(1, onKeep)]), NOW);
    expect(out).toMatchObject({ revision: 3, pending: null, changes: [] });
    expect(out.entries).toEqual(draft.entries);
    const next = buildSubmission(out, () => SUB2, NOW);
    expect(next).toMatchObject({ submissionId: SUB2, baseRevision: 3, changes: [] });
    expect(next.entries[0]).toMatchObject({ workItemId: KEEP, minutes: 45 });
  });
});
