import { useSyncExternalStore } from 'react';
import type { LibraryItem } from '../../../../shared/contract.ts';
import { NO_CLIENT, projectChoice } from '../../state/client-choice.ts';
import { ALL_SCOPE } from './library.ts';

/**
 * The library Images and Documents are showing, shared by both so moving between them stays on one client
 * (Release 2). It follows Working on whenever Working on's client becomes set or changes. Clearing Working on moves
 * it to "All clients" (ALL_SCOPE), unless it is on your own files or a shared place (plan 2026-12-05-files-area,
 * O11). A scope id ("client:acme", "personal", ALL_SCOPE), or '' until one is chosen.
 */
let libraryScopeValue = '';
const libraryScopeListeners = new Set<() => void>();
export const libraryScope = {
  get: (): string => libraryScopeValue,
  set(next: string): void {
    if (next === libraryScopeValue) return;
    libraryScopeValue = next;
    for (const l of [...libraryScopeListeners]) l();
  },
  subscribe(listener: () => void): () => void {
    libraryScopeListeners.add(listener);
    return () => {
      libraryScopeListeners.delete(listener);
    };
  },
};

/** Working on's client as a library scope: '' when off (Home's old "No client" is not a Working on). */
function workingOnScope(): string {
  const { client } = projectChoice.get();
  return client === NO_CLIENT ? '' : client;
}

let lastWorkingOn = workingOnScope();
libraryScope.set(lastWorkingOn);
projectChoice.subscribe(() => {
  const now = workingOnScope();
  const changed = now !== lastWorkingOn;
  lastWorkingOn = now;
  if (!changed) return;
  if (now) libraryScope.set(now);
  else {
    const here = libraryScope.get();
    // Your own files and shared places do not depend on Working on: stay there.
    if (here !== 'personal' && !here.startsWith('shared:')) libraryScope.set(ALL_SCOPE);
  }
});

/** What every library app keeps: whose library, the item in the panel, the file open, the items ticked. */
export interface LibraryState {
  /**
   * A scope id the person chose, or '' until they do (the screen then picks one itself). Every
   * library app shares it (`libraryScope`), so moving between them stays on one client.
   */
  scope: string;
  /** The item shown in the panel. Held whole, so the panel needs no listing of its own. */
  current: LibraryItem | null;
  /** The items ticked for a bulk action. */
  ticked: ReadonlySet<string>;
}

export interface LibraryStore<S extends LibraryState> {
  get(): S;
  set(patch: Partial<S>): void;
  /**
   * The screen fell back to a library (nothing chosen, "No client", or one no longer listed): hold it
   * as the scope, so choosing that same client later changes nothing. Drops nothing and tells no one.
   */
  settle(scope: string): void;
  /**
   * Opens `item` in its library (`scope`) in one update (global search): chosen in the panel, open in the
   * sheet when the app can view it (`item.view`), and the app's search and format filters cleared so the
   * item shows in the list when the person goes back. Ticks stay unless the library changes.
   */
  openItem(scope: string, item: LibraryItem): void;
  toggleTick(id: string): void;
  reset(): void;
  subscribe(listener: () => void): () => void;
}

/**
 * A small store for an app whose sheet and panel are mounted in different places in the shell and
 * both need the same state, so it lives outside React.
 */
export function createLibraryStore<S extends LibraryState>(
  initial: () => S,
  /** Which tab (the state's `format`) an opened item belongs on; absent: the tab goes back to its start. */
  tabOf?: (item: LibraryItem) => unknown,
): LibraryStore<S> {
  // An app opened after a library was chosen elsewhere starts on it.
  const start = (): S => {
    const s = initial();
    return libraryScope.get() ? { ...s, scope: libraryScope.get() } : s;
  };
  let state = start();
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const l of listeners) l();
  };
  // Another library is a different one: nothing stays picked or open.
  const moved = (scope: string): S => ({
    ...state,
    scope,
    current: null,
    ticked: new Set<string>(),
  });
  const set = (patch: Partial<S>) => {
    const moving = patch.scope !== undefined && patch.scope !== state.scope;
    state = { ...(moving ? moved(patch.scope as string) : state), ...patch };
    emit();
    // Tell the other library apps. This store already holds the scope, so it is not told twice.
    if (moving) libraryScope.set(state.scope);
  };
  // The library was chosen somewhere else (the other app, or Working on): follow it. "No client" (or nothing
  // yet) names no library, so the app stays where it is, with what is picked and open.
  libraryScope.subscribe(() => {
    const scope = libraryScope.get();
    if (scope === state.scope || scope === NO_CLIENT || scope === '') return;
    state = moved(scope);
    emit();
  });
  return {
    get: () => state,
    set,
    settle(scope) {
      if (scope === state.scope) return;
      state = { ...state, scope };
      emit();
    },
    openItem(scope, item) {
      const base = initial() as unknown as Record<string, unknown>;
      const cleared: Record<string, unknown> = {};
      for (const key of ['query', 'format']) if (key in base) cleared[key] = base[key];
      // The Files app lands on the tab the item belongs to, so it shows in the list when the person goes back.
      if (tabOf && 'format' in base) cleared.format = tabOf(item);
      // Working on is never changed by opening a file: the library says the file is outside it.
      set({
        scope,
        current: item,
        ...cleared,
      } as unknown as Partial<S>);
    },
    toggleTick(id) {
      const ticked = new Set(state.ticked);
      if (!ticked.delete(id)) ticked.add(id);
      state = { ...state, ticked };
      emit();
    },
    reset() {
      state = initial();
      emit();
      libraryScope.set(state.scope);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function useLibrary<S extends LibraryState>(store: LibraryStore<S>): S {
  return useSyncExternalStore(store.subscribe, store.get);
}
