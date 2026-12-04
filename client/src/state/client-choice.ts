import { useEffect, useSyncExternalStore } from 'react';
import type { ProjectChoice } from '../../../shared/projects-contract.ts';
import { projectsStore } from './projects.ts';

/**
 * The client the person is working on, shared by Home and every library app (Images, Documents), so
 * moving between them stays on the same client. It lives outside React because those screens are
 * mounted in different places and come and go.
 *
 * The value is a library scope id ("client:acme", "personal"), `NO_CLIENT` when "No client" was
 * picked on Home, or '' until the person chooses anything. It lasts until the page is reloaded.
 */
export const NO_CLIENT = 'none';

interface Choice {
  client: string;
  project: ProjectChoice;
}

// One snapshot, replaced whole on every change, so a reader never sees a client and a project that
// disagree (decision 11). `get`/`set` below are the client-only view of it and keep working as before.
let state: Choice = { client: '', project: '' };
const listeners = new Set<() => void>();

/** The client choice a project implies: its client folder, or "personal" for a personal project. */
export function clientForProject(key: string): string {
  const client = key.split('/')[0] ?? '';
  return client === 'personal' ? 'personal' : `client:${client}`;
}

/**
 * A "Working on" project that was dropped because the client changed (a project can't belong to another
 * client). Held so the screen can offer Undo: it restores the client and the project together. Cleared
 * by Undo, by dismissing, or when a project is chosen again.
 */
let dropped: Choice | null = null;
/** When it was dropped (ms since the epoch), so a notice mounted later can tell the Undo window is over. */
let droppedAt = 0;
const droppedListeners = new Set<() => void>();

function setDropped(next: Choice | null): void {
  if (next === dropped) return;
  dropped = next;
  droppedAt = next ? Date.now() : 0;
  for (const l of [...droppedListeners]) l();
}

function publish(next: Choice): void {
  if (next.client === state.client && next.project === state.project) return;
  state = next;
  if (next.project) setDropped(null);
  for (const l of [...listeners]) l();
}

export const droppedProject = {
  get: (): Choice | null => dropped,
  /** Milliseconds since it was dropped; 0 when nothing is held. */
  age: (): number => (dropped ? Date.now() - droppedAt : 0),
  /** The person let go of a held Undo: like every undo line, the clock runs again from the full time. */
  restart(): void {
    if (dropped) droppedAt = Date.now();
  },
  subscribe(listener: () => void): () => void {
    droppedListeners.add(listener);
    return () => {
      droppedListeners.delete(listener);
    };
  },
  /** Puts the client and the project back together. */
  undo(): void {
    if (!dropped) return;
    const back = dropped;
    setDropped(null);
    setChoice(back);
  },
  dismiss(): void {
    setDropped(null);
  },
};

export function useDroppedProject(): Choice | null {
  return useSyncExternalStore(droppedProject.subscribe, droppedProject.get);
}

/** Sets client and project together. A project must belong to the client: otherwise the client wins and the project clears. */
export function setChoice(next: { client: string; project: ProjectChoice }): void {
  const project = next.project && clientForProject(next.project) === next.client ? next.project : '';
  publish({ client: next.client, project });
}

export const clientChoice = {
  get: (): string => state.client,
  /** Choosing a different client clears the project; choosing the same one keeps it. */
  set(next: string): void {
    // Moving to another client drops the project: keep it so Undo can bring it back.
    if (state.project && next !== state.client) setDropped({ client: state.client, project: state.project });
    publish({ client: next, project: next === state.client ? state.project : '' });
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export const projectChoice = {
  get: (): Choice => state,
  /** A project always sets its client with it; '' clears the project only. */
  set(key: ProjectChoice): void {
    publish(key ? { client: clientForProject(key), project: key } : { client: state.client, project: '' });
  },
  subscribe: clientChoice.subscribe,
};

/**
 * A request to open one project's page in the Projects app, made by search (decision 14). The app reads
 * it when it mounts (`takeProjectPageRequest`) or, if already showing, through `subscribe`, and clears it
 * once it has acted. '' means no request.
 */
let pageRequest = '';
const pageListeners = new Set<() => void>();
export const projectPageRequest = {
  get: (): string => pageRequest,
  /** Asks for a project's page; '' withdraws the request. */
  set(key: string): void {
    if (key === pageRequest) return;
    pageRequest = key;
    for (const l of [...pageListeners]) l();
  },
  subscribe(listener: () => void): () => void {
    pageListeners.add(listener);
    return () => {
      pageListeners.delete(listener);
    };
  },
};

/** Returns the pending project-page request and clears it; '' when there is none. */
export function takeProjectPageRequest(): string {
  const key = pageRequest;
  if (key) projectPageRequest.set('');
  return key;
}

/** A project was moved: if Home's "Working on" was the old key, follow it to the new one instead of clearing. */
export function followMovedProject(oldKey: string, newKey: string): void {
  if (state.project === oldKey) projectChoice.set(newKey);
}

/** Clears the picker's project, keeping its client. */
export function clearPickedProject(): void {
  projectChoice.set('');
}

export function useClientChoice(): string {
  return useSyncExternalStore(clientChoice.subscribe, clientChoice.get);
}

/**
 * The chosen project key ('' for none). While one is chosen it clears itself if the projects list
 * loads without it (closed out of existence, or the folder went), so no screen filters to nothing.
 */
export function useProjectChoice(): ProjectChoice {
  const { project } = useSyncExternalStore(projectChoice.subscribe, projectChoice.get);
  const { list } = useSyncExternalStore(projectsStore.subscribe, projectsStore.get);
  useEffect(() => {
    if (project) projectsStore.ensure();
  }, [project]);
  useEffect(() => {
    if (project && list && !list.projects.some((p) => p.key === project)) projectChoice.set('');
  }, [project, list]);
  return project;
}

/** The client's folder name in a choice; '' when the choice is no client at all; null when nothing was chosen. */
export function clientSlugOf(choice: string): string | null {
  if (choice === '') return null;
  return choice.startsWith('client:') ? choice.slice('client:'.length) : '';
}

/** The choice for a client picked by folder name; '' is Home's "No client". */
export function scopeForClient(slug: string): string {
  return slug ? `client:${slug}` : NO_CLIENT;
}

/**
 * The client a chat about a to-do starts with, as `newChat`'s `client` option: a personal to-do has
 * none (null); a TDS to-do keeps its client while that client is still in the brain; otherwise
 * undefined, so the client is worked out from the message like any new chat.
 */
export function todoChatClient(
  todo: { key: string; client: string | null },
  clients: readonly { slug: string }[],
): string | null | undefined {
  if (todo.key.startsWith('personal/')) return null;
  const slug = todo.client;
  return slug && clients.some((c) => c.slug === slug) ? slug : undefined;
}
