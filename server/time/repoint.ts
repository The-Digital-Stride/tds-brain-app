/**
 * Following merges (plan docs/plans/2026-11-29-time-monday-cortex.md, decisions 2, 3 and 13). Pure.
 *
 * When an admin merges two work items in Toolbox, the closed one's id is swapped for the kept one's
 * wherever Cortex remembers it: each entry's values, its `confirmed` copy and its captured values, and every
 * remembered link. Never `pending.body`: a send already waiting goes as it was (Toolbox maps it).
 *
 * A re-point is not the person's edit: it never adds an Edited mark or a change, never sets a pending send,
 * and never changes the day's status or `updatedAt`.
 */
import type {
  DayDraft,
  DraftEntry,
  EntryValues,
  StoredDay,
  TimeLinksFile,
  WireMerge,
} from '../../shared/time-contract.ts';

/** Closed work item id → the id it now lives on (chains followed). */
export type MergeMap = ReadonlyMap<string, string>;

export const NO_MERGES: MergeMap = new Map();

/**
 * The merge list as a map. Toolbox resolves chains already; this follows them again defensively. A
 * self-map, an item said to go into two different places, and every item on or leading into a cycle are
 * left out (its end can't be told, so it is left as it is).
 */
export function buildMergeMap(merged: readonly WireMerge[]): Map<string, string> {
  const direct = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const { from, into } of merged) {
    if (from === into) continue;
    const seen = direct.get(from);
    if (seen !== undefined && seen !== into) ambiguous.add(from);
    else direct.set(from, into);
  }
  for (const from of ambiguous) direct.delete(from);

  const out = new Map<string, string>();
  for (const from of direct.keys()) {
    const path = new Set<string>([from]);
    let at = direct.get(from) as string;
    let cycle = false;
    for (;;) {
      if (path.has(at)) {
        cycle = true;
        break;
      }
      const next = direct.get(at);
      if (next === undefined) break;
      path.add(at);
      at = next;
    }
    if (!cycle) out.set(from, at);
  }
  return out;
}

export function repointId(id: string | null, map: MergeMap): string | null {
  if (id === null) return null;
  return map.get(id) ?? id;
}

/** The values with their work item re-pointed; the same object when nothing changes. */
export function repointValues<T extends EntryValues>(v: T, map: MergeMap): T {
  const next = repointId(v.workItemId, map);
  return next === v.workItemId ? v : { ...v, workItemId: next };
}

function repointEntry(e: DraftEntry, map: MergeMap): DraftEntry {
  const values = repointValues(e.values, map);
  const confirmed = e.confirmed ? repointValues(e.confirmed, map) : null;
  const captured = e.captured ? repointValues(e.captured, map) : null;
  if (values === e.values && confirmed === e.confirmed && captured === e.captured) return e;
  return { ...e, values, confirmed, captured };
}

/**
 * The day with every merged work item swapped for its keeper, and whether anything changed. Leaves
 * `pending`, `changes`, `edited`, `status` and `updatedAt` exactly as they were.
 */
export function repointDraft(draft: DayDraft, map: MergeMap): { draft: DayDraft; changed: boolean } {
  if (map.size === 0) return { draft, changed: false };
  let changed = false;
  const entries = draft.entries.map((e) => {
    const next = repointEntry(e, map);
    if (next !== e) changed = true;
    return next;
  });
  return changed ? { draft: { ...draft, entries }, changed } : { draft, changed };
}

/** Toolbox's stored day, re-pointed for comparing with Cortex's copies (decision 4d). */
export function repointStored(stored: StoredDay, map: MergeMap): StoredDay {
  if (map.size === 0) return stored;
  let changed = false;
  const entries = stored.entries.map((e) => {
    const next = repointValues(e, map);
    if (next !== e) changed = true;
    return next;
  });
  return changed ? { ...stored, entries } : stored;
}

function repointTable(table: Record<string, string>, map: MergeMap): Record<string, string> | null {
  let out: Record<string, string> | null = null;
  for (const [key, id] of Object.entries(table)) {
    const next = map.get(id);
    if (next === undefined) continue;
    out ??= { ...table };
    out[key] = next;
  }
  return out;
}

/** `links.json` with every remembered work item re-pointed, and whether anything changed. */
export function repointLinks(
  links: TimeLinksFile,
  map: MergeMap,
): { links: TimeLinksFile; changed: boolean } {
  if (map.size === 0) return { links, changed: false };
  const projects = repointTable(links.projects, map);
  const clients = repointTable(links.clients, map);
  if (!projects && !clients) return { links, changed: false };
  return {
    links: { ...links, projects: projects ?? links.projects, clients: clients ?? links.clients },
    changed: true,
  };
}
