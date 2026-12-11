/**
 * My day (plan docs/plans/2026-11-28-time-my-day.md): the contract between the day engine, the Toolbox
 * connection, the app's routes and the My day screen. Types and constants only.
 *
 * Section 1 mirrors TDS Toolbox `apps/portal/lib/time/contract.ts` at commit 75ee320 (SUBMISSION_VERSION 1).
 * Change it only when Toolbox's contract changes, and keep the names identical.
 */

import type { ProjectKey } from './projects-contract.ts';

// ─── 1. Toolbox wire types (mirrored; do not edit without Toolbox) ─────────────────────────────────────

export const SUBMISSION_VERSION = 1;
export const MAX_ENTRIES_PER_DAY = 200;
export const MAX_CHANGES_PER_SUBMISSION = 2000;
export const MAX_DESCRIPTION_LENGTH = 1000;
export const MINUTES_PER_DAY = 1440;
/** Toolbox refuses a change time more than this many days before its clock. */
export const MAX_CHANGE_AGE_DAYS = 62;

export const ENTRY_SOURCES = ['cortex-chat', 'cortex-task', 'cortex-time', 'calendar', 'manual'] as const;
/** Cortex never creates this; it only resubmits entries Toolbox already holds with it. */
export const IMPORT_SOURCE = 'import-tracket';
export type EntrySource = (typeof ENTRY_SOURCES)[number] | typeof IMPORT_SOURCE;

export const CERTAINTIES = ['certain', 'strong', 'suggested', 'manual', 'unassigned'] as const;
export type Certainty = (typeof CERTAINTIES)[number];

export const LOGGED_FIELDS = ['description', 'workItemId', 'startAt', 'minutes', 'billable'] as const;
export type LoggedField = (typeof LOGGED_FIELDS)[number];

export interface EntryInput {
  /** Lower-case UUID, stable for the life of the entry. */
  id: string;
  /** ISO 8601 with offset, whose Europe/London date is the day; or null (time with no clock time). */
  startAt: string | null;
  /** Whole minutes, 1–1440. */
  minutes: number;
  workItemId: string | null;
  description: string;
  billable: boolean;
  source: EntrySource;
  certainty: Certainty;
}

export interface LocalChange {
  entryId: string;
  /** ISO 8601 instant, the Mac's clock. */
  at: string;
  action: 'create' | 'update' | 'delete';
  /** Set for `update`, null otherwise. */
  field: LoggedField | null;
  /**
   * Only `update` carries values, encoded as Toolbox stores them: minutes as digits, startAt as
   * `toISOString()`, billable `true`/`false`, workItemId as the id, description trimmed. Null = no value.
   */
  oldValue: string | null;
  newValue: string | null;
  /** Private detail removed: both values null. */
  redacted: boolean;
}

export interface DaySubmission {
  version: typeof SUBMISSION_VERSION;
  submissionId: string;
  /** YYYY-MM-DD, Europe/London. */
  workDate: string;
  /** 0 for a day never confirmed. */
  baseRevision: number;
  entries: EntryInput[];
  /** Only when `baseRevision` is 0; otherwise always []. */
  changes: LocalChange[];
}

export type DayErrorCode = 'invalid' | 'forbidden' | 'conflict' | 'locked';
export interface DayProblem {
  /** Dotted path, e.g. `entries[2].minutes`. */
  path: string;
  message: string;
}
export type DayResult =
  | { ok: true; revision: number; repeated: boolean }
  | { ok: false; code: DayErrorCode; problems: DayProblem[] };

export interface StoredEntry extends EntryInput {
  personId: string;
  workDate: string;
  deleted: boolean;
}
export interface StoredDay {
  personId: string;
  workDate: string;
  revision: number;
  entries: StoredEntry[];
}

/**
 * `GET /api/time/work-items?tasks=1` → `WireWorkItemList` (active items and their tasks, A to Z; plan
 * docs/plans/2026-11-29-time-monday-cortex.md, decision 1). Without `?tasks=1` Toolbox sends top-level items only
 * and no `merged`: Cortex always asks with it.
 */
export interface WireWorkItem {
  id: string;
  name: string;
  kind: 'retainer' | 'project' | 'internal';
  /** Cortex key `client/project`, or null. */
  cortexKey: string | null;
  clientId: string | null;
  /** The project a task sits under; null for a project, retainer or internal item. Two levels only. */
  parentId: string | null;
  /** A retainer task's month (`YYYY-MM`, from monday's End Date), else null. */
  month: string | null;
  /**
   * The client's name, for grouping pickers by client (a task carries its parent's). Null for an item with no
   * client. Optional: an older Toolbox omits it, and Cortex then groups under "No client" or shows a flat list.
   */
  clientName?: string | null;
}

/** Every closed duplicate and the item it went into, chains already resolved by Toolbox. */
export interface WireMerge {
  from: string;
  into: string;
}

export interface WireWorkItemList {
  items: WireWorkItem[];
  merged: WireMerge[];
}

/**
 * `POST /api/time/cortex-projects` (plan docs/plans/2026-12-09-cortex-projects-in-toolbox.md): make a work item
 * for a Cortex project that has none. Token only, create only. Safe to repeat: an open item that already has the
 * key comes back with `created: false`. 409 `{ error: 'refused', message }` when the keyed item is closed or
 * merged; 403 when the account isn't allowed; 404 from a Toolbox without the route.
 */
export interface WireCortexProjectRequest {
  /** `client/project`. */
  cortexKey: string;
  /** The project's title, 1 to 200 characters, no control characters. */
  name: string;
  /** `internal` for the agency's own projects (not billable by default), else `project`. */
  kind: 'project' | 'internal';
  /** The client's name as the brain has it. Toolbox uses it only when exactly one active client has that name. */
  clientName?: string | null;
}

export interface WireCortexProjectAnswer {
  item: WireWorkItem;
  created: boolean;
}

/** `POST /api/time/token` 200. */
export interface TokenAnswer {
  token: string;
  tokenType: 'Bearer';
  expiresAt: string;
  connectionId: string;
}

/** Toolbox `{ error }` codes Cortex handles. Anything else is treated as `server_error`. */
export type ToolboxErrorCode =
  | 'invalid_request'
  | 'invalid_grant'
  | 'access_denied'
  | 'too_many_connections'
  | 'too_large'
  | 'rate_limited'
  | 'unauthorised'
  | 'forbidden'
  | 'not_found'
  | 'server_error';

// ─── 2. Timing rules (decision 7; phase 4 calibrates these) ────────────────────────────────────────────

export const CHAT_TIME = {
  /** Counted before each prompt (reading and writing it). */
  leadMinutes: 2,
  /** Counted after the last answer line before the next prompt (reading the answer). */
  tailMinutes: 2,
  /**
   * A prompt's interval ends at min(last answer + tailMinutes, prompt + maxRunMinutes), so a long
   * Claude run while the person is away is not their time (overseer B1). The full run stays in claudeMinutes.
   */
  maxRunMinutes: 10,
  /** Intervals of one chat closer than this merge into one block. */
  mergeGapMinutes: 10,
  /** Blocks shorter than this, after rounding, are dropped. */
  minBlockMinutes: 1,
  /** Transcript files larger than this are skipped and noted. Read streamed; marks cached by size + mtime. */
  maxTranscriptBytes: 500 * 1024 * 1024,
} as const;

/**
 * What the transcript reader keeps from one jsonl line. Never text, titles, paths or tool detail (a chat's
 * title reaches the screen only as `DayEntryView.titleHint`, from Cortex's sessions list, decision 32). The
 * reader never reads what was said; only "Suggest from chat" (decision 33) has Claude read a chat, when the
 * person presses it, through a side copy of the chat, and nothing from that is kept.
 * Only top-level `<id>.jsonl` files are read (subagent files under `<id>/subagents/` are not). A `prompt` is a
 * `user` line that is a person's turn: not a tool result, not `isMeta`, not a compaction summary, not a
 * sidechain, and not machine-made (`promptSource` other than a person's, e.g. `system` task notifications;
 * `turnOrigin` likewise). The builder pins the exact values against fixtures shaped like real lines.
 */
export interface TranscriptMark {
  /** ISO 8601 instant from the line's `timestamp`. */
  at: string;
  /** `prompt` = a person's turn; `answer` = an assistant line. */
  kind: 'prompt' | 'answer';
}

/** One chat's marks for the days asked about. */
export interface ChatMarks {
  /** The sdkSessionId. Stays on this Mac. */
  chatId: string;
  marks: TranscriptMark[];
}

/** A chat's place, as `chat-places.json` holds it (shared/chat-places-contract.ts). */
export interface ChatPlace {
  client: string | null;
  project: ProjectKey | null;
}

/** Input to `chatBlocks`: personal chats ARE included, so overlaps resolve fairly; their blocks are then dropped. */
export interface ChatInput extends ChatMarks {
  place: ChatPlace | null;
  /** A personal chat, or one whose project is a personal project. */
  personal: boolean;
}

/**
 * One block of chat time on one London day (output of `chatBlocks`). Order of work: per-prompt intervals,
 * merge within a chat, resolve overlaps per whole minute (latest prompt wins; ties go to a chat with a
 * place, then the lower chatId), re-form blocks, split at London midnight, drop personal and short blocks.
 */
export interface ChatBlock {
  chatId: string;
  /** Informational only. `mergeCapture` matches by chatId + interval overlap, never by this key (overseer B2). */
  captureKey: string;
  workDate: string;
  /** ISO 8601 instant (UTC), whole minute. */
  startAt: string;
  /** ISO 8601 instant (UTC), whole minute; startAt + minutes. */
  endAt: string;
  minutes: number;
  /** Claude's own run time inside the block, in minutes: evidence, not time. */
  claudeMinutes: number;
  prompts: number;
}

/** `chatBlocks(inputs, workDate)`: pure; Builder B. */
export type ChatBlocksFn = (inputs: readonly ChatInput[], workDate: string) => ChatBlock[];

// ─── 3. The local day draft (decision 9), `<dataDir>/time/days/<date>.json`, 0600 ──────────────────────

export const TIME_DIR = 'time';
export const TIME_DAYS_DIR = 'time/days';
export const TIME_LINKS_FILE = 'time/links.json';
export const TIME_CONNECTION_FILE = 'time/connection.json';
/** The last work item list from Toolbox (0600), for names when offline and the closed-item rule. */
export const TIME_WORK_ITEMS_FILE = 'time/work-items.json';
export const KEYCHAIN_SERVICE = 'TDS Cortex: Toolbox time';

/** The values Toolbox gets for an entry. */
export interface EntryValues {
  startAt: string | null;
  minutes: number;
  workItemId: string | null;
  description: string;
  billable: boolean;
}

export interface DraftEntry {
  id: string;
  source: EntrySource;
  certainty: Certainty;
  /** The values now (captured, then edited). */
  values: EntryValues;
  /**
   * What capture last proposed, kept beside the person's values. Null for a manual or Toolbox entry.
   * `startAt`/`endAt` are the captured interval `mergeCapture` matches on. Once the person edits the
   * entry's `startAt` or `minutes`, or deletes it, the interval is frozen and new blocks of the same chat are
   * cut around it; other edits keep following capture's times (decision 32). Never the chat's title.
   */
  captured:
    | (EntryValues & {
        chatId: string;
        captureKey: string;
        endAt: string;
        claudeMinutes: number;
        prompts: number;
      })
    | null;
  /** Fields the person has changed; capture never overwrites these. */
  edited: LoggedField[];
  /**
   * The block's place, for assignment and "Remember for". Timer and Log time entries keep their project here
   * too (plan 2026-12-09-cortex-projects-in-toolbox, decision 9); ones saved before that have none.
   */
  place: ChatPlace | null;
  /** A captured block that capture no longer finds (kept and flagged, never removed silently). */
  missing: boolean;
  /** Came from Toolbox's stored day (another Mac, the import, or a conflict merge). */
  fromToolbox: boolean;
  /**
   * The values as Toolbox last accepted them (per-entry snapshot), or null if never confirmed. Drives
   * "changed since confirmed", the conflict merge and the closed-item rule (overseer B4).
   */
  confirmed: EntryValues | null;
  /** Removed by the person. Kept in the draft so the change log and Toolbox stay right; not sent. */
  deleted: boolean;
  /**
   * The Cortex task this time was logged or timed from (the task's file name, as `LogTimeRequest.taskId` and
   * `TimerFile.taskId` carry it), else null. Local only: never sent to Toolbox (`EntryInput` has no such field).
   * Absent in drafts saved before task records (section 5c): read as null.
   */
  taskId?: string | null;
}

export type DayStatus = 'not-confirmed' | 'confirmed' | 'changed' | 'not-sent' | 'conflict';

export interface DayDraft {
  version: 1;
  workDate: string;
  entries: DraftEntry[];
  /** Changes since the day was made; sent only while `revision` is 0. */
  changes: LocalChange[];
  /** Toolbox's revision of this day as last confirmed or read: 0 = never confirmed. */
  revision: number;
  /**
   * The exact submission last attempted and not yet answered (overseer B3). While set, Confirm resends this
   * body unchanged first; edits made since show as "changed". Problems map `entries[i]` through this body.
   */
  pending: { submissionId: string; body: DaySubmission } | null;
  /** When the stored day was last read from Toolbox, or null. */
  storedReadAt: string | null;
  status: DayStatus;
  /** Problems from the last refused confirm, by entry id ('' = the day). */
  problems: Array<{ entryId: string; message: string }>;
  updatedAt: string;
}

/** `<dataDir>/time/links.json`: which Toolbox work item a project or client is. */
export interface TimeLinksFile {
  version: 1;
  projects: Record<ProjectKey, string>;
  clients: Record<string, string>;
}

/** `<dataDir>/time/connection.json`. Never the token (that is in the Keychain). */
export interface ConnectionFile {
  version: 1;
  origin: string;
  connectionId: string;
  expiresAt: string;
  connectedAt: string;
}

// ─── 4. The app's own routes (decision 14) ─────────────────────────────────────────────────────────────

export const TIME_ROUTES = {
  status: '/api/time/status',
  connect: '/api/time/connect',
  disconnect: '/api/time/disconnect',
  /** `POST { url: string | null }` → TimeStatus. Owners and scouts; decision 2 rules; changing it disconnects. */
  address: '/api/time/address',
  workItems: '/api/time/work-items',
  day: (date: string) => `/api/time/day/${date}`,
  refresh: (date: string) => `/api/time/day/${date}/refresh`,
  entries: (date: string) => `/api/time/day/${date}/entries`,
  entry: (date: string, id: string) => `/api/time/day/${date}/entries/${id}`,
  /** `POST` → SuggestAnswer (decision 33). Changes nothing: the suggestion is not stored, logged or sent. */
  suggest: (date: string, id: string) => `/api/time/day/${date}/entries/${id}/suggest`,
  confirm: (date: string) => `/api/time/day/${date}/confirm`,
  /** `GET` → TimerState (also beats the sleep heartbeat). Phase B, plan docs/plans/2026-11-30-time-log-and-timer.md. */
  timer: '/api/time/timer',
  /** `POST TimerStartRequest` → TimerState. Refused (400) while a timer is running or waiting for an answer. */
  timerStart: '/api/time/timer/start',
  /** `POST {}` → TimerAnswer. Safe to repeat: stopping with no timer answers idle. */
  timerStop: '/api/time/timer/stop',
  /** `POST TimerAnswerRequest` → TimerAnswer. Only while the timer is `asking`; otherwise answers idle. */
  timerAnswer: '/api/time/timer/answer',
  /**
   * `POST {}` → TimerState (plan docs/plans/2026-11-30-timer-chip-pause.md). Pausing a paused timer answers it
   * unchanged; with no timer, or one waiting for an answer, a 400.
   */
  timerPause: '/api/time/timer/pause',
  /** `POST {}` → TimerState. Resuming a ticking timer answers it unchanged; no timer or asking: a 400. */
  timerResume: '/api/time/timer/resume',
  /** `POST LogTimeRequest` → LogTimeAnswer. */
  log: '/api/time/log',
  /** `GET` → ProjectLinksAnswer; `POST ProjectLinkRequest` → ProjectLinksAnswer. */
  projectLinks: '/api/time/project-links',
  /** `POST ProjectItemRequest` → ProjectItemAnswer: add a Cortex project to Toolbox as a work item. */
  projectItem: '/api/time/project-item',
  /** `POST NoteTaskRequest` → NoteTaskAnswer (section 5c). Always today's day; safe to repeat. */
  taskRecords: '/api/time/task-records',
  /** `POST RemoveTaskRecordRequest` → DayView (section 5c). A POST with a JSON body, never a DELETE. */
  taskRecordRemove: (date: string) => `/api/time/day/${date}/task-records/remove`,
} as const;

/** The public loopback path Toolbox redirects to (decision 4). Not under /api. */
export const TOOLBOX_CALLBACK_PATH = '/toolbox-callback';

export type ConnectionState =
  | { state: 'no-address' }
  | { state: 'not-connected'; origin: string; pending: boolean }
  | { state: 'connected'; origin: string; expiresAt: string; reconnectSoon: boolean }
  | { state: 'lost'; origin: string; reason: 'expired' | 'revoked' | 'refused' };

/** `GET status`. */
export interface TimeStatus {
  connection: ConnectionState;
  /** The Toolbox address in use and where it came from (`TDS_TOOLBOX_URL` wins and can't be changed in Settings). */
  address: { url: string | null; source: 'env' | 'settings' | 'default' };
  /** Earliest day the screen offers (today minus 62 days), YYYY-MM-DD. */
  earliest: string;
  today: string;
}

/** `POST connect` → the URL Cortex has opened (also shown as a link if the browser didn't open). */
export interface ConnectAnswer {
  url: string;
}

/** Work item as the screen shows it. */
export interface WorkItemOption extends WireWorkItem {}

/** `GET work-items`. `items` is empty when not connected. */
export interface WorkItemsAnswer {
  items: WorkItemOption[];
  /** True when the last fetch failed (for example Toolbox's list is over its cap) and `items` is the saved copy. */
  stale: boolean;
  fetchedAt: string | null;
}

/** An entry as the screen shows it. */
export interface DayEntryView {
  id: string;
  source: EntrySource;
  certainty: Certainty;
  values: EntryValues;
  /** End time, when startAt is set. */
  endAt: string | null;
  edited: LoggedField[];
  /** "Cortex chat: <project title or client name>". The chat's own title is `titleHint`, never this. */
  evidence: string | null;
  /**
   * The chat's own title as a hint (decision 32): a custom title or Claude Code's summary when it isn't the
   * first prompt, one line, at most 80 characters. View only: never stored in the draft, logged or sent to
   * Toolbox, unless the person uses it as the description (an ordinary description edit). Null otherwise.
   */
  titleHint: string | null;
  /** "Use as description" is offered: there is a hint and the chat's project isn't restricted (decision 32.4). */
  hintAcceptable: boolean;
  /**
   * "Suggest from chat" is offered (decision 33): the entry has a `chatId`, the chat isn't personal and its
   * project isn't restricted (the same lookup as `hintAcceptable`, failing closed). Needs no title hint.
   */
  suggestAllowed: boolean;
  /**
   * The sdkSessionId of the chat this came from, while Cortex still lists that chat (decision A), so the
   * screen can open it. Null otherwise. View only: never sent to Toolbox.
   */
  chatId: string | null;
  claudeMinutes: number | null;
  missing: boolean;
  fromToolbox: boolean;
  /** Place label for "Remember for …", or null. */
  placeLabel: string | null;
  /** The entry's Cortex project (from its place), or null. Null for a personal project. */
  project: ProjectKey | null;
  /**
   * "Add to Toolbox" is offered: the entry has a project that is not personal or restricted (failing closed),
   * the entry has no work item, no listed work item carries the project's key, this Mac remembers no work item
   * for it, and Toolbox is connected.
   */
  projectAddable: boolean;
  /**
   * Why "Add to Toolbox" is not offered when it otherwise would be: 'restricted' when the restricted check on the
   * entry's own project is the only thing in the way. That check fails closed, so the screen gives the reason
   * only where the project's card says restricted too. Null otherwise.
   */
  projectAddBlocked: 'restricted' | null;
  /** The work item is not in Toolbox's active list. */
  workItemClosed: boolean;
  problems: string[];
}

/** `GET day/:date`, and the answer to every change on the day. */
export interface DayView {
  workDate: string;
  status: DayStatus;
  revision: number;
  entries: DayEntryView[];
  totalMinutes: number;
  totals: Array<{ workItemId: string | null; minutes: number; billableMinutes: number }>;
  /** Gaps over 15 minutes between the first and last entry. */
  gaps: Array<{ startAt: string; minutes: number }>;
  dayProblems: string[];
  /** Why Confirm is disabled, or null when it can be pressed. */
  confirmBlocked: string | null;
  /** Notes from capture, e.g. a transcript too large to read, or "No chat history is kept this far back". */
  captureNotes: string[];
  /** "This removes private detail" / "Remove as private" are offered only while revision is 0 (overseer B5). */
  privateAllowed: boolean;
  /**
   * Section 5c: the project tasks the person opened or added on this day that have no time yet, oldest first.
   * Not entries: never counted in `totalMinutes`, `totals` or `gaps`, never sent, never a reason for
   * `confirmBlocked`.
   */
  taskRecords: TaskRecordView[];
}

/** `POST day/:date/entries`. */
export interface AddEntryRequest {
  values: EntryValues;
}

/** `PATCH day/:date/entries/:id`: only the fields given change. */
export interface EntryPatchRequest {
  description?: string;
  workItemId?: string | null;
  startAt?: string | null;
  minutes?: number;
  billable?: boolean;
  /** This description edit removes private detail. */
  privateEdit?: boolean;
  /** Save the work item as the link for this entry's project (or client). Default true when there is a place. */
  remember?: boolean;
}

/**
 * `POST day/:date/entries/:id/suggest` (decision 33): a one-line description Claude suggests from the entry's
 * chat, at most SUGGESTION_MAX_CHARS. Shown in the edit panel only; it reaches the day only if the person
 * saves it (an ordinary description edit). Never stored, logged or sent by the server.
 */
export interface SuggestAnswer {
  suggestion: string;
}
export const SUGGESTION_MAX_CHARS = 100;

/** `DELETE day/:date/entries/:id?private=1`. */
export interface EntryDeleteQuery {
  private?: boolean;
}

/** `POST day/:date/confirm`. */
export type ConfirmAnswer =
  | { outcome: 'confirmed'; day: DayView; repeated: boolean }
  | { outcome: 'conflict'; day: DayView; stored: StoredDay }
  | { outcome: 'invalid' | 'locked' | 'forbidden'; day: DayView }
  | { outcome: 'not-connected' | 'not-sent'; day: DayView; message: string };

// ─── 5. The server facade (Builder C wires routes to this) ─────────────────────────────────────────────

/**
 * The loopback callback's result. `server/http/server.ts` turns it into a page with the existing
 * `plainPage`/`sendHtml` helpers. `state` = wrong or missing state (pending connect left alone).
 */
export type CallbackOutcome =
  | { ok: true }
  | { ok: false; reason: 'state' | 'expired' | 'denied' | 'exchange' | 'too-many' | 'storage' };

export interface TimeService {
  status(): Promise<TimeStatus>;
  /** Phase B. The timer; throws TimeServiceError `bad-request` for a refused start or answer. */
  timer(): Promise<TimerState>;
  startTimer(req: TimerStartRequest): Promise<TimerState>;
  stopTimer(): Promise<TimerAnswer>;
  answerTimer(req: TimerAnswerRequest): Promise<TimerAnswer>;
  /** Pause and Resume keep the timer running; throws TimeServiceError `bad-request` with no timer or asking. */
  pauseTimer(): Promise<TimerState>;
  resumeTimer(): Promise<TimerState>;
  /** Log time by hand: adds a manual entry to the day and remembers the project's work item. */
  logTime(req: LogTimeRequest): Promise<LogTimeAnswer>;
  projectLinks(): Promise<ProjectLinksAnswer>;
  setProjectLink(req: ProjectLinkRequest): Promise<ProjectLinksAnswer>;
  /**
   * Add a Cortex project to Toolbox as a work item, for everyone. Throws TimeServiceError `bad-request` with a
   * plain message when the project is unknown, personal or restricted (failing closed), when Toolbox refuses or
   * has no such route, when the account isn't allowed, or when Toolbox can't be reached. The name, kind and
   * client name come from the brain: the browser sends only the project key.
   */
  projectItem(req: ProjectItemRequest): Promise<ProjectItemAnswer>;
  connect(): Promise<ConnectAnswer>;
  disconnect(): Promise<TimeStatus>;
  /** Throws TimeServiceError `bad-request` for an address decision 2 refuses. */
  setAddress(url: string | null): Promise<TimeStatus>;
  /** Public loopback callback (decision 4). */
  callback(query: URLSearchParams): Promise<CallbackOutcome>;
  workItems(refresh: boolean): Promise<WorkItemsAnswer>;
  day(workDate: string): Promise<DayView>;
  refresh(workDate: string): Promise<DayView>;
  addEntry(workDate: string, req: AddEntryRequest): Promise<DayView>;
  changeEntry(workDate: string, id: string, req: EntryPatchRequest): Promise<DayView>;
  deleteEntry(workDate: string, id: string, opts: EntryDeleteQuery): Promise<DayView>;
  confirm(workDate: string): Promise<ConfirmAnswer>;
  /**
   * Decision 33: Claude reads a side copy of the entry's chat and suggests a description. Reads the day,
   * writes nothing. Throws TimeServiceError: bad-request (no chat, personal or restricted), not-found, busy
   * (Claude is still working in that chat), failed.
   */
  suggest(workDate: string, id: string): Promise<SuggestAnswer>;
  /**
   * Section 5c: note that the person opened or added a project task today. Never throws for a task that makes no
   * record (unknown, no project, personal, finished project, the day's cap reached): it answers `noted: false`.
   * Throws TimeServiceError `bad-request` only for a request that isn't a NoteTaskRequest.
   */
  noteTask(req: NoteTaskRequest): Promise<NoteTaskAnswer>;
  /** Section 5c: take a task record off a day. Safe to repeat; an unknown task answers the day unchanged. */
  removeTaskRecord(workDate: string, req: RemoveTaskRecordRequest): Promise<DayView>;
}

/**
 * Thrown by TimeService for a bad request (400), unknown entry (404), a day out of range (400), a chat Claude
 * is still working in (`busy`, 409) or a suggestion that didn't come (`failed`, 500, message kept).
 */
export interface TimeServiceError {
  code: 'bad-request' | 'not-found' | 'busy' | 'failed';
  message: string;
}

// ─── 5b. Log time and the timer (phase B; plan docs/plans/2026-11-30-time-log-and-timer.md) ────────────

export const TIMER_FILE = 'time/timer.json';
export const TIMER_VERSION = 1;
/** A timer with more worked minutes than this (pauses left out) asks before saving (decision 9). */
export const TIMER_LONG_MINUTES = 600;
/**
 * Sleep signal: the server beats a heartbeat into the timer file every minute while a timer ticks (and on each
 * `GET timer`). A gap bigger than this between two beats means the Mac slept (a sleeping Mac freezes the
 * server too) or Cortex was closed, so the stop asks before saving.
 */
export const TIMER_SLEEP_GAP_MINUTES = 10;
/**
 * The most finished pauses one timer keeps (plan 2026-11-30-timer-chip-pause, decision 1). Keeps the file
 * small; a further pause is refused with a plain message.
 */
export const TIMER_MAX_PAUSES = 100;

/**
 * `<dataDir>/time/timer.json`, 0600: the only contract with Cortex Time (decision 11). Absent = no timer.
 * `running: true` = ticking, or paused (`pausedAt` set). `running: false` = stopped but waiting for an
 * answer (`ask` is set); Cortex Time treats it as not running. Written atomically; a reader may see either the old or the new file, never half.
 */
export interface TimerFile {
  version: typeof TIMER_VERSION;
  /** Lower-case UUID; entry ids are derived from it and the date. */
  id: string;
  running: boolean;
  /** ISO 8601 instant (UTC). */
  startedAt: string;
  /** What the timer is for, one line (for the bar and the menu bar). */
  label: string;
  /** Cortex project key, or null. */
  project: ProjectKey | null;
  /** Toolbox work item (project or task) the time goes to, or null (assigned later in My day). */
  workItemId: string | null;
  /** Cortex task id when started from a task card, else null. Makes the entry's source `cortex-task`. */
  taskId: string | null;
  /** The entry's description (defaults to the label). */
  description: string;
  /** The server's last heartbeat (ISO instant). */
  heartbeatAt: string;
  /** A gap over TIMER_SLEEP_GAP_MINUTES was seen while running. */
  slept: boolean;
  /** Set when stopped and waiting for an answer. */
  stoppedAt: string | null;
  ask: TimerAsk | null;
  /**
   * When the current pause began (ISO instant), or null while ticking. A paused timer is still `running`, so
   * Cortex Time and the start/stop rules see it as running. Absent in older files: read as null.
   */
  pausedAt: string | null;
  /** Finished pauses, oldest first, at most TIMER_MAX_PAUSES. Absent in older files: read as []. */
  pauses: TimerPause[];
}

/** A finished pause: the time between `from` and `to` (ISO instants) is not worked time. */
export interface TimerPause {
  from: string;
  to: string;
}

/** Why a stop asks: over the long limit, a sleep was seen, or saving it was refused. */
export type TimerReason = 'long' | 'slept' | 'refused';

export interface TimerAsk {
  reasons: TimerReason[];
}

/** What the screen shows. `idle` = no timer. */
export type TimerState =
  | { state: 'idle' }
  | {
      state: 'running';
      id: string;
      startedAt: string;
      label: string;
      project: ProjectKey | null;
      workItemId: string | null;
      taskId: string | null;
      /** When the current pause began, or null while ticking. */
      pausedAt: string | null;
      /** The finished pauses, in ms. Worked time = now − startedAt − pausedMs − (now − pausedAt, if paused). */
      pausedMs: number;
    }
  | {
      /** Stopped; the person must save, shorten or discard. */
      state: 'asking';
      id: string;
      startedAt: string;
      stoppedAt: string;
      label: string;
      project: ProjectKey | null;
      workItemId: string | null;
      taskId: string | null;
      reasons: TimerReason[];
      /** Worked minutes from start to stop (pauses left out). */
      minutes: number;
    };

export interface TimerStartRequest {
  /** Cortex project key the timer is for, or null. */
  project: ProjectKey | null;
  /** The Toolbox item (project or task) to log to. Null: the project's remembered item is used, if any. */
  workItemId: string | null;
  /** Cortex task id when started from a task card. */
  taskId?: string | null;
  /** Shown on the bar; 1 to 200 characters. Also the description unless `description` is given. */
  label: string;
  description?: string;
  /** Remember `workItemId` for `project` (default true). */
  remember?: boolean;
}

export interface TimerSaved {
  workDate: string;
  entryId: string;
  minutes: number;
}

/** The answer to stop and answer. */
export interface TimerAnswer {
  /** `idle` once saved or discarded; `asking` when the stop needs an answer. */
  timer: TimerState;
  /** Entries written by this call (one per London day); empty when asking, discarded or repeated. */
  saved: TimerSaved[];
  /** A saved entry overlaps a captured chat entry on its day: check My day for double counting. */
  overlapsChat: boolean;
}

export type TimerAnswerRequest =
  | { action: 'save' }
  | { action: 'shorten'; minutes: number }
  | { action: 'discard' };

/** `POST log`: add a manual entry to a day. */
export interface LogTimeRequest {
  /** YYYY-MM-DD, Europe/London; within the last 62 days, up to today. */
  date: string;
  /** Clock time `HH:MM` (London) the time started, or null for time with no clock time. */
  start: string | null;
  /** Whole minutes, 1 to 1440. */
  minutes: number;
  description: string;
  /** The Toolbox item (project or task), or null to assign later. */
  workItemId: string | null;
  /** Cortex project key to remember `workItemId` for (default: nothing remembered). */
  project?: ProjectKey | null;
  /** Cortex task id when logged from a task card: the entry's source is `cortex-task`. */
  taskId?: string | null;
  /**
   * The day (YYYY-MM-DD) whose "Tasks with no time yet" line this was logged from. When the time lands on a
   * different day, that line is taken off its day: the person has dealt with it, though that day has no entry
   * for the task. Ignored without `taskId`, and when it is the same day as `date` (the entry hides the line).
   */
  listedOn?: string | null;
  /** Remember `workItemId` for `project` (default true when both are given). */
  remember?: boolean;
}

export interface LogTimeAnswer {
  day: DayView;
  entryId: string;
}

/** `GET`/`POST project-links`: the Cortex project → Toolbox item memory (`links.projects`). */
export interface ProjectLinksAnswer {
  projects: Record<ProjectKey, string>;
}
export interface ProjectLinkRequest {
  project: ProjectKey;
  /** Null forgets it. */
  workItemId: string | null;
}

/** `POST project-item`. */
export interface ProjectItemRequest {
  project: ProjectKey;
}
export interface ProjectItemAnswer {
  /** The project's work item in Toolbox. */
  workItemId: string;
  /** The list, fetched again after the change. */
  workItems: WorkItemsAnswer;
  /** One or two plain sentences to show, e.g. "Added Website rebuild to Toolbox." */
  message: string;
}

// ─── 5c. Task records (plan docs/plans/2026-12-10-task-records-in-my-day.md) ───────────────────────────

/** `<dataDir>/time/tasks/<date>.json`, 0600, one file per London day. Never sent anywhere. */
export const TIME_TASKS_DIR = 'time/tasks';
export const TASK_RECORDS_VERSION = 1;
/** A day keeps at most this many records (removed ones count); past it, nothing more is noted that day. */
export const MAX_TASK_RECORDS_PER_DAY = 100;
/** A stored title is cut to this many characters. */
export const TASK_RECORD_TITLE_MAX = 200;
/** The longest task file name that is noted: the same limit Log time's `taskId` has, so Add time is never refused. */
export const TASK_RECORD_ID_MAX = 100;
/** The task panel notes an open only after the task has been on show this long (stepping past leaves no record). */
export const TASK_OPEN_DWELL_MS = 3000;

/** How the task reached the day. `created` wins over `opened`, whichever is noted first. */
export type TaskRecordHow = 'opened' | 'created';

/**
 * One task the person opened or added on a day. A record is a prompt to add time, not time: it has no minutes.
 * It is shown while it is not `removed` and the day's draft has no live entry whose `taskId` is this task.
 */
export interface TaskRecord {
  /** The task's file name in `todo/` (`TodoItem.id` of a TDS task; also `AskedTodo.id` and `TeamTodo.id`). */
  taskId: string;
  /** The task's title when last noted, trimmed, at most TASK_RECORD_TITLE_MAX. */
  title: string;
  /** The task's project when last noted: a live client project (never personal, never finished). */
  project: ProjectKey;
  how: TaskRecordHow;
  /** ISO 8601 instants (UTC). `firstAt` places the row in the day; `lastAt` is the latest open. */
  firstAt: string;
  lastAt: string;
  /** Taken off the day by the person. Noting the task again brings it back, with `firstAt` moved to then. */
  removed: boolean;
}

export interface TaskRecordsFile {
  version: typeof TASK_RECORDS_VERSION;
  /** YYYY-MM-DD, Europe/London. */
  workDate: string;
  records: TaskRecord[];
}

/** A record as My day shows it. */
export interface TaskRecordView {
  taskId: string;
  title: string;
  project: ProjectKey;
  /** The project's title, or null when the brain no longer lists it. */
  projectLabel: string | null;
  how: TaskRecordHow;
  /** `TaskRecord.firstAt`. */
  at: string;
}

/**
 * `POST task-records`. The browser sends only the task's file name and how: the title and the project come
 * from the brain (`TimeServiceDeps.taskFacts`), so a made-up title or project can't be planted.
 */
export interface NoteTaskRequest {
  /** A TDS task's file name: `^[A-Za-z0-9][A-Za-z0-9._-]*\.md$`, at most TASK_RECORD_ID_MAX characters. */
  taskId: string;
  how: TaskRecordHow;
}
export interface NoteTaskAnswer {
  /** True when today's day now holds a record for the task (new, refreshed or brought back). */
  noted: boolean;
}

/** `POST day/:date/task-records/remove`. */
export interface RemoveTaskRecordRequest {
  taskId: string;
}

/**
 * What the brain says about an open TDS task the person may see (their own, open to anyone, one they passed on
 * that is still waiting, or a teammate's), read through `brain.teamTodo(id, identity)`, which applies the task
 * rule (a hidden project's task is not found unless it is theirs). `project` is the matched key (`projectMatch.how`
 * is `key` or `legacy`) of a card that is not personal and not finished, else null. Null when there is no such
 * task, or the read fails. Built in `server/time/task-facts.ts`.
 */
export interface TaskFacts {
  title: string;
  project: ProjectKey | null;
}

// ─── 6. Internal seams (Builder A ↔ Builder B; overseer 4e) ────────────────────────────────────────────

/** Outcome of a Toolbox call. Only `unauthorised` (401) clears the connection (overseer: SHOULD). */
export type ToolboxCall<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      kind: 'unauthorised' | 'off' | 'forbidden' | 'rate-limited' | 'server' | 'network' | 'too-large';
    }
  | { ok: false; kind: 'error'; code: ToolboxErrorCode; status: number };

/** What `ToolboxClient.cortexProject` answers: Toolbox's 409 refusal comes back in band, like a `DayResult`. */
export type CortexProjectResult =
  | { ok: true; item: WireWorkItem; created: boolean }
  | { ok: false; message: string };

/**
 * Builder A. Server-side only; the token never leaves it. Every call: `redirect: 'error'`, 10 s timeout,
 * 2 MB answer cap, `Authorization: Bearer`, no cookies. `submitDay` reads both `{ok:false}` and `{error}`.
 */
export interface ToolboxClient {
  exchange(origin: string, code: string, codeVerifier: string): Promise<ToolboxCall<TokenAnswer>>;
  revoke(): Promise<ToolboxCall<void>>;
  /** Always `?tasks=1`. A malformed `merged` row fails the whole call (never a partial merge map). */
  workItems(): Promise<ToolboxCall<WireWorkItemList>>;
  /** `POST /api/time/cortex-projects`. A 404 is `off`, a 403 `forbidden`; a 409 refusal comes back in band. */
  cortexProject(req: WireCortexProjectRequest): Promise<ToolboxCall<CortexProjectResult>>;
  readDay(workDate: string): Promise<ToolboxCall<StoredDay>>;
  /** `DayResult` covers 200/400/403/409/423 answers in the `{ok}` shape. */
  submitDay(body: DaySubmission): Promise<ToolboxCall<DayResult>>;
}

/**
 * Builder A. macOS Keychain via `security -i` (command on stdin, never argv); token checked against
 * `^tds_time_[0-9a-f]{64}$`, every value quoted, `-U`, read back and compared, 5 s timeout, cached in memory.
 * No file fallback: a failed save revokes the new token and fails the connect.
 */
export interface TokenStore {
  read(origin: string): Promise<string | null>;
  save(origin: string, token: string): Promise<void>;
  remove(origin: string): Promise<void>;
}

/**
 * Builder B, pure. The submission for the draft as it stands: live (not deleted) entries, `changes` only
 * when `draft.revision` is 0 and with changes older than 60 days dropped, collapsed to fit
 * MAX_CHANGES_PER_SUBMISSION and 900 KB. If `draft.pending` is set, returns that body unchanged.
 */
export type BuildSubmissionFn = (draft: DayDraft, newSubmissionId: () => string, now: Date) => DaySubmission;

/**
 * Builder B, pure. The draft after Toolbox answered `body`. `stored` is the day read after a conflict.
 * ok → revision set, per-entry `confirmed` snapshots, changes cleared, pending cleared, status
 * confirmed (or changed, if edited since `body`). conflict → union by id with `stored` (decision 11). invalid /
 * locked / forbidden → problems mapped through `body`, pending cleared. Network/server → pending kept, not-sent.
 */
export type ApplyResultFn = (
  draft: DayDraft,
  body: DaySubmission,
  result: ToolboxCall<DayResult>,
  stored: StoredDay | null,
  now: Date,
) => DayDraft;
