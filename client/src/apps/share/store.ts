import { type RefObject, useEffect, useRef, useSyncExternalStore } from 'react';
import type { LibraryItem } from '../../../../shared/contract.ts';
import {
  type CortexShareForFile,
  type CortexShareForScope,
  SHARE_EXTENSIONS,
} from '../../../../shared/share-contract.ts';
import { api } from '../../api.ts';

/**
 * What the Share with client screens know (plan 2026-12-07-share-with-clients, decisions 40 to 43). Fresh on demand
 * only: a file's answer is read when it is shown and after each action, the marks when a client's files open, and
 * on Refresh. Nothing polls. Cortex's own server holds the Toolbox token; this only talks to Cortex.
 */
export type SharePlace = 'panel' | 'viewer';
export type ShareMarkKind = 'shared' | 'approved' | 'changes';

export interface ShareSheetState {
  /** `place:item id`: the screen that shows the sheet. */
  key: string;
  mode: 'new' | 'add';
  /** For 'add': the document people are added to. */
  documentId?: string;
}

export interface ShareStoreState {
  files: Record<string, CortexShareForFile>;
  /** An item id whose last read failed. */
  failed: Record<string, true>;
  /** Marks by brain path. */
  marks: Record<string, ShareMarkKind>;
  /** A client scope's marks have been read (or are being read). */
  scopes: Record<string, true>;
  /** Marks are not asked for again while Toolbox said it can't answer (not connected, off, unreachable). */
  unavailable: boolean;
  sheet: ShareSheetState | null;
}

const initial = (): ShareStoreState => ({
  files: {},
  failed: {},
  marks: {},
  scopes: {},
  unavailable: false,
  sheet: null,
});

let state = initial();
/** The `data-share-opener` of the button that opened the sheet last. Not state: nothing draws from it. */
let openerKey = 'share';
const listeners = new Set<() => void>();
function set(patch: Partial<ShareStoreState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

/** Newest read per item, so a slow older answer never overwrites a newer one. */
const reads = new Map<string, number>();
let queue: Promise<void> = Promise.resolve();

/** The library scope a brain path belongs to: `clients/acme/x.pdf` is `client:acme`; anything else has none. */
export function scopeOfPath(path: string): string | null {
  const m = /^clients\/([^/]+)\//.exec(path);
  return m?.[1] ? `client:${m[1]}` : null;
}

/** A cheap check before asking the server: a web page or PDF in a client's area. */
export function couldShare(item: Pick<LibraryItem, 'path' | 'ext' | 'kind'>): boolean {
  return item.kind !== 'image' && item.ext in SHARE_EXTENSIONS && scopeOfPath(item.path) !== null;
}

function markScopes(scope: string, answer: CortexShareForScope): void {
  const marks = { ...state.marks };
  // A re-read replaces what that client had.
  for (const path of Object.keys(marks)) if (scopeOfPath(path) === scope) delete marks[path];
  for (const m of answer.marks) marks[m.path] = m.mark;
  set({ marks, unavailable: answer.toolbox !== 'ready' });
}

function readScope(scope: string): Promise<void> {
  // One request at a time, so opening All work never fires a request per client together.
  queue = queue.then(async () => {
    // An earlier answer said Toolbox can't be used: leave the rest until Refresh or a new connection.
    if (state.unavailable) return;
    try {
      markScopes(scope, await api.shareForScope(scope));
    } catch {
      // No marks: a quiet screen is better than an error on every row.
    }
  });
  return queue;
}

export const shareStore = {
  get: (): ShareStoreState => state,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  reset(): void {
    state = initial();
    openerKey = 'share';
    reads.clear();
    queue = Promise.resolve();
    for (const l of listeners) l();
  },

  /** Reads one file's shares. A failure is remembered so the screen can say so and offer Try again. */
  async loadFile(itemId: string): Promise<CortexShareForFile | null> {
    const n = (reads.get(itemId) ?? 0) + 1;
    reads.set(itemId, n);
    try {
      const answer = await api.shareForFile(itemId);
      if (reads.get(itemId) !== n) return answer;
      const { [itemId]: _gone, ...failed } = state.failed;
      set({ files: { ...state.files, [itemId]: answer }, failed });
      return answer;
    } catch {
      if (reads.get(itemId) === n) set({ failed: { ...state.failed, [itemId]: true } });
      return null;
    }
  },

  /** Takes a changed file's answer (what every action replies with) and brings the marks up to date. */
  apply(itemId: string, answer: CortexShareForFile): void {
    reads.set(itemId, (reads.get(itemId) ?? 0) + 1);
    const { [itemId]: _gone, ...failed } = state.failed;
    set({ files: { ...state.files, [itemId]: answer }, failed });
    void shareStore.refreshMarks();
  },

  /** A client's files opened: read its marks once. */
  wantScope(scope: string): void {
    if (state.scopes[scope] || state.unavailable) return;
    set({ scopes: { ...state.scopes, [scope]: true } });
    void readScope(scope);
  },

  /** After an action, Refresh or a new connection: read every client already shown again. */
  async refreshMarks(): Promise<void> {
    set({ unavailable: false });
    for (const scope of Object.keys(state.scopes)) await readScope(scope);
  },

  /** `opener` names the button that was pressed (its `data-share-opener`), so focus returns to it on close. */
  openSheet(
    place: SharePlace,
    itemId: string,
    mode: 'new' | 'add',
    documentId?: string,
    opener?: string,
  ): void {
    openerKey = opener ?? (mode === 'add' ? `add:${documentId ?? ''}` : 'share');
    set({ sheet: { key: `${place}:${itemId}`, mode, ...(documentId ? { documentId } : {}) } });
  },
  closeSheet(): void {
    set({ sheet: null });
  },
};

export function useShare(): ShareStoreState {
  return useSyncExternalStore(shareStore.subscribe, shareStore.get);
}

/** A file's shares, read when it is shown (and again when the file changes). Null until known. */
export function useShareFile(
  item: LibraryItem,
  load = true,
): { data: CortexShareForFile | null; failed: boolean; retry: () => void } {
  const s = useShare();
  const could = couldShare(item);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed file (modified) asks again.
  useEffect(() => {
    if (could && load) void shareStore.loadFile(item.id);
  }, [could, load, item.id, item.modified]);
  return {
    data: could ? (s.files[item.id] ?? null) : null,
    failed: could && s.failed[item.id] === true,
    retry: () => void shareStore.loadFile(item.id),
  };
}

/** The sheet this screen should show now, or null. */
export function useShareSheet(place: SharePlace, itemId: string): ShareSheetState | null {
  const s = useShare();
  return s.sheet?.key === `${place}:${itemId}` ? s.sheet : null;
}

/**
 * What a screen that shows one file (the Files panel, the file viewer) needs: the file's shares, whether its sheet is
 * open, and a ref for the Share button, which takes focus back when the sheet closes.
 */
export function useShareHost(item: LibraryItem, place: SharePlace) {
  const file = useShareFile(item);
  const sheet = useShareSheet(place, item.id);
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const open = sheet !== null;
  useEffect(() => {
    if (wasOpen.current && !open) {
      // The screen draws the buttons again as the sheet goes; focus the one that opened it once it is back
      // (the Share button when that one is gone).
      const key = openerKey;
      requestAnimationFrame(() => {
        // The same share can have an opener in two places at once (the panel's Add someone sits behind the open
        // viewer, whose header has one too). This host's own button wins; one behind a modal can't take focus.
        const own = button.current?.dataset.shareOpener === key ? button.current : null;
        const opener =
          own ??
          Array.from(document.querySelectorAll<HTMLElement>('[data-share-opener]')).find(
            (el) => el.dataset.shareOpener === key && el.closest('[inert]') === null,
          );
        // After a first share from the panel the Share button is gone (the file has a live share now): land on
        // the new section's Add someone, or the section itself, never on nothing.
        const reachable = (sel: string) =>
          Array.from(document.querySelectorAll<HTMLElement>(sel)).find(
            (el) => el.closest('[inert]') === null,
          );
        const target =
          opener ??
          (button.current?.isConnected ? button.current : null) ??
          reachable('[data-share-opener^="add:"]') ??
          reachable('.share-section');
        target?.focus({ preventScroll: true });
      });
    }
    wasOpen.current = open;
  }, [open]);
  return { ...file, sheet, button: button as RefObject<HTMLButtonElement | null> };
}

/** The mark for one file row, asking for its client's marks the first time one shows. */
export function useShareMark(path: string): ShareMarkKind | null {
  const s = useShare();
  const scope = scopeOfPath(path);
  useEffect(() => {
    if (scope) shareStore.wantScope(scope);
  }, [scope]);
  return s.marks[path] ?? null;
}
