import type { AskedTodo, TodoItem } from '../../../shared/contract.ts';
import { matchedKey } from '../../../shared/projects.ts';
import type { TodoProjectMatch } from '../../../shared/projects-contract.ts';
import type { FilterTodos, TodoFilter } from '../shell/contract.ts';
import { isWorkingOn, taskFit, type WorkingOn, type WorkingOnFit } from './working-on.ts';

/**
 * True while a kind, client or project filter is set, which is when the drawer forces every group open. The drawer
 * no longer sets a project here (Working on is the app's one project filter); the field stays for other callers.
 */
export function filterActive(f: TodoFilter): boolean {
  return f.scope !== 'all' || f.client !== null || Boolean(f.project);
}

/** `query` stays in the contract type only until it is dropped: the drawer has no search row any more. */
export const EMPTY_FILTER: TodoFilter = { scope: 'all', client: null, project: null };

/**
 * The project a to-do belongs to, as a key, or null. Older servers send no `projectMatch`: read as none.
 */
export function todoProjectKey(t: { projectMatch?: TodoProjectMatch }): string | null {
  return matchedKey(t.projectMatch ?? { how: 'none' });
}

/** What a to-do's row says about its project: the label of a loose match, else null (keys are named from the list). */
export function looseProjectLabel(t: Pick<TodoItem, 'projectMatch' | 'project'>): string | null {
  const m = t.projectMatch ?? { how: 'none' };
  if (m.how === 'loose') return m.label;
  if (m.how === 'client' || m.how === 'missing') return t.project;
  return null;
}

/**
 * The drawer's filters, applied in the browser: kind (TDS or personal), client and project. Text search
 * lives in the global search now (`search-sources.ts`). Keeps the order given; a clear filter returns
 * `items` itself.
 */
export const filterTodos: FilterTodos = (items, filter) => {
  if (!filterActive(filter)) return items;
  return items.filter((t) => {
    if (filter.scope !== 'all' && t.scope !== filter.scope) return false;
    if (filter.client !== null && t.client !== filter.client) return false;
    return !filter.project || todoProjectKey(t) === filter.project;
  });
};

/**
 * The drawer's client and project filters on the Asked tab. Everything there is TDS, so the kind filter
 * has nothing to narrow. An older server sends no client or project: such a row matches only "All".
 */
export function filterAsked(items: AskedTodo[], filter: TodoFilter): AskedTodo[] {
  if (filter.client === null && !filter.project) return items;
  return items.filter((t) => {
    if (filter.client !== null && (t.client ?? null) !== filter.client) return false;
    return !filter.project || todoProjectKey(t) === filter.project;
  });
}

/** Project cards as the fit rules read them. */
type FitCards = readonly { key: string; client?: string | null; space?: string }[] | undefined;

/**
 * Urgent (project picking R2): frontmatter `urgent: true`, sent as `urgent`. Read through here so a type that
 * does not carry the field yet (an asked row) and an older server (no field) both read as not urgent.
 */
export function isUrgent(t: object): boolean {
  return (t as { urgent?: unknown }).urgent === true;
}

/**
 * How a task sits under Working on: 'all' (Working on is off), 'in', 'urgent-outside' (shown only because it is an
 * open urgent task) or 'out'. `done`: a finished task never cuts through.
 */
export function todoFit(
  t: { client?: string | null; projectMatch?: TodoProjectMatch },
  on: WorkingOn,
  cards: FitCards,
  done = false,
): WorkingOnFit {
  return taskFit(
    { client: t.client ?? null, project: todoProjectKey(t), urgent: isUrgent(t), done },
    on,
    cards,
  );
}

/**
 * What Working on lets through: tasks inside it, plus open urgent tasks outside it. Off, `items` itself. Keeps the
 * order given. The drawer's other filters (kind, client) are applied separately.
 */
export function narrowToWorkingOn<T extends { client?: string | null; projectMatch?: TodoProjectMatch }>(
  items: readonly T[],
  on: WorkingOn,
  cards: FitCards,
  done = false,
): T[] {
  if (!isWorkingOn(on)) return items as T[];
  return items.filter((t) => todoFit(t, on, cards, done) !== 'out');
}
