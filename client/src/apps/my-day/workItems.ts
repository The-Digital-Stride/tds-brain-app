import type { DayView, WorkItemOption } from '../../../../shared/time-contract.ts';

/** Projects, retainers and internal items: everything that is not a task. */
export function topLevel(items: readonly WorkItemOption[]): WorkItemOption[] {
  return items.filter((i) => !i.parentId);
}

/** The project an id belongs to: itself for a project, the parent for a task. Null when it isn't listed. */
export function projectOf(id: string | null, items: readonly WorkItemOption[]): WorkItemOption | null {
  if (!id) return null;
  const item = items.find((i) => i.id === id);
  if (!item) return null;
  if (!item.parentId) return item;
  return items.find((i) => i.id === item.parentId) ?? null;
}

/**
 * The tasks to offer under a project. A retainer offers only the day's month (`YYYY-MM` of `workDate`) and tasks
 * with no month; other kinds offer all. The entry's current task is always there, whatever its month.
 */
export function tasksFor(
  items: readonly WorkItemOption[],
  project: WorkItemOption | null,
  workDate: string,
  currentId: string | null,
): WorkItemOption[] {
  if (!project) return [];
  const month = workDate.slice(0, 7);
  return items.filter((i) => {
    if (i.parentId !== project.id) return false;
    if (i.id === currentId) return true;
    if (project.kind !== 'retainer') return true;
    return i.month === null || i.month === month;
  });
}

/** "Project › Task" for a task, the plain name otherwise. */
export function fullName(item: WorkItemOption, items: readonly WorkItemOption[]): string {
  if (!item.parentId) return item.name;
  const parent = items.find((i) => i.id === item.parentId);
  return parent ? `${parent.name} › ${item.name}` : item.name;
}

/** The label of the group for items with no client. */
export const NO_CLIENT = 'No client';

/** An item's client name: its own, else its project's (a task carries its parent's), else null. Blank is null. */
export function clientOf(item: WorkItemOption, items: readonly WorkItemOption[]): string | null {
  const own = item.clientName?.trim();
  if (own) return own;
  if (!item.parentId) return null;
  const parent = items.find((i) => i.id === item.parentId);
  return parent?.clientName?.trim() || null;
}

/** A client heading and what sits under it. `label` is null for the flat list (no heading at all). */
export interface ClientGroup<T> {
  /** Stable and unique, even if a client is named "No client": `client:<name>`, `none` or `all`. */
  key: string;
  label: string | null;
  entries: T[];
}

const byName = (a: string, b: string) => a.localeCompare(b, 'en-GB', { sensitivity: 'base' });

/**
 * Groups by client: clients A to Z, "No client" last, each group's entries A to Z by `nameOf`. When no item in
 * the whole list has a client name (an older Toolbox), it is one flat group with no label: a lone "No client"
 * heading over everything would say nothing.
 */
function groupBy<T>(
  entries: readonly T[],
  clientFor: (e: T) => string | null,
  nameOf: (e: T) => string,
  anyClient: boolean,
): ClientGroup<T>[] {
  const sorted = [...entries].sort((a, b) => byName(nameOf(a), nameOf(b)));
  if (!anyClient) return sorted.length === 0 ? [] : [{ key: 'all', label: null, entries: sorted }];
  const groups = new Map<string, T[]>();
  const none: T[] = [];
  for (const e of sorted) {
    const client = clientFor(e);
    if (client === null) none.push(e);
    else groups.set(client, [...(groups.get(client) ?? []), e]);
  }
  const out: ClientGroup<T>[] = [...groups.entries()]
    .sort(([a], [b]) => byName(a, b))
    .map(([label, list]) => ({ key: `client:${label}`, label, entries: list }));
  if (none.length > 0) out.push({ key: 'none', label: NO_CLIENT, entries: none });
  return out;
}

/** True when at least one item has a client name. */
function anyClientName(items: readonly WorkItemOption[]): boolean {
  return items.some((i) => clientOf(i, items) !== null);
}

/** The Work item field's projects, grouped by client. `items` is the whole list (it decides flat or grouped). */
export function projectGroups(
  projects: readonly WorkItemOption[],
  items: readonly WorkItemOption[],
): ClientGroup<WorkItemOption>[] {
  return groupBy(
    projects,
    (p) => clientOf(p, items),
    (p) => p.name,
    anyClientName(items),
  );
}

/** A search result under its project: `project` can be picked only when it matched itself. */
export interface MatchProject {
  project: WorkItemOption;
  selectable: boolean;
  tasks: WorkItemOption[];
}

/** Search matches as Client, then Project, then Task: a task whose project didn't match sits under it, unpickable. */
export function matchGroups(
  matches: readonly WorkItemOption[],
  items: readonly WorkItemOption[],
): ClientGroup<MatchProject>[] {
  const projects = new Map<string, MatchProject>();
  for (const m of matches) {
    const project = m.parentId ? items.find((i) => i.id === m.parentId) : m;
    if (!project) continue;
    let row = projects.get(project.id);
    if (!row) {
      row = { project, selectable: false, tasks: [] };
      projects.set(project.id, row);
    }
    if (m.parentId) row.tasks.push(m);
    else row.selectable = true;
  }
  const rows = [...projects.values()];
  for (const r of rows) r.tasks.sort((a, b) => byName(a.name, b.name));
  return groupBy(
    rows,
    (r) => clientOf(r.project, items),
    (r) => r.project.name,
    anyClientName(items),
  );
}

/**
 * Projects and tasks whose client name and full name together contain every word typed (any case), in list
 * order, so a client's name finds all its projects and tasks. A task is offered only when the Task field would
 * offer it (`tasksFor`), so search can't put a day's time on another month's task.
 */
export function searchItems(
  items: readonly WorkItemOption[],
  query: string,
  workDate: string,
  currentId: string | null,
): WorkItemOption[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return items.filter((i) => {
    if (i.parentId) {
      const parent = items.find((p) => p.id === i.parentId) ?? null;
      if (!tasksFor(items, parent, workDate, currentId).some((t) => t.id === i.id)) return false;
    }
    const name = `${clientOf(i, items) ?? ''} ${fullName(i, items)}`.toLowerCase();
    return words.every((w) => name.includes(w));
  });
}

export interface TotalLine {
  /** The project's id, or the raw id when the item isn't loaded, or null for no work item. */
  workItemId: string | null;
  minutes: number;
  billableMinutes: number;
  /** Time on each task under this project (a task's time is also counted in `minutes`). */
  tasks: Array<{ workItemId: string; minutes: number; billableMinutes: number }>;
}

/** Groups the day's totals by project: a task's time counts in its project's line and is listed under it. */
export function rollUpTotals(totals: DayView['totals'], items: readonly WorkItemOption[]): TotalLine[] {
  const lines = new Map<string | null, TotalLine>();
  for (const t of totals) {
    const item = t.workItemId ? items.find((i) => i.id === t.workItemId) : undefined;
    const key = item?.parentId && items.some((i) => i.id === item.parentId) ? item.parentId : t.workItemId;
    let line = lines.get(key);
    if (!line) {
      line = { workItemId: key, minutes: 0, billableMinutes: 0, tasks: [] };
      lines.set(key, line);
    }
    line.minutes += t.minutes;
    line.billableMinutes += t.billableMinutes;
    if (item?.parentId && key !== t.workItemId && t.workItemId) {
      line.tasks.push({
        workItemId: t.workItemId,
        minutes: t.minutes,
        billableMinutes: t.billableMinutes,
      });
    }
  }
  return [...lines.values()];
}

/** Matches are offered only when the list is long enough to need them. */
export const SEARCH_MIN_ITEMS = 8;

/** The notice for a saved (stale) project list. `clock` is the saved time as HH:MM, if known. */
export function staleText(clock: string | null, canRefresh: boolean): string {
  const saved = clock ? ` Showing the list saved at ${clock}.` : ' Showing the saved list.';
  return `Couldn't refresh work items from Toolbox.${saved}${canRefresh ? ' Press Refresh to try again.' : ''}`;
}
