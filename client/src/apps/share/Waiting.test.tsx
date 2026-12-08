// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WaitLine } from './Waiting.tsx';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const line = () => screen.getByRole('status');
const pass = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe('WaitLine: the line under a long wait', () => {
  it('is in the page but empty until something is waiting', () => {
    render(<WaitLine busy={false} first="Emailing the link." />);
    expect(line().textContent).toBe('');
    expect(line().querySelector('.spinner')).toBeNull();
  });

  it('shows a ring and words that change with time, never naming a step', () => {
    render(<WaitLine busy first="Preparing the file and emailing the link." />);
    expect(line().querySelector('.spinner[aria-hidden="true"]')).toBeTruthy();
    expect(line().textContent).toBe('Preparing the file and emailing the link.');
    pass(7_999);
    expect(line().textContent).toBe('Preparing the file and emailing the link.');
    pass(1);
    expect(line().textContent).toBe('Still working. This usually takes about 20 seconds.');
    pass(22_000);
    expect(line().textContent).toBe('Taking longer than usual. Keep this open; it can take up to a minute.');
  });

  it('starts again from the first words on the next wait', () => {
    const view = render(<WaitLine busy first="Emailing the link." />);
    pass(9_000);
    view.rerender(<WaitLine busy={false} first="Emailing the link." />);
    expect(line().textContent).toBe('');
    view.rerender(<WaitLine busy first="Emailing the link." />);
    expect(line().textContent).toBe('Emailing the link.');
    pass(8_000);
    expect(line().textContent).toBe('Still working. This usually takes about 20 seconds.');
  });

  it('leaves no timer behind when the wait ends or the sheet closes', () => {
    const view = render(<WaitLine busy first="Emailing the link." />);
    expect(vi.getTimerCount()).toBe(2);
    view.rerender(<WaitLine busy={false} first="Emailing the link." />);
    expect(vi.getTimerCount()).toBe(0);
    view.rerender(<WaitLine busy first="Emailing the link." />);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
