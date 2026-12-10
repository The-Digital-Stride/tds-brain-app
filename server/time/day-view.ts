/**
 * My day (contract §4, decisions 12, 21, 26): the day as the screen shows it. Pure.
 * Evidence says "Cortex chat: <project title or client name>", never a chat's title or id. The chat's own
 * title is joined here, by `captured.chatId`, as `titleHint` (decision 32), and its id as `chatId` while
 * Cortex still lists the chat (decision A): both only in the view, never in the draft.
 */
import {
  type ChatPlace,
  type DayDraft,
  type DayEntryView,
  type DayView,
  type DraftEntry,
  MAX_DESCRIPTION_LENGTH,
  MAX_ENTRIES_PER_DAY,
  MINUTES_PER_DAY,
  type TaskRecordView,
  type WireWorkItem,
} from '../../shared/time-contract.ts';
import { privateAllowed } from './changes.ts';
import { type ChatTitles, titleHint } from './chat-titles.ts';
import { londonDate, londonDayBounds } from './day-store.ts';

const MIN = 60_000;
/** Gaps longer than this between entries are shown. */
export const GAP_MINUTES = 15;

export const BLOCK_NOT_CONNECTED = 'Connect to Toolbox to confirm this day.';
export const BLOCK_FUTURE = "You can't confirm a day that hasn't happened yet.";
export const BLOCK_TOO_MANY = `A day can have at most ${MAX_ENTRIES_PER_DAY} entries. Remove some, then confirm.`;
export const BLOCK_BILLABLE = 'Billable time needs a client or project. Check the marked entries.';
export const BLOCK_CLOSED = "An entry uses a work item that's closed in Toolbox. Pick another for it.";
export const BLOCK_DESCRIPTION = `A description is longer than ${MAX_DESCRIPTION_LENGTH} characters. Shorten it, then confirm.`;
export const BLOCK_CROSSES = 'An entry runs past midnight. Shorten it so it ends on this day.';
export const BLOCK_TOO_LONG = 'The day adds up to more than 24 hours. Check the times.';

const P_BILLABLE = 'Billable time needs a client or project.';
const P_CLOSED = 'This work item is closed in Toolbox. Pick another.';
const P_DESCRIPTION = `The description is longer than ${MAX_DESCRIPTION_LENGTH} characters.`;
const P_CROSSES = 'This entry runs past midnight. Shorten it so it ends on this day.';
const P_MISSING = 'Your chats no longer show this time. Check it before you confirm.';
const missingNote = (n: number) =>
  n === 1
    ? '1 entry is no longer found in your chats. Check it before you confirm.'
    : `${n} entries are no longer found in your chats. Check them before you confirm.`;

export interface DayViewOptions {
  connected: boolean;
  /** From capture (transcript-times), passed through. */
  captureNotes?: string[];
  /** Whether `workItems` is a real list (fetched or cached). Defaults to "it has items". */
  workItemsKnown?: boolean;
  /** Chats Cortex still lists, with what their titles are made from. Absent: none known (no hints, no ids). */
  chats?: ChatTitles;
  /** The place is a restricted project, so a hint is shown with no one-click use. Absent: never restricted. */
  restricted?: (place: ChatPlace) => boolean;
  /** A chat marked personal (decision 33: never offered to "Suggest from chat"). Absent: none is. */
  personalChat?: (chatId: string) => boolean;
  /**
   * The entry's chat's place now: a chat can be moved after capture saved `e.place` (a frozen entry, a
   * confirmed day). `undefined`: it can't be told, so no hint is one-click and no suggestion is offered.
   * Absent: the saved place stands.
   */
  placeNow?: (e: DraftEntry) => ChatPlace | null | undefined;
  /**
   * This Mac's remembered project links (project key → work item id), for "Add to Toolbox"
   * (plan 2026-12-09-cortex-projects-in-toolbox). Absent: not known, so Add is never offered.
   */
  projectLinks?: Readonly<Record<string, string>>;
  /**
   * The day's task records to show (plan 2026-12-10-task-records-in-my-day, decision 8), already chosen and
   * labelled. Passed through as `taskRecords`: they never change totals, gaps or `confirmBlocked`. Absent: none.
   */
  taskRecords?: readonly TaskRecordView[];
}

type PlaceOpts = Pick<DayViewOptions, 'restricted' | 'placeNow'>;

/** The places to check for an entry: the saved one and, when given, the chat's current one. Null: unknown. */
function placesOf(e: DraftEntry, opts: PlaceOpts): ChatPlace[] | null {
  const saved = e.place ? [e.place] : [];
  if (!opts.placeNow) return saved;
  const now = opts.placeNow(e);
  if (now === undefined) return null;
  return now ? [...saved, now] : saved;
}

/** Either place is a restricted project, or the current place can't be told. */
function inRestricted(e: DraftEntry, opts: PlaceOpts): boolean {
  const places = placesOf(e, opts);
  return places === null || places.some((p) => opts.restricted?.(p) ?? false);
}

/**
 * Whether "Suggest from chat" may read this entry's chat (decision 33): Cortex still lists the chat, it isn't
 * personal (by kind or a personal project) and its project isn't restricted, judged on the place saved at
 * capture and the chat's place now. Shared by the view and the route.
 */
export function suggestAllowed(
  e: DraftEntry,
  chatListed: boolean,
  opts: Pick<DayViewOptions, 'restricted' | 'personalChat' | 'placeNow'>,
): boolean {
  if (!e.captured || !chatListed) return false;
  if (opts.personalChat?.(e.captured.chatId)) return false;
  // Both the place saved at capture and the chat's place now (it may have moved since).
  const places = placesOf(e, opts);
  if (places === null || places.some((p) => p.project?.startsWith('personal/'))) return false;
  return !inRestricted(e, opts);
}

export type LabelFor = (place: ChatPlace) => string | null;

const startMs = (e: DraftEntry) => (e.values.startAt === null ? null : Date.parse(e.values.startAt));

function byTime(a: DraftEntry, b: DraftEntry): number {
  const sa = startMs(a);
  const sb = startMs(b);
  if (sa === null || sb === null) return sa === sb ? 0 : sa === null ? 1 : -1;
  return sa - sb;
}

export function dayView(
  draft: DayDraft,
  workItems: readonly WireWorkItem[],
  labelFor: LabelFor,
  now: Date,
  opts: DayViewOptions,
): DayView {
  const known = opts.workItemsKnown ?? workItems.length > 0;
  const listed = new Set(workItems.map((w) => w.id));
  const dayEnd = londonDayBounds(draft.workDate).end;
  const live = draft.entries.filter((e) => !e.deleted).sort(byTime);

  const flags = { billable: false, closed: false, description: false, crosses: false };
  let missing = 0;
  const ids = new Set(live.map((e) => e.id));

  const entries = live.map((e): DayEntryView => {
    const v = e.values;
    const start = startMs(e);
    const end = start === null ? null : start + v.minutes * MIN;
    const closed = known && v.workItemId !== null && !listed.has(v.workItemId);
    // Toolbox lets confirmed time keep an archived item (decision 26).
    const closedBlocks = closed && (e.confirmed === null || e.confirmed.workItemId !== v.workItemId);
    const problems = draft.problems.filter((p) => p.entryId === e.id).map((p) => p.message);
    const add = (message: string) => {
      if (!problems.includes(message)) problems.push(message);
    };
    if (v.billable && v.workItemId === null) {
      flags.billable = true;
      add(P_BILLABLE);
    }
    if (closedBlocks) {
      flags.closed = true;
      add(P_CLOSED);
    }
    if (v.description.trim().length > MAX_DESCRIPTION_LENGTH) {
      flags.description = true;
      add(P_DESCRIPTION);
    }
    if (end !== null && end > dayEnd) {
      flags.crosses = true;
      add(P_CROSSES);
    }
    if (e.missing) {
      missing++;
      add(P_MISSING);
    }
    const placeLabel = e.place ? labelFor(e.place) : null;
    const fromChat = e.source === 'cortex-chat' || e.captured !== null;
    const chatId = e.captured && opts.chats?.has(e.captured.chatId) ? e.captured.chatId : null;
    const hint = chatId === null ? null : titleHint(opts.chats?.get(chatId));
    // A chat since moved to a personal project keeps its title off one-click too, as for a restricted one.
    const restricted =
      inRestricted(e, opts) ||
      (placesOf(e, opts) ?? []).some((p) => p.project?.startsWith('personal/') ?? false);
    // The entry's Cortex project (contract part 3): never a personal one.
    const project = e.place?.project && !e.place.project.startsWith('personal/') ? e.place.project : null;
    // "Add to Toolbox" fails closed: it needs the restricted check, the list, this Mac's links and the connection.
    const addWanted =
      project !== null &&
      v.workItemId === null &&
      opts.connected &&
      known &&
      opts.projectLinks !== undefined &&
      !Object.hasOwn(opts.projectLinks, project) &&
      !workItems.some((w) => w.cortexKey === project);
    const projectAddable = addWanted && opts.restricted !== undefined && !restricted;
    // The reason, for the screen: only when it is the entry's own project that the restricted check stopped.
    const projectAddBlocked =
      addWanted && !projectAddable && e.place !== null && opts.restricted?.(e.place) === true
        ? ('restricted' as const)
        : null;
    return {
      id: e.id,
      source: e.source,
      certainty: e.certainty,
      values: v,
      endAt: end === null ? null : new Date(end).toISOString(),
      edited: e.edited,
      evidence: fromChat ? (placeLabel ? `Cortex chat: ${placeLabel}` : 'Cortex chat') : null,
      titleHint: hint,
      hintAcceptable: hint !== null && !restricted,
      suggestAllowed: suggestAllowed(e, chatId !== null, opts),
      chatId,
      claudeMinutes: e.captured ? e.captured.claudeMinutes : null,
      missing: e.missing,
      fromToolbox: e.fromToolbox,
      placeLabel,
      project,
      projectAddable,
      projectAddBlocked,
      workItemClosed: closed,
      problems,
    };
  });

  const totalsMap = new Map<
    string | null,
    { workItemId: string | null; minutes: number; billableMinutes: number }
  >();
  let totalMinutes = 0;
  for (const e of live) {
    const key = e.values.workItemId;
    const row = totalsMap.get(key) ?? { workItemId: key, minutes: 0, billableMinutes: 0 };
    row.minutes += e.values.minutes;
    if (e.values.billable) row.billableMinutes += e.values.minutes;
    totalsMap.set(key, row);
    totalMinutes += e.values.minutes;
  }
  const totals = [...totalsMap.values()].sort(
    (a, b) => b.minutes - a.minutes || (a.workItemId ?? '￿').localeCompare(b.workItemId ?? '￿'),
  );

  const gaps: DayView['gaps'] = [];
  let reach: number | null = null;
  for (const e of live) {
    const start = startMs(e);
    if (start === null) continue;
    if (reach !== null && start - reach > GAP_MINUTES * MIN) {
      gaps.push({ startAt: new Date(reach).toISOString(), minutes: Math.round((start - reach) / MIN) });
    }
    const end = start + e.values.minutes * MIN;
    reach = reach === null ? end : Math.max(reach, end);
  }

  const dayProblems = draft.problems
    .filter((p) => p.entryId === '' || !ids.has(p.entryId))
    .map((p) => p.message);
  if (missing > 0) dayProblems.push(missingNote(missing));

  let confirmBlocked: string | null = null;
  if (!opts.connected) confirmBlocked = BLOCK_NOT_CONNECTED;
  else if (draft.workDate > londonDate(now)) confirmBlocked = BLOCK_FUTURE;
  else if (!draft.pending) {
    // A waiting send goes again exactly as it was, so only the connection can stop it.
    if (live.length > MAX_ENTRIES_PER_DAY) confirmBlocked = BLOCK_TOO_MANY;
    else if (flags.billable) confirmBlocked = BLOCK_BILLABLE;
    else if (flags.closed) confirmBlocked = BLOCK_CLOSED;
    else if (flags.description) confirmBlocked = BLOCK_DESCRIPTION;
    else if (flags.crosses) confirmBlocked = BLOCK_CROSSES;
    else if (totalMinutes > MINUTES_PER_DAY) confirmBlocked = BLOCK_TOO_LONG;
  }

  return {
    workDate: draft.workDate,
    status: draft.status,
    revision: draft.revision,
    entries,
    totalMinutes,
    totals,
    gaps,
    dayProblems,
    confirmBlocked,
    captureNotes: opts.captureNotes ?? [],
    privateAllowed: privateAllowed(draft),
    taskRecords: [...(opts.taskRecords ?? [])],
  };
}
