import { useEffect, useState } from 'react';
import { SHARE_WORDS } from './words.ts';

/** When the words under a long wait change: after eight seconds, and again after thirty. */
export const WAIT_STILL_MS = 8_000;
export const WAIT_LONG_MS = 30_000;

/** The small ring inside a busy button (the shared `.spinner`, small). Static under reduced motion. */
export function Spin() {
  return <span className="spinner" data-size="small" aria-hidden="true" />;
}

/** How long this wait has run: 0 at the start, 1 after eight seconds, 2 after thirty. Each wait starts at 0. */
function useWaitStage(busy: boolean): 0 | 1 | 2 {
  const [stage, setStage] = useState<0 | 1 | 2>(0);
  useEffect(() => {
    if (!busy) return;
    setStage(0);
    const still = setTimeout(() => setStage(1), WAIT_STILL_MS);
    const long = setTimeout(() => setStage(2), WAIT_LONG_MS);
    return () => {
      clearTimeout(still);
      clearTimeout(long);
    };
  }, [busy]);
  return busy ? stage : 0;
}

/**
 * The line under a wait that can take many seconds (Send, Update shared copy): a ring and words that change with
 * time. Cortex makes one request and cannot see which step Toolbox is on, so the words never name one. The line is
 * always in the page (empty when nothing is waiting) so a screen reader hears each change; under reduced motion the
 * ring is still and the changing words are the signal.
 */
export function WaitLine({ busy, first }: { busy: boolean; first: string }) {
  const stage = useWaitStage(busy);
  const text = stage === 0 ? first : stage === 1 ? SHARE_WORDS.waitStill : SHARE_WORDS.waitLong;
  return (
    <p className="hint share-wait" role="status">
      {busy ? (
        <>
          <Spin />
          <span>{text}</span>
        </>
      ) : null}
    </p>
  );
}
