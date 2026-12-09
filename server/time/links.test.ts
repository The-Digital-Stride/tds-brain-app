import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type DraftEntry,
  type EntryValues,
  TIME_LINKS_FILE,
  type WireWorkItem,
} from '../../shared/time-contract.ts';
import { emptyDraft } from './day-store.ts';
import { applyRemember, assign, createLinksStore, emptyLinks, fillUnassigned, parseLinks } from './links.ts';
import { buildMergeMap } from './repoint.ts';

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'tba-links-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const WEB = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const RETAINER = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const ADMIN = 'cccccccccccccccccccccccc';
const KEYED = 'dddddddddddddddddddddddd';
const ITEMS: WireWorkItem[] = [
  {
    id: WEB,
    name: 'Acme web',
    kind: 'project',
    cortexKey: null,
    clientId: null,
    parentId: null,
    month: null,
  },
  {
    id: RETAINER,
    name: 'Acme retainer',
    kind: 'retainer',
    cortexKey: null,
    clientId: null,
    parentId: null,
    month: null,
  },
  {
    id: ADMIN,
    name: 'Admin',
    kind: 'internal',
    cortexKey: null,
    clientId: null,
    parentId: null,
    month: null,
  },
  {
    id: KEYED,
    name: 'Beta app',
    kind: 'project',
    cortexKey: 'beta/app',
    clientId: null,
    parentId: null,
    month: null,
  },
];

describe('assign', () => {
  const links = {
    version: 1 as const,
    projects: { 'acme/web': WEB },
    clients: { acme: RETAINER, tds: ADMIN },
  };

  it('a project link is certain', () => {
    expect(assign({ client: 'acme', project: 'acme/web' }, links, ITEMS)).toEqual({
      workItemId: WEB,
      certainty: 'certain',
      billable: true,
    });
  });
  it('a work item whose cortexKey is the project is certain', () => {
    expect(assign({ client: 'beta', project: 'beta/app' }, emptyLinks(), ITEMS)).toEqual({
      workItemId: KEYED,
      certainty: 'certain',
      billable: true,
    });
  });
  it('a client-only chat uses the client link, strong', () => {
    expect(assign({ client: 'acme', project: null }, links, ITEMS)).toEqual({
      workItemId: RETAINER,
      certainty: 'strong',
      billable: true,
    });
    expect(assign({ client: 'tds', project: null }, links, ITEMS)).toEqual({
      workItemId: ADMIN,
      certainty: 'strong',
      billable: false,
    });
  });
  it('a project with no link falls back to its client link as a suggestion', () => {
    expect(assign({ client: 'acme', project: 'acme/other' }, links, ITEMS)).toEqual({
      workItemId: RETAINER,
      certainty: 'suggested',
      billable: true,
    });
  });
  it('otherwise unassigned and not billable', () => {
    const none = { workItemId: null, certainty: 'unassigned', billable: false };
    expect(assign(null, links, ITEMS)).toEqual(none);
    expect(assign({ client: null, project: null }, links, ITEMS)).toEqual(none);
    expect(assign({ client: 'zed', project: null }, links, ITEMS)).toEqual(none);
  });
  it('a link to a work item no longer listed is not used', () => {
    expect(assign({ client: 'acme', project: 'acme/web' }, links, ITEMS.slice(1))).toMatchObject({
      workItemId: RETAINER,
      certainty: 'suggested',
    });
  });
});

describe('parseLinks', () => {
  it('keeps only well-formed links', () => {
    expect(
      parseLinks({
        version: 1,
        projects: { 'acme/web': WEB, 'bad key': WEB, 'acme/x': 'nope' },
        clients: { acme: RETAINER, 'Bad Client': RETAINER },
      }),
    ).toEqual({ version: 1, projects: { 'acme/web': WEB }, clients: { acme: RETAINER } });
    expect(parseLinks('x')).toEqual(emptyLinks());
  });
});

describe('links store', () => {
  it('reads empty, remembers a project and a client link, 0600', async () => {
    const dir = tmp();
    const store = createLinksStore(dir);
    expect(await store.read()).toEqual(emptyLinks());
    await store.remember({ client: 'acme', project: 'acme/web' }, WEB);
    await store.remember({ client: 'acme', project: null }, RETAINER);
    const file = join(dir, TIME_LINKS_FILE);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, 'time')).mode & 0o777).toBe(0o700);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      version: 1,
      projects: { 'acme/web': WEB },
      clients: { acme: RETAINER },
    });
    expect(await createLinksStore(dir).read()).toEqual({
      version: 1,
      projects: { 'acme/web': WEB },
      clients: { acme: RETAINER },
    });
  });

  it('remembering null forgets, and a place with neither does nothing', async () => {
    const dir = tmp();
    const store = createLinksStore(dir);
    await store.remember({ client: 'acme', project: 'acme/web' }, WEB);
    await store.remember({ client: 'acme', project: 'acme/web' }, null);
    expect((await store.read()).projects).toEqual({});
    await store.remember({ client: null, project: null }, WEB);
    expect(await store.read()).toEqual(emptyLinks());
  });

  it('runs remembers one at a time', async () => {
    const store = createLinksStore(tmp());
    await Promise.all([
      store.remember({ client: 'a', project: null }, WEB),
      store.remember({ client: 'b', project: null }, ADMIN),
      store.remember({ client: 'c', project: null }, RETAINER),
    ]);
    expect(Object.keys((await store.read()).clients).sort()).toEqual(['a', 'b', 'c']);
  });

  it('re-points merged links in the queue, saving only when something changed', async () => {
    const dir = tmp();
    const store = createLinksStore(dir);
    await store.remember({ client: 'acme', project: 'acme/web' }, WEB);
    await store.remember({ client: 'acme', project: null }, WEB);
    await store.remember({ client: 'tds', project: null }, ADMIN);
    const map = buildMergeMap([{ from: WEB, into: KEYED }]);
    // Queued behind a remember made at the same moment, so neither write loses the other.
    const [, changed] = await Promise.all([
      store.remember({ client: 'beta', project: null }, WEB),
      store.repoint(map),
    ]);
    expect(changed).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, TIME_LINKS_FILE), 'utf8'))).toEqual({
      version: 1,
      projects: { 'acme/web': KEYED },
      clients: { acme: KEYED, tds: ADMIN, beta: KEYED },
    });
    const before = statSync(join(dir, TIME_LINKS_FILE)).mtimeMs;
    expect(await store.repoint(map)).toBe(false);
    expect(statSync(join(dir, TIME_LINKS_FILE)).mtimeMs).toBe(before);
    // No file yet: nothing to do, nothing written.
    const empty = tmp();
    expect(await createLinksStore(empty).repoint(map)).toBe(false);
    expect(readdirSync(empty)).toEqual([]);
  });

  it('a broken file is kept aside and the links start empty', async () => {
    const dir = tmp();
    const store = createLinksStore(dir);
    await store.remember({ client: 'acme', project: null }, WEB);
    writeFileSync(join(dir, TIME_LINKS_FILE), '{oops');
    const again = createLinksStore(dir);
    expect(await again.read()).toEqual(emptyLinks());
    expect(readdirSync(join(dir, 'time')).some((n) => n.startsWith('links.json.bad-'))).toBe(true);
  });
});

describe('applyRemember', () => {
  const v = (over: Partial<EntryValues> = {}): EntryValues => ({
    startAt: '2026-11-20T09:00:00.000Z',
    minutes: 30,
    workItemId: null,
    description: '',
    billable: false,
    ...over,
  });
  const e = (n: number, over: Partial<DraftEntry> = {}): DraftEntry => ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    source: 'cortex-chat',
    certainty: 'unassigned',
    values: v(),
    captured: { ...v(), chatId: `c${n}`, captureKey: 'k', endAt: 'x', claudeMinutes: 0, prompts: 1 },
    edited: [],
    place: { client: 'acme', project: 'acme/web' },
    missing: false,
    fromToolbox: false,
    confirmed: null,
    deleted: false,
    ...over,
  });

  it("assigns the day's other untouched entries with the same place", () => {
    const draft = {
      ...emptyDraft('2026-11-20', new Date()),
      entries: [
        e(1, { edited: ['workItemId'], certainty: 'manual', values: v({ workItemId: WEB, billable: true }) }),
        e(2),
        e(3, { place: { client: 'acme', project: null } }),
        e(4, { edited: ['workItemId'], certainty: 'manual', values: v({ workItemId: ADMIN }) }),
        e(5, { deleted: true }),
        e(6, { edited: ['billable'], values: v({ billable: false }) }),
      ],
    };
    const out = applyRemember(draft, { client: 'acme', project: 'acme/web' }, WEB, ITEMS);
    const by = (n: number) => out.entries[n - 1] as DraftEntry;
    expect(by(2)).toMatchObject({
      certainty: 'certain',
      values: v({ workItemId: WEB, billable: true }),
      edited: [],
    });
    expect(by(2).captured).toMatchObject({ workItemId: WEB, billable: true });
    expect(by(3).values.workItemId).toBeNull();
    expect(by(4).values.workItemId).toBe(ADMIN);
    expect(by(5).values.workItemId).toBeNull();
    expect(by(6).values).toEqual(v({ workItemId: WEB, billable: false }));
    expect(out.changes).toEqual([]);
  });

  // Plan 2026-12-09-cortex-projects-in-toolbox, decision 10 (pre-review blocker): a Log time or timer entry
  // whose work item was picked in the form has no edit recorded, only certainty 'manual'.
  it('never re-points a manual entry, even one with no recorded edit', () => {
    const manual = e(1, {
      source: 'manual',
      certainty: 'manual',
      captured: null,
      values: v({ workItemId: ADMIN }),
    });
    const draft = { ...emptyDraft('2026-11-20', new Date()), entries: [manual, e(2)] };
    const out = applyRemember(draft, { client: 'acme', project: 'acme/web' }, WEB, ITEMS);
    expect(out.entries[0]).toEqual(manual);
    expect(out.entries[1]?.values.workItemId).toBe(WEB);
  });

  it('a client place assigns as strong', () => {
    const draft = {
      ...emptyDraft('2026-11-20', new Date()),
      entries: [e(1, { place: { client: 'acme', project: null } })],
    };
    const out = applyRemember(draft, { client: 'acme', project: null }, RETAINER, ITEMS);
    expect(out.entries[0]).toMatchObject({
      certainty: 'strong',
      values: { workItemId: RETAINER, billable: true },
    });
  });
});

// Plan 2026-12-09-cortex-projects-in-toolbox, decision 12: timer and Log time entries fill in later.
describe('fillUnassigned', () => {
  const v = (over: Partial<EntryValues> = {}): EntryValues => ({
    startAt: '2026-11-20T09:00:00.000Z',
    minutes: 30,
    workItemId: null,
    description: 'Report',
    billable: false,
    ...over,
  });
  /** A timer or Log time entry with no work item, on a Cortex project. */
  const placed = (n: number, over: Partial<DraftEntry> = {}): DraftEntry => ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    source: 'manual',
    certainty: 'unassigned',
    values: v(),
    captured: null,
    edited: [],
    place: { client: 'beta', project: 'beta/app' },
    missing: false,
    fromToolbox: false,
    confirmed: null,
    deleted: false,
    ...over,
  });
  const day = (entries: DraftEntry[], over: Partial<ReturnType<typeof emptyDraft>> = {}) => ({
    ...emptyDraft('2026-11-20', new Date('2026-11-20T08:00:00.000Z')),
    entries,
    ...over,
  });
  const at = new Date('2026-11-20T18:00:00.000Z');

  it('fills an unassigned placed entry from a keyed item: certain, billable from its kind, no change, no edit', () => {
    const draft = day([placed(1)]);
    const out = fillUnassigned(draft, emptyLinks(), ITEMS, at);
    expect(out.entries[0]).toMatchObject({
      certainty: 'certain',
      values: v({ workItemId: KEYED, billable: true }),
      edited: [],
    });
    expect(out.changes).toEqual([]);
    expect(out.updatedAt).toBe(at.toISOString());
  });

  it("fills from this Mac's project link too, and keeps a billable the person set", () => {
    const links = { ...emptyLinks(), projects: { 'acme/web': ADMIN } };
    const draft = day([
      placed(1, { place: { client: 'acme', project: 'acme/web' } }),
      placed(2, {
        place: { client: 'beta', project: 'beta/app' },
        edited: ['billable'],
        values: v({ billable: false }),
      }),
    ]);
    const out = fillUnassigned(draft, links, ITEMS, at);
    expect(out.entries[0]?.values).toEqual(v({ workItemId: ADMIN, billable: false }));
    expect(out.entries[1]?.values).toEqual(v({ workItemId: KEYED, billable: false }));
  });

  it('leaves alone a manual entry, an edited one, a deleted one, a chat one and one with no project', () => {
    const entries = [
      placed(1, { certainty: 'manual', values: v({ workItemId: ADMIN }) }),
      placed(2, { edited: ['workItemId'] }),
      placed(3, { deleted: true }),
      placed(4, {
        source: 'cortex-chat',
        captured: { ...v(), chatId: 'c4', captureKey: 'k', endAt: 'x', claudeMinutes: 0, prompts: 1 },
      }),
      placed(5, { place: { client: 'beta', project: null } }),
      placed(6, { place: null }),
    ];
    const draft = day(entries);
    const links = { ...emptyLinks(), clients: { beta: RETAINER } };
    expect(fillUnassigned(draft, links, ITEMS, at)).toBe(draft);
  });

  it('never uses a client-level suggestion', () => {
    const links = { ...emptyLinks(), clients: { acme: RETAINER } };
    const draft = day([placed(1, { place: { client: 'acme', project: 'acme/other' } })]);
    expect(fillUnassigned(draft, links, ITEMS, at)).toBe(draft);
  });

  it('leaves a confirmed day (revision > 0) and a day with a send waiting alone', () => {
    const confirmed = day([placed(1)], { revision: 2, status: 'confirmed' });
    expect(fillUnassigned(confirmed, emptyLinks(), ITEMS, at)).toBe(confirmed);
    const pending = day([placed(1)], {
      pending: {
        submissionId: '6f1c2f9e-1d2c-4a43-9a51-7d7d3c1f0a11',
        body: {
          version: 1,
          submissionId: '6f1c2f9e-1d2c-4a43-9a51-7d7d3c1f0a11',
          workDate: '2026-11-20',
          baseRevision: 0,
          entries: [],
          changes: [],
        },
      },
    });
    expect(fillUnassigned(pending, emptyLinks(), ITEMS, at)).toBe(pending);
  });

  it('an older draft (entries with no place) reads as before', () => {
    const draft = day([placed(1, { place: null })]);
    expect(fillUnassigned(draft, emptyLinks(), ITEMS, at)).toBe(draft);
  });
});
