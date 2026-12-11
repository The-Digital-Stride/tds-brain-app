/**
 * My day (plan docs/plans/2026-11-28-time-my-day.md): the `TimeService` the routes and the loopback
 * callback use. It joins the Toolbox connection (connect, connection, toolbox-client, token-store) to the
 * day engine (day-store, changes, submit, links, chat-blocks, transcript-times, merge-capture, day-view).
 *
 * Every change to a day is a pure function applied inside the day store's queue (`update`), so two
 * requests for one day can't interleave. Slow work (Toolbox, transcripts) happens before, outside the queue.
 * Nothing here logs entry text, tokens, codes or submission bodies.
 */

import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ChatScope } from '../../shared/chat-places-contract.ts';
import type { AppSettings } from '../../shared/install-contract.ts';
import { parseProjectKey } from '../../shared/projects.ts';
import { INTERNAL_CLIENT, type ProjectKey } from '../../shared/projects-contract.ts';
import {
  type AddEntryRequest,
  type ChatInput,
  type ChatPlace,
  type ConfirmAnswer,
  type ConnectionState,
  type DayDraft,
  type DayResult,
  type DaySubmission,
  type DayView,
  type DraftEntry,
  type EntryDeleteQuery,
  type EntryPatchRequest,
  type LogTimeAnswer,
  type LogTimeRequest,
  MAX_CHANGE_AGE_DAYS,
  type NoteTaskAnswer,
  type NoteTaskRequest,
  type ProjectItemAnswer,
  type ProjectItemRequest,
  type ProjectLinkRequest,
  type ProjectLinksAnswer,
  type RemoveTaskRecordRequest,
  type StoredDay,
  TASK_RECORD_ID_MAX,
  type TaskFacts,
  type TaskRecordView,
  TIME_WORK_ITEMS_FILE,
  type TimeLinksFile,
  type TimeService,
  type TimeServiceError,
  type TimeStatus,
  type TokenStore,
  type ToolboxCall,
  type WireMerge,
  type WireWorkItem,
  type WorkItemsAnswer,
} from '../../shared/time-contract.ts';
import { ChatDraftError, DRAFT_TOO_LONG } from '../engine/chat-summary.ts';
import { addEntry, defaultBillable, deleteEntry, type EditResult, editEntry } from './changes.ts';
import { chatBlocks } from './chat-blocks.ts';
import type { ChatTitleSource } from './chat-titles.ts';
import { createConnectFlow } from './connect.ts';
import { createConnection } from './connection.ts';
import { createDayStore, emptyDraft, isWorkDate, londonDate } from './day-store.ts';
import { type DayViewOptions, dayView, suggestAllowed } from './day-view.ts';
import { applyRemember, assign, createLinksStore, emptyLinks, fillUnassigned } from './links.ts';
import { type CaptureBlock, canAutoRefresh, mergeCapture } from './merge-capture.ts';
import { buildMergeMap, type MergeMap, NO_MERGES, repointDraft, repointId, repointLinks } from './repoint.ts';
import {
  adoptForResend,
  adoptLanded,
  adoptStoredDay,
  applyResult,
  buildSubmission,
  markPending,
  mergeOnlyConflict,
} from './submit.ts';
import { buildSuggestPrompt, parseSuggestion } from './suggest.ts';
import { createTaskRecordStore, noteRecord, removeRecord, shownRecords } from './task-records.ts';
import { checkLogTime, createTimer, rememberableItem } from './timer.ts';
import { createKeychainTokenStore } from './token-store.ts';
import { createToolboxClient } from './toolbox-client.ts';
import { createTranscriptReader, type TranscriptTimes } from './transcript-times.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

const MSG_NO_ADDRESS = 'Set the Toolbox address in Settings first.';
const MSG_BAD_ADDRESS =
  "That isn't an address Cortex can use. Use https://… or http://localhost:<port>, with no path.";
const MSG_ENV_ADDRESS =
  "The Toolbox address is set on this Mac by TDS_TOOLBOX_URL, so it can't be changed here.";
const MSG_BAD_DAY = 'Pick a day from the last 62 days, up to today.';
const MSG_NOT_CONNECTED = 'Connect to Toolbox to confirm this day.';
const MSG_NOT_SENT = 'Not sent. Your day is kept on this Mac; try again.';
const MSG_SENT_ELSEWHERE =
  'This day was being sent from another window at the same time. Check it, then confirm again if needed.';
export const SUGGEST_FAILED = "Claude couldn't suggest a description this time. Try again.";
export const SUGGEST_TOO_LONG = 'This chat is too long for Claude to read. Type the description yourself.';
export const SUGGEST_NO_CHAT = "This entry's chat isn't in Cortex any more, so Claude can't read it.";
export const SUGGEST_REFUSED =
  'This chat is personal or in a restricted project, so type the description yourself.';
const MSG_NO_ENTRY = "That entry isn't in this day any more.";
// Task records (plan 2026-12-10-task-records-in-my-day).
const MSG_BAD_TASK = 'That task was not understood.';
/** A TDS task's file name, as Log time and the task panel send it (contract section 5c). */
const TASK_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;
const isTaskFile = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= TASK_RECORD_ID_MAX && TASK_FILE.test(v);
/** The object has exactly these keys. */
const hasExactKeys = (v: unknown, keys: readonly string[]): v is Record<string, unknown> =>
  typeof v === 'object' &&
  v !== null &&
  !Array.isArray(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k));
const NOT_SENT_BY_KIND: Record<string, string> = {
  network: "Not sent: Toolbox couldn't be reached. Your day is kept on this Mac; try again.",
  server: 'Not sent: Toolbox had a problem. Your day is kept on this Mac; try again.',
  'rate-limited': 'Not sent: Toolbox is busy. Try again in a few minutes.',
  off: "Not sent: Toolbox's time tool is switched off. Your day is kept on this Mac.",
  forbidden: "Toolbox didn't let this account confirm time.",
  'too-large': 'Not sent: the day is too large for Toolbox. Remove or shorten some entries.',
};

// "Add to Toolbox" (plan 2026-12-09-cortex-projects-in-toolbox, decisions 5, 6 and 14).
const MSG_ADD_UNKNOWN = 'That project was not understood.';
const MSG_ADD_PERSONAL = "A personal project can't be added to Toolbox.";
const MSG_ADD_RESTRICTED =
  "This project is restricted, so it can't be added to Toolbox from Cortex. Ask a Toolbox admin.";
const MSG_ADD_NO_TITLE = "That project isn't in Cortex any more, so it can't be added to Toolbox.";
const MSG_ADD_NOT_CONNECTED = 'Connect to Toolbox first, then add the project.';
const MSG_ADD_NO_CLIENT = ' It has no client yet: an admin can set one in Toolbox.';
const NOT_ADDED_BY_KIND: Record<string, string> = {
  off: 'Toolbox needs an update before projects can be added from Cortex.',
  forbidden: "Your Toolbox account can't add work items. Ask a Toolbox admin.",
  unauthorised: MSG_ADD_NOT_CONNECTED,
  network: "Not added: Toolbox couldn't be reached. Try again.",
  server: 'Not added: Toolbox had a problem. Try again.',
  'rate-limited': 'Not added: Toolbox is busy. Try again in a few minutes.',
  'too-large': 'Not added: Toolbox had a problem. Try again.',
  error: "Not added: Toolbox didn't accept this project. An admin can add it on Toolbox's Work items page.",
};
/** Toolbox's limit on a work item's name. */
const MAX_ITEM_NAME = 200;

/** A project title as a work item name: one line, no control characters, within Toolbox's limit. */
function itemName(title: string): string {
  const flat = title
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.length > MAX_ITEM_NAME ? flat.slice(0, MAX_ITEM_NAME).trimEnd() : flat;
}

/** The parts of a chat-places / chat-kinds store this service reads. */
export interface TimeServiceDeps {
  dataDir: string;
  brainRoot: string;
  env: Record<string, string | undefined>;
  /** The port Cortex listens on (Toolbox sends the browser back here). */
  port: number;
  personName: () => Promise<string | null>;
  readSettings: () => AppSettings;
  mergeSettings: (patch: AppSettings) => void;
  chatPlaces: { all(): Promise<Map<string, ChatScope>> };
  chatKinds: { personal(): Promise<Set<string>> };
  projectTitle: (key: ProjectKey) => Promise<string | null>;
  /**
   * Decision 32 and A: the chats Cortex still lists (sdkSessionId → what its title is made from), from
   * Claude Code's sessions list. Read only to show a title hint and open the chat; nothing from it is stored,
   * logged or sent. Absent or failing: no hints, no chat links.
   */
  chatTitles?: () => Promise<Map<string, ChatTitleSource>>;
  /** A project card says `visibility: restricted`. Absent or failing counts as restricted (no one-click use). */
  projectRestricted?: (key: ProjectKey) => Promise<boolean>;
  /**
   * The space of the card a key resolves to. A key can resolve through a moved-project alias, so the key's own
   * first part isn't proof the card isn't personal. Failing counts as personal ("Add to Toolbox" is refused).
   */
  projectSpace?: (key: ProjectKey) => Promise<'client' | 'personal' | 'legacy' | null>;
  clientNames: () => Promise<Map<string, string>>;
  /**
   * Task records (plan 2026-12-10-task-records-in-my-day, decision 5): what the brain says of an open TDS task
   * the person may see, read on the server so a web page can't plant a title or project
   * (`createTaskFacts` in server/time/task-facts.ts). Absent, failing or null: nothing is noted.
   */
  taskFacts?: (taskId: string) => Promise<TaskFacts | null>;
  /**
   * Decision 33: one answer from a side copy of a chat (`ChatSummaryService.ask` in
   * server/engine/chat-summary.ts), only when the person presses "Suggest from chat". Throws ChatDraftError.
   * Absent: a suggestion fails with a plain message.
   */
  askChat?: (chatId: string, prompt: string) => Promise<string>;
  openBrowser: (url: string) => void;
  /** Tests. */
  tokens?: TokenStore;
  fetch?: typeof fetch;
  readTranscripts?: (brainRoot: string, workDate: string) => Promise<TranscriptTimes>;
  now?: () => Date;
  newId?: () => string;
  log?: (line: string) => void;
  /** Timer heartbeat period in ms (tests pass 0 to turn it off). */
  timerHeartbeatMs?: number;
  /** How often `status` checks in the background that Toolbox still accepts the connection (default 5 minutes). */
  connectionCheckMs?: number;
}

/** A connected status checks Toolbox at most this often, so a revoked or expired connection is noticed. */
export const CONNECTION_CHECK_MS = 5 * 60_000;

/**
 * The Toolbox connection, for Share with client (plan 2026-12-07-share-with-clients, decision 9): one Connect for
 * both, so sharing uses this connection's origin, Keychain token and lost handling rather than a second copy.
 */
export interface ToolboxAccess {
  state(): ConnectionState;
  /** The address in use, when a live (unexpired) connection for it is on file. */
  connectedOrigin(): string | null;
  tokens: TokenStore;
  /** A 401 or a missing Keychain item: the same clean-up My day's own calls do. */
  markLost(cause: 'unauthorised' | 'missing-token'): Promise<void>;
}

export type TimeServiceWithToolbox = TimeService & { toolbox: ToolboxAccess };

function serviceError(code: TimeServiceError['code'], message: string): TimeServiceError {
  return { code, message };
}

const isPersonalProject = (place: ChatPlace | null): boolean =>
  !!place?.project && place.project.startsWith('personal/');

export function createTimeService(deps: TimeServiceDeps): TimeServiceWithToolbox {
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? randomUUID;
  const log = deps.log ?? (() => {});
  const tokens = deps.tokens ?? createKeychainTokenStore();
  const days = createDayStore(deps.dataDir, { now, log });
  const links = createLinksStore(deps.dataDir, { now, log });
  const taskRecords = createTaskRecordStore(deps.dataDir, { now, log });
  const readTranscripts = deps.readTranscripts ?? createTranscriptReader({ env: deps.env, log });

  const markLost = (cause: 'unauthorised' | 'missing-token') =>
    connection.markLost(cause === 'missing-token' ? 'refused' : undefined);

  // The three connection parts need each other; closures break the circle (Builder A's wiring).
  // biome-ignore lint/style/useConst: assigned once below, referenced by closures created first.
  let client: ReturnType<typeof createToolboxClient>;
  // biome-ignore lint/style/useConst: as above.
  let flow: ReturnType<typeof createConnectFlow>;
  const connection = createConnection({
    dataDir: deps.dataDir,
    env: deps.env,
    readSettings: deps.readSettings,
    mergeSettings: deps.mergeSettings,
    tokens,
    revokeToken: (origin, token) => client.revokeToken(origin, token),
    hasPending: () => flow.hasPending(),
    cancelPending: () => flow.cancel(),
    now,
    log,
  });
  client = createToolboxClient({
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    tokens,
    origin: () => connection.connectedOrigin(),
    onUnauthorised: (cause) => markLost(cause),
    log,
  });
  flow = createConnectFlow({
    port: deps.port,
    exchange: (origin, code, verifier) => client.exchange(origin, code, verifier),
    save: (origin, answer) => connection.save(origin, answer),
    revokeToken: (origin, token) => client.revokeToken(origin, token),
    now: () => now().getTime(),
    log,
  });

  // ─── Work items: the last list from Toolbox, kept in memory and on disk (decision 26) ────────────────

  let items: WireWorkItem[] | null = null;
  /** Toolbox's merge list with the items (plan 2026-11-29-time-monday-cortex, decision 1), and its map. */
  let merged: WireMerge[] = [];
  let merges: MergeMap = NO_MERGES;
  let itemsFetchedAt: string | null = null;
  /** The last fetch failed, so `items` is the saved copy (decision 1). */
  let stale = false;
  /** The list is fetched once per run of the app (then on Refresh), and read from disk before that. */
  let fetchedThisRun = false;
  const itemsFile = join(deps.dataDir, TIME_WORK_ITEMS_FILE);

  function forgetItems(): void {
    items = null;
    merged = [];
    merges = NO_MERGES;
    itemsFetchedAt = null;
    stale = false;
    fetchedThisRun = false;
  }

  /** A saved item; one saved before tasks (no `parentId`/`month`) reads as a top-level item. */
  function savedItem(w: unknown): WireWorkItem | null {
    if (!w || typeof w !== 'object') return null;
    const item = w as Partial<WireWorkItem>;
    if (typeof item.id !== 'string' || typeof item.name !== 'string') return null;
    return {
      ...(item as WireWorkItem),
      parentId: typeof item.parentId === 'string' ? item.parentId : null,
      month: typeof item.month === 'string' ? item.month : null,
    };
  }

  async function loadItemsFromDisk(): Promise<void> {
    if (items !== null) return;
    try {
      const raw = JSON.parse(await fsp.readFile(itemsFile, 'utf8')) as {
        origin?: unknown;
        items?: unknown;
        merged?: unknown;
        fetchedAt?: unknown;
      };
      // A list from another Toolbox (the address changed) is never offered (review, 2026-11-28).
      if (raw.origin !== connection.address().url) return;
      if (Array.isArray(raw.items)) {
        items = raw.items.map(savedItem).filter((w): w is WireWorkItem => w !== null);
        // A file from before merges has none.
        merged = Array.isArray(raw.merged)
          ? raw.merged.filter(
              (m): m is WireMerge =>
                !!m && typeof (m as WireMerge).from === 'string' && typeof (m as WireMerge).into === 'string',
            )
          : [];
        merges = buildMergeMap(merged);
        itemsFetchedAt = typeof raw.fetchedAt === 'string' ? raw.fetchedAt : null;
      }
    } catch {
      // None saved yet, or unreadable: the next fetch replaces it.
    }
  }

  async function saveItems(at: string): Promise<void> {
    try {
      await fsp.mkdir(dirname(itemsFile), { recursive: true, mode: 0o700 });
      const tmp = `${itemsFile}.${process.pid}.tmp`;
      const origin = connection.connectedOrigin();
      await fsp.writeFile(tmp, JSON.stringify({ origin, items, merged, fetchedAt: at }), { mode: 0o600 });
      await fsp.chmod(tmp, 0o600);
      await fsp.rename(tmp, itemsFile);
    } catch {
      log('The Toolbox work item list could not be saved on this Mac.');
    }
  }

  /**
   * Decisions 4a and 13: after a fetch, every saved day in the change window and `links.json` follow the
   * merges, each through its own queue (a send in flight or an edit can't be overwritten), one day at a time.
   */
  async function followMerges(map: MergeMap): Promise<void> {
    if (map.size === 0) return;
    try {
      await links.repoint(map);
    } catch {
      log('The saved work item links could not be updated to follow a merge in Toolbox.');
    }
    const { earliest } = range();
    let dates: string[] = [];
    try {
      dates = await days.dates();
    } catch {
      log('The saved days could not be listed to follow a merge in Toolbox.');
    }
    for (const date of dates) {
      if (date < earliest) continue;
      try {
        await days.update(date, (cur) => {
          if (!cur) return null;
          const { draft, changed } = repointDraft(cur, map);
          return changed ? draft : null;
        });
      } catch {
        log('A saved day could not be updated to follow a merge in Toolbox.');
      }
    }
  }

  /** Fetch the list now. A failure keeps the saved list and marks it stale. Answers whether it worked. */
  async function fetchItems(): Promise<boolean> {
    const answer = await client.workItems();
    if (!answer.ok) {
      stale = true;
      log(`The Toolbox work item list could not be fetched (${answer.kind}).`);
      return false;
    }
    items = answer.value.items;
    merged = answer.value.merged;
    merges = buildMergeMap(merged);
    itemsFetchedAt = now().toISOString();
    fetchedThisRun = true;
    stale = false;
    await saveItems(itemsFetchedAt);
    await followMerges(merges);
    return true;
  }

  async function workItemsList(refresh: boolean): Promise<WireWorkItem[]> {
    await loadItemsFromDisk();
    if (connection.connectedOrigin() !== null && (refresh || itemsFetchedAt === null || !fetchedThisRun)) {
      await fetchItems();
    }
    return items ?? [];
  }

  /** The day as it stands with every merged item on its keeper (decision 14). Not the person's edit. */
  const repointed = (draft: DayDraft): DayDraft => repointDraft(draft, merges).draft;

  // ─── The timer (phase B) ─────────────────────────────────────────────────────────────────────────────

  const WORK_ITEM_ID = /^[0-9a-f]{24}$/;
  const timer = createTimer({
    dataDir: deps.dataDir,
    days,
    links,
    workItems: () => workItemsList(false),
    prepare: repointed,
    // Read the day's capture first, so an overlap with a chat entry is visible. Never blocks the stop.
    warm: async (workDate) => {
      await service.day(workDate);
    },
    now,
    newId,
    log,
    ...(deps.timerHeartbeatMs === undefined ? {} : { heartbeatEveryMs: deps.timerHeartbeatMs }),
  });

  function projectOf(value: unknown): { client: string | null; project: ProjectKey } {
    const parsed = typeof value === 'string' ? parseProjectKey(value) : null;
    if (typeof value !== 'string' || parsed === null)
      throw serviceError('bad-request', 'That project was not understood.');
    return { client: parsed.client === 'personal' ? null : parsed.client, project: value };
  }

  async function savedProjectLinks(): Promise<ProjectLinksAnswer> {
    await loadItemsFromDisk();
    return { projects: repointLinks(await links.read(), merges).links.projects };
  }

  // ─── Days ────────────────────────────────────────────────────────────────────────────────────────────

  function range(): { earliest: string; today: string } {
    const t = now();
    return { today: londonDate(t), earliest: londonDate(t.getTime() - MAX_CHANGE_AGE_DAYS * DAY_MS) };
  }

  function checkDay(workDate: string): void {
    const { earliest, today } = range();
    if (!isWorkDate(workDate) || workDate < earliest || workDate > today) {
      throw serviceError('bad-request', MSG_BAD_DAY);
    }
  }

  /** Capture notes per day, from the last read of the transcripts (shown, never stored). */
  const captureNotes = new Map<string, string[]>();

  async function captureBlocks(workDate: string): Promise<{
    blocks: CaptureBlock[];
    personal: Set<string>;
  }> {
    const [times, places, personalKinds] = await Promise.all([
      readTranscripts(deps.brainRoot, workDate),
      deps.chatPlaces.all(),
      deps.chatKinds.personal(),
    ]);
    captureNotes.set(workDate, times.notes);
    const personal = new Set(personalKinds);
    const inputs: ChatInput[] = times.chats.map((chat) => {
      const scope = places.get(chat.chatId);
      const place: ChatPlace | null = scope ? { client: scope.client, project: scope.project } : null;
      const isPersonal = personalKinds.has(chat.chatId) || isPersonalProject(place);
      if (isPersonal) personal.add(chat.chatId);
      return { ...chat, place, personal: isPersonal };
    });
    const placeOf = new Map(inputs.map((i) => [i.chatId, i.place]));
    const blocks = chatBlocks(inputs, workDate).map(
      (b): CaptureBlock => ({ ...b, place: placeOf.get(b.chatId) ?? null }),
    );
    return { blocks, personal };
  }

  /**
   * Read what capture needs (slow: transcripts, places, links) and return the pure merge to run inside the
   * day's queue, so an edit saved meanwhile is never overwritten.
   */
  async function capture(workDate: string, list: WireWorkItem[]): Promise<(d: DayDraft) => DayDraft> {
    const [{ blocks, personal }, read] = await Promise.all([captureBlocks(workDate), links.read()]);
    // A link saved before a merge Cortex hasn't written back yet still assigns the keeper.
    const saved = repointLinks(read, merges).links;
    return (d) =>
      mergeCapture(d, blocks, (place) => assign(place, saved, list), now(), {
        personalChatIds: personal,
        newId,
      });
  }

  async function view(draft: DayDraft, list: WireWorkItem[], extraNotes: string[] = []): Promise<DayView> {
    // Task records are a prompt beside the day: a read that fails shows none and never fails the day.
    const records = await taskRecords
      .read(draft.workDate)
      .then((file) => shownRecords(file, draft))
      .catch(() => {
        log("A day's task records could not be read.");
        return [];
      });
    const [names, titles, chatOpts, saved] = await Promise.all([
      deps.clientNames(),
      projectTitles(
        draft,
        records.map((r) => r.project),
      ),
      chatOptions(draft),
      // Unreadable links: not known, so "Add to Toolbox" isn't offered (it fails closed).
      savedLinks().catch(() => null),
    ]);
    const labelFor = (place: ChatPlace): string | null => {
      if (place.project) return titles.get(place.project) ?? null;
      return place.client ? (names.get(place.client) ?? place.client) : null;
    };
    const recordViews = records.map(
      (r): TaskRecordView => ({
        taskId: r.taskId,
        title: r.title,
        project: r.project,
        projectLabel: titles.get(r.project) ?? null,
        how: r.how,
        at: r.firstAt,
      }),
    );
    return dayView(draft, list, labelFor, now(), {
      connected: connection.connectedOrigin() !== null,
      taskRecords: recordViews,
      captureNotes: [...extraNotes, ...(captureNotes.get(draft.workDate) ?? [])],
      workItemsKnown: items !== null,
      ...(saved ? { projectLinks: saved.projects } : {}),
      ...chatOpts,
    });
  }

  /** This Mac's links with every merged item on its keeper. */
  async function savedLinks(): Promise<TimeLinksFile> {
    return repointLinks(await links.read(), merges).links;
  }

  /**
   * The fill-in for timer and Log time entries (decision 12), read outside the day's queue and run inside it.
   * Links that can't be read fill nothing.
   */
  async function fillIn(list: WireWorkItem[]): Promise<(d: DayDraft) => DayDraft> {
    const saved = await savedLinks().catch(() => emptyLinks());
    return (d) => fillUnassigned(d, saved, list, now());
  }

  /**
   * What the view (and "Suggest from chat") knows of the day's chats: listed, restricted, personal, and
   * where each chat is now (it may have moved since capture saved `place`).
   */
  async function chatOptions(
    draft: DayDraft,
  ): Promise<Required<Pick<DayViewOptions, 'chats' | 'restricted' | 'personalChat' | 'placeNow'>>> {
    const [chats, places, personal] = await Promise.all([
      chatTitles(draft),
      // Unreadable places: no chat's place is known, so none is offered to Claude to read.
      deps.chatPlaces.all().catch(() => null),
      // Unreadable kinds: every chat counts as personal here, so nothing is offered to Claude to read.
      deps.chatKinds.personal().catch(() => null),
    ]);
    const placeNow = (e: DraftEntry): ChatPlace | null | undefined => {
      if (!e.captured) return e.place;
      if (places === null) return undefined;
      const scope = places.get(e.captured.chatId);
      if (scope) return { client: scope.client, project: scope.project };
      // No saved place: an unplaced chat still is; a placed one that lost its place can't be told.
      return e.place === null ? null : undefined;
    };
    const restricted = await restrictedProjects(draft, placeNow);
    return {
      chats,
      restricted: (place) => !!place.project && restricted.has(place.project),
      personalChat: (chatId) => personal === null || personal.has(chatId),
      placeNow,
    };
  }

  /** The day's chats Cortex still lists (decision A), with their title sources (decision 32). View only. */
  async function chatTitles(draft: DayDraft): Promise<Map<string, ChatTitleSource>> {
    const out = new Map<string, ChatTitleSource>();
    const wanted = new Set<string>();
    for (const e of draft.entries) if (!e.deleted && e.captured) wanted.add(e.captured.chatId);
    if (wanted.size === 0 || !deps.chatTitles) return out;
    const all = await deps.chatTitles().catch(() => new Map<string, ChatTitleSource>());
    for (const id of wanted) {
      const source = all.get(id);
      if (source) out.set(id, source);
    }
    return out;
  }

  /**
   * The day's restricted projects (decision 32.4), from each entry's saved place and its chat's place now.
   * A failed lookup counts as restricted.
   */
  async function restrictedProjects(
    draft: DayDraft,
    placeNow: (e: DraftEntry) => ChatPlace | null | undefined,
  ): Promise<Set<string>> {
    const keys = new Set<string>();
    for (const e of draft.entries) {
      if (e.deleted) continue;
      if (e.place?.project) keys.add(e.place.project);
      const now = placeNow(e)?.project;
      if (now) keys.add(now);
    }
    const out = new Set<string>();
    await Promise.all(
      [...keys].map(async (k) => {
        const restricted = deps.projectRestricted ? await deps.projectRestricted(k).catch(() => true) : true;
        if (restricted) out.add(k);
      }),
    );
    return out;
  }

  /** The titles of the day's projects and of `more` (the task records' projects). */
  async function projectTitles(draft: DayDraft, more: readonly string[] = []): Promise<Map<string, string>> {
    const keys = new Set<string>(more);
    for (const e of draft.entries) if (e.place?.project) keys.add(e.place.project);
    const out = new Map<string, string>();
    await Promise.all(
      [...keys].map(async (k) => {
        const title = await deps.projectTitle(k).catch(() => null);
        if (title) out.set(k, title);
      }),
    );
    return out;
  }

  /**
   * Read a day, creating an empty one in memory when none is saved. Re-pointed in memory only (decision 14):
   * a read never writes.
   */
  async function current(workDate: string): Promise<{ draft: DayDraft; note: string | null }> {
    await loadItemsFromDisk();
    const read = await days.read(workDate);
    return { draft: repointed(read.draft ?? emptyDraft(workDate, now())), note: read.note };
  }

  /** Apply a pure change inside the day's queue and save it, on the day re-pointed first (decision 14). */
  async function save(workDate: string, change: (d: DayDraft) => DayDraft): Promise<DayDraft> {
    const saved = await days.update(workDate, (cur) => change(repointed(cur ?? emptyDraft(workDate, now()))));
    return saved ?? emptyDraft(workDate, now());
  }

  async function edit(
    workDate: string,
    run: (d: DayDraft, list: WireWorkItem[]) => EditResult,
  ): Promise<{ draft: DayDraft; entry: EditResult & { ok: true } }> {
    checkDay(workDate);
    const list = await workItemsList(false);
    let outcome: EditResult | null = null;
    const draft = await days.update(workDate, (cur) => {
      outcome = run(repointed(cur ?? emptyDraft(workDate, now())), list);
      return outcome.ok ? outcome.draft : null;
    });
    const result = outcome as EditResult | null;
    if (!result || !result.ok) {
      throw serviceError(result?.code ?? 'not-found', result?.message ?? MSG_NO_ENTRY);
    }
    return { draft: draft ?? result.draft, entry: result };
  }

  /** Decision 14: an id from a picker left open on a closed item lands on its keeper. */
  function pickedValues(values: AddEntryRequest['values']): AddEntryRequest['values'] {
    // The route passes the body on unchecked; addEntry checks it, so anything odd goes through as it is.
    if (typeof values?.workItemId !== 'string') return values;
    return { ...values, workItemId: repointId(values.workItemId, merges) };
  }
  function pickedPatch(req: EntryPatchRequest): EntryPatchRequest {
    if (typeof req.workItemId !== 'string') return req;
    return { ...req, workItemId: repointId(req.workItemId, merges) };
  }

  const isConflict = (result: ToolboxCall<DayResult>): boolean =>
    result.ok && !result.value.ok && result.value.code === 'conflict';

  async function readStored(workDate: string): Promise<StoredDay | null> {
    const answer = await client.readDay(workDate);
    return answer.ok ? answer.value : null;
  }

  let lastCheck: number | null = null;
  let checking = false;

  /**
   * Asks Toolbox for today's day (the lightest signed call) so a 401 marks the connection lost without waiting
   * for a real call. Runs in the background, never delays `status`, and any other failure changes nothing.
   */
  function checkConnection(): void {
    const every = deps.connectionCheckMs ?? CONNECTION_CHECK_MS;
    const at = now().getTime();
    if (checking || (lastCheck !== null && at - lastCheck < every)) return;
    checking = true;
    lastCheck = at;
    void client
      .readDay(range().today)
      .catch(() => undefined)
      .finally(() => {
        checking = false;
      });
  }

  async function status(): Promise<TimeStatus> {
    if (connection.state().state === 'connected') checkConnection();
    return { connection: connection.state(), address: connection.address(), ...range() };
  }

  function notSentMessage(result: ToolboxCall<DayResult>): string {
    if (result.ok) return MSG_NOT_SENT;
    if (result.kind === 'error') return MSG_NOT_SENT;
    return NOT_SENT_BY_KIND[result.kind] ?? MSG_NOT_SENT;
  }

  const service: TimeService = {
    status,

    timer: () => timer.state(),
    startTimer: (req) => timer.start(req),
    stopTimer: () => timer.stop(),
    answerTimer: (req) => timer.answer(req),
    pauseTimer: () => timer.pause(),
    resumeTimer: () => timer.resume(),

    async logTime(req: LogTimeRequest): Promise<LogTimeAnswer> {
      if (typeof req !== 'object' || req === null)
        throw serviceError('bad-request', 'That entry was not understood.');
      checkDay(req.date);
      const list = await workItemsList(false);
      const workItemId = typeof req.workItemId === 'string' ? repointId(req.workItemId, merges) : null;
      if (req.workItemId !== null && req.workItemId !== undefined && workItemId === null) {
        throw serviceError('bad-request', 'That Toolbox project or task was not understood.');
      }
      const place = req.project === null || req.project === undefined ? null : projectOf(req.project);
      const checked = checkLogTime({ ...req, workItemId }, list);
      if (typeof checked === 'string') throw serviceError('bad-request', checked);
      const values = {
        startAt: checked.startAt,
        minutes: req.minutes,
        workItemId,
        description: req.description,
        billable: defaultBillable(workItemId, list),
      };
      const taskId = typeof req.taskId === 'string' && req.taskId !== '' ? req.taskId : null;
      const { draft, entry } = await edit(req.date, (d) => {
        // The entry keeps its project (plan 2026-12-09-cortex-projects-in-toolbox, decision 9).
        const result = addEntry(d, values, now(), newId, place);
        if (!result.ok || taskId === null) return result;
        const id = result.entry.id;
        // The entry keeps its task (plan 2026-12-10-task-records-in-my-day, decision 7).
        const entries = result.draft.entries.map((e) =>
          e.id === id ? { ...e, source: 'cortex-task' as const, taskId } : e,
        );
        return { ...result, draft: { ...result.draft, entries } };
      });
      // Logged from a "Tasks with no time yet" line onto a different day: that line has been dealt with, but its
      // day has no entry to hide it, so it is taken off. Best effort: the time is already saved.
      const listedOn = req.listedOn;
      if (taskId !== null && typeof listedOn === 'string' && isWorkDate(listedOn) && listedOn !== req.date) {
        try {
          await taskRecords.update(listedOn, (cur) => {
            const next = removeRecord(cur, taskId, now());
            return next === cur ? null : next;
          });
        } catch {
          log('A task could not be taken off My day after its time went to another day.');
        }
      }
      // The project's item is remembered, not the monthly task (decision 23); the link store checks the id.
      if (place && workItemId !== null && WORK_ITEM_ID.test(workItemId) && req.remember !== false) {
        await links.remember(place, rememberableItem(workItemId, list));
      }
      return { day: await view(draft, items ?? []), entryId: entry.entry.id };
    },

    // Task records (plan 2026-12-10-task-records-in-my-day, decisions 2, 3 and 5): only the task's file name
    // and how come from the browser; the title and project are read from the brain. Best effort: a task that
    // makes no record, or a failure, answers `noted: false`. Logs never carry a task name or title.
    async noteTask(req: NoteTaskRequest): Promise<NoteTaskAnswer> {
      if (
        !hasExactKeys(req, ['taskId', 'how']) ||
        !isTaskFile(req.taskId) ||
        (req.how !== 'opened' && req.how !== 'created')
      ) {
        throw serviceError('bad-request', MSG_BAD_TASK);
      }
      const { taskId, how } = req;
      if (!deps.taskFacts) return { noted: false };
      try {
        const facts = await deps.taskFacts(taskId);
        const parsed = facts?.project ? parseProjectKey(facts.project) : null;
        // Never a personal project, whatever the facts say (decision 4).
        if (!facts || facts.project === null || parsed === null || parsed.client === 'personal') {
          return { noted: false };
        }
        const project = facts.project;
        const at = now();
        const saved = await taskRecords.update(londonDate(at), (cur) =>
          noteRecord(cur, { taskId, title: facts.title, project }, how, at),
        );
        // Old lists don't pile up: anything before the earliest day My day offers goes (best effort).
        await taskRecords.deleteBefore(range().earliest).catch(() => {
          log('Old task records could not be deleted.');
        });
        return { noted: saved !== null };
      } catch {
        log('A task could not be noted on My day.');
        return { noted: false };
      }
    },

    async removeTaskRecord(workDate, req: RemoveTaskRecordRequest): Promise<DayView> {
      checkDay(workDate);
      if (!hasExactKeys(req, ['taskId']) || typeof req.taskId !== 'string') {
        throw serviceError('bad-request', MSG_BAD_TASK);
      }
      const taskId = req.taskId;
      await taskRecords.update(workDate, (cur) => {
        const next = removeRecord(cur, taskId, now());
        return next === cur ? null : next;
      });
      const list = await workItemsList(false);
      const { draft } = await current(workDate);
      return view(draft, list);
    },

    projectLinks: savedProjectLinks,

    async setProjectLink(req: ProjectLinkRequest): Promise<ProjectLinksAnswer> {
      const place = projectOf(req?.project);
      if (
        req.workItemId !== null &&
        !(typeof req.workItemId === 'string' && WORK_ITEM_ID.test(req.workItemId))
      ) {
        throw serviceError('bad-request', 'That Toolbox project or task was not understood.');
      }
      await loadItemsFromDisk();
      await links.remember(
        place,
        req.workItemId === null
          ? null
          : rememberableItem(merges.get(req.workItemId) ?? req.workItemId, items ?? []),
      );
      return savedProjectLinks();
    },

    async projectItem(req: ProjectItemRequest): Promise<ProjectItemAnswer> {
      // Only the key is read from the request: the name, kind and client come from the brain (decision 5).
      const key = typeof req?.project === 'string' ? req.project : null;
      const parsed = key === null ? null : parseProjectKey(key);
      if (key === null || parsed === null) throw serviceError('bad-request', MSG_ADD_UNKNOWN);
      // Decision 6: personal and restricted projects never leave the Mac; an unreadable card counts as restricted.
      if (parsed.client === 'personal') throw serviceError('bad-request', MSG_ADD_PERSONAL);
      // The card the key resolves to (it may be an alias of a moved project) must not be personal either.
      const space = deps.projectSpace ? await deps.projectSpace(key).catch(() => 'personal' as const) : null;
      if (space === 'personal') throw serviceError('bad-request', MSG_ADD_PERSONAL);
      const restricted = deps.projectRestricted ? await deps.projectRestricted(key).catch(() => true) : true;
      if (restricted) throw serviceError('bad-request', MSG_ADD_RESTRICTED);
      const title = await deps.projectTitle(key).catch(() => null);
      const name = title === null ? '' : itemName(title);
      if (name === '') throw serviceError('bad-request', MSG_ADD_NO_TITLE);
      if (connection.connectedOrigin() === null) throw serviceError('bad-request', MSG_ADD_NOT_CONNECTED);
      const names = await deps.clientNames().catch(() => new Map<string, string>());
      // Cleaned as the name is: the client name is only a hint, and Toolbox refuses hidden characters in it.
      const clientName = itemName(names.get(parsed.client) ?? '') || null;
      const answer = await client.cortexProject({
        cortexKey: key,
        name,
        kind: parsed.client === INTERNAL_CLIENT ? 'internal' : 'project',
        clientName,
      });
      if (!answer.ok) {
        log(`A project could not be added to Toolbox (${answer.kind}).`);
        throw serviceError('bad-request', NOT_ADDED_BY_KIND[answer.kind] ?? NOT_ADDED_BY_KIND.server ?? '');
      }
      if (!answer.value.ok) throw serviceError('bad-request', answer.value.message);
      const { item, created } = answer.value;
      // Everyone's list changed: fetch it again. If that fails, the new item is still offered from now on.
      await workItemsList(true);
      if (!(items ?? []).some((w) => w.id === item.id)) items = [...(items ?? []), item];
      const noClient = clientName !== null && item.clientName === null ? MSG_ADD_NO_CLIENT : '';
      return {
        workItemId: item.id,
        workItems: { items: items ?? [], stale, fetchedAt: itemsFetchedAt },
        message: `${created ? `Added ${name} to Toolbox.` : `${name} is already in Toolbox.`}${noClient}`,
      };
    },

    async connect() {
      const address = connection.address();
      if (address.url === null) throw serviceError('bad-request', MSG_NO_ADDRESS);
      const answer = flow.start(address.url, await deps.personName().catch(() => null));
      try {
        deps.openBrowser(answer.url);
      } catch {
        // The screen shows the link as a fallback.
      }
      return answer;
    },

    async disconnect() {
      await connection.disconnect();
      forgetItems();
      return status();
    },

    async setAddress(url) {
      const before = connection.address().url;
      const result = await connection.setAddress(url);
      if (result === 'invalid') throw serviceError('bad-request', MSG_BAD_ADDRESS);
      if (result === 'env') throw serviceError('bad-request', MSG_ENV_ADDRESS);
      if (connection.address().url !== before) forgetItems();
      return status();
    },

    callback: (query) => flow.callback(query),

    async workItems(refresh): Promise<WorkItemsAnswer> {
      const list = await workItemsList(refresh);
      return { items: list, stale, fetchedAt: itemsFetchedAt };
    },

    async day(workDate) {
      checkDay(workDate);
      const list = await workItemsList(false);
      const { draft: first, note } = await current(workDate);

      // Decision 20: a day never confirmed here reads Toolbox's copy first, so nothing it holds is lost.
      let stored: StoredDay | null = null;
      if (first.revision === 0 && first.pending === null && connection.connectedOrigin() !== null) {
        const answer = await client.readDay(workDate);
        if (answer.ok) stored = answer.value;
      }
      const merge = canAutoRefresh(first) ? await capture(workDate, list) : null;
      const fill = await fillIn(list);
      const final = await save(workDate, (cur) => {
        let next = stored ? adoptStoredDay(cur, stored, now(), merges) : cur;
        // Only a day never confirmed, with nothing pending or under review, refreshes on its own (decision 24).
        if (merge && canAutoRefresh(next)) next = merge(next);
        // Timer and Log time entries with no work item take their project's (it checks the day itself).
        return fill(next);
      });
      return view(final, list, note ? [note] : []);
    },

    async refresh(workDate) {
      checkDay(workDate);
      const list = await workItemsList(true);
      const merge = await capture(workDate, list);
      const fill = await fillIn(list);
      const final = await save(workDate, (d) => fill(merge(d)));
      return view(final, list);
    },

    async addEntry(workDate, req: AddEntryRequest) {
      const { draft } = await edit(workDate, (d) => addEntry(d, pickedValues(req.values), now(), newId));
      return view(draft, items ?? []);
    },

    async changeEntry(workDate, id, req: EntryPatchRequest) {
      // `edit` loads the list (and the merge map) before it runs this, so a stale pick is re-pointed.
      const { draft, entry } = await edit(workDate, (d, list) =>
        editEntry(d, id, pickedPatch(req), list, now()),
      );
      let final = draft;
      const place = entry.entry.place;
      const picked = pickedPatch(req).workItemId;
      if (place && typeof picked === 'string' && req.remember !== false) {
        await links.remember(place, picked);
        const list = items ?? [];
        final = await save(workDate, (cur) => applyRemember(cur, place, picked, list, now()));
      }
      return view(final, items ?? []);
    },

    async deleteEntry(workDate, id, opts: EntryDeleteQuery) {
      const { draft } = await edit(workDate, (d) =>
        deleteEntry(d, id, { private: opts.private === true }, now()),
      );
      return view(draft, items ?? []);
    },

    async confirm(workDate): Promise<ConfirmAnswer> {
      checkDay(workDate);
      const list = await workItemsList(false);
      if (connection.connectedOrigin() === null) {
        const { draft } = await current(workDate);
        return { outcome: 'not-connected', day: await view(draft, list), message: MSG_NOT_CONNECTED };
      }
      const { draft: read } = await current(workDate);
      const before = await view(read, list);
      if (read.pending === null && before.confirmBlocked !== null) {
        return { outcome: 'not-sent', day: before, message: before.confirmBlocked };
      }

      // Decision 19: the body is fixed (and kept) before it is sent, so a retry is always a repeat. With a
      // send already pending, buildSubmission returns that body unchanged.
      const pendingDraft = await save(workDate, (cur) => {
        const next = buildSubmission(cur, newId, now());
        return cur.pending?.submissionId === next.submissionId ? cur : markPending(cur, next, now());
      });
      const body: DaySubmission | undefined = pendingDraft.pending?.body;
      if (!body) return { outcome: 'not-sent', day: await view(pendingDraft, list), message: MSG_NOT_SENT };

      let sent: DaySubmission = body;
      let result = await client.submitDay(sent);
      let stored: StoredDay | null = null;
      let settled: DayDraft | null = null;
      if (isConflict(result)) {
        // Decisions 11 and 12: a merge made while Cortex was open is unknown until the list is fetched again.
        // Without a fresh list it is an ordinary conflict.
        const fresh = await fetchItems();
        stored = await readStored(workDate);
        if (fresh && stored) {
          const held = stored;
          const first = result;
          // Decided inside the day's queue, on the day as it is then (an edit may have landed meanwhile).
          const step: { kind: 'landed' | 'resend' | 'superseded' | null; resend: DaySubmission | null } = {
            kind: null,
            resend: null,
          };
          settled = await save(workDate, (cur) => {
            // Another confirm (a second window) already moved this day on: leave it to that one, so a merge
            // re-sends at most once.
            if (cur.pending?.submissionId !== body.submissionId) {
              step.kind = 'superseded';
              return cur;
            }
            step.kind = mergeOnlyConflict(cur, body, held, merges);
            if (step.kind === 'landed') return adoptLanded(cur, body, held, now(), merges);
            if (step.kind === 'resend') {
              const base = adoptForResend(cur, held, now());
              step.resend = buildSubmission(base, newId, now());
              return markPending(base, step.resend, now());
            }
            return applyResult(cur, body, first, held, now(), merges);
          });
          if (step.kind === 'landed') {
            return { outcome: 'confirmed', day: await view(settled, items ?? list), repeated: true };
          }
          if (step.kind === 'superseded') {
            const day = await view(settled, items ?? list);
            return settled.pending === null && settled.status === 'confirmed'
              ? { outcome: 'confirmed', day, repeated: true }
              : { outcome: 'not-sent', day, message: MSG_SENT_ELSEWHERE };
          }
          if (step.resend) {
            // Once only: a second conflict, or anything else, is answered as usual.
            sent = step.resend;
            settled = null;
            result = await client.submitDay(sent);
            stored = isConflict(result) ? await readStored(workDate) : null;
          }
        }
      }
      const answered = sent;
      const after =
        settled ?? (await save(workDate, (cur) => applyResult(cur, answered, result, stored, now(), merges)));
      const day = await view(after, items ?? list);

      if (!result.ok) {
        if (result.kind === 'unauthorised') {
          return { outcome: 'not-connected', day, message: MSG_NOT_CONNECTED };
        }
        return { outcome: 'not-sent', day, message: notSentMessage(result) };
      }
      const answer = result.value;
      if (answer.ok) return { outcome: 'confirmed', day, repeated: answer.repeated };
      if (answer.code === 'conflict') {
        return stored
          ? { outcome: 'conflict', day, stored }
          : { outcome: 'not-sent', day, message: day.dayProblems[0] ?? MSG_NOT_SENT };
      }
      return { outcome: answer.code, day };
    },

    // Decision 33: reads the day and the chat, writes nothing. The suggestion goes back to the screen only:
    // never into the draft, a file, a log line or Toolbox. Failures log their kind, never any text.
    async suggest(workDate, id) {
      checkDay(workDate);
      const { draft } = await current(workDate);
      const entry = draft.entries.find((e) => e.id === id && !e.deleted);
      if (!entry) throw serviceError('not-found', MSG_NO_ENTRY);
      const captured = entry.captured;
      if (!captured) throw serviceError('bad-request', SUGGEST_NO_CHAT);
      const opts = await chatOptions(draft);
      if (!opts.chats.has(captured.chatId)) throw serviceError('bad-request', SUGGEST_NO_CHAT);
      if (!suggestAllowed(entry, true, opts)) throw serviceError('bad-request', SUGGEST_REFUSED);
      if (!deps.askChat) {
        log('A description suggestion failed (unavailable).');
        throw serviceError('failed', SUGGEST_FAILED);
      }
      // The entry's own times, or capture's when the person has cleared its clock time.
      const timed = entry.values.startAt !== null;
      const prompt = buildSuggestPrompt({
        workDate,
        startAt: timed ? entry.values.startAt : captured.startAt,
        minutes: timed ? entry.values.minutes : captured.minutes,
      });
      let reply: string;
      try {
        reply = await deps.askChat(captured.chatId, prompt);
      } catch (err) {
        const kind = err instanceof ChatDraftError ? err.code : 'internal';
        log(`A description suggestion failed (${kind}).`);
        if (err instanceof ChatDraftError) {
          if (err.code === 'busy') throw serviceError('busy', err.message);
          if (err.code === 'not-found') throw serviceError('not-found', SUGGEST_NO_CHAT);
          if (err.code === 'engine-missing') throw serviceError('failed', err.message);
          if (err.message === DRAFT_TOO_LONG) throw serviceError('failed', SUGGEST_TOO_LONG);
        }
        throw serviceError('failed', SUGGEST_FAILED);
      }
      const suggestion = parseSuggestion(reply);
      if (suggestion === null) {
        log('A description suggestion failed (empty).');
        throw serviceError('failed', SUGGEST_FAILED);
      }
      return { suggestion };
    },
  };
  const toolbox: ToolboxAccess = {
    state: () => connection.state(),
    connectedOrigin: () => connection.connectedOrigin(),
    tokens,
    markLost,
  };
  return Object.assign(service, { toolbox });
}
