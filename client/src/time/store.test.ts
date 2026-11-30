// @vitest-environment jsdom
// Pause and Resume through the time store (plan 2026-11-30-timer-chip-pause), with the api mocked: what a
// screen reader hears, and the notice when a pause is refused.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimerState } from '../../../shared/time-contract.ts';

const api = vi.hoisted(() => ({
  timeTimer: vi.fn(),
  timeTimerPause: vi.fn(),
  timeTimerResume: vi.fn(),
}));
vi.mock('../api.ts', () => ({ api }));

const { time } = await import('./store.ts');

const running = (over: Partial<Extract<TimerState, { state: 'running' }>> = {}): TimerState => ({
  state: 'running',
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  startedAt: '2026-11-30T09:00:00.000Z',
  label: 'Homepage copy',
  project: null,
  workItemId: null,
  taskId: null,
  pausedAt: null,
  pausedMs: 0,
  ...over,
});

beforeEach(async () => {
  vi.resetAllMocks();
  time.reset();
  api.timeTimer.mockResolvedValue(running());
  await time.loadTimer();
});

describe('pause and resume in the time store', () => {
  it('announces "Timer paused." then "Timer resumed."', async () => {
    api.timeTimerPause.mockResolvedValue(running({ pausedAt: '2026-11-30T09:30:00.000Z' }));
    await time.pause();
    expect(time.get()).toMatchObject({ announce: 'Timer paused.', busy: false, notice: null });
    expect(time.get().timer).toMatchObject({ pausedAt: '2026-11-30T09:30:00.000Z' });

    api.timeTimerResume.mockResolvedValue(running({ pausedMs: 10 * 60_000 }));
    await time.resume();
    expect(time.get()).toMatchObject({ announce: 'Timer resumed.', busy: false });
    expect(time.get().timer).toMatchObject({ pausedAt: null, pausedMs: 10 * 60_000 });
  });

  it('a refused pause shows the error notice and reads the timer again', async () => {
    api.timeTimerPause.mockRejectedValue(new Error('There is no timer running.'));
    await time.pause();
    expect(time.get()).toMatchObject({
      notice: { tone: 'error', text: 'There is no timer running.' },
      busy: false,
    });
    expect(api.timeTimer).toHaveBeenCalledTimes(2);
  });
});
