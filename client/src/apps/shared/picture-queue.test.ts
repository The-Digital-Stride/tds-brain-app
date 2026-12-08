import { describe, expect, it } from 'vitest';
import { DRAWN_PICTURES_AT_ONCE, queuePicture } from './picture-queue.ts';

describe('queuePicture', () => {
  it('lets two pictures load at a time, and starts the next when one is released', () => {
    expect(DRAWN_PICTURES_AT_ONCE).toBe(2);
    const started: number[] = [];
    const turns = [0, 1, 2, 3].map((i) => queuePicture(() => started.push(i)));
    expect(started).toEqual([0, 1]);
    expect(turns.map((t) => t.waiting())).toEqual([false, false, true, true]);
    turns[0]?.release();
    expect(started).toEqual([0, 1, 2]);
    turns[1]?.release();
    turns[2]?.release();
    expect(started).toEqual([0, 1, 2, 3]);
    turns[3]?.release();
  });

  it('drops a picture that gives up while waiting, without starting it or freeing a place', () => {
    const started: string[] = [];
    const a = queuePicture(() => started.push('a'));
    const b = queuePicture(() => started.push('b'));
    const c = queuePicture(() => started.push('c'));
    const d = queuePicture(() => started.push('d'));
    c.release();
    expect(c.waiting()).toBe(false);
    expect(started).toEqual(['a', 'b']);
    a.release();
    expect(started).toEqual(['a', 'b', 'd']);
    b.release();
    d.release();
  });

  it('starts a picture asked for first before the ones already waiting, without interrupting any', () => {
    const started: string[] = [];
    const a = queuePicture(() => started.push('a'));
    const b = queuePicture(() => started.push('b'));
    const c = queuePicture(() => started.push('c'));
    const d = queuePicture(() => started.push('d'));
    const asked = queuePicture(() => started.push('asked'), true);
    // a and b were already loading: they carry on, and the asked-for one is next.
    expect(started).toEqual(['a', 'b']);
    a.release();
    expect(started).toEqual(['a', 'b', 'asked']);
    b.release();
    asked.release();
    expect(started).toEqual(['a', 'b', 'asked', 'c', 'd']);
    c.release();
    d.release();
  });

  it('counts a release once, however often it is called', () => {
    const started: string[] = [];
    const a = queuePicture(() => started.push('a'));
    const b = queuePicture(() => started.push('b'));
    const c = queuePicture(() => started.push('c'));
    const d = queuePicture(() => started.push('d'));
    a.release();
    a.release();
    a.release();
    // Only one place came free, so only c started: d still waits behind b and c.
    expect(started).toEqual(['a', 'b', 'c']);
    expect(d.waiting()).toBe(true);
    b.release();
    c.release();
    d.release();
  });
});
