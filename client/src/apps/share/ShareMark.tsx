import type { LibraryItem } from '../../../../shared/contract.ts';
import { useShareMark } from './store.ts';
import { SHARE_WORDS } from './words.ts';

const TONE = { shared: undefined, approved: 'ok', changes: 'warn' } as const;

/**
 * A small word on a file row or tile once it has been shared with a client: Shared, Approved (green: the copy the
 * client can see now was approved) or Changes asked (the amber "needs attention" badge; never red, it is not an
 * error). A word, so it is never colour alone. Nothing shows until the client's marks have been read, or when
 * sharing isn't set up. Plan 2026-12-07-share-with-clients, decision 42.
 */
export function ShareMark({ item }: { item: Pick<LibraryItem, 'path'> }) {
  const mark = useShareMark(item.path);
  if (!mark) return null;
  return (
    <span className="badge share-mark" data-tone={TONE[mark]}>
      {SHARE_WORDS.mark[mark]}
    </span>
  );
}
