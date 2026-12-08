import { useEffect, useRef, useState } from 'react';
import { api } from '../../api.ts';
import { useCopy } from '../../shell/useCopy.ts';
import { Spin } from './Waiting.tsx';
import { SHARE_WORDS } from './words.ts';

/**
 * "Copy link": asks Cortex for the secret link only when pressed, then copies it. The link is never kept on the
 * screen or in the store. The button says "Copied" for two seconds (as every copy button does) and a hidden status
 * line says it for screen readers.
 */
export function CopyLinkButton({ linkId, who }: { linkId: string; who: string }) {
  const { said, copy } = useCopy();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const press = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const { url } = await api.shareLinkUrl({ linkId });
      await copy(url);
    } catch {
      // Shown on the button for a few seconds, as well as to screen readers.
      setFailed(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setFailed(false), 4000);
    } finally {
      setBusy(false);
    }
  };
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
        {busy ? SHARE_WORDS.copying : failed ? SHARE_WORDS.couldntCopy : (said ?? SHARE_WORDS.copyLink)}
        <span className="visually-hidden">: {who}</span>
      </button>
      <span className="visually-hidden" role="status">
        {failed ? SHARE_WORDS.copyFailed : said === 'Copied' ? SHARE_WORDS.copiedLink : (said ?? '')}
      </span>
    </>
  );
}
