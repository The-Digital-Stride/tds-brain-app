import { useEffect, useRef, useState } from 'react';
import { type LibraryItem, ROUTES } from '../../../../shared/contract.ts';
import type { IconName } from '../../shell/contract.ts';
import { Icon } from '../../shell/Icon.tsx';
import { useStore } from '../../store.tsx';
import { type PictureTurn, queuePicture } from './picture-queue.ts';

/** How far outside the screen a drawn picture is asked for, so it is there by the time it scrolls in. */
const NEAR = '400px';

/**
 * A file's picture in its box (3:2, or the `--thumb-ratio` the app sets). The standard tile (an icon,
 * centred) stands in when the server cannot make a picture, or when the one it made fails to load.
 * A failure is forgotten when the file changes or the library refreshes, so it gets another go.
 *
 * A document's picture is drawn by a helper program and can be slow, so it waits its turn (picture-queue.ts) and
 * is asked for only once its box is on, or near, the screen. Its icon shows until the picture has arrived, so a
 * waiting tile never looks like a blank page. An image's picture loads as before.
 */
export function Thumb({
  item,
  width,
  label = '',
  icon = 'image',
  iconSize = 22,
  first = false,
}: {
  item: LibraryItem;
  width: 96 | 320;
  /** The picture's alternative text; empty where the name is beside it. */
  label?: string;
  /** The standard tile's icon: the image icon, or a document's format icon. */
  icon?: IconName;
  iconSize?: number;
  /** A drawn picture the person has just asked for (a file's details): it goes to the head of the queue. */
  first?: boolean;
}) {
  const { libraryVersion } = useStore();
  const version = `${item.id}|${item.modified}|${libraryVersion}`;
  const [failed, setFailed] = useState<string | null>(null);
  const plain = !item.thumb || failed === version;
  const src = ROUTES.libraryThumb(item.id, width, item.modified);
  // Without IntersectionObserver there is no telling what is on screen: load as an image does.
  const queued = item.format !== null && typeof IntersectionObserver !== 'undefined';
  const box = useRef<HTMLSpanElement>(null);
  const turn = useRef<PictureTurn | null>(null);
  /** The address whose turn has come: kept in a ref too, so a refresh of the library never queues it again. */
  const granted = useRef<string | null>(null);
  const [turnFor, setTurnFor] = useState<string | null>(null);
  /** The address whose picture has arrived. Until then a queued picture's box shows the icon, never an empty box. */
  const [loaded, setLoaded] = useState<string | null>(null);
  const pending = queued && !plain && loaded !== src;
  useEffect(() => {
    const el = box.current;
    if (!queued || plain || !el || granted.current === src) return;
    const seen = new IntersectionObserver(
      (entries) => {
        const near = entries[entries.length - 1]?.isIntersecting ?? false;
        if (near && !turn.current) {
          turn.current = queuePicture(() => {
            granted.current = src;
            setTurnFor(src);
          }, first);
        } else if (!near && turn.current?.waiting()) {
          // Scrolled away before its turn: let the ones on screen go first.
          turn.current.release();
          turn.current = null;
        }
      },
      // The grid scrolls inside its own box, which rootMargin does not reach: scrollMargin does.
      { rootMargin: NEAR, scrollMargin: NEAR },
    );
    seen.observe(el);
    return () => {
      seen.disconnect();
      turn.current?.release();
      turn.current = null;
    };
  }, [queued, plain, src, first]);
  const settled = () => turn.current?.release();
  return (
    <span ref={box} className="img-thumb" data-plain={plain ? 'true' : undefined}>
      {plain || pending ? <Icon name={icon} size={iconSize} /> : null}
      {plain || (queued && turnFor !== src) ? null : (
        <img
          src={src}
          alt={label}
          // Kept out of sight until it has arrived, so the icon is all that shows meanwhile. It still loads.
          hidden={pending}
          loading={queued ? undefined : 'lazy'}
          decoding="async"
          onLoad={() => {
            settled();
            setLoaded(src);
          }}
          onError={() => {
            settled();
            // Its next go (after a refresh of the library) waits its turn again: without this it would skip the
            // queue, and after a restart every failed tile on screen would ask for a fresh drawing at once.
            granted.current = null;
            setTurnFor(null);
            setFailed(version);
          }}
        />
      )}
    </span>
  );
}
