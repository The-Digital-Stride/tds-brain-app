import { useSyncExternalStore } from 'react';

/**
 * The lead-in a page registers for the sheet bar ("Projects / Site rebuild"): the bar's one h1 becomes `title`, and the
 * lead word is a button that runs `onLead`. Only a page with a place to go back to registers one (a project page);
 * it clears the crumb as it leaves.
 */
export interface SheetCrumb {
  lead: string;
  title: string;
  onLead: () => void;
}

let current: SheetCrumb | null = null;
const listeners = new Set<() => void>();

export const sheetCrumb = {
  get: (): SheetCrumb | null => current,
  /** Registers the page's crumb; null clears it. An identical crumb changes nothing. */
  set(next: SheetCrumb | null): void {
    if (current === next) return;
    if (
      current &&
      next &&
      current.lead === next.lead &&
      current.title === next.title &&
      current.onLead === next.onLead
    )
      return;
    current = next;
    for (const l of [...listeners]) l();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export function useSheetCrumb(): SheetCrumb | null {
  return useSyncExternalStore(sheetCrumb.subscribe, sheetCrumb.get);
}
