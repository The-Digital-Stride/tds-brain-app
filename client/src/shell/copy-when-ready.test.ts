// @vitest-environment jsdom
/**
 * shell/copy-when-ready.ts: a copy that starts inside the click, so a slow link is still copied in
 * Safari and Firefox, with the plain way as the fallback. The clipboard is a stand-in throughout.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyNow, copyWhenReady, looksLikeLink } from './copy-when-ready.ts';

type Item = { parts: Record<string, Promise<Blob>> };

function clipboardWith(parts: {
  write?: (items: Item[]) => Promise<void>;
  writeText?: (text: string) => Promise<void>;
}) {
  Object.defineProperty(navigator, 'clipboard', { value: parts, configurable: true });
}
/** A ClipboardItem that keeps its promises, as browsers do. */
function withClipboardItem() {
  vi.stubGlobal(
    'ClipboardItem',
    class {
      parts: Record<string, Promise<Blob>>;
      constructor(parts: Record<string, Promise<Blob>>) {
        this.parts = parts;
      }
    },
  );
}
/** The text part of the first clipboard item. */
function textPart(items: { parts: Record<string, Promise<Blob>> }[]): Promise<Blob> {
  const part = items[0]?.parts['text/plain'];
  if (!part) throw new Error('no text part');
  return part;
}
const later = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'clipboard');
});

describe('copyWhenReady', () => {
  it('starts the write at once, before the text has arrived, and copies it when it does', async () => {
    withClipboardItem();
    const copied: string[] = [];
    const write = vi.fn(async (items: Item[]) => {
      copied.push(await (await textPart(items)).text());
    });
    const writeText = vi.fn(async () => undefined);
    clipboardWith({ write, writeText });
    const text = later<string | null>();
    const outcome = copyWhenReady(text.promise);
    expect(write).toHaveBeenCalledTimes(1); // inside the click: nothing has been awaited yet
    text.resolve('https://toolbox.example/d/secret');
    expect(await outcome).toBe('copied');
    expect(copied).toEqual(['https://toolbox.example/d/secret']);
    expect(writeText).not.toHaveBeenCalled();
  });

  it('writes nothing when there is nothing to copy', async () => {
    withClipboardItem();
    const write = vi.fn(async (items: Item[]) => {
      await textPart(items);
    });
    const writeText = vi.fn(async () => undefined);
    clipboardWith({ write, writeText });
    expect(await copyWhenReady(Promise.resolve(null))).toBe('nothing');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('treats a failed fetch as nothing to copy', async () => {
    const writeText = vi.fn(async () => undefined);
    clipboardWith({ writeText });
    expect(await copyWhenReady(Promise.reject(new Error('offline')))).toBe('nothing');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('falls back to the plain way where there is no ClipboardItem', async () => {
    const writeText = vi.fn(async () => undefined);
    clipboardWith({ writeText });
    expect(await copyWhenReady(Promise.resolve('https://toolbox.example/d/secret'))).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('https://toolbox.example/d/secret');
  });

  it('falls back to the plain way when the early write is refused', async () => {
    withClipboardItem();
    const write = vi.fn(async (items: Item[]) => {
      textPart(items).catch(() => {});
      throw new DOMException('no', 'NotAllowedError');
    });
    const writeText = vi.fn(async () => undefined);
    clipboardWith({ write, writeText });
    expect(await copyWhenReady(Promise.resolve('https://toolbox.example/d/secret'))).toBe('copied');
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it('says refused when the browser will not take it either way', async () => {
    withClipboardItem();
    const refuse = async () => {
      throw new DOMException('no', 'NotAllowedError');
    };
    clipboardWith({ write: refuse, writeText: refuse });
    expect(await copyWhenReady(Promise.resolve('https://toolbox.example/d/secret'))).toBe('refused');
  });

  it('leaves no stray rejection when the write is refused before the text is read', async () => {
    withClipboardItem();
    clipboardWith({
      write: async () => {
        throw new DOMException('no', 'NotAllowedError');
      },
      writeText: vi.fn(async () => undefined),
    });
    // Nothing to copy either: the item's promise rejects with nobody waiting on it. An unhandled
    // rejection would fail this run.
    expect(await copyWhenReady(Promise.resolve(null))).toBe('nothing');
    await new Promise((r) => setTimeout(r, 0));
  });

  it('says refused where there is no clipboard at all', async () => {
    expect(await copyWhenReady(Promise.resolve('https://toolbox.example/d/secret'))).toBe('refused');
    expect(await copyNow('x')).toBe(false);
  });
});

describe('looksLikeLink', () => {
  it('takes web addresses and nothing else', () => {
    expect(looksLikeLink('https://toolbox.example/d/abc')).toBe(true);
    expect(looksLikeLink('http://localhost:3000/d/abc')).toBe(true);
    for (const bad of [
      '',
      'The link couldn’t be made.',
      'https://a b',
      'javascript:alert(1)',
      undefined,
      null,
      42,
      { url: 'https://x' },
    ]) {
      expect(looksLikeLink(bad)).toBe(false);
    }
  });
});
