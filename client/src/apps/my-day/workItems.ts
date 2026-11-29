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

/**
 * Projects and tasks whose full name contains every word typed (any case), in list order. A task is offered only
 * when the Task field would offer it (`tasksFor`), so search can't put a day's time on another month's task.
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
    const name = fullName(i, items).toLowerCase();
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
  return `Couldn't refresh projects from Toolbox.${saved}${canRefresh ? ' Press Refresh to try again.' : ''}`;
}
