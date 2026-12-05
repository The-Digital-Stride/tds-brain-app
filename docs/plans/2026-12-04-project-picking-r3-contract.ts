// Contract for project picking R3 (docs/plans/2026-12-04-project-picking-r3.md). Types only.
import type { ProjectKey } from '../../shared/projects-contract.ts';

/** Decision 1: kept in AppPrefs (per Mac). '' = none, as in client-choice.ts. */
export interface WorkingOnPref {
  client: string;
  project: ProjectKey | '';
}
/** AppPrefs gains: workingOn?: WorkingOnPref */

/** Decision 2: why a kept Working on was cleared. */
export type WorkingOnStaleReason = 'project-finished' | 'project-gone' | 'client-gone';

/** Decision 3: the shared line. */
export interface WorkingOnLineProps {
  /** "Show all" pressed in this place: shows everything until Working on changes. */
  showingAll: boolean;
  onShowAll: (all: boolean) => void;
  /** What the narrowed place calls its things, for the hidden announcement ("meetings", "chats"). */
  noun: string;
}

/** Decisions 4 and 5: one rule for meetings and earlier chats. */
export type PlaceFit = 'in' | 'out';
export declare function placeFit(
  item: { client: string | null; project: ProjectKey | null },
  on: WorkingOnPref,
): PlaceFit;

/** Decision 6: ClientGuessResponse 'sure' gains an optional project. */
export interface ClientGuessSureR3 {
  kind: 'sure';
  client: string;
  how: string;
  project?: ProjectKey;
  /** How the project was found: a project code in the text, or title words. */
  projectHow?: 'ref' | 'title';
}
