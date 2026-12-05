import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { ProjectCard, ProjectKey } from '../../../shared/projects-contract.ts';
import { chatPlaceWords } from './chat-project.ts';
import {
  clientForProject,
  clientSlugOf,
  NO_CLIENT,
  projectChoice,
  setChoice,
  setMissingProjectHandler,
} from './client-choice.ts';
import { projectsStore, useProjects } from './projects.ts';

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

// ---- Kept on this Mac (project picking R3, decisions 1 and 2) --------------------------------------------------

type Named = { slug: string; name: string };
export type WorkingOnStaleReason = 'project-finished' | 'project-gone' | 'client-gone';
/** The strip shown after a stale Working on was cleared (SheetNotices): who it was, and why. */
export interface StaleNotice {
  label: string;
  reason: WorkingOnStaleReason;
}

const REASON_WORDS: Record<WorkingOnStaleReason, string> = {
  'project-finished': 'the project is finished',
  'project-gone': 'the project is no longer listed',
  'client-gone': 'the client is no longer listed',
};

let knownClients: readonly Named[] = [];
const rememberedNames = new Map<string, string>();
let restored = false;
/** A restored project has not yet been checked against the list: only then does "finished" clear it. */
let unverified = false;
/** What the server holds, as far as this page knows ('' = nothing), so a restore never saves itself back. */
let savedKey = '';

const keyOf = (on: WorkingOn): string => (isWorkingOn(on) ? `${on.client}|${on.project}` : '');
const EMPTY_CLIENTS: readonly Named[] = [];

/** The clients the brain knows. An empty list is ignored: it is "not read yet" far more often than "none". */
export function noteClients(clients: readonly Named[]): void {
  if (clients.length === 0) return;
  knownClients = clients;
  for (const c of clients) rememberedNames.set(c.slug, c.name);
}

/**
 * Puts back the Working on kept in the prefs. Runs once, before the first screen, and never announces or saves
 * itself back. A value that is off, malformed or "No client" is ignored.
 */
export function restoreWorkingOn(pref: { client: string; project: string } | null | undefined): void {
  if (restored) return;
  restored = true;
  if (!pref || typeof pref.client !== 'string' || typeof pref.project !== 'string') return;
  if (!isWorkingOn(pref) || isWorkingOn(asWorkingOn(projectChoice.get()))) return;
  setChoice({ client: pref.client, project: pref.project });
  const now = asWorkingOn(projectChoice.get());
  savedKey = keyOf(now);
  unverified = now.project !== '';
}

/**
 * Saves every change to Working on through `save` (quiet: the caller must not raise an error banner), 500 ms after
 * the last one so the last write wins, and straight away when the page is hidden. Returns a stop function.
 */
export function startKeepingWorkingOn(
  save: (pref: { client: string; project: string } | null) => Promise<unknown> | undefined,
  delayMs = 500,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const on = asWorkingOn(projectChoice.get());
    const key = keyOf(on);
    if (key === savedKey) return;
    savedKey = key;
    const failed = () => {
      savedKey = '?'; // unknown: the next change saves again
    };
    try {
      void Promise.resolve(save(isWorkingOn(on) ? { client: on.client, project: on.project } : null)).catch(
        failed,
      );
    } catch {
      failed();
    }
  };
  const onChange = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = keyOf(asWorkingOn(projectChoice.get())) === savedKey ? undefined : setTimeout(flush, delayMs);
  };
  const stopListening = projectChoice.subscribe(onChange);
  window.addEventListener('pagehide', flush);
  return () => {
    stopListening();
    window.removeEventListener('pagehide', flush);
    if (timer !== undefined) clearTimeout(timer);
  };
}

/** Tests only. */
export function resetWorkingOnKeeping(): void {
  knownClients = [];
  rememberedNames.clear();
  restored = false;
  unverified = false;
  savedKey = '';
  setStale(null);
}

let stale: StaleNotice | null = null;
const staleListeners = new Set<() => void>();
function setStale(next: StaleNotice | null): void {
  if (next === stale) return;
  stale = next;
  for (const l of [...staleListeners]) l();
}
export const staleWorkingOn = {
  get: (): StaleNotice | null => stale,
  dismiss: (): void => setStale(null),
  subscribe(listener: () => void): () => void {
    staleListeners.add(listener);
    return () => {
      staleListeners.delete(listener);
    };
  },
};
// The strip lasts until it is dismissed or Working on is set again.
projectChoice.subscribe(() => {
  if (stale && isWorkingOn(asWorkingOn(projectChoice.get()))) setStale(null);
});

/** A folder name as words, for a client the brain no longer lists and this page never saw named. */
function humanise(slug: string): string {
  const words = slug.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What the strip says, in the chip status's words: "Working on Acme was cleared: the project is no longer listed." */
export function staleSentence(n: StaleNotice): string {
  return `Working on ${n.label} was cleared: ${REASON_WORDS[n.reason]}.`;
}

/** True once Working on's words can be read out: a client alone always, a project once its card is listed. */
export function workingOnNameKnown(on: WorkingOn, cards: readonly { key: string }[] | undefined): boolean {
  return !on.project || cards?.some((c) => c.key === on.project) === true;
}

/** The project's own title when Working on is a project, else undefined. */
export function workingOnTitle(on: WorkingOn, cards: readonly { key: string; title: string }[] | undefined) {
  return on.project ? cards?.find((c) => c.key === on.project)?.title : undefined;
}

/**
 * Clears a Working on that can no longer be used, out loud: the project is finished, gone (archived away, deleted or
 * hidden from this person) or its client is no longer listed. Runs only when the brain's client list has been read
 * and the project list loaded without error, so a failed read never wipes what was kept.
 */
export function checkStaleWorkingOn(): void {
  const on = asWorkingOn(projectChoice.get());
  if (!isWorkingOn(on)) return;
  const { list, error } = projectsStore.get();
  if (!list || error || knownClients.length === 0) return;
  const slug = clientSlugOf(on.client) ?? '';
  const card = on.project ? list.projects.find((p) => p.key === on.project) : undefined;
  let reason: WorkingOnStaleReason | null = null;
  if (slug !== '' && !knownClients.some((c) => c.slug === slug)) reason = 'client-gone';
  else if (on.project && !card) reason = 'project-gone';
  else if (card && unverified && (card.archived || card.status === 'done')) reason = 'project-finished';
  if (!reason) {
    unverified = false;
    return;
  }
  const names = [...rememberedNames].map(([s, name]) => ({ slug: s, name }));
  if (slug !== '' && !names.some((c) => c.slug === slug)) names.push({ slug, name: humanise(slug) });
  // The card's own words when it is still there, else the client's name (never a slug).
  const label = card
    ? workingOnLabel(on, names, list.projects)
    : slug === ''
      ? 'My projects'
      : (names.find((c) => c.slug === slug)?.name ?? humanise(slug));
  unverified = false;
  setChoice(WORKING_ON_OFF);
  // Said once, by the strip's always-mounted status line (SheetNotices); the chip's own line stays quiet.
  setNotice('');
  setStale({ label, reason });
}

setMissingProjectHandler(checkStaleWorkingOn);

/**
 * Works on a client picked in a client box (the Tasks drawer's Client, the libraries' "whose library"): the whole app
 * follows it, as it does a project page. `keepProject` leaves a project of that same client in place (a library is
 * one client's, and Working on's project already narrows it).
 */
export function workOnClient(client: string, opts: { keepProject?: boolean } = {}): void {
  const now = projectChoice.get();
  if (now.client === client && (opts.keepProject || now.project === '')) return;
  setWorkingOn({ client, project: '' });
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
  setStale(null);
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
export function useWorkingOn(clients: readonly Named[] = EMPTY_CLIENTS): WorkingOnApi {
  const snap = useSyncExternalStore(projectChoice.subscribe, projectChoice.get);
  const { list, error } = useProjects();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the check reads the stores; these are what re-run it
  useEffect(() => {
    noteClients(clients);
    checkStaleWorkingOn();
  }, [clients, snap, list, error]);
  const on = useMemo(() => asWorkingOn(snap), [snap]);
  const label = useMemo(() => workingOnLabel(on, clients, list?.projects), [on, clients, list]);
  const clear = useCallback(() => clearWorkingOn(label), [label]);
  return { on, active: isWorkingOn(on), label, set: setWorkingOn, workOn: workOnProject, clear };
}
