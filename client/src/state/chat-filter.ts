import type { ChatKind } from '../../../shared/contract.ts';
import type { ProjectKey } from '../../../shared/projects-contract.ts';
import { placeFit } from './place-fit.ts';
import { isWorkingOn, type WorkingOn } from './working-on.ts';

export type ChatKindFilter = 'all' | ChatKind;

/** A chat's kind; a missing one (an older server) counts as TDS. */
export const kindOf = (c: { kind?: ChatKind }): ChatKind => c.kind ?? 'tds';

/**
 * Earlier chats that pass Working on (plan 2026-12-04-project-picking-r3, decision 5). A chat saved with no client or
 * project counts as outside; one whose project has moved is followed to its client now. Open chats are never passed
 * through this: they are running work and always show.
 */
export function narrowChats<T extends { client?: string | null; project?: ProjectKey | null }>(
  items: T[],
  on: WorkingOn,
  cards?: readonly { key: string; client?: string | null; space?: string; movedFrom?: string[] }[],
  keep?: (item: T) => boolean,
): T[] {
  if (!isWorkingOn(on)) return items;
  return items.filter(
    (c) =>
      keep?.(c) === true ||
      placeFit({ client: c.client ?? null, project: c.project ?? null }, on, cards) !== 'out',
  );
}

/** Filters chats by kind, keeping the order given. 'all' returns `items` itself. */
export function filterChats<T extends { kind?: ChatKind }>(items: T[], filter: ChatKindFilter): T[] {
  if (filter === 'all') return items;
  return items.filter((c) => kindOf(c) === filter);
}
