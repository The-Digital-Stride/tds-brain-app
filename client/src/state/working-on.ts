import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { ProjectCard, ProjectKey } from '../../../shared/projects-contract.ts';
import { chatPlaceWords } from './chat-project.ts';
import {
  clientForProject,
  clientSlugOf,
  NO_CLIENT,
  projectChoice,
  setChoice,
  useProjectChoice,
} from './client-choice.ts';
import { useProjects } from './projects.ts';

/**
 * Working on (Release 2, plan 2026-12-04-project-picking-r2): the one app-wide setting that narrows Tasks,
 * Images, Documents and Home's cards. A client alone, or a client and one of its projects. It is stored in
 * client-choice.ts (one snapshot, so a client and a project never disagree); this file is what screens read.
 *
 * '' client = off. `client` is a library scope id ("client:acme", "personal"); `project` '' = client alone.
 */
export interface WorkingOn {
  client: string;
  project: ProjectKey | '';
}

/** Why a task row shows under Working on. 'urgent-outside' = shown only because it is urgent. */
export type WorkingOnFit = 'all' | 'in' | 'urgent-outside' | 'out';

export const WORKING_ON_OFF: WorkingOn = { client: '', project: '' };
/** The chip's button id: the tour step anchors here. */
export const WORKING_ON_ID = 'working-on';

type Card = { key: string; client?: string | null; space?: string };

/** True when Working on narrows anything. Home's old "No client" pick (NO_CLIENT) is not a Working on. */
export function isWorkingOn(on: WorkingOn): boolean {
  return on.client !== '' && on.client !== NO_CLIENT;
}

/** A snapshot as a WorkingOn: off for '' and for NO_CLIENT. */
function asWorkingOn(snap: { client: string; project: string }): WorkingOn {
  return isWorkingOn(snap) ? { client: snap.client, project: snap.project } : WORKING_ON_OFF;
}

/**
 * Does an open task pass Working on? Pass `task.project` as the project KEY the task matched (`todoProjectKey`),
 * and `task.client` as the client slug. Off: 'all'. Inside: 'in'. Outside but urgent and not done:
 * 'urgent-outside'. Otherwise 'out'. A done task is never urgent-cut-through.
 */
export function taskFit(
  task: { client: string | null; project: string | null; urgent?: boolean; done?: boolean },
  on: WorkingOn,
  cards: readonly Card[] | undefined,
): WorkingOnFit {
  if (!isWorkingOn(on)) return 'all';
  const key = task.project ?? '';
  let inside: boolean;
  if (on.project) {
    inside = key === on.project;
  } else {
    const card = key ? cards?.find((c) => c.key === key) : undefined;
    const slug = clientSlugOf(on.client) ?? '';
    if (slug === '') {
      // Personal: a personal project, and nothing that belongs to a client.
      inside = card ? card.space === 'personal' : key.startsWith('personal/');
    } else {
      const cardClient = card
        ? card.client
        : key && !key.startsWith('personal/')
          ? key.split('/')[0]
          : undefined;
      inside = task.client === slug || cardClient === slug;
    }
  }
  if (inside) return 'in';
  return task.urgent === true && task.done !== true ? 'urgent-outside' : 'out';
}

/**
 * The chip's words: "All work", "Acme", "Acme · Site rebuild" (chatPlaceWords rules). `clients` gives the names;
 * without them a client shows as its folder name.
 */
export function workingOnLabel(
  on: WorkingOn,
  clients: readonly { slug: string; name: string }[] = [],
  cards:
    | readonly (Pick<ProjectCard, 'key' | 'title' | 'slug'> & { client?: string | null })[]
    | undefined = undefined,
): string {
  if (!isWorkingOn(on)) return 'All work';
  const slug = clientSlugOf(on.client) ?? '';
  if (!on.project) return slug ? chatPlaceWords(slug, null, clients, cards) || slug : 'My projects';
  // A personal project has no client words: "My projects · Diary".
  const words = chatPlaceWords(slug || null, on.project, clients, cards);
  if (slug === '') return words ? `My projects · ${words}` : 'My projects';
  return words || slug;
}

// ---- The announcement after a clear (a status region in the chip; no Undo) -------------------------------------

let notice = '';
const noticeListeners = new Set<() => void>();
function setNotice(next: string): void {
  if (next === notice) return;
  notice = next;
  for (const l of [...noticeListeners]) l();
}
export const workingOnNotice = {
  get: (): string => notice,
  clear: (): void => setNotice(''),
  subscribe(listener: () => void): () => void {
    noticeListeners.add(listener);
    return () => {
      noticeListeners.delete(listener);
    };
  },
};

/** Sets Working on (a project must belong to its client, or only the client is kept). */
export function setWorkingOn(on: WorkingOn): void {
  setNotice('');
  setChoice(on);
}

/** Works on one project: sets its client with it. */
export function workOnProject(key: ProjectKey): void {
  setWorkingOn({ client: clientForProject(key), project: key });
}

/**
 * Puts the keyboard on the chip's button (id `working-on`), which stays when Working on is cleared. Called right
 * after a Clear whose own button leaves with the line it was in, so focus is not dropped onto the page. Does
 * nothing when no chip is on screen.
 */
export function focusWorkingOnChip(): void {
  document.getElementById(WORKING_ON_ID)?.focus();
}

/** Turns Working on off and announces "Working on {label} cleared" through the chip's status region. */
export function clearWorkingOn(label: string): void {
  setNotice(`Working on ${label} cleared`);
  setChoice(WORKING_ON_OFF);
}

export interface WorkingOnApi {
  on: WorkingOn;
  active: boolean;
  /** "All work", "Acme" or "Acme · Site rebuild". */
  label: string;
  set(on: WorkingOn): void;
  workOn(key: ProjectKey): void;
  /** What every "Clear" and the chip's ✕ call: announces, no Undo. */
  clear(): void;
}

/**
 * What a screen reads to follow Working on. Pass `boot.clients` for client names (else the folder name shows).
 * While a project is set it clears itself if the projects list loads without it.
 */
export function useWorkingOn(clients: readonly { slug: string; name: string }[] = []): WorkingOnApi {
  const snap = useSyncExternalStore(projectChoice.subscribe, projectChoice.get);
  useProjectChoice();
  const { list } = useProjects();
  const on = useMemo(() => asWorkingOn(snap), [snap]);
  const label = useMemo(() => workingOnLabel(on, clients, list?.projects), [on, clients, list]);
  const clear = useCallback(() => clearWorkingOn(label), [label]);
  return { on, active: isWorkingOn(on), label, set: setWorkingOn, workOn: workOnProject, clear };
}
