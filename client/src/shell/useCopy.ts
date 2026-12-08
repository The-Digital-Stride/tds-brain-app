import { useEffect, useRef, useState } from 'react';
import { type CopyOutcome, copyNow, copyWhenReady } from './copy-when-ready.ts';

/**
 * Copies text and says so for two seconds: `said` is "Copied", "Could not copy" or null.
 * `copy` is for text already in hand and resolves to whether it worked. `copyLater` is for text that
 * has to be fetched first: call it inside the click, before any await (see copy-when-ready.ts). It says
 * "Copied" on success and leaves the other outcomes to the caller.
 */
export function useCopy() {
  const [said, setSaid] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const say = (words: string) => {
    setSaid(words);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaid(null), 2000);
  };
  const copy = async (text: string): Promise<boolean> => {
    const ok = await copyNow(text);
    say(ok ? 'Copied' : 'Could not copy');
    return ok;
  };
  const copyLater = async (text: Promise<string | null>): Promise<CopyOutcome> => {
    const outcome = await copyWhenReady(text);
    if (outcome === 'copied') say('Copied');
    return outcome;
  };
  return { said, copy, copyLater };
}
