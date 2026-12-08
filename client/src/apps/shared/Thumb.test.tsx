// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryItem } from '../../../../shared/contract.ts';
import { Thumb } from './Thumb.tsx';

const store = vi.hoisted(() => ({ libraryVersion: 1 }));
vi.mock('../../store.tsx', () => ({ useStore: () => store }));

/** Stands in for the browser's own: the test says what is on screen. */
class FakeObserver {
  static all: FakeObserver[] = [];
  el: Element | null = null;
  cb: (entries: { isIntersecting: boolean }[]) => void;
  constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
    this.cb = cb;
    FakeObserver.all.push(this);
  }
  observe(el: Element) {
    this.el = el;
  }
  disconnect() {
    this.el = null;
  }
}

function show(name: string, near = true): void {
  const seen = FakeObserver.all.find((o) => o.el?.closest('[data-file]')?.getAttribute('data-file') === name);
  if (!seen) throw new Error(`nothing is watching ${name}`);
  act(() => seen.cb([{ isIntersecting: near }]));
}

function item(name: string, format: LibraryItem['format']): LibraryItem {
  return {
    id: `client:acme.${name}`,
    format,
    modified: '2026-12-08T10:00:00.000Z',
    thumb: true,
  } as LibraryItem;
}

function Tiles({
  names,
  format = 'html' as LibraryItem['format'],
}: {
  names: string[];
  format?: LibraryItem['format'];
}) {
  return (
    <>
      {names.map((n) => (
        <div key={n} data-file={n}>
          <Thumb item={item(n, format)} width={320} icon="doc" />
        </div>
      ))}
    </>
  );
}

const img = (c: HTMLElement, name: string) => c.querySelector(`[data-file="${name}"] img`);

describe('Thumb', () => {
  beforeEach(() => {
    store.libraryVersion = 1;
    FakeObserver.all = [];
    vi.stubGlobal('IntersectionObserver', FakeObserver);
  });
  afterEach(() => {
    // Unmounting gives every turn back, so one test never leaves the queue full for the next.
    cleanup();
    vi.unstubAllGlobals();
  });

  it("asks for a document's picture only once its box is near the screen", () => {
    const { container } = render(<Tiles names={['a']} />);
    expect(img(container, 'a')).toBeNull();
    show('a');
    expect(img(container, 'a')?.getAttribute('src')).toContain('/api/library/thumb/');
    // Its turn has come, so the browser's own lazy loading must not hold it back.
    expect(img(container, 'a')?.hasAttribute('loading')).toBe(false);
  });

  it('shows the icon while a drawn picture waits or loads, and only the picture once it has arrived', () => {
    const { container } = render(<Tiles names={['a', 'b', 'c']} />);
    const icon = (n: string) => container.querySelector(`[data-file="${n}"] .img-thumb svg`);
    for (const n of ['a', 'b', 'c']) show(n);
    // c waits its turn: the icon alone. a is loading: the icon, with the picture kept out of sight.
    expect(icon('c')).not.toBeNull();
    expect(img(container, 'c')).toBeNull();
    expect(icon('a')).not.toBeNull();
    expect((img(container, 'a') as HTMLImageElement).hidden).toBe(true);
    // Not the standard tile: that is for a file with no picture at all.
    expect(container.querySelector('[data-file="a"] .img-thumb')?.hasAttribute('data-plain')).toBe(false);
    fireEvent.load(img(container, 'a') as Element);
    expect(icon('a')).toBeNull();
    expect((img(container, 'a') as HTMLImageElement).hidden).toBe(false);
  });

  it('loads two drawn pictures at a time, and the next when one loads or fails', () => {
    const { container } = render(<Tiles names={['a', 'b', 'c', 'd']} />);
    for (const n of ['a', 'b', 'c', 'd']) show(n);
    expect(['a', 'b', 'c', 'd'].map((n) => img(container, n) !== null)).toEqual([true, true, false, false]);
    fireEvent.load(img(container, 'a') as Element);
    expect(img(container, 'c')).not.toBeNull();
    expect(img(container, 'd')).toBeNull();
    fireEvent.error(img(container, 'b') as Element);
    expect(img(container, 'd')).not.toBeNull();
    // The one that failed shows the standard tile; the one that loaded keeps its picture.
    expect(container.querySelector('[data-file="b"] .img-thumb')?.getAttribute('data-plain')).toBe('true');
    expect(img(container, 'a')).not.toBeNull();
  });

  it('gives its place up when it scrolls away before its turn, or leaves the screen for good', () => {
    const { container, rerender } = render(<Tiles names={['a', 'b', 'c', 'd']} />);
    for (const n of ['a', 'b', 'c', 'd']) show(n);
    show('c', false);
    // a is taken off the screen while it loads: its place goes to d, not to c, which scrolled away.
    rerender(<Tiles names={['b', 'c', 'd']} />);
    expect(img(container, 'c')).toBeNull();
    expect(img(container, 'd')).not.toBeNull();
    // c comes back and waits again; it loads once b has.
    show('c');
    expect(img(container, 'c')).toBeNull();
    fireEvent.load(img(container, 'b') as Element);
    expect(img(container, 'c')).not.toBeNull();
  });

  it('makes a picture that failed wait its turn again when the library refreshes', () => {
    const names = ['a', 'b', 'c', 'd'];
    const { container, rerender } = render(<Tiles names={names} />);
    for (const n of names) show(n);
    for (const n of names) fireEvent.error(img(container, n) as Element);
    expect(names.map((n) => img(container, n))).toEqual([null, null, null, null]);
    // The library refreshes (a change in the Brain, or the server coming back): every failure gets another go.
    store.libraryVersion = 2;
    rerender(<Tiles names={names} />);
    // Nothing is asked for until a box is seen again, and then two at a time, as the first time.
    expect(names.filter((n) => img(container, n) !== null)).toEqual([]);
    for (const n of names) show(n);
    expect(names.filter((n) => img(container, n) !== null)).toEqual(['a', 'b']);
    fireEvent.load(img(container, 'a') as Element);
    expect(img(container, 'c')).not.toBeNull();
  });

  it("puts a file's details picture ahead of the tiles that are waiting", () => {
    const { container } = render(
      <>
        <Tiles names={['a', 'b', 'c', 'd']} />
        <div data-file="panel">
          <Thumb item={item('d', 'html' as LibraryItem['format'])} width={320} icon="doc" first />
        </div>
      </>,
    );
    for (const n of ['a', 'b', 'c', 'd', 'panel']) show(n);
    expect(img(container, 'panel')).toBeNull();
    fireEvent.load(img(container, 'a') as Element);
    // The details picture is next, though tiles c and d asked before it.
    expect(img(container, 'panel')).not.toBeNull();
    expect(img(container, 'c')).toBeNull();
  });

  it('keeps a picture that is loading when its box scrolls away', () => {
    const { container } = render(<Tiles names={['a']} />);
    show('a');
    show('a', false);
    expect(img(container, 'a')).not.toBeNull();
  });

  it("never queues an image's picture: it loads lazily, as before", () => {
    const { container } = render(<Tiles names={['p1', 'p2', 'p3']} format={null} />);
    for (const n of ['p1', 'p2', 'p3']) {
      expect(img(container, n)?.getAttribute('loading')).toBe('lazy');
    }
    expect(FakeObserver.all).toHaveLength(0);
  });

  it('loads as before where the browser cannot say what is on screen', () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('IntersectionObserver', undefined);
    const { container } = render(<Tiles names={['a', 'b', 'c']} />);
    for (const n of ['a', 'b', 'c']) {
      expect(img(container, n)?.getAttribute('loading')).toBe('lazy');
    }
  });
});
