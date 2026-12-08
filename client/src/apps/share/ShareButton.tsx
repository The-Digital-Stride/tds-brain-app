import type { RefObject } from 'react';
import type { LibraryItem } from '../../../../shared/contract.ts';
import type { CortexShareForFile } from '../../../../shared/share-contract.ts';
import '../../styles/share.css';
import { type SharePlace, shareStore, useShareHost } from './store.ts';
import { liveShare, SHARE_WORDS } from './words.ts';

/**
 * "Share with client": a standard button (plain `.btn`), shown only when the server says the file can be shared.
 * Pressing it opens the sheet (`ShareSheet`) in the screen that holds this button. A file that already has a live
 * share never opens the new-share form: in the viewer the button says "Add someone" and adds to that share; in the
 * Files panel there is no button at all, because the file's "Shared with client" section has its own Add someone.
 */
export function ShareButton({
  item,
  data,
  place,
  buttonRef,
}: {
  item: LibraryItem;
  data: CortexShareForFile | null;
  place: SharePlace;
  buttonRef?: RefObject<HTMLButtonElement | null>;
}) {
  if (!data?.shareable) return null;
  const live = liveShare(data);
  if (live) {
    if (place === 'panel') return null;
    return (
      <button
        ref={buttonRef}
        type="button"
        className="btn"
        data-share-opener={`add:${live.id}`}
        onClick={() => shareStore.openSheet(place, item.id, 'add', live.id)}
      >
        {SHARE_WORDS.addSomeoneButton}
        <span className="visually-hidden">: {item.title}</span>
      </button>
    );
  }
  return (
    <button
      ref={buttonRef}
      type="button"
      className="btn"
      data-share-opener="share"
      onClick={() => shareStore.openSheet(place, item.id, 'new')}
    >
      {SHARE_WORDS.button}
      <span className="visually-hidden">: {item.title}</span>
    </button>
  );
}

/**
 * The file viewer's share button, for its header. It reads the same store as the sheet in the viewer's stage, so
 * there is one copy of the state; and it takes focus back here when the sheet closes.
 */
export function ViewerShareButton({ item }: { item: LibraryItem }) {
  const share = useShareHost(item, 'viewer');
  return <ShareButton item={item} data={share.data} place="viewer" buttonRef={share.button} />;
}
