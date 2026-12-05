import { useSyncExternalStore } from 'react';
import { movedKey } from '../../../shared/projects.ts';
import type { ProjectKey } from '../../../shared/projects-contract.ts';
import { clientSlugOf, projectChoice } from './client-choice.ts';
import { isWorkingOn, type WorkingOn } from './working-on.ts';

/**
 * One rule for the places that follow Working on (Home's Meetings, the Chats drawer's Earlier tab; plan
 * 2026-12-04-project-picking-r3, decisions 4 and 5). 'soon-outside' = outside, but marked `soon` (a call in
 * progress or within the hour): shown anyway.
 */
export type PlaceFit = 'in' | 'out' | 'soon-outside';

export interface PlaceItem {
  client: string | null;
  project: ProjectKey | null;
  /** Outside Working on but still shown (see startsSoon). */
  soon?: boolean;
}

type Card = { key: string; client?: string | null; space?: string; movedFrom?: string[] };

/**
 * Does an item pass Working on? A client alone: that client's items. A project: its items plus that client's
 * items with no project. My projects (personal): only items in a personal project. Anything with no client and
 * no project is outside. A moved project is followed to its client now (movedKey) before comparing.
 */
export function placeFit(item: PlaceItem, on: WorkingOn, cards?: readonly Card[]): PlaceFit {
  if (!isWorkingOn(on)) return 'in';
  const slug = clientSlugOf(on.client) ?? '';
  let key = item.project;
  let client = item.client;
  let card: Card | undefined;
  if (key && cards) {
    card = cards.find((c) => c.key === key);
    if (!card) {
      const moved = movedKey(key, [...cards]);
      card = moved ? cards.find((c) => c.key === moved) : undefined;
      if (card) {
        key = card.key;
        if (card.client !== undefined) client = card.client;
      }
    }
  }
  let inside: boolean;
  if (slug === '') {
    // "My projects · {project}" means that one project; "My projects" alone means any personal one.
    inside = key
      ? on.project
        ? key === on.project
        : card
          ? card.space === 'personal'
          : key.startsWith('personal/')
      : false;
  } else if (on.project) {
    inside = key ? key === on.project : client === slug;
  } else {
    inside = client === slug;
  }
  if (inside) return 'in';
  return item.soon === true ? 'soon-outside' : 'out';
}

const HOUR = 60 * 60 * 1000;

/** A meeting in progress, or starting within the hour. An all-day meeting never counts. */
export function startsSoon(m: { start: string; end: string | null; allDay: boolean }, now: number): boolean {
  if (m.allDay) return false;
  const start = new Date(m.start).getTime();
  if (Number.isNaN(start)) return false;
  const end = m.end ? new Date(m.end).getTime() : start + HOUR;
  return start <= now + HOUR && now < end;
}

// ---- "Show all": per place, in memory, back to narrowed whenever Working on changes ---------------------------

export type ShowAllPlace = 'meetings' | 'chats' | 'recent-chats' | 'todos' | 'projects';

const shown = new Set<ShowAllPlace>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of [...listeners]) l();
};

export const showAllStore = {
  get: (place: ShowAllPlace): boolean => shown.has(place),
  set(place: ShowAllPlace, all: boolean): void {
    if (shown.has(place) === all) return;
    if (all) shown.add(place);
    else shown.delete(place);
    emit();
  },
  reset(): void {
    if (shown.size === 0) return;
    shown.clear();
    emit();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

const idOf = (s: { client: string; project: string }) => `${s.client}|${s.project}`;
let lastOn = idOf(projectChoice.get());
projectChoice.subscribe(() => {
  const next = idOf(projectChoice.get());
  if (next === lastOn) return;
  lastOn = next;
  showAllStore.reset();
});

/** [showing all, set] for one place. */
export function useShowAll(place: ShowAllPlace): [boolean, (all: boolean) => void] {
  const all = useSyncExternalStore(showAllStore.subscribe, () => showAllStore.get(place));
  return [all, (next) => showAllStore.set(place, next)];
}
