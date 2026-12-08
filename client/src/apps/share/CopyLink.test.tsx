// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ shareLinkUrl: vi.fn() }));
vi.mock('../../api.ts', () => ({ api }));
const { CopyLinkButton } = await import('./CopyLink.tsx');

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'clipboard');
  api.shareLinkUrl.mockReset();
});

const LINK = 'https://toolbox.example/d/secret';
/** The text part of the first clipboard item. */
function textPart(items: { parts: Record<string, Promise<Blob>> }[]): Promise<Blob> {
  const part = items[0]?.parts['text/plain'];
  if (!part) throw new Error('no text part');
  return part;
}
const clipboard = (parts: Record<string, unknown>) =>
  Object.defineProperty(navigator, 'clipboard', { value: parts, configurable: true });
const press = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button'));
  });
};

describe('CopyLinkButton', () => {
  it('a failure shows on the button for a few seconds, then it says Copy link again', async () => {
    vi.useFakeTimers();
    api.shareLinkUrl.mockRejectedValue(new Error('no'));
    render(<CopyLinkButton linkId="l1" who="Sam Jones" />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });
    expect(screen.getByRole('button').textContent).toMatch(/^Couldn't copy/);
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByRole('button').textContent).toMatch(/^Copy link/);
  });

  it('shows a ring and "Copying" while it fetches the link', async () => {
    api.shareLinkUrl.mockReturnValue(new Promise(() => {}));
    render(<CopyLinkButton linkId="l1" who="Sam Jones" />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });
    const button = screen.getByRole('button');
    expect(button.textContent).toMatch(/^Copying/);
    expect(button.querySelector('.spinner[aria-hidden="true"]')).toBeTruthy();
    expect(button.getAttribute('aria-disabled')).toBe('true');
  });

  it('starts the copy inside the click, before the link has arrived', async () => {
    class Item {
      parts: Record<string, Promise<Blob>>;
      constructor(parts: Record<string, Promise<Blob>>) {
        this.parts = parts;
      }
    }
    vi.stubGlobal('ClipboardItem', Item);
    const copied: string[] = [];
    const write = vi.fn(async (items: Item[]) => {
      copied.push(await (await textPart(items)).text());
    });
    clipboard({ write, writeText: vi.fn() });
    let finish: (answer: { url: string }) => void = () => {};
    api.shareLinkUrl.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<CopyLinkButton linkId="l1" who="Sam Jones" />);
    await press();
    expect(write).toHaveBeenCalledTimes(1);
    expect(copied).toEqual([]);
    await act(async () => {
      finish({ url: LINK });
    });
    expect(copied).toEqual([LINK]);
    expect(screen.getByRole('button').textContent).toMatch(/^Copied/);
    expect(screen.getByRole('status').textContent).toBe('Link copied');
  });

  it('a refused copy asks for a second press, which copies at once without asking Toolbox again', async () => {
    let allow = false;
    const writeText = vi.fn(async () => {
      if (!allow) throw new DOMException('no', 'NotAllowedError');
    });
    clipboard({ writeText });
    api.shareLinkUrl.mockResolvedValue({ url: LINK });
    render(<CopyLinkButton linkId="l1" who="Sam Jones" />);
    await press();
    expect(screen.getByRole('button').textContent).toMatch(/^Press again to copy/);
    expect(screen.getByRole('status').textContent).toBe('Link ready. Press the button again to copy.');
    expect(document.body.innerHTML).not.toContain('toolbox.example');

    allow = true;
    await press();
    expect(api.shareLinkUrl).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenLastCalledWith(LINK);
    expect(screen.getByRole('button').textContent).toMatch(/^Copied/);

    // Used once: the next press asks again.
    await press();
    expect(api.shareLinkUrl).toHaveBeenCalledTimes(2);
  });

  it('a second refusal says it could not copy, and the held link is dropped', async () => {
    const writeText = vi.fn(async () => {
      throw new DOMException('no', 'NotAllowedError');
    });
    clipboard({ writeText });
    api.shareLinkUrl.mockResolvedValue({ url: LINK });
    render(<CopyLinkButton linkId="l1" who="Sam Jones" />);
    await press();
    await press();
    expect(screen.getByRole('button').textContent).toMatch(/^Couldn't copy/);
    // The link did arrive: the words must not blame the fetch.
    expect(screen.getByRole('status').textContent).toBe("Couldn't copy the link. Try again.");
    await press();
    expect(api.shareLinkUrl).toHaveBeenCalledTimes(2);
  });

  it('forgets a held link after a minute', async () => {
    vi.useFakeTimers();
    clipboard({
      writeText: vi.fn(async () => {
        throw new DOMException('no', 'NotAllowedError');
      }),
    });
    api.shareLinkUrl.mockResolvedValue({ url: LINK });
    render(<CopyLinkButton linkId="l1" who="Sam Jones" />);
    await press();
    expect(screen.getByRole('button').textContent).toMatch(/^Press again to copy/);
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByRole('button').textContent).toMatch(/^Copy link/);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('holds no link when the button goes away while the link is on its way', async () => {
    vi.useFakeTimers();
    clipboard({
      writeText: vi.fn(async () => {
        throw new DOMException('no', 'NotAllowedError');
      }),
    });
    let finish: (answer: { url: string }) => void = () => {};
    api.shareLinkUrl.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const view = render(<CopyLinkButton linkId="l1" who="Sam Jones" />);
    await press();
    view.unmount();
    await act(async () => {
      finish({ url: LINK });
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never copies an answer that is not a link', async () => {
    const writeText = vi.fn(async () => undefined);
    clipboard({ writeText });
    api.shareLinkUrl.mockResolvedValue({ url: "The link couldn't be made." });
    render(<CopyLinkButton linkId="l1" who="Sam Jones" />);
    await press();
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByRole('button').textContent).toMatch(/^Couldn't copy/);
  });
});
