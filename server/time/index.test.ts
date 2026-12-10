import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChatScope } from '../../shared/chat-places-contract.ts';
import {
  type DayDraft,
  type DaySubmission,
  type NoteTaskRequest,
  type RemoveTaskRecordRequest,
  type StoredDay,
  TASK_RECORD_ID_MAX,
  TIME_DAYS_DIR,
  TIME_LINKS_FILE,
  TIME_TASKS_DIR,
  TIME_WORK_ITEMS_FILE,
  type TokenStore,
  type WireWorkItem,
} from '../../shared/time-contract.ts';
import { ChatDraftError, DRAFT_CHAT_BUSY, DRAFT_TOO_LONG } from '../engine/chat-summary.ts';
import { writeConnectionFile } from './connection.ts';
import {
  createTimeService,
  SUGGEST_FAILED,
  SUGGEST_NO_CHAT,
  SUGGEST_REFUSED,
  SUGGEST_TOO_LONG,
  type TimeServiceDeps,
} from './index.ts';
import type { TranscriptTimes } from './transcript-times.ts';

const ORIGIN = 'http://localhost:3000';
const TOKEN = `tds_time_${'a'.repeat(64)}`;
// 28 Nov 2026 is GMT, so London time equals UTC.
const NOW = new Date('2026-11-28T17:00:00.000Z');
const DAY = '2026-11-28';
const ITEM: WireWorkItem = {
  id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  name: 'Rubber4Roofs: SEO',
  kind: 'retainer',
  cortexKey: null,
  clientId: null,
  parentId: null,
  month: null,
};

interface Call {
  method: string;
  path: string;
  search: string;
  body: unknown;
}

type SubmitAnswer = { status: number; json: unknown } | 'network';

/** A pretend Toolbox: answers by route, records every call. */
function fakeToolbox(opts: {
  submit?: (body: DaySubmission, n: number) => SubmitAnswer | Promise<SubmitAnswer>;
  stored?: () => StoredDay | null;
  workItems?: () => { status: number; json: unknown };
  cortexProject?: (body: unknown) => { status: number; json: unknown } | 'network';
}) {
  const calls: Call[] = [];
  let submits = 0;
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ method, path: url.pathname, search: url.search, body });
    const json = (status: number, value: unknown) =>
      new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
    if (url.pathname === '/api/time/work-items') {
      const answer = opts.workItems?.() ?? { status: 200, json: { items: [ITEM], merged: [] } };
      return json(answer.status, answer.json);
    }
    if (url.pathname === '/api/time/cortex-projects' && method === 'POST') {
      // An older Toolbox has no such route.
      const answer = opts.cortexProject?.(body) ?? { status: 404, json: { error: 'Not found' } };
      if (answer === 'network') throw new TypeError('fetch failed');
      return json(answer.status, answer.json);
    }
    if (url.pathname.startsWith('/api/time/days/') && method === 'GET') {
      const stored = opts.stored?.() ?? null;
      // Toolbox answers `{ ok: true, day }` (apps/portal/lib/time/store.ts ReadDayResult).
      const day = stored ?? { personId: 'p', workDate: DAY, revision: 0, entries: [] };
      return json(200, { ok: true, day });
    }
    if (url.pathname === '/api/time/days' && method === 'POST') {
      submits += 1;
      const answer = (await opts.submit?.(body as DaySubmission, submits)) ?? {
        status: 200,
        json: { ok: true, revision: 1, repeated: false },
      };
      if (answer === 'network') throw new TypeError('fetch failed');
      return json(answer.status, answer.json);
    }
    return json(404, { error: 'not_found' });
  }) as typeof fetch;
  return { fetchFn, calls };
}

const tokens: TokenStore = {
  read: async () => TOKEN,
  save: async () => {},
  remove: async () => {},
};

/** Two prompts in one chat, 10:00 and 10:05, each answered a minute later. */
function oneChat(chatId = 'chat-1'): TranscriptTimes {
  return {
    chats: [
      {
        chatId,
        marks: [
          { at: '2026-11-28T10:00:00.000Z', kind: 'prompt' },
          { at: '2026-11-28T10:01:00.000Z', kind: 'answer' },
          { at: '2026-11-28T10:05:00.000Z', kind: 'prompt' },
          { at: '2026-11-28T10:06:00.000Z', kind: 'answer' },
        ],
      },
    ],
    notes: [],
  };
}

let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'time-service-'));
});
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

function service(over: Partial<TimeServiceDeps> & { connected?: boolean } = {}) {
  const { connected = true, ...rest } = over;
  if (connected) {
    writeConnectionFile(dataDir, {
      version: 1,
      origin: ORIGIN,
      connectionId: 'c1',
      expiresAt: '2027-02-20T00:00:00.000Z',
      connectedAt: '2026-11-20T00:00:00.000Z',
    });
  }
  let ids = 0;
  const places = new Map<string, ChatScope>([['chat-1', { client: 'rubber4roofs', project: null }]]);
  return createTimeService({
    dataDir,
    brainRoot: '/brain',
    env: { TDS_TOOLBOX_URL: ORIGIN },
    port: 3877,
    personName: async () => 'Ian Hancock',
    readSettings: () => ({}),
    mergeSettings: () => {},
    chatPlaces: { all: async () => places },
    chatKinds: { personal: async () => new Set() },
    projectTitle: async () => null,
    clientNames: async () => new Map([['rubber4roofs', 'Rubber4Roofs']]),
    openBrowser: () => {},
    tokens,
    readTranscripts: async () => oneChat(),
    now: () => NOW,
    newId: () => {
      ids += 1;
      return `00000000-0000-4000-8000-${String(ids).padStart(12, '0')}`;
    },
    ...rest,
  });
}

describe('TimeService: a day', () => {
  it('builds the day from chat time and shows the client as evidence, never sending anything', async () => {
    const toolbox = fakeToolbox({});
    const time = service({ fetch: toolbox.fetchFn });
    const day = await time.day(DAY);
    expect(day.entries).toHaveLength(1);
    const [entry] = day.entries;
    // 09:58 (2 minutes before the first prompt) to 10:08 (2 minutes after the last answer).
    expect(entry?.values.startAt).toBe('2026-11-28T09:58:00.000Z');
    expect(entry?.values.minutes).toBe(10);
    expect(entry?.evidence).toContain('Rubber4Roofs');
    expect(toolbox.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('leaves out personal chats', async () => {
    const time = service({
      fetch: fakeToolbox({}).fetchFn,
      chatKinds: { personal: async () => new Set(['chat-1']) },
    });
    expect((await time.day(DAY)).entries).toHaveLength(0);
  });

  it('refuses a future day and one more than 62 days back', async () => {
    const time = service({ fetch: fakeToolbox({}).fetchFn });
    await expect(time.day('2026-11-29')).rejects.toMatchObject({ code: 'bad-request' });
    await expect(time.day('2026-09-26')).rejects.toMatchObject({ code: 'bad-request' });
    await expect(time.day('not-a-day')).rejects.toMatchObject({ code: 'bad-request' });
  });

  it('keeps an edit through a refresh', async () => {
    const time = service({ fetch: fakeToolbox({}).fetchFn });
    const day = await time.day(DAY);
    const id = day.entries[0]?.id as string;
    await time.changeEntry(DAY, id, { description: 'Keyword research', minutes: 25 });
    const after = await time.refresh(DAY);
    expect(after.entries).toHaveLength(1);
    expect(after.entries[0]?.values).toMatchObject({ description: 'Keyword research', minutes: 25 });
  });

  it('remembers a work item for the place and applies it', async () => {
    const time = service({ fetch: fakeToolbox({}).fetchFn });
    const day = await time.day(DAY);
    const id = day.entries[0]?.id as string;
    const after = await time.changeEntry(DAY, id, { workItemId: ITEM.id });
    expect(after.entries[0]?.values.workItemId).toBe(ITEM.id);
    expect(after.entries[0]?.values.billable).toBe(true);
  });
});

describe('TimeService: confirm', () => {
  it('says to connect first when not connected, and sends nothing', async () => {
    const toolbox = fakeToolbox({});
    const time = service({ connected: false, fetch: toolbox.fetchFn });
    const answer = await time.confirm(DAY);
    expect(answer.outcome).toBe('not-connected');
    expect(toolbox.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('sends the whole day with its changes and marks it confirmed', async () => {
    const toolbox = fakeToolbox({});
    const time = service({ fetch: toolbox.fetchFn });
    const id = (await time.day(DAY)).entries[0]?.id as string;
    await time.changeEntry(DAY, id, { description: 'Audit', workItemId: ITEM.id });
    const answer = await time.confirm(DAY);
    expect(answer.outcome).toBe('confirmed');
    expect(answer.day.status).toBe('confirmed');
    expect(answer.day.revision).toBe(1);
    const sent = toolbox.calls.find((c) => c.method === 'POST')?.body as DaySubmission;
    expect(sent.baseRevision).toBe(0);
    expect(sent.workDate).toBe(DAY);
    expect(sent.entries).toHaveLength(1);
    expect(sent.changes.length).toBeGreaterThan(0);
  });

  it('keeps a day that failed to send and resends the identical body', async () => {
    const toolbox = fakeToolbox({
      submit: (_body, n) =>
        n === 1 ? 'network' : { status: 200, json: { ok: true, revision: 1, repeated: true } },
    });
    const time = service({ fetch: toolbox.fetchFn });
    const id = (await time.day(DAY)).entries[0]?.id as string;
    await time.changeEntry(DAY, id, { description: 'Audit', workItemId: ITEM.id });

    const first = await time.confirm(DAY);
    expect(first.outcome).toBe('not-sent');
    expect(first.day.status).toBe('not-sent');

    // An edit after the failed send must not change what is resent.
    await time.changeEntry(DAY, id, { description: 'Audit and fixes' });
    const second = await time.confirm(DAY);
    expect(second.outcome).toBe('confirmed');
    const posts = toolbox.calls.filter((c) => c.method === 'POST').map((c) => c.body as DaySubmission);
    expect(posts).toHaveLength(2);
    expect(posts[1]).toEqual(posts[0]);
    // The later edit is still on the day and shows as changed since confirmed.
    expect(second.day.entries[0]?.values.description).toBe('Audit and fixes');
    expect(second.day.status).toBe('changed');
  });

  it('on a conflict, reads Toolbox and keeps the entries it holds', async () => {
    const stored: StoredDay = {
      personId: 'p',
      workDate: DAY,
      revision: 2,
      entries: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          personId: 'p',
          workDate: DAY,
          startAt: '2026-11-28T14:00:00.000Z',
          minutes: 30,
          workItemId: ITEM.id,
          description: 'From the other Mac',
          billable: true,
          source: 'manual',
          certainty: 'manual',
          deleted: false,
        },
      ],
    };
    let readCount = 0;
    const toolbox = fakeToolbox({
      submit: () => ({ status: 409, json: { ok: false, code: 'conflict', problems: [] } }),
      // The first read (opening the day) finds nothing; the read after the conflict finds the other Mac's day.
      stored: () => {
        readCount += 1;
        return readCount === 1 ? null : stored;
      },
    });
    const time = service({ fetch: toolbox.fetchFn });
    const id = (await time.day(DAY)).entries[0]?.id as string;
    await time.changeEntry(DAY, id, { description: 'Audit', workItemId: ITEM.id });
    const answer = await time.confirm(DAY);
    expect(answer.outcome).toBe('conflict');
    const descriptions = answer.day.entries.map((e) => e.values.description);
    expect(descriptions).toContain('From the other Mac');
    expect(descriptions).toContain('Audit');
    expect(answer.day.revision).toBe(2);
  });
});

describe('TimeService: review follow-ups', () => {
  const otherMac: StoredDay = {
    personId: 'p',
    workDate: DAY,
    revision: 3,
    entries: [
      {
        id: '22222222-2222-4222-8222-222222222222',
        personId: 'p',
        workDate: DAY,
        startAt: '2026-11-28T10:00:00.000Z',
        minutes: 10,
        workItemId: ITEM.id,
        description: 'Confirmed on the other Mac',
        billable: true,
        source: 'cortex-chat',
        certainty: 'certain',
        deleted: false,
      },
    ],
  };

  it("opens a day this Mac never confirmed from Toolbox's copy, without counting its chat time twice", async () => {
    const time = service({ fetch: fakeToolbox({ stored: () => otherMac }).fetchFn });
    const day = await time.day(DAY);
    expect(day.revision).toBe(3);
    expect(day.entries.map((e) => e.values.description)).toContain('Confirmed on the other Mac');
    const after = await time.refresh(DAY);
    // The chat (09:58-10:08) overlaps the stored 10:00-10:10 entry: only the 2 minutes outside it are new.
    expect(after.totalMinutes).toBe(12);
  });

  it('treats a 401 from Toolbox as a lost connection', async () => {
    const toolbox = fakeToolbox({ submit: () => ({ status: 401, json: { error: 'unauthorised' } }) });
    const time = service({ fetch: toolbox.fetchFn });
    const id = (await time.day(DAY)).entries[0]?.id as string;
    await time.changeEntry(DAY, id, { workItemId: ITEM.id });
    const answer = await time.confirm(DAY);
    expect(answer.outcome).toBe('not-connected');
    expect((await time.status()).connection.state).toBe('lost');
  });

  it('sharing uses the same connection: its 401 ends it as revoked, a missing Keychain item as refused', async () => {
    // Share with client (plan 2026-12-07-share-with-clients, decision 8) reports a lost connection through
    // `toolbox.markLost`; My day must then show the same state and the right reason.
    const revoked = service();
    expect(revoked.toolbox.state().state).toBe('connected');
    expect(revoked.toolbox.connectedOrigin()).toBe(ORIGIN);
    await revoked.toolbox.markLost('unauthorised');
    expect((await revoked.status()).connection).toMatchObject({ state: 'lost', reason: 'revoked' });
    expect(revoked.toolbox.connectedOrigin()).toBeNull();

    const refused = service();
    await refused.toolbox.markLost('missing-token');
    expect((await refused.status()).connection).toMatchObject({ state: 'lost', reason: 'refused' });
  });

  it('never offers a saved job list from a different Toolbox', async () => {
    const first = service({ fetch: fakeToolbox({}).fetchFn });
    expect((await first.workItems(true)).items).toHaveLength(1);
    // Same data folder, a new address, not connected to it: the old list must not come back.
    const second = service({ connected: false, env: { TDS_TOOLBOX_URL: 'https://toolbox.example.com' } });
    expect((await second.workItems(false)).items).toEqual([]);
  });
});

describe('TimeService: chat titles stay in the view (decision 32)', () => {
  const TITLE = 'Secret pricing review for Rubber4Roofs';
  const titled = { chatTitles: async () => new Map([['chat-1', { customTitle: TITLE }]]) };
  const files = async (dir: string): Promise<string> => {
    const { readdir, readFile, stat } = await import('node:fs/promises');
    let all = '';
    for (const name of await readdir(dir)) {
      const p = join(dir, name);
      all += (await stat(p)).isDirectory() ? await files(p) : await readFile(p, 'utf8');
    }
    return all;
  };

  it('shows the hint and the chat id, but never stores, logs or sends the title unless used', async () => {
    const lines: string[] = [];
    const toolbox = fakeToolbox({});
    const time = service({ fetch: toolbox.fetchFn, log: (l) => lines.push(l), ...titled });
    const day = await time.day(DAY);
    expect(day.entries[0]).toMatchObject({ titleHint: TITLE, hintAcceptable: true, chatId: 'chat-1' });
    const id = day.entries[0]?.id as string;
    await time.changeEntry(DAY, id, { workItemId: ITEM.id });
    await time.refresh(DAY);
    expect(await files(dataDir)).not.toContain(TITLE);
    expect(await time.confirm(DAY)).toMatchObject({ outcome: 'confirmed' });
    const sent = toolbox.calls.find((c) => c.method === 'POST')?.body;
    expect(JSON.stringify(sent)).not.toContain(TITLE);
    expect(JSON.stringify(sent)).not.toContain('chat-1');
    expect(await files(dataDir)).not.toContain(TITLE);
    expect(lines.join('\n')).not.toContain(TITLE);
  });

  it('once used as the description it is an ordinary, logged description edit', async () => {
    const toolbox = fakeToolbox({});
    const time = service({ fetch: toolbox.fetchFn, ...titled });
    const id = (await time.day(DAY)).entries[0]?.id as string;
    await time.changeEntry(DAY, id, { description: TITLE, workItemId: ITEM.id });
    await time.confirm(DAY);
    const sent = toolbox.calls.find((c) => c.method === 'POST')?.body as DaySubmission;
    expect(sent.entries[0]?.description).toBe(TITLE);
    expect(sent.changes).toContainEqual(
      expect.objectContaining({ action: 'update', field: 'description', oldValue: '', newValue: TITLE }),
    );
  });

  it('a chat with no custom or AI title gives no hint; a chat no longer listed gives no link', async () => {
    const prompt = service({
      fetch: fakeToolbox({}).fetchFn,
      chatTitles: async () => new Map([['chat-1', {}]]),
    });
    expect((await prompt.day(DAY)).entries[0]).toMatchObject({ titleHint: null, chatId: 'chat-1' });
    const gone = service({ fetch: fakeToolbox({}).fetchFn, chatTitles: async () => new Map() });
    expect((await gone.day(DAY)).entries[0]).toMatchObject({ titleHint: null, chatId: null });
  });

  it('a chat in a restricted project shows the hint with no one-click use; a failed lookup counts as restricted', async () => {
    const places = new Map<string, ChatScope>([
      ['chat-1', { client: 'rubber4roofs', project: 'rubber4roofs/seo' }],
    ]);
    const restricted = service({
      fetch: fakeToolbox({}).fetchFn,
      chatPlaces: { all: async () => places },
      projectRestricted: async (key) => key === 'rubber4roofs/seo',
      ...titled,
    });
    expect((await restricted.day(DAY)).entries[0]).toMatchObject({ titleHint: TITLE, hintAcceptable: false });
    rmSync(join(dataDir, 'time/days'), { recursive: true, force: true });
    const failing = service({
      fetch: fakeToolbox({}).fetchFn,
      chatPlaces: { all: async () => places },
      projectRestricted: async () => {
        throw new Error('index unreadable');
      },
      ...titled,
    });
    expect((await failing.day(DAY)).entries[0]).toMatchObject({ titleHint: TITLE, hintAcceptable: false });
    rmSync(join(dataDir, 'time/days'), { recursive: true, force: true });
    const open = service({
      fetch: fakeToolbox({}).fetchFn,
      chatPlaces: { all: async () => places },
      projectRestricted: async () => false,
      ...titled,
    });
    expect((await open.day(DAY)).entries[0]).toMatchObject({ titleHint: TITLE, hintAcceptable: true });
  });

  it('a failing sessions list just means no hints or links', async () => {
    const time = service({
      fetch: fakeToolbox({}).fetchFn,
      chatTitles: async () => {
        throw new Error('no list');
      },
    });
    expect((await time.day(DAY)).entries[0]).toMatchObject({ titleHint: null, chatId: null });
  });
});

describe('TimeService: Suggest from chat (decision 33)', () => {
  const SUGGESTION = 'Rewrote the Rubber4Roofs pricing page copy';
  const listed = { chatTitles: async () => new Map([['chat-1', {}]]) };
  /** Every file under the data folder, path → contents. */
  const snapshot = async (dir: string, out = new Map<string, string>()): Promise<Map<string, string>> => {
    const { readdir, readFile, stat } = await import('node:fs/promises');
    for (const name of await readdir(dir)) {
      const p = join(dir, name);
      if ((await stat(p)).isDirectory()) await snapshot(p, out);
      else out.set(p, await readFile(p, 'utf8'));
    }
    return out;
  };

  it('offers it for a listed chat with no title hint, and answers the parsed line', async () => {
    const asked: Array<[string, string]> = [];
    const time = service({
      fetch: fakeToolbox({}).fetchFn,
      ...listed,
      askChat: async (chatId, prompt) => {
        asked.push([chatId, prompt]);
        return `${SUGGESTION}\nA second line Claude added`;
      },
    });
    const day = await time.day(DAY);
    expect(day.entries[0]).toMatchObject({ titleHint: null, chatId: 'chat-1', suggestAllowed: true });
    const id = day.entries[0]?.id as string;
    expect(await time.suggest(DAY, id)).toEqual({ suggestion: SUGGESTION });
    expect(asked[0]?.[0]).toBe('chat-1');
    // The chat ran 09:58-10:08 in London (GMT in November).
    expect(asked[0]?.[1]).toContain('between 09:58 and 10:08 (London time) on Saturday 28 November 2026');
  });

  it('writes nothing to the data folder, logs no text and sends nothing to Toolbox', async () => {
    const lines: string[] = [];
    const toolbox = fakeToolbox({});
    const time = service({
      fetch: toolbox.fetchFn,
      log: (l) => lines.push(l),
      ...listed,
      askChat: async () => SUGGESTION,
    });
    const id = (await time.day(DAY)).entries[0]?.id as string;
    const before = await snapshot(dataDir);
    const callsBefore = toolbox.calls.length;
    await time.suggest(DAY, id);
    expect(await snapshot(dataDir)).toEqual(before);
    expect(toolbox.calls.length).toBe(callsBefore);
    expect(lines.join('\n')).not.toContain('Rubber4Roofs pricing');
    // Confirming the day afterwards sends no trace of it either.
    await time.changeEntry(DAY, id, { workItemId: ITEM.id });
    await time.confirm(DAY);
    expect(JSON.stringify(toolbox.calls)).not.toContain('pricing page');
    expect(JSON.stringify([...(await snapshot(dataDir)).values()])).not.toContain('pricing page');
  });

  it('refuses a restricted project, a failed lookup, a personal chat, and a chat no longer listed', async () => {
    const places = new Map<string, ChatScope>([
      ['chat-1', { client: 'rubber4roofs', project: 'rubber4roofs/seo' }],
    ]);
    let asked = 0;
    const askChat = async () => {
      asked++;
      return SUGGESTION;
    };
    const refusedWith = async (deps: Partial<TimeServiceDeps>) => {
      rmSync(join(dataDir, 'time/days'), { recursive: true, force: true });
      const time = service({ fetch: fakeToolbox({}).fetchFn, ...listed, askChat, ...deps });
      const entry = (await time.day(DAY)).entries[0];
      const err = await time.suggest(DAY, entry?.id as string).catch((e: unknown) => e);
      return { allowed: entry?.suggestAllowed, err };
    };
    const restricted = await refusedWith({
      chatPlaces: { all: async () => places },
      projectRestricted: async () => true,
    });
    expect(restricted).toEqual({ allowed: false, err: { code: 'bad-request', message: SUGGEST_REFUSED } });
    const failing = await refusedWith({
      chatPlaces: { all: async () => places },
      projectRestricted: async () => {
        throw new Error('index unreadable');
      },
    });
    expect(failing.allowed).toBe(false);
    expect(failing.err).toMatchObject({ code: 'bad-request' });
    const open = await refusedWith({
      chatPlaces: { all: async () => places },
      projectRestricted: async () => false,
    });
    expect(open).toEqual({ allowed: true, err: { suggestion: SUGGESTION } });
    const gone = await refusedWith({ chatTitles: async () => new Map() });
    expect(gone).toEqual({ allowed: false, err: { code: 'bad-request', message: SUGGEST_NO_CHAT } });
    expect(asked).toBe(1);
  });

  it('a chat marked personal since (an edited entry stays) is never read', async () => {
    let personal = new Set<string>();
    let asked = 0;
    const time = service({
      fetch: fakeToolbox({}).fetchFn,
      ...listed,
      chatKinds: { personal: async () => personal },
      askChat: async () => {
        asked++;
        return SUGGESTION;
      },
    });
    const id = (await time.day(DAY)).entries[0]?.id as string;
    await time.changeEntry(DAY, id, { description: 'Kept' });
    personal = new Set(['chat-1']);
    const err = await time.suggest(DAY, id).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'bad-request', message: SUGGEST_REFUSED });
    expect(asked).toBe(0);
  });

  it("reads the chat's place now, not the one saved at capture: a later move to a restricted or personal project is refused", async () => {
    const moves: Array<[ChatScope, boolean]> = [
      [{ client: 'rubber4roofs', project: 'rubber4roofs/seo' }, true],
      [{ client: null, project: 'personal/me/diary' }, false],
    ];
    for (const [moved, restrictedProject] of moves) {
      rmSync(join(dataDir, 'time/days'), { recursive: true, force: true });
      const places = new Map<string, ChatScope>([['chat-1', { client: 'rubber4roofs', project: null }]]);
      let asked = 0;
      const time = service({
        fetch: fakeToolbox({}).fetchFn,
        chatTitles: async () => new Map([['chat-1', { customTitle: 'Homepage audit' }]]),
        chatPlaces: { all: async () => places },
        projectRestricted: async (key) => restrictedProject && key === moved.project,
        askChat: async () => {
          asked++;
          return SUGGESTION;
        },
      });
      const first = (await time.day(DAY)).entries[0];
      expect(first).toMatchObject({ suggestAllowed: true, hintAcceptable: true });
      const id = first?.id as string;
      // A time edit freezes the entry, so capture no longer updates its saved place.
      await time.changeEntry(DAY, id, { minutes: 30 });
      places.set('chat-1', moved);
      const after = (await time.day(DAY)).entries[0];
      // A move to a restricted or a personal project takes the title's one-click use away too (decision 32.4).
      expect(after).toMatchObject({ suggestAllowed: false, hintAcceptable: false });
      const err = await time.suggest(DAY, id).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: 'bad-request', message: SUGGEST_REFUSED });
      expect(asked).toBe(0);
    }
  });

  it("refuses when the chat's place can't be read now", async () => {
    let fail = false;
    let asked = 0;
    const places = new Map<string, ChatScope>([['chat-1', { client: 'rubber4roofs', project: null }]]);
    const time = service({
      fetch: fakeToolbox({}).fetchFn,
      chatTitles: async () => new Map([['chat-1', { customTitle: 'Homepage audit' }]]),
      projectRestricted: async () => false,
      chatPlaces: {
        all: async () => {
          if (fail) throw new Error('places unreadable');
          return places;
        },
      },
      askChat: async () => {
        asked++;
        return SUGGESTION;
      },
    });
    const id = (await time.day(DAY)).entries[0]?.id as string;
    await time.changeEntry(DAY, id, { minutes: 30 });
    // (Capture itself needs the places, so the day isn't read while they fail.)
    fail = true;
    expect(await time.suggest(DAY, id).catch((e: unknown) => e)).toMatchObject({
      code: 'bad-request',
      message: SUGGEST_REFUSED,
    });
    // A placed chat that no longer has a saved place counts as unknown too.
    fail = false;
    places.delete('chat-1');
    expect((await time.day(DAY)).entries[0]).toMatchObject({ suggestAllowed: false, hintAcceptable: false });
    expect(asked).toBe(0);
  });

  it('maps busy, too long, empty and other failures to plain messages, logging only the kind', async () => {
    const lines: string[] = [];
    let fail: unknown = null;
    let reply = SUGGESTION;
    const time = service({
      fetch: fakeToolbox({}).fetchFn,
      log: (l) => lines.push(l),
      ...listed,
      askChat: async () => {
        if (fail) throw fail;
        return reply;
      },
    });
    const id = (await time.day(DAY)).entries[0]?.id as string;
    const tryIt = () => time.suggest(DAY, id).catch((e: unknown) => e);
    fail = new ChatDraftError('busy', DRAFT_CHAT_BUSY);
    expect(await tryIt()).toEqual({ code: 'busy', message: DRAFT_CHAT_BUSY });
    fail = new ChatDraftError('internal', DRAFT_TOO_LONG);
    expect(await tryIt()).toEqual({ code: 'failed', message: SUGGEST_TOO_LONG });
    fail = new Error('the chat said something secret');
    expect(await tryIt()).toEqual({ code: 'failed', message: SUGGEST_FAILED });
    fail = null;
    reply = '  \n "" \n';
    expect(await tryIt()).toEqual({ code: 'failed', message: SUGGEST_FAILED });
    expect(lines.filter((l) => l.startsWith('A description suggestion failed'))).toEqual([
      'A description suggestion failed (busy).',
      'A description suggestion failed (internal).',
      'A description suggestion failed (internal).',
      'A description suggestion failed (empty).',
    ]);
    expect(lines.join('\n')).not.toContain('secret');
  });

  it('an unknown entry is not-found; a day out of range is refused', async () => {
    const time = service({ fetch: fakeToolbox({}).fetchFn, ...listed, askChat: async () => SUGGESTION });
    await time.day(DAY);
    expect(
      await time.suggest(DAY, '00000000-0000-4000-8000-00000000ffff').catch((e: unknown) => e),
    ).toMatchObject({
      code: 'not-found',
    });
    expect(await time.suggest('2026-12-01', 'x').catch((e: unknown) => e)).toMatchObject({
      code: 'bad-request',
    });
  });
});

describe('TimeService: following merges (plan 2026-11-29-time-monday-cortex)', () => {
  const OLD = 'eeeeeeeeeeeeeeeeeeeeeeee';
  const KEEP = 'ffffffffffffffffffffffff';
  const OLD_ITEM: WireWorkItem = { ...ITEM, id: OLD, name: 'HVAC: SEO', kind: 'project' };
  const KEEP_ITEM: WireWorkItem = { ...ITEM, id: KEEP, name: 'HVAC: Soc Med & Email', kind: 'project' };
  const conflict = { status: 409, json: { ok: false, code: 'conflict', problems: [] } };
  const posts = (calls: Call[]) =>
    calls.filter((c) => c.method === 'POST').map((c) => c.body as DaySubmission);
  const listCalls = (calls: Call[]) => calls.filter((c) => c.path === '/api/time/work-items');
  const dayFile = () =>
    JSON.parse(readFileSync(join(dataDir, TIME_DAYS_DIR, `${DAY}.json`), 'utf8')) as DayDraft;
  const linksFile = () => JSON.parse(readFileSync(join(dataDir, TIME_LINKS_FILE), 'utf8'));

  /**
   * A small Toolbox that keeps one stored day, refuses a stale base revision with a 409, maps a merged id
   * in a submission to its keeper, and lets an admin merge OLD into KEEP (bumping the day's revision).
   */
  function mergingToolbox(over: { submit?: (body: DaySubmission, n: number) => SubmitAnswer | null } = {}) {
    const state = { merged: false, listFails: false };
    let held: StoredDay = { personId: 'p', workDate: DAY, revision: 0, entries: [] };
    const keeper = (id: string | null) => (state.merged && id === OLD ? KEEP : id);
    const toolbox = fakeToolbox({
      workItems: () =>
        state.listFails
          ? { status: 500, json: { error: 'server_error' } }
          : state.merged
            ? { status: 200, json: { items: [KEEP_ITEM], merged: [{ from: OLD, into: KEEP }] } }
            : { status: 200, json: { items: [OLD_ITEM, KEEP_ITEM], merged: [] } },
      stored: () => held,
      submit: (body, n) => {
        const forced = over.submit?.(body, n);
        if (forced) return forced;
        if (body.baseRevision !== held.revision) return conflict;
        held = {
          ...held,
          revision: held.revision + 1,
          entries: body.entries.map((e) => ({
            ...e,
            workItemId: keeper(e.workItemId),
            personId: 'p',
            workDate: DAY,
            deleted: false,
          })),
        };
        return { status: 200, json: { ok: true, revision: held.revision, repeated: false } };
      },
    });
    return {
      ...toolbox,
      state,
      set: (day: StoredDay) => {
        held = day;
      },
      merge: () => {
        state.merged = true;
        held = {
          ...held,
          revision: held.revision + 1,
          entries: held.entries.map((e) => ({ ...e, workItemId: keeper(e.workItemId) })),
        };
      },
    };
  }

  /** The chat's client is linked to OLD, so capture puts the entry (values and captured) on it. */
  function linkToOld() {
    mkdirSync(join(dataDir, 'time'), { recursive: true });
    writeFileSync(
      join(dataDir, TIME_LINKS_FILE),
      JSON.stringify({ version: 1, projects: {}, clients: { rubber4roofs: OLD } }),
    );
  }

  /** A day confirmed once on OLD (revision 1). */
  async function confirmedOnOld(toolbox: ReturnType<typeof mergingToolbox>) {
    linkToOld();
    const time = service({ fetch: toolbox.fetchFn });
    const first = await time.day(DAY);
    const id = first.entries[0]?.id as string;
    expect(first.entries[0]?.values.workItemId).toBe(OLD);
    expect(await time.confirm(DAY)).toMatchObject({ outcome: 'confirmed' });
    return { time, id };
  }

  it('asks for tasks and merges; a failed fetch keeps the list and says it is stale', async () => {
    let fail = false;
    const toolbox = fakeToolbox({
      workItems: () =>
        fail
          ? { status: 500, json: { error: 'server_error' } }
          : { status: 200, json: { items: [ITEM], merged: [] } },
    });
    const time = service({ fetch: toolbox.fetchFn });
    expect(await time.workItems(true)).toMatchObject({ items: [ITEM], stale: false });
    expect(listCalls(toolbox.calls).map((c) => c.search)).toEqual(['?tasks=1']);
    fail = true;
    expect(await time.workItems(true)).toMatchObject({ items: [ITEM], stale: true });
    expect(JSON.parse(readFileSync(join(dataDir, TIME_WORK_ITEMS_FILE), 'utf8')).items).toEqual([ITEM]);
    fail = false;
    expect((await time.workItems(true)).stale).toBe(false);
  });

  it('a saved list from before tasks and merges still loads', async () => {
    const { parentId: _p, month: _m, ...old } = ITEM;
    mkdirSync(join(dataDir, 'time'), { recursive: true });
    writeFileSync(
      join(dataDir, TIME_WORK_ITEMS_FILE),
      JSON.stringify({ origin: ORIGIN, items: [old], fetchedAt: '2026-11-27T09:00:00.000Z' }),
    );
    const offline = service({ connected: false });
    expect(await offline.workItems(false)).toEqual({
      items: [ITEM],
      stale: false,
      fetchedAt: '2026-11-27T09:00:00.000Z',
    });
    const failing = service({
      fetch: fakeToolbox({ workItems: () => ({ status: 500, json: {} }) }).fetchFn,
    });
    expect(await failing.workItems(false)).toMatchObject({ items: [ITEM], stale: true });
  });

  it('after a fetch, saved days and links follow the merge, leaving the pending body, status and marks', async () => {
    const toolbox = mergingToolbox({ submit: (_b, n) => (n === 2 ? 'network' : null) });
    const { time, id } = await confirmedOnOld(toolbox);
    await time.changeEntry(DAY, id, { description: 'Posts' });
    // A send that didn't get through: its body still names OLD.
    expect(await time.confirm(DAY)).toMatchObject({ outcome: 'not-sent' });
    const before = dayFile();
    expect(before.pending?.body.entries[0]?.workItemId).toBe(OLD);

    toolbox.merge();
    await time.workItems(true);
    const after = dayFile();
    const [entry] = after.entries;
    expect(entry?.values.workItemId).toBe(KEEP);
    expect(entry?.confirmed?.workItemId).toBe(KEEP);
    expect(entry?.captured?.workItemId).toBe(KEEP);
    expect(after.pending).toEqual(before.pending);
    expect(after.status).toBe(before.status);
    expect(after.changes).toEqual(before.changes);
    expect(after.updatedAt).toBe(before.updatedAt);
    expect(entry?.edited).toEqual(before.entries[0]?.edited);
    expect(linksFile().clients).toEqual({ rubber4roofs: KEEP });
  });

  it('Friday 27 Nov: a merged day opens on the keeper with no Edited mark, and re-confirming sends nothing more', async () => {
    const toolbox = mergingToolbox();
    await confirmedOnOld(toolbox);
    toolbox.merge();
    // Cortex opened again (the list is fetched once per run).
    const time = service({ fetch: toolbox.fetchFn });
    const day = await time.day(DAY);
    expect(day.entries[0]).toMatchObject({ edited: [], workItemClosed: false });
    expect(day.entries[0]?.values.workItemId).toBe(KEEP);
    expect(day.status).toBe('confirmed');
    expect(day.confirmBlocked).toBeNull();

    const answer = await time.confirm(DAY);
    expect(answer).toMatchObject({ outcome: 'confirmed' });
    expect(answer.day).toMatchObject({ status: 'confirmed', revision: 2 });
    // The re-confirm got a 409 and found the day already as sent: nothing is sent again.
    expect(posts(toolbox.calls)).toHaveLength(2);
    expect(dayFile().pending).toBeNull();
  });

  it('a 409 from a merge made while Cortex was open fetches the list, then re-sends once with a new submissionId', async () => {
    const toolbox = mergingToolbox();
    const { time, id } = await confirmedOnOld(toolbox);
    await time.changeEntry(DAY, id, { description: 'Posts for December' });
    toolbox.merge();
    const listsBefore = listCalls(toolbox.calls).length;

    const answer = await time.confirm(DAY);
    expect(answer).toMatchObject({ outcome: 'confirmed' });
    expect(answer.day).toMatchObject({ status: 'confirmed', revision: 3 });
    expect(listCalls(toolbox.calls).length).toBe(listsBefore + 1);
    const sent = posts(toolbox.calls);
    expect(sent).toHaveLength(3);
    const [, refused, again] = sent;
    expect(refused?.baseRevision).toBe(1);
    expect(again?.baseRevision).toBe(2);
    expect(again?.submissionId).not.toBe(refused?.submissionId);
    expect(again?.changes).toEqual([]);
    expect(again?.entries[0]).toMatchObject({ workItemId: KEEP, description: 'Posts for December' });
    expect(answer.day.entries[0]).toMatchObject({ workItemClosed: false });
  });

  it('two windows confirming at once after a merge re-send only once', async () => {
    const toolbox = mergingToolbox();
    const { time: first, id } = await confirmedOnOld(toolbox);
    await first.changeEntry(DAY, id, { description: 'Posts for December' });
    toolbox.merge();

    // Hold both windows' first sends until both have gone, so their 409s overlap.
    const gate = { on: true, arrived: 0, release: [] as (() => void)[] };
    const gated = (async (input: string | URL | Request, init?: RequestInit) => {
      if (gate.on && init?.method === 'POST' && new URL(String(input)).pathname === '/api/time/days') {
        gate.arrived += 1;
        if (gate.arrived < 2) await new Promise<void>((r) => gate.release.push(r));
        else {
          gate.on = false;
          for (const r of gate.release) r();
        }
      }
      return toolbox.fetchFn(input, init);
    }) as typeof fetch;
    const time = service({ fetch: gated });

    const answers = await Promise.all([time.confirm(DAY), time.confirm(DAY)]);
    // The first confirm, both windows' refused sends, and one re-send: never a second re-send.
    expect(posts(toolbox.calls)).toHaveLength(4);
    expect(answers.map((a) => a.outcome)).toContain('confirmed');
    expect(answers.every((a) => a.outcome === 'confirmed' || a.outcome === 'not-sent')).toBe(true);
    const day = await time.day(DAY);
    expect(day).toMatchObject({ status: 'confirmed', revision: 3 });
    expect(dayFile().pending).toBeNull();
  });

  it('if the list cannot be fetched after the 409, it is an ordinary conflict', async () => {
    const toolbox = mergingToolbox();
    const { time, id } = await confirmedOnOld(toolbox);
    await time.changeEntry(DAY, id, { description: 'Posts for December' });
    toolbox.merge();
    toolbox.state.listFails = true;
    const answer = await time.confirm(DAY);
    expect(answer.outcome).toBe('conflict');
    expect(answer.day.status).toBe('conflict');
    expect(posts(toolbox.calls)).toHaveLength(2);
  });

  it('a second 409 is an ordinary conflict: it re-sends at most once', async () => {
    const toolbox = mergingToolbox({ submit: (_b, n) => (n >= 2 ? conflict : null) });
    const { time, id } = await confirmedOnOld(toolbox);
    await time.changeEntry(DAY, id, { description: 'Posts for December' });
    toolbox.merge();
    const answer = await time.confirm(DAY);
    expect(answer.outcome).toBe('conflict');
    expect(posts(toolbox.calls)).toHaveLength(3);
  });

  it('a day never confirmed (revision 0) is an ordinary conflict', async () => {
    const toolbox = mergingToolbox();
    linkToOld();
    const time = service({ fetch: toolbox.fetchFn });
    await time.day(DAY);
    // Elsewhere: the day was confirmed with nothing on it, then a merge went through.
    toolbox.set({ personId: 'p', workDate: DAY, revision: 1, entries: [] });
    toolbox.merge();
    const answer = await time.confirm(DAY);
    expect(answer.outcome).toBe('conflict');
    expect(posts(toolbox.calls)).toHaveLength(1);
  });

  it('a re-point while a send is in flight leaves the day confirmed on the keeper', async () => {
    const toolbox = mergingToolbox();
    // Run once, during the next send: after it lands in Toolbox and before its answer reaches Cortex.
    let duringSend: (() => Promise<void>) | null = null;
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const answer = await toolbox.fetchFn(input, init);
      const run = init?.method === 'POST' ? duringSend : null;
      if (run) {
        duringSend = null;
        await run();
      }
      return answer;
    }) as typeof fetch;
    linkToOld();
    const time = service({ fetch: fetchFn });
    const id = (await time.day(DAY)).entries[0]?.id as string;
    expect(await time.confirm(DAY)).toMatchObject({ outcome: 'confirmed' });
    await time.changeEntry(DAY, id, { description: 'Posts' });
    duringSend = async () => {
      toolbox.merge();
      await time.workItems(true);
      expect(dayFile().entries[0]?.values.workItemId).toBe(KEEP);
      expect(dayFile().pending?.body.entries[0]?.workItemId).toBe(OLD);
    };
    const answer = await time.confirm(DAY);
    expect(duringSend).toBeNull();
    expect(answer).toMatchObject({ outcome: 'confirmed' });
    const file = dayFile();
    expect(file.status).toBe('confirmed');
    expect(file.pending).toBeNull();
    expect(file.entries[0]?.values.workItemId).toBe(KEEP);
    expect(file.entries[0]?.confirmed?.workItemId).toBe(KEEP);
    expect(file.entries[0]?.edited).toEqual(['description']);
  });

  it('a work item picked from a screen left open on the closed item lands on the keeper', async () => {
    const toolbox = mergingToolbox();
    linkToOld();
    // Merged before this day held anything in Toolbox.
    toolbox.state.merged = true;
    const time = service({ fetch: toolbox.fetchFn });
    const day = await time.day(DAY);
    const id = day.entries[0]?.id as string;
    const changed = await time.changeEntry(DAY, id, { workItemId: OLD });
    expect(changed.entries[0]?.values.workItemId).toBe(KEEP);
    expect(linksFile().clients).toEqual({ rubber4roofs: KEEP });
    const added = await time.addEntry(DAY, {
      values: {
        startAt: '2026-11-28T15:00:00.000Z',
        minutes: 20,
        workItemId: OLD,
        description: 'Call',
        billable: true,
      },
    });
    expect(added.entries.map((e) => e.values.workItemId)).toEqual([KEEP, KEEP]);
  });
});

describe('TimeService: checking the connection in the background', () => {
  const FIVE_MIN = 5 * 60_000;
  const readCalls = (calls: Call[]) => calls.filter((c) => c.path.startsWith('/api/time/days/'));
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it('checks Toolbox with a day read, at most once every five minutes', async () => {
    let at = NOW.getTime();
    const toolbox = fakeToolbox({});
    const time = service({ fetch: toolbox.fetchFn, now: () => new Date(at) });
    await time.status();
    await settle();
    expect(readCalls(toolbox.calls)).toHaveLength(1);
    await time.status();
    at += FIVE_MIN - 1000;
    await time.status();
    await settle();
    expect(readCalls(toolbox.calls)).toHaveLength(1);
    at += 1000;
    await time.status();
    await settle();
    expect(readCalls(toolbox.calls)).toHaveLength(2);
  });

  it('never makes the answer wait for Toolbox', async () => {
    let release: () => void = () => {};
    const slow = (async () => {
      await new Promise<void>((r) => {
        release = r;
      });
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    const time = service({ fetch: slow });
    const answer = await time.status();
    expect(answer.connection.state).toBe('connected');
    release();
  });

  it('marks the connection lost when Toolbox answers 401', async () => {
    const denied = (async () => new Response('{}', { status: 401 })) as typeof fetch;
    const time = service({ fetch: denied });
    expect((await time.status()).connection.state).toBe('connected');
    await settle();
    expect((await time.status()).connection.state).toBe('lost');
  });

  it('changes nothing on a server error or a network failure', async () => {
    for (const fetchFn of [
      (async () => new Response('{}', { status: 500 })) as typeof fetch,
      (async () => {
        throw new TypeError('fetch failed');
      }) as typeof fetch,
    ]) {
      const time = service({ fetch: fetchFn });
      await time.status();
      await settle();
      expect((await time.status()).connection.state).toBe('connected');
    }
  });

  it('does not check Toolbox when not connected', async () => {
    const toolbox = fakeToolbox({});
    const time = service({ connected: false, fetch: toolbox.fetchFn });
    await time.status();
    await settle();
    expect(toolbox.calls).toHaveLength(0);
  });

  it('takes the interval from the deps', async () => {
    const toolbox = fakeToolbox({});
    const time = service({ fetch: toolbox.fetchFn, connectionCheckMs: 0 });
    await time.status();
    await settle();
    await time.status();
    await settle();
    expect(readCalls(toolbox.calls).length).toBeGreaterThanOrEqual(2);
  });
});

// Plan 2026-12-09-cortex-projects-in-toolbox: "Add to Toolbox" (decisions 3, 5, 6 and 14) and the fill-in (12).
describe('TimeService: add a Cortex project to Toolbox', () => {
  const KEY = 'acme/web';
  const ADDED: WireWorkItem = {
    id: 'ffffffffffffffffffffffff',
    name: 'Website rebuild',
    kind: 'project',
    cortexKey: KEY,
    clientId: 'c1',
    parentId: null,
    month: null,
    clientName: 'Acme',
  };
  const brain = {
    projectTitle: async (key: string) =>
      key === KEY || key === 'the-digital-stride/ops' ? 'Website rebuild' : null,
    projectRestricted: async () => false,
    clientNames: async () => new Map([['acme', 'Acme']]),
  };
  /** A Toolbox that adds the item: the list holds it once it has been added. */
  function adding(over: { item?: WireWorkItem; created?: boolean; listFails?: boolean } = {}) {
    let added = false;
    return fakeToolbox({
      workItems: () =>
        added && over.listFails
          ? { status: 500, json: {} }
          : { status: 200, json: { items: added ? [ITEM, over.item ?? ADDED] : [ITEM], merged: [] } },
      cortexProject: () => {
        added = true;
        return { status: 200, json: { item: over.item ?? ADDED, created: over.created ?? true } };
      },
    });
  }
  const posts = (toolbox: ReturnType<typeof fakeToolbox>) =>
    toolbox.calls.filter((c) => c.path === '/api/time/cortex-projects');

  it('refuses a key it cannot read, a personal project and a restricted one, before any Toolbox call', async () => {
    const toolbox = adding();
    const time = service({ fetch: toolbox.fetchFn, ...brain });
    await expect(time.projectItem({ project: 'Not a key' })).rejects.toMatchObject({ code: 'bad-request' });
    await expect(time.projectItem({ project: 'personal/notes' })).rejects.toMatchObject({
      code: 'bad-request',
    });
    const restricted = service({ fetch: toolbox.fetchFn, ...brain, projectRestricted: async () => true });
    await expect(restricted.projectItem({ project: KEY })).rejects.toMatchObject({ code: 'bad-request' });
    // Failing closed: no check, or a check that fails, counts as restricted.
    const { projectRestricted: _r, ...noCheck } = brain;
    await expect(
      service({ fetch: toolbox.fetchFn, ...noCheck }).projectItem({ project: KEY }),
    ).rejects.toMatchObject({
      code: 'bad-request',
    });
    const failing = service({
      fetch: toolbox.fetchFn,
      ...brain,
      projectRestricted: async () => {
        throw new Error('unreadable card');
      },
    });
    await expect(failing.projectItem({ project: KEY })).rejects.toMatchObject({ code: 'bad-request' });
    expect(posts(toolbox)).toEqual([]);
  });

  it('refuses a key whose card is personal (or unreadable) by projectSpace, before any Toolbox call', async () => {
    const toolbox = adding();
    const spaces: string[] = [];
    const personal = service({
      fetch: toolbox.fetchFn,
      ...brain,
      projectSpace: async (key: string) => {
        spaces.push(key);
        return 'personal';
      },
    });
    await expect(personal.projectItem({ project: KEY })).rejects.toMatchObject({
      code: 'bad-request',
      message: expect.stringMatching(/personal/i),
    });
    expect(spaces).toEqual([KEY]);
    const failing = service({
      fetch: toolbox.fetchFn,
      ...brain,
      projectSpace: async () => {
        throw new Error('unreadable card');
      },
    });
    await expect(failing.projectItem({ project: KEY })).rejects.toMatchObject({
      code: 'bad-request',
      message: expect.stringMatching(/personal/i),
    });
    expect(posts(toolbox)).toEqual([]);
    const client = service({ fetch: toolbox.fetchFn, ...brain, projectSpace: async () => 'client' });
    expect((await client.projectItem({ project: KEY })).workItemId).toBe(ADDED.id);
    expect(posts(toolbox)).toHaveLength(1);
  });

  it('refuses a project with no title, and when Toolbox is not connected, before any call', async () => {
    const toolbox = adding();
    const time = service({ fetch: toolbox.fetchFn, ...brain });
    await expect(time.projectItem({ project: 'acme/unknown' })).rejects.toMatchObject({
      code: 'bad-request',
    });
    rmSync(dataDir, { recursive: true, force: true });
    mkdirSync(dataDir, { recursive: true });
    const offline = service({ connected: false, fetch: toolbox.fetchFn, ...brain });
    await expect(offline.projectItem({ project: KEY })).rejects.toMatchObject({ code: 'bad-request' });
    expect(posts(toolbox)).toEqual([]);
  });

  it('sends the title from the brain, never a name from the request, with the kind and the client name', async () => {
    const toolbox = adding();
    const time = service({ fetch: toolbox.fetchFn, ...brain });
    await time.projectItem({ project: KEY, name: 'Made up', kind: 'internal' } as unknown as {
      project: string;
    });
    expect(posts(toolbox)[0]?.body).toEqual({
      cortexKey: KEY,
      name: 'Website rebuild',
      kind: 'project',
      clientName: 'Acme',
    });
  });

  it('cleans hidden characters out of the client name, which is only a hint, so Toolbox never refuses the add for it', async () => {
    const toolbox = adding();
    const time = service({
      fetch: toolbox.fetchFn,
      ...brain,
      clientNames: async () => new Map([['acme', 'Acme\u{200b} Ltd\n']]),
    });
    await time.projectItem({ project: KEY });
    expect(posts(toolbox)[0]?.body).toMatchObject({ clientName: 'Acme Ltd' });
  });

  it("the agency's own projects go as internal; a client with no name goes as null", async () => {
    const toolbox = fakeToolbox({
      cortexProject: () => ({
        status: 200,
        json: { item: { ...ADDED, cortexKey: 'the-digital-stride/ops', kind: 'internal' }, created: true },
      }),
    });
    const time = service({ fetch: toolbox.fetchFn, ...brain });
    await time.projectItem({ project: 'the-digital-stride/ops' });
    expect(posts(toolbox)[0]?.body).toEqual({
      cortexKey: 'the-digital-stride/ops',
      name: 'Website rebuild',
      kind: 'internal',
      clientName: null,
    });
  });

  it('answers the item, the list fetched again, and a plain message', async () => {
    const toolbox = adding();
    const time = service({ fetch: toolbox.fetchFn, ...brain });
    await time.workItems(false);
    const answer = await time.projectItem({ project: KEY });
    expect(answer.workItemId).toBe(ADDED.id);
    expect(answer.message).toBe('Added Website rebuild to Toolbox.');
    expect(answer.workItems.items.map((w) => w.id)).toEqual([ITEM.id, ADDED.id]);
    expect(answer.workItems.stale).toBe(false);
    const order = toolbox.calls.map((c) => c.path).filter((p) => p !== '/api/time/days/2026-11-28');
    expect(order.slice(-2)).toEqual(['/api/time/cortex-projects', '/api/time/work-items']);
  });

  it('says when it was already there, and when Toolbox found no client for it', async () => {
    const again = service({ fetch: adding({ created: false }).fetchFn, ...brain });
    expect((await again.projectItem({ project: KEY })).message).toBe(
      'Website rebuild is already in Toolbox.',
    );
    const noClient = service({ fetch: adding({ item: { ...ADDED, clientName: null } }).fetchFn, ...brain });
    expect((await noClient.projectItem({ project: KEY })).message).toBe(
      'Added Website rebuild to Toolbox. It has no client yet: an admin can set one in Toolbox.',
    );
  });

  it('keeps the new item in the list when fetching the list again fails', async () => {
    const time = service({ fetch: adding({ listFails: true }).fetchFn, ...brain });
    await time.workItems(false);
    const answer = await time.projectItem({ project: KEY });
    expect(answer.workItems.items.map((w) => w.id)).toContain(ADDED.id);
    expect(answer.workItems.stale).toBe(true);
  });

  it.each([
    [
      { status: 404, json: { error: 'Not found' } },
      'Toolbox needs an update before projects can be added from Cortex.',
    ],
    [
      { status: 403, json: { error: 'forbidden', message: 'x' } },
      "Your Toolbox account can't add work items. Ask a Toolbox admin.",
    ],
    [
      { status: 409, json: { error: 'refused', message: 'That work item is archived in Toolbox.' } },
      'That work item is archived in Toolbox.',
    ],
    ['network' as const, "Not added: Toolbox couldn't be reached. Try again."],
    [{ status: 500, json: {} }, 'Not added: Toolbox had a problem. Try again.'],
    [{ status: 429, json: {} }, 'Not added: Toolbox is busy. Try again in a few minutes.'],
  ])('maps a Toolbox answer to a plain message (%j)', async (answer, message) => {
    const time = service({ fetch: fakeToolbox({ cortexProject: () => answer }).fetchFn, ...brain });
    await expect(time.projectItem({ project: KEY })).rejects.toEqual({ code: 'bad-request', message });
  });

  it('offers Add on a Log time entry with no work item, then fills it in once the project is in Toolbox', async () => {
    const toolbox = adding();
    const time = service({
      fetch: toolbox.fetchFn,
      ...brain,
      readTranscripts: async () => ({ chats: [], notes: [] }),
    });
    const logged = await time.logTime({
      date: DAY,
      start: '11:00',
      minutes: 30,
      description: 'Wireframes',
      workItemId: null,
      project: KEY,
    });
    expect(logged.day.entries[0]).toMatchObject({
      project: KEY,
      projectAddable: true,
      placeLabel: 'Website rebuild',
    });
    await time.projectItem({ project: KEY });
    const day = await time.day(DAY);
    expect(day.entries[0]).toMatchObject({
      certainty: 'certain',
      values: { workItemId: ADDED.id, billable: true },
      edited: [],
      projectAddable: false,
    });
    const saved = JSON.parse(readFileSync(join(dataDir, TIME_DAYS_DIR, `${DAY}.json`), 'utf8')) as DayDraft;
    expect(saved.entries[0]?.values.workItemId).toBe(ADDED.id);
    // No change recorded beyond the create: the fill-in is not the person's edit.
    expect(saved.changes.map((c) => c.action)).toEqual(['create']);
  });

  it('Refresh fills in too', async () => {
    const toolbox = adding();
    const time = service({
      fetch: toolbox.fetchFn,
      ...brain,
      readTranscripts: async () => ({ chats: [], notes: [] }),
    });
    await time.logTime({
      date: DAY,
      start: '11:00',
      minutes: 30,
      description: 'x',
      workItemId: null,
      project: KEY,
    });
    await time.projectItem({ project: KEY });
    expect((await time.refresh(DAY)).entries[0]?.values.workItemId).toBe(ADDED.id);
  });

  it('Refresh never fills in on a confirmed day', async () => {
    const toolbox = adding();
    const time = service({
      fetch: toolbox.fetchFn,
      ...brain,
      readTranscripts: async () => ({ chats: [], notes: [] }),
    });
    await time.logTime({
      date: DAY,
      start: '11:00',
      minutes: 30,
      description: 'x',
      workItemId: null,
      project: KEY,
    });
    await time.confirm(DAY).catch(() => undefined);
    await time.projectItem({ project: KEY });
    const after = await time.refresh(DAY);
    expect(after.revision).toBeGreaterThan(0);
    expect(after.entries[0]?.values.workItemId).toBeNull();
  });
});

// ─── Task records (plan docs/plans/2026-12-10-task-records-in-my-day.md) ───────────────────────────────

describe('TimeService: task records', () => {
  const FACTS = { title: 'Call Acme', project: 'acme/web' };
  const NOTE = { taskId: 'call-acme.md', how: 'opened' as const };
  const titles = async (key: string) => (key === 'acme/web' ? 'Acme website' : null);
  const facts =
    (map: Record<string, { title: string; project: string | null } | null>) => async (id: string) =>
      map[id] ?? null;
  const tasksDir = () => join(dataDir, TIME_TASKS_DIR);

  it('notes a project task on today, London time, and the day shows it with the project name', async () => {
    const time = service({
      fetch: fakeToolbox({}).fetchFn,
      projectTitle: titles,
      taskFacts: facts({ 'call-acme.md': FACTS }),
    });
    expect(await time.noteTask(NOTE)).toEqual({ noted: true });
    const file = JSON.parse(readFileSync(join(tasksDir(), `${DAY}.json`), 'utf8'));
    expect(file.records).toHaveLength(1);
    expect((await time.day(DAY)).taskRecords).toEqual([
      {
        taskId: 'call-acme.md',
        title: 'Call Acme',
        project: 'acme/web',
        projectLabel: 'Acme website',
        how: 'opened',
        at: NOW.toISOString(),
      },
    ]);
  });

  it('notes on the London day: 23:30 UTC in summer is the next day', async () => {
    const summer = new Date('2026-07-01T23:30:00.000Z');
    const time = service({
      fetch: fakeToolbox({}).fetchFn,
      now: () => summer,
      taskFacts: facts({ 'call-acme.md': FACTS }),
    });
    expect(await time.noteTask(NOTE)).toEqual({ noted: true });
    expect(readdirSync(tasksDir())).toEqual(['2026-07-02.json']);
  });

  it('answers noted: false, and notes nothing, for an unknown task, no project, or no or failing facts', async () => {
    const cases: Array<Partial<TimeServiceDeps>> = [
      { taskFacts: facts({}) },
      { taskFacts: facts({ 'call-acme.md': { title: 'Call Acme', project: null } }) },
      { taskFacts: facts({ 'call-acme.md': { title: 'Call Acme', project: 'personal/ian' } }) },
      {},
      {
        taskFacts: async () => {
          throw new Error('brain unreadable');
        },
      },
    ];
    for (const over of cases) {
      const time = service({ fetch: fakeToolbox({}).fetchFn, ...over });
      expect(await time.noteTask(NOTE)).toEqual({ noted: false });
      expect((await time.day(DAY)).taskRecords).toEqual([]);
    }
    expect(existsSync(tasksDir())).toBe(false);
  });

  it('refuses a request that is not exactly a task note', async () => {
    const time = service({ fetch: fakeToolbox({}).fetchFn, taskFacts: facts({ 'call-acme.md': FACTS }) });
    const bad: unknown[] = [
      null,
      'call-acme.md',
      [],
      { taskId: 'call-acme.md' },
      { ...NOTE, how: 'peeked' },
      { ...NOTE, title: 'Planted' },
      { ...NOTE, taskId: '../secrets.md' },
      { ...NOTE, taskId: 'call-acme.txt' },
      { ...NOTE, taskId: '.hidden.md' },
      { ...NOTE, taskId: 'a/b.md' },
      { ...NOTE, taskId: 5 },
      { ...NOTE, taskId: `${'a'.repeat(TASK_RECORD_ID_MAX - 2)}.md` },
    ];
    for (const req of bad) {
      await expect(time.noteTask(req as NoteTaskRequest)).rejects.toMatchObject({ code: 'bad-request' });
    }
    const longest = `${'a'.repeat(TASK_RECORD_ID_MAX - 3)}.md`;
    const ok = service({ fetch: fakeToolbox({}).fetchFn, taskFacts: facts({ [longest]: FACTS }) });
    expect(await ok.noteTask({ taskId: longest, how: 'created' })).toEqual({ noted: true });
  });

  it('time logged from the task takes its record off the day; deleting that time brings it back', async () => {
    const time = service({ fetch: fakeToolbox({}).fetchFn, taskFacts: facts({ 'call-acme.md': FACTS }) });
    await time.noteTask(NOTE);
    const logged = await time.logTime({
      date: DAY,
      start: null,
      minutes: 20,
      description: 'Call',
      workItemId: null,
      project: 'acme/web',
      taskId: 'call-acme.md',
    });
    expect(logged.day.taskRecords).toEqual([]);
    const draft = JSON.parse(readFileSync(join(dataDir, TIME_DAYS_DIR, `${DAY}.json`), 'utf8')) as DayDraft;
    expect(draft.entries.find((e) => e.id === logged.entryId)?.taskId).toBe('call-acme.md');
    const after = await time.deleteEntry(DAY, logged.entryId, {});
    expect(after.taskRecords.map((r) => r.taskId)).toEqual(['call-acme.md']);
  });

  it('removes a record from a day, safely repeated, and noting the task again brings it back', async () => {
    let clock = NOW.getTime();
    const time = service({
      fetch: fakeToolbox({}).fetchFn,
      now: () => new Date(clock),
      taskFacts: facts({ 'call-acme.md': FACTS }),
    });
    await time.noteTask(NOTE);
    const opened = await time.day(DAY);
    expect(opened.taskRecords).toHaveLength(1);
    const removed = await time.removeTaskRecord(DAY, { taskId: 'call-acme.md' });
    expect(removed.taskRecords).toEqual([]);
    // The rest of the day is answered as it was.
    const { taskRecords: _a, ...rest } = removed;
    const { taskRecords: _b, ...was } = opened;
    expect(rest).toEqual(was);
    expect((await time.removeTaskRecord(DAY, { taskId: 'call-acme.md' })).taskRecords).toEqual([]);
    expect((await time.removeTaskRecord(DAY, { taskId: 'never-noted.md' })).taskRecords).toEqual([]);
    clock += 30 * 60_000;
    await time.noteTask(NOTE);
    expect((await time.day(DAY)).taskRecords).toMatchObject([
      { taskId: 'call-acme.md', at: new Date(clock).toISOString() },
    ]);
  });

  it('refuses a remove for a day out of range or a request that is not one', async () => {
    const time = service({ fetch: fakeToolbox({}).fetchFn });
    await expect(time.removeTaskRecord('2026-11-29', { taskId: 'a.md' })).rejects.toMatchObject({
      code: 'bad-request',
    });
    for (const req of [null, {}, { taskId: 5 }, { taskId: 'a.md', extra: 1 }]) {
      await expect(time.removeTaskRecord(DAY, req as RemoveTaskRecordRequest)).rejects.toMatchObject({
        code: 'bad-request',
      });
    }
  });

  it('records never change the totals, gaps, entries or whether Confirm can be pressed', async () => {
    for (const connected of [true, false]) {
      rmSync(dataDir, { recursive: true, force: true });
      mkdirSync(dataDir, { recursive: true });
      const time = service({
        connected,
        fetch: fakeToolbox({}).fetchFn,
        taskFacts: facts({ 'call-acme.md': FACTS }),
      });
      const { taskRecords: none, ...before } = await time.day(DAY);
      await time.noteTask(NOTE);
      const { taskRecords: some, ...after } = await time.day(DAY);
      expect(none).toEqual([]);
      expect(some).toHaveLength(1);
      expect(after).toEqual(before);
    }
  });

  it('a records file that cannot be read never fails the day: it answers no records', async () => {
    mkdirSync(join(dataDir, 'time'), { recursive: true });
    // A file where the folder should be: every read and write of the records fails.
    writeFileSync(join(dataDir, TIME_TASKS_DIR), 'not a folder');
    const time = service({ fetch: fakeToolbox({}).fetchFn, taskFacts: facts({ 'call-acme.md': FACTS }) });
    expect(await time.noteTask(NOTE)).toEqual({ noted: false });
    const day = await time.day(DAY);
    expect(day.entries).toHaveLength(1);
    expect(day.taskRecords).toEqual([]);
  });

  it('a records file that is damaged is set aside, and the day answers no records', async () => {
    mkdirSync(join(dataDir, TIME_TASKS_DIR), { recursive: true });
    writeFileSync(join(dataDir, TIME_TASKS_DIR, `${DAY}.json`), '{ not json');
    const time = service({ fetch: fakeToolbox({}).fetchFn });
    expect((await time.day(DAY)).taskRecords).toEqual([]);
    expect(readdirSync(join(dataDir, TIME_TASKS_DIR))[0]).toMatch(/\.bad-\d+$/);
  });

  it('deletes records files older than the earliest day My day offers when a task is noted', async () => {
    const dir = join(dataDir, TIME_TASKS_DIR);
    mkdirSync(dir, { recursive: true });
    const { earliest } = await service({ fetch: fakeToolbox({}).fetchFn }).status();
    const older = '2026-09-26';
    expect(older < earliest).toBe(true);
    for (const date of [older, earliest]) {
      writeFileSync(join(dir, `${date}.json`), JSON.stringify({ version: 1, workDate: date, records: [] }));
    }
    const time = service({ fetch: fakeToolbox({}).fetchFn, taskFacts: facts({ 'call-acme.md': FACTS }) });
    await time.noteTask(NOTE);
    expect(readdirSync(dir).sort()).toEqual([`${earliest}.json`, `${DAY}.json`]);
  });
});
