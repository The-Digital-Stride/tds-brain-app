/**
 * Copies text that has to be fetched first, such as a share link Toolbox only hands out on request.
 *
 * Safari and Firefox only let a page write to the clipboard as part of the person's click. A link that
 * takes seconds to arrive misses that moment, and the copy is refused. So the write is started inside
 * the click, with a promise for the text (ClipboardItem), and the browser waits for it. Where that is
 * not possible the text is copied the plain way once it has arrived, which may be refused.
 *
 * Call it synchronously from the click handler, before any await.
 *
 * - 'copied': the text is on the clipboard.
 * - 'nothing': `text` resolved to null (the server refused, or what it sent was not a link). Nothing
 *   was written.
 * - 'refused': the browser would not take it. The caller may hold the text and offer a second press,
 *   which copies at once with `copyNow`.
 */
export type CopyOutcome = 'copied' | 'nothing' | 'refused';

class NothingToCopy extends Error {}

/** Copy text that is already in hand. For the second press, inside its click. */
export async function copyNow(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export async function copyWhenReady(text: Promise<string | null>): Promise<CopyOutcome> {
  // A rejected fetch is "nothing to copy", and must never surface as an unhandled rejection.
  const settled = text.catch(() => null);
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
  if (clipboard && typeof clipboard.write === 'function' && typeof ClipboardItem === 'function') {
    try {
      const part = settled.then((value) => {
        if (value === null) throw new NothingToCopy();
        return new Blob([value], { type: 'text/plain' });
      });
      // A browser that refuses the write without reading the item would leave this rejection unheard.
      part.catch(() => {});
      const item = new ClipboardItem({ 'text/plain': part });
      await clipboard.write([item]);
      return 'copied';
    } catch {
      // Refused, or this browser's ClipboardItem does not take a promise: try the plain way below.
    }
  }
  const value = await settled;
  if (value === null) return 'nothing';
  return (await copyNow(value)) ? 'copied' : 'refused';
}

/** Only ever copy something that is a web address: never an error message that came back instead. */
export function looksLikeLink(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\/\S+$/.test(value);
}
