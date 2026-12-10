// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TASK_OPEN_DWELL_MS } from '../../../shared/time-contract.ts';

const api = vi.hoisted(() => ({ timeNoteTask: vi.fn() }));
const who = vi.hoisted(() => ({ role: 'owner' as string }));
vi.mock('../api.ts', () => ({ api }));
vi.mock('../store.tsx', () => ({
  useStore: () => ({ boot: { identity: { role: who.role } } }),
}));

const { useNoteTaskOpened } = await import('./task-records.ts');
const { time } = await import('./store.ts');

function Probe({ taskId }: { taskId: string | null }) {
  useNoteTaskOpened(taskId);
  return null;
}

const settle = () => act(async () => {});
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

let refresh: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers();
  who.role = 'owner';
  api.timeNoteTask.mockReset();
  api.timeNoteTask.mockResolvedValue({ noted: true });
  refresh = vi.spyOn(time, 'refreshMyDay').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  refresh.mockRestore();
});

describe('noting a task as opened', () => {
  it('posts once, after the dwell time, then refreshes My day', async () => {
    render(<Probe taskId="a.md" />);
    await wait(TASK_OPEN_DWELL_MS - 1);
    expect(api.timeNoteTask).not.toHaveBeenCalled();
    await wait(1);
    expect(api.timeNoteTask).toHaveBeenCalledTimes(1);
    expect(api.timeNoteTask).toHaveBeenCalledWith({ taskId: 'a.md', how: 'opened' });
    expect(refresh).toHaveBeenCalledTimes(1);
    await wait(TASK_OPEN_DWELL_MS * 3);
    expect(api.timeNoteTask).toHaveBeenCalledTimes(1);
  });

  it('posts nothing when the task changes before the dwell time, and times the new task afresh', async () => {
    const view = render(<Probe taskId="a.md" />);
    await wait(TASK_OPEN_DWELL_MS - 500);
    view.rerender(<Probe taskId="b.md" />);
    await wait(TASK_OPEN_DWELL_MS - 500);
    expect(api.timeNoteTask).not.toHaveBeenCalled();
    await wait(500);
    expect(api.timeNoteTask).toHaveBeenCalledTimes(1);
    expect(api.timeNoteTask).toHaveBeenCalledWith({ taskId: 'b.md', how: 'opened' });
  });

  it('posts nothing when the panel goes first', async () => {
    const view = render(<Probe taskId="a.md" />);
    await wait(TASK_OPEN_DWELL_MS - 1);
    view.unmount();
    await wait(TASK_OPEN_DWELL_MS);
    expect(api.timeNoteTask).not.toHaveBeenCalled();
  });

  it('posts nothing for no task (a finished or personal task, the add form)', async () => {
    render(<Probe taskId={null} />);
    await wait(TASK_OPEN_DWELL_MS * 2);
    expect(api.timeNoteTask).not.toHaveBeenCalled();
  });

  it.each(['team', 'member'])('posts nothing for the %s role', async (role) => {
    who.role = role;
    render(<Probe taskId="a.md" />);
    await wait(TASK_OPEN_DWELL_MS * 2);
    expect(api.timeNoteTask).not.toHaveBeenCalled();
  });

  it('posts for a scout', async () => {
    who.role = 'scout';
    render(<Probe taskId="a.md" />);
    await wait(TASK_OPEN_DWELL_MS);
    expect(api.timeNoteTask).toHaveBeenCalledTimes(1);
  });

  it('swallows a failure and does not throw', async () => {
    api.timeNoteTask.mockRejectedValue(new Error('nope'));
    render(<Probe taskId="a.md" />);
    await wait(TASK_OPEN_DWELL_MS);
    await settle();
    expect(api.timeNoteTask).toHaveBeenCalledTimes(1);
  });
});
