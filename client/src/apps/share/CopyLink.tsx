import { useEffect, useRef, useState } from 'react';
import { api } from '../../api.ts';
import { looksLikeLink } from '../../shell/copy-when-ready.ts';
import { useCopy } from '../../shell/useCopy.ts';
import { Spin } from './Waiting.tsx';
import { SHARE_WORDS } from './words.ts';

/** How long a link the browser refused to copy is kept in memory for a second press. */
export const HELD_LINK_MS = 60_000;

/**
 * "Copy link": asks Cortex for the secret link only when pressed, then copies it. The link is never kept on the
 * screen or in the store. The button says "Copied" for two seconds (as every copy button does) and a hidden status
 * line says it for screen readers.
 *
 * The link takes seconds to arrive, and Safari and Firefox only allow a copy as part of the click. So the copy is
 * started inside the click and waits for the link (`copyLater`). If the browser still refuses, the link is held in
 * memory for a minute and the button asks for a second press, which copies at once without asking again.
 */
export function CopyLinkButton({ linkId, who }: { linkId: string; who: string }) {
  const { said, copy, copyLater } = useCopy();
  const [busy, setBusy] = useState(false);
  // 'fetch': Cortex could not get the link. 'copy': it came, and the browser would not copy it.
  const [failed, setFailed] = useState<false | 'fetch' | 'copy'>(false);
  const [ready, setReady] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const held = useRef<{ url: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const gone = useRef(false);
  const dropHeld = () => {
    if (held.current) clearTimeout(held.current.timer);
    held.current = null;
    setReady(false);
  };
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      clearTimeout(timer.current);
      if (held.current) clearTimeout(held.current.timer);
      held.current = null;
    };
  }, []);
  const fail = (why: 'fetch' | 'copy') => {
    // Shown on the button for a few seconds, as well as to screen readers.
    setFailed(why);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFailed(false), 4000);
  };
  const press = async () => {
    if (busy) return;
    setFailed(false);
    if (held.current) {
      // The second press: the link is in hand, so the copy happens inside this click.
      const ok = await copy(held.current.url);
      dropHeld();
      if (!ok) fail('copy');
      return;
    }
    setBusy(true);
    // No await before copyLater: the copy has to start inside the click.
    const asked = api.shareLinkUrl({ linkId });
    const outcome = await copyLater(asked.then(({ url }) => (looksLikeLink(url) ? url : null)));
    // The button went away while the link was on its way: keep nothing.
    if (gone.current) return;
    if (outcome === 'refused') {
      const url = await asked.then(
        (answer) => answer.url,
        () => null,
      );
      if (gone.current) return;
      if (url) {
        held.current = { url, timer: setTimeout(dropHeld, HELD_LINK_MS) };
        setReady(true);
      } else fail('fetch');
    } else if (outcome === 'nothing') fail('fetch');
    setBusy(false);
  };
  const label = busy
    ? SHARE_WORDS.copying
    : failed
      ? SHARE_WORDS.couldntCopy
      : ready
        ? SHARE_WORDS.pressAgain
        : (said ?? SHARE_WORDS.copyLink);
  const status = failed
    ? failed === 'copy'
      ? SHARE_WORDS.copyRefused
      : SHARE_WORDS.copyFailed
    : ready
      ? SHARE_WORDS.linkReady
      : said === 'Copied'
        ? SHARE_WORDS.copiedLink
        : (said ?? '');
  return (
    <>
      <button
        type="button"
        className="btn"
        data-size="small"
        aria-disabled={busy || undefined}
        onClick={() => void press()}
      >
        {busy ? <Spin /> : null}
        {label}
        <span className="visually-hidden">: {who}</span>
      </button>
      <span className="visually-hidden" role="status">
        {status}
      </span>
    </>
  );
}
