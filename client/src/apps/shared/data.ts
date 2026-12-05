import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LibraryItem, LibraryKind, LibraryScope } from '../../../../shared/contract.ts';
import { api } from '../../api.ts';
import { useWorkingOn } from '../../state/working-on.ts';
import { useStore } from '../../store.tsx';
import { ALL_SCOPE, pickScope } from './library.ts';
import { type LibraryState, type LibraryStore, useLibrary } from './store.ts';

export type Loaded<T> =
  | { status: 'loading'; data: null; message: null; retry: () => void }
  | { status: 'failed'; data: null; message: string; retry: () => void }
  | { status: 'ready'; data: T; message: null; retry: () => void };

interface Slot<T> {
  key: string;
  data: T | null;
  message: string;
}

function messageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Something went wrong. Please try again.';
}

/**
 * Loads one thing for a key. A new key starts again from "loading"; a new `version` with the same key
 * fetches quietly and swaps the answer in, so the screen does not flash. A null key loads nothing.
 */
export function useLoaded<T>(key: string | null, version: number, load: () => Promise<T>): Loaded<T> {
  const [slot, setSlot] = useState<Slot<T> | null>(null);
  const [tries, setTries] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (key === null) return;
    let live = true;
    // `version` and `tries` only re-run this effect; the answer does not depend on them.
    void version;
    void tries;
    loadRef.current().then(
      (data) => {
        if (live) setSlot({ key, data, message: '' });
      },
      (err: unknown) => {
        // A refresh that fails keeps what is already on screen.
        if (live)
          setSlot((prev) =>
            prev?.key === key && prev.data !== null ? prev : { key, data: null, message: messageOf(err) },
          );
      },
    );
    return () => {
      live = false;
    };
  }, [key, version, tries]);

  const retry = useCallback(() => {
    setSlot(null);
    setTries((n) => n + 1);
  }, []);

  const mine = slot && slot.key === key ? slot : null;
  if (!mine) return { status: 'loading', data: null, message: null, retry };
  if (mine.data === null) return { status: 'failed', data: null, message: mine.message, retry };
  return { status: 'ready', data: mine.data, message: null, retry };
}

export interface LibraryData {
  status: 'loading' | 'failed' | 'ready';
  message: string | null;
  retry: () => void;
  scopes: LibraryScope[];
  /** The library on screen: what was chosen, else the default. */
  scope: string;
  scopeName: string;
  /** Every item of this app's kind in the scope, before any search. */
  items: LibraryItem[];
  /** The server's card order, for the whole scope. */
  order: string[];
  truncated: boolean;
  /**
   * The project the list is narrowed to (Working on's, while the library is on its client), '' for none. While
   * one is set the items come from `api.projectFiles`: a project's files span library scopes.
   */
  project: string;
  /** Links the person cannot see, left out of a project's files. */
  hiddenLinks: number;
  /** The listing on screen says this person may upload into it (never true while a project is chosen or on All clients). */
  canUpload?: boolean;
  /** Present on the All clients view: how many files exist, and whether the list was cut or some places were not ready. */
  all?: { total: number; truncated: boolean; partial: boolean };
}

const NONE: LibraryItem[] = [];

/**
 * Everything a library sheet needs from the server: the scopes, the one on screen and its items of
 * this app's kind (both kinds when `kind` is left out: the Files app). Refetches when the store says the
 * library changed.
 */
export function useLibraryData<S extends LibraryState>(
  store: LibraryStore<S>,
  kind?: LibraryKind,
): LibraryData {
  const s = useLibrary(store);
  const { libraryVersion, boot } = useStore();
  const scopesLoad = useLoaded('scopes', libraryVersion, () => api.libraryScopes());
  const scopes = scopesLoad.data ?? [];
  const working = useWorkingOn(boot?.clients ?? []);
  const scope = pickScope(scopes, boot?.prefs.lastClient ?? null, s.scope, working.active);
  // Working on's project narrows the library only while the library is on Working on's client.
  const project = working.on.project && scope === working.on.client ? working.on.project : '';
  const isAll = scope === ALL_SCOPE;
  // All clients: one call for every client and shared place (never personal).
  const everything = useLoaded(isAll ? ALL_SCOPE : null, libraryVersion, async () => api.libraryAll());
  const listing = useLoaded(
    !project && !isAll && scopesLoad.status === 'ready' && scope ? scope : null,
    libraryVersion,
    () => api.library(scope),
  );
  // A project's files come one kind per call, so both kinds are two calls (Files), their hidden counts summed.
  const first: LibraryKind = kind ?? 'document';
  const projectFiles = useLoaded(project ? `${project}|${first}` : null, libraryVersion, () =>
    api.projectFiles(project, first),
  );
  const projectPictures = useLoaded(project && !kind ? `${project}|image` : null, libraryVersion, () =>
    api.projectFiles(project, 'image'),
  );
  const both = !kind;

  // Hold the library the screen fell back to, so choosing that same client later drops nothing.
  const ready = scopesLoad.status === 'ready';
  useEffect(() => {
    if (ready && scope && scope !== store.get().scope) store.settle(scope);
  }, [ready, scope, store]);

  const own = project || isAll ? null : listing.data;
  // Each file's card is its client's (or shared place's) name, so the cards are per client, newest first.
  const allItems = useMemo(
    () =>
      isAll && everything.data
        ? everything.data.files
            .map((f) => ({ ...f.item, group: f.scope.name }))
            .filter((i) => !kind || i.kind === kind)
        : null,
    [isAll, everything.data, kind],
  );
  const allOrder = useMemo(() => [...new Set((allItems ?? []).map((i) => i.group))], [allItems]);
  const byProject = project ? projectFiles.data : null;
  const pictures = project && both ? projectPictures.data : null;
  const mine = (i: LibraryItem) => !kind || i.kind === kind;
  const items = allItems
    ? allItems
    : own
      ? own.items.filter(mine)
      : byProject
        ? [...byProject.items, ...(pictures?.items ?? [])].filter(mine)
        : NONE;
  // A project's files are ready when every call has answered; one that failed fails the lot.
  const calls = both ? [projectFiles, projectPictures] : [projectFiles];
  const projectStatus = calls.some((c) => c.status === 'failed')
    ? 'failed'
    : calls.every((c) => c.status === 'ready')
      ? 'ready'
      : 'loading';
  const failedCall = calls.find((c) => c.status === 'failed');
  const base = {
    scopes,
    scope,
    scopeName: isAll ? 'All clients' : (scopes.find((x) => x.id === scope)?.name ?? ''),
  };
  const everyone = everything.data;
  const done = {
    items,
    order: isAll ? allOrder : (own?.groups ?? []),
    truncated: isAll ? false : (own?.truncated ?? false),
    project,
    hiddenLinks: (byProject?.hidden ?? 0) + (pictures?.hidden ?? 0),
    // There is no one place to add to on All clients.
    canUpload: own?.canUpload === true,
    ...(isAll && everyone
      ? { all: { total: everyone.total, truncated: everyone.truncated, partial: everyone.partial === true } }
      : {}),
  };

  if (project) {
    return {
      ...base,
      ...done,
      status: projectStatus,
      message: failedCall?.message ?? null,
      retry: () => {
        for (const c of calls) c.retry();
      },
    };
  }

  if (isAll) {
    return {
      ...base,
      ...done,
      status: everything.status,
      message: everything.message,
      retry: everything.retry,
    };
  }
  if (scopesLoad.status !== 'ready') {
    return {
      ...base,
      ...done,
      status: scopesLoad.status,
      message: scopesLoad.message,
      retry: scopesLoad.retry,
    };
  }
  // Nothing listed at all: the screen is simply empty.
  if (!scope) return { ...base, ...done, status: 'ready', message: null, retry: scopesLoad.retry };
  return { ...base, ...done, status: listing.status, message: listing.message, retry: listing.retry };
}

/**
 * Keeps the panel's item honest as the listing refreshes: a changed file is
 * swapped for its new details, and one that has gone is dropped.
 */
export function useKeepCurrent<S extends LibraryState>(store: LibraryStore<S>, data: LibraryData) {
  const { items, status } = data;
  useEffect(() => {
    if (status !== 'ready') return;
    const { current } = store.get();
    const patch: Partial<LibraryState> = {};
    if (current) {
      const fresh = items.find((i) => i.id === current.id) ?? null;
      if (fresh !== current) patch.current = fresh;
    }
    if (patch.current !== undefined) store.set(patch as Partial<S>);
  }, [items, status, store]);
}
