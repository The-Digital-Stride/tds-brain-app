// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimerState } from '../../../shared/time-contract.ts';
import { status, TASK_ITEMS, WORK_ITEMS } from '../apps/my-day/testing.ts';

const api = vi.hoisted(() => ({
  timeStatus: vi.fn(),
  timeTimer: vi.fn(),
  timeTimerStart: vi.fn(),
  timeTimerStop: vi.fn(),
  timeTimerAnswer: vi.fn(),
  timeLog: vi.fn(),
  timeProjectLinks: vi.fn(),
  timeWorkItems: vi.fn(),
  timeDay: vi.fn(),
  timeConnect: vi.fn(),
  timeProjectItem: vi.fn(),
  projects: vi.fn(),
}));
const who = vi.hoisted(() => ({ role: 'owner' as string }));
vi.mock('../api.ts', () => ({ api }));
const openSettings = vi.hoisted(() => vi.fn());
vi.mock('../store.tsx', () => ({
  useStore: () => ({
    boot: { identity: { role: who.role }, clients: [{ slug: 'acme', name: 'Acme Ltd' }] },
    openSettings,
  }),
}));

const {
  TimerBar: Bar,
  TimerStatus,
  LEAVE_MS,
  TIMER_POLL_MS,
  PENDING_POLL_MS,
  PENDING_POLL_FOR_MS,
} = await import('./TimerBar.tsx');
// The bar and its status lines, which App.tsx renders apart (the desk is inert behind modals).
const TimerBar = (props: { inert?: boolean }) => (
  <>
    <TimerStatus />
    <Bar {...props} />
  </>
);
const { LogTimeForm, TimeButtons, TimeLogged } = await import('./LogTime.tsx');
const { time } = await import('./store.ts');
const { projectsStore } = await import('../state/projects.ts');
const { myDay } = await import('../apps/my-day/store.ts');
const { TIME_ROLES } = await import('./access.ts');
const { APPS } = await import('../shell/apps.ts');

const running = (over: Partial<Extract<TimerState, { state: 'running' }>> = {}): TimerState => ({
  state: 'running',
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  startedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  label: 'Homepage copy',
  project: 'acme/website',
  workItemId: 'wi-2',
  taskId: null,
  pausedAt: null,
  pausedMs: 0,
  ...over,
});
const asking = (over: Partial<Extract<TimerState, { state: 'asking' }>> = {}): TimerState => ({
  state: 'asking',
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  startedAt: '2026-11-29T08:00:00.000Z',
  stoppedAt: '2026-11-29T20:00:00.000Z',
  label: 'Homepage copy',
  project: 'acme/website',
  workItemId: 'wi-2',
  taskId: null,
  reasons: ['long'],
  minutes: 720,
  ...over,
});
const idleAnswer = (over = {}) => ({ timer: { state: 'idle' }, saved: [], overlapsChat: false, ...over });

beforeEach(() => {
  time.reset();
  myDay.reset();
  projectsStore.reset();
  openSettings.mockReset();
  for (const fn of Object.values(api)) fn.mockReset();
  who.role = 'owner';
  api.timeStatus.mockResolvedValue(status());
  api.timeTimer.mockResolvedValue({ state: 'idle' });
  api.timeProjectLinks.mockResolvedValue({ projects: {} });
  api.timeWorkItems.mockResolvedValue({
    items: [...WORK_ITEMS, ...TASK_ITEMS],
    stale: false,
    fetchedAt: null,
  });
  api.timeDay.mockResolvedValue({});
  api.projects.mockResolvedValue({
    projects: [{ key: 'acme/new-site', title: 'New site', client: 'acme', space: 'client' }],
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('who sees it', () => {
  it('is the same people My day is for', () => {
    expect([...TIME_ROLES]).toEqual(APPS.find((a) => a.id === 'my-day')?.roles);
  });
});

describe('the timer bar', () => {
  it('shows nothing while idle, appears when a timer runs and goes when it stops', async () => {
    const { container } = render(<TimerBar />);
    await waitFor(() => expect(api.timeTimer).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Timer' })).toBeNull();
    expect(container.querySelector('.timer-zone')).toBeNull();

    api.timeTimer.mockResolvedValue(running());
    await act(async () => {
      await time.loadTimer();
    });
    const bar = screen.getByRole('region', { name: 'Timer' });
    expect(within(bar).getByText('Homepage copy')).toBeTruthy();
    expect(within(bar).getByTestId('timer-clock').textContent).toMatch(/^0:0[45]:\d\d$/);

    api.timeTimer.mockResolvedValue({ state: 'idle' });
    await act(async () => {
      await time.loadTimer();
    });
    // The zone stays a moment so its slide-out can play, then goes.
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Timer' })).toBeNull());
    await waitFor(() => expect(container.querySelector('.timer-zone')).toBeNull());
  });

  it('announces the start and the stop, never the ticking', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<TimerBar />);
    const status$ = screen.getByTestId('timer-status');
    api.timeTimer.mockResolvedValue(running());
    await act(async () => {
      await time.loadTimer();
    });
    expect(status$.textContent).toBe('Timer started: Homepage copy.');
    // The clock is not inside any live region.
    expect(screen.getByTestId('timer-clock').closest('[role="status"], [aria-live]')).toBeNull();
    const said = status$.textContent;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(status$.textContent).toBe(said);
    api.timeTimer.mockResolvedValue({ state: 'idle' });
    await act(async () => {
      await time.loadTimer();
    });
    expect(status$.textContent).toBe('Timer stopped.');
  });

  it('Stop calls stop, and says what was saved', async () => {
    api.timeTimer.mockResolvedValue(running());
    render(<TimerBar />);
    await screen.findByRole('region', { name: 'Timer' });
    api.timeTimerStop.mockResolvedValue(
      idleAnswer({ saved: [{ workDate: '2026-11-28', entryId: 'e1', minutes: 5 }] }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(api.timeTimerStop).toHaveBeenCalledTimes(1));
    await screen.findByText('Saved 5 minutes to My day.');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Timer' })).toBeNull());
  });

  describe('the chip', () => {
    const mockPauseResume = () => {
      const pause = vi.fn().mockResolvedValue(undefined);
      const resume = vi.fn().mockResolvedValue(undefined);
      Object.assign(time, { pause, resume });
      return { pause, resume };
    };

    it('has a clock and the time, and no "Timer running" words', async () => {
      api.timeTimer.mockResolvedValue(running());
      const { container } = render(<TimerBar />);
      const chip = await screen.findByRole('region', { name: 'Timer' });
      expect(within(chip).queryByText(/Timer running/)).toBeNull();
      expect(chip.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
      expect(within(chip).getByText('Homepage copy')).toBeTruthy();
      expect(container.querySelector('.timer-zone .timer-chip')).toBe(chip);
    });

    it('Pause calls pause', async () => {
      const { pause } = mockPauseResume();
      api.timeTimer.mockResolvedValue(running());
      render(<TimerBar />);
      await screen.findByRole('region', { name: 'Timer' });
      fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
      expect(pause).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    });

    it('shows Resume while paused, which calls resume', async () => {
      const { resume } = mockPauseResume();
      api.timeTimer.mockResolvedValue(running({ pausedAt: new Date(Date.now() - 60_000).toISOString() }));
      render(<TimerBar />);
      await screen.findByRole('region', { name: 'Timer' });
      expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
      expect(resume).toHaveBeenCalledTimes(1);
    });

    it('holds the time still while paused, leaving out paused time', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const start = Date.now();
      // Started 10 minutes ago, 2 minutes of it already paused, paused again 1 minute ago: 7 minutes worked.
      api.timeTimer.mockResolvedValue(
        running({
          startedAt: new Date(start - 10 * 60_000).toISOString(),
          pausedMs: 2 * 60_000,
          pausedAt: new Date(start - 60_000).toISOString(),
        }),
      );
      render(<TimerBar />);
      const clock = await screen.findByTestId('timer-clock');
      const shown = clock.textContent;
      expect(shown).toMatch(/^0:0[78]:\d\d$/);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(screen.getByTestId('timer-clock').textContent).toBe(shown);
      expect(screen.getByRole('region', { name: 'Timer' }).getAttribute('data-paused')).toBe('true');
    });

    it('keeps both words in the button, so it is as wide as "Resume", named by the visible word', async () => {
      api.timeTimer.mockResolvedValue(running());
      render(<TimerBar />);
      const button = await screen.findByRole('button', { name: 'Pause' });
      expect(button.textContent).toBe('PauseResume');
      const [pauseWord, resumeWord] = Array.from(button.querySelectorAll('span'));
      expect(pauseWord?.hasAttribute('data-unused')).toBe(false);
      expect(resumeWord?.getAttribute('data-unused')).toBe('true');
      expect(resumeWord?.getAttribute('aria-hidden')).toBe('true');
    });
  });

  it('reads the timer about every 30 seconds and again on focus', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<TimerBar />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const first = api.timeTimer.mock.calls.length;
    expect(first).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TIMER_POLL_MS);
    });
    expect(api.timeTimer.mock.calls.length).toBe(first + 1);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(api.timeTimer.mock.calls.length).toBe(first + 2);
  });

  it('asks with Save, Shorten and Discard, and warns about an overlap with a chat', async () => {
    api.timeTimer.mockResolvedValue(asking());
    render(<TimerBar />);
    const bar = await screen.findByRole('region', { name: 'Timer needs an answer' });
    expect(bar.textContent).toContain('720 minutes');
    expect(bar.textContent).toContain('more than 10 hours');
    api.timeTimerAnswer.mockResolvedValue(
      idleAnswer({ saved: [{ workDate: '2026-11-29', entryId: 'e1', minutes: 720 }], overlapsChat: true }),
    );
    fireEvent.click(within(bar).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.timeTimerAnswer).toHaveBeenCalledWith({ action: 'save' }));
    await waitFor(() => expect(document.querySelector('.notice')).not.toBeNull());
    const note = document.querySelector('.notice') as HTMLElement;
    expect(note.textContent).toContain('overlaps time Cortex counted from a chat');
  });

  it('shortens to a number between 1 and the elapsed minutes', async () => {
    api.timeTimer.mockResolvedValue(asking({ minutes: 90, reasons: ['slept'] }));
    render(<TimerBar />);
    const bar = await screen.findByRole('region', { name: 'Timer needs an answer' });
    expect(bar.textContent).toContain('your Mac may have been asleep');
    fireEvent.click(within(bar).getByRole('button', { name: 'Shorten' }));
    const box = screen.getByLabelText('Minutes to keep');
    fireEvent.change(box, { target: { value: '91' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save shortened time' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Enter a whole number from 1 to 90.');
    expect(api.timeTimerAnswer).not.toHaveBeenCalled();
    api.timeTimerAnswer.mockResolvedValue(
      idleAnswer({ saved: [{ workDate: '2026-11-29', entryId: 'e1', minutes: 45 }] }),
    );
    fireEvent.change(box, { target: { value: '45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save shortened time' }));
    await waitFor(() => expect(api.timeTimerAnswer).toHaveBeenCalledWith({ action: 'shorten', minutes: 45 }));
  });

  it('discards only after a second question', async () => {
    api.timeTimer.mockResolvedValue(asking());
    render(<TimerBar />);
    const bar = await screen.findByRole('region', { name: 'Timer needs an answer' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Discard' }));
    expect(api.timeTimerAnswer).not.toHaveBeenCalled();
    api.timeTimerAnswer.mockResolvedValue(idleAnswer());
    fireEvent.click(screen.getByRole('button', { name: 'Discard time' }));
    await waitFor(() => expect(api.timeTimerAnswer).toHaveBeenCalledWith({ action: 'discard' }));
  });

  it('does nothing at all for anyone who is not an owner or scout', async () => {
    who.role = 'member';
    const { container } = render(<TimerBar />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.timeStatus).not.toHaveBeenCalled();
    expect(api.timeTimer).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe('');
  });

  it('still reads the timer, and shows a running one, while Toolbox is not connected', async () => {
    api.timeStatus.mockResolvedValue(
      status({ connection: { state: 'not-connected', pending: false } as never }),
    );
    api.timeTimer.mockResolvedValue(running());
    render(<TimerBar />);
    await waitFor(() => expect(api.timeStatus).toHaveBeenCalled());
    expect(await screen.findByRole('region', { name: 'Timer' })).toBeTruthy();
    expect(api.timeTimer).toHaveBeenCalled();
    expect(time.get().connected).toBe(false);
  });

  it('shows no timer while idle and not connected (only the connection strip)', async () => {
    api.timeStatus.mockResolvedValue(
      status({ connection: { state: 'not-connected', origin: 'https://t.example', pending: false } }),
    );
    render(<TimerBar />);
    await waitFor(() => expect(api.timeTimer).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Timer' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Toolbox connection' })).toBeTruthy();
  });

  it('does not take the keyboard from someone typing when the question appears', async () => {
    api.timeTimer.mockResolvedValue({ state: 'idle' });
    render(
      <>
        <input aria-label="Notes" />
        <TimerBar />
      </>,
    );
    const notes = screen.getByLabelText('Notes') as HTMLInputElement;
    notes.focus();
    await waitFor(() => expect(api.timeTimer).toHaveBeenCalled());
    api.timeTimer.mockResolvedValue(asking());
    await act(async () => {
      await time.loadTimer();
    });
    await screen.findByRole('region', { name: 'Timer needs an answer' });
    expect(document.activeElement).toBe(notes);
    expect(screen.getByTestId('timer-status').textContent).toBe('A timer is waiting for an answer.');
  });

  it('moves the keyboard to the question when nothing was focused, and back after Back and Keep it', async () => {
    api.timeTimer.mockResolvedValue(asking());
    render(<TimerBar />);
    const bar = await screen.findByRole('region', { name: 'Timer needs an answer' });
    await waitFor(() => expect(document.activeElement?.className).toContain('timer-ask-text'));
    fireEvent.click(within(bar).getByRole('button', { name: 'Shorten' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Shorten' })));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Discard' })));
  });

  it('hands the keyboard to Start timer when the bar goes while it had focus', async () => {
    api.timeTimer.mockResolvedValue(running());
    render(
      <>
        <TimerBar />
        <Harness />
      </>,
    );
    await connected();
    const stop = await screen.findByRole('button', { name: 'Stop' });
    stop.focus();
    api.timeTimerStop.mockResolvedValue(idleAnswer());
    fireEvent.click(stop);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Start timer' })),
    );
  });
});

const SPOT = { at: 'task:t1', project: 'acme/website', taskId: 't1', title: 'Write the homepage copy' };

function Harness({ spot = SPOT }: { spot?: typeof SPOT }) {
  const [logging, setLogging] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <TimeButtons spot={spot} logging={logging} onLog={() => setLogging(true)} logRef={ref} />
      <TimeLogged at={spot.at} />
      {logging ? <LogTimeForm spot={spot} hold="panel" onClose={() => setLogging(false)} /> : null}
    </>
  );
}

async function connected() {
  await act(async () => {
    await time.loadStatus();
  });
}

describe('Log time', () => {
  it('is hidden for the team role, and calls nothing', async () => {
    who.role = 'member';
    const { container } = render(<Harness />);
    await connected();
    expect(screen.queryByRole('button', { name: 'Log time' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start timer' })).toBeNull();
    expect(container.innerHTML).toBe('');
  });

  it('is hidden while Toolbox is not connected', async () => {
    api.timeStatus.mockResolvedValue(
      status({ connection: { state: 'not-connected', pending: false } as never }),
    );
    render(<Harness />);
    await connected();
    expect(screen.queryByRole('button', { name: 'Log time' })).toBeNull();
    expect(screen.getByTestId('time-connect-hint').textContent).toBe(
      'Connect to Toolbox in My day to log time',
    );
  });

  it('groups the Work item field by client in optgroups, with No client last', async () => {
    const named = (id: string, clientName: string | null) => {
      const w = [...WORK_ITEMS, ...TASK_ITEMS].find((i) => i.id === id);
      return { ...(w as (typeof WORK_ITEMS)[number]), clientName };
    };
    api.timeWorkItems.mockResolvedValue({
      items: [named('wi-3', null), named('wi-2', 'Northwind Heating'), named('wi-1', 'Brightside Dental')],
      stale: false,
      fetchedAt: null,
    });
    render(<Harness />);
    await connected();
    fireEvent.click(await screen.findByRole('button', { name: 'Log time' }));
    await waitFor(() => expect(screen.getAllByRole('group').length).toBeGreaterThan(0));
    const groups = Array.from(
      (screen.getByLabelText('Work item') as HTMLSelectElement).querySelectorAll('optgroup'),
    );
    expect(groups.map((g) => g.label)).toEqual(['Brightside Dental', 'Northwind Heating', 'No client']);
    expect(groups.map((g) => Array.from(g.querySelectorAll('option')).map((o) => o.textContent))).toEqual([
      ['Acme retainer'],
      ['Acme website build'],
      ['TDS admin'],
    ]);
  });

  it('shows a flat list when an older Toolbox sends no client names', async () => {
    render(<Harness />);
    await connected();
    fireEvent.click(await screen.findByRole('button', { name: 'Log time' }));
    await waitFor(() => expect(screen.getByRole('option', { name: 'Acme retainer' })).toBeTruthy());
    expect(
      (screen.getByLabelText('Work item') as HTMLSelectElement).querySelectorAll('optgroup'),
    ).toHaveLength(0);
  });

  it('opens prefilled from the project memory, with Remember ticked, and saves', async () => {
    api.timeProjectLinks.mockResolvedValue({ projects: { 'acme/website': 'wi-2' } });
    api.timeLog.mockResolvedValue({ day: {}, entryId: 'e1' });
    render(<Harness />);
    await connected();
    fireEvent.click(await screen.findByRole('button', { name: 'Log time' }));
    expect((screen.getByLabelText('Description') as HTMLInputElement).value).toBe('Write the homepage copy');
    await waitFor(() => expect((screen.getByLabelText('Work item') as HTMLSelectElement).value).toBe('wi-2'));
    const remember = screen.getByLabelText(
      'Use this work item next time for this project',
    ) as HTMLInputElement;
    expect(remember.checked).toBe(true);
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.timeLog).toHaveBeenCalledTimes(1));
    expect(api.timeLog).toHaveBeenCalledWith({
      date: '2026-11-28',
      start: null,
      minutes: 45,
      description: 'Write the homepage copy',
      workItemId: 'wi-2',
      project: 'acme/website',
      taskId: 't1',
      remember: true,
    });
    expect((await screen.findByRole('status')).textContent).toBe('Added 45 minutes to My day.');
    expect(screen.queryByRole('form', { name: 'Log time' })).toBeNull();
  });

  it('the first time asks for the project to be picked, and can be told not to remember it', async () => {
    api.timeLog.mockResolvedValue({ day: {}, entryId: 'e1' });
    render(<Harness />);
    await connected();
    fireEvent.click(await screen.findByRole('button', { name: 'Log time' }));
    const pick = screen.getByLabelText('Work item') as HTMLSelectElement;
    expect(pick.value).toBe('');
    // Nothing to remember until a work item is picked.
    expect(screen.queryByLabelText('Use this work item next time for this project')).toBeNull();
    await waitFor(() =>
      expect(within(pick).getByRole('option', { name: 'Acme website build' })).toBeTruthy(),
    );
    fireEvent.change(pick, { target: { value: 'wi-2' } });
    // Its tasks are offered next.
    fireEvent.change(await screen.findByLabelText('Sub-item (optional)'), { target: { value: 'tk-build' } });
    fireEvent.click(screen.getByLabelText('Use this work item next time for this project'));
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('Start time (optional)'), { target: { value: '09:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.timeLog).toHaveBeenCalledTimes(1));
    expect(api.timeLog.mock.calls[0]?.[0]).toMatchObject({
      workItemId: 'tk-build',
      start: '09:30',
      minutes: 20,
      remember: false,
    });
  });

  it('refuses minutes that are not a whole number from 1 to 1440', async () => {
    render(<Harness />);
    await connected();
    fireEvent.click(await screen.findByRole('button', { name: 'Log time' }));
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Enter whole minutes, from 1 to 1440.');
    expect(api.timeLog).not.toHaveBeenCalled();
  });

  it('Start timer on a card starts at once with the card as its label', async () => {
    api.timeTimerStart.mockResolvedValue(running());
    render(<Harness />);
    await connected();
    fireEvent.click(await screen.findByRole('button', { name: 'Start timer' }));
    await waitFor(() =>
      expect(api.timeTimerStart).toHaveBeenCalledWith({
        project: 'acme/website',
        workItemId: null,
        taskId: 't1',
        label: 'Write the homepage copy',
      }),
    );
  });

  it('cannot start a second timer', async () => {
    api.timeTimer.mockResolvedValue(running());
    render(<Harness />);
    await connected();
    await act(async () => {
      await time.loadTimer();
    });
    const start = screen.getByRole('button', { name: 'Start timer' });
    expect(start.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(start);
    expect(api.timeTimerStart).not.toHaveBeenCalled();
  });
});

describe('the project memory in the browser', () => {
  it('remembers the project, not the monthly task, after a Log time on a monthly task', async () => {
    api.timeLog.mockResolvedValue({ day: {}, entryId: 'e1' });
    render(<Harness />);
    await connected();
    fireEvent.click(await screen.findByRole('button', { name: 'Log time' }));
    const pick = screen.getByLabelText('Work item') as HTMLSelectElement;
    await waitFor(() => expect(within(pick).getByRole('option', { name: 'Acme retainer' })).toBeTruthy());
    fireEvent.change(pick, { target: { value: 'wi-1' } });
    fireEvent.change(await screen.findByLabelText('Sub-item (optional)'), { target: { value: 'tk-nov' } });
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.timeLog).toHaveBeenCalledTimes(1));
    expect(api.timeLog.mock.calls[0]?.[0]).toMatchObject({ workItemId: 'tk-nov', remember: true });
    await waitFor(() => expect(time.get().links['acme/website']).toBe('wi-1'));
  });

  it('never pre-picks a monthly task from memory: the form opens on its project', async () => {
    api.timeProjectLinks.mockResolvedValue({ projects: { 'acme/website': 'tk-nov' } });
    api.timeLog.mockResolvedValue({ day: {}, entryId: 'e1' });
    render(<Harness />);
    await connected();
    fireEvent.click(await screen.findByRole('button', { name: 'Log time' }));
    await waitFor(() => expect((screen.getByLabelText('Work item') as HTMLSelectElement).value).toBe('wi-1'));
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.timeLog).toHaveBeenCalledTimes(1));
    expect(api.timeLog.mock.calls[0]?.[0]).toMatchObject({ workItemId: 'wi-1' });
  });
});

describe('a form that starts on another day (TimeSpot.date)', () => {
  it('starts on that day and is not changed until the person moves it', async () => {
    render(<Harness spot={{ ...SPOT, date: '2026-11-20' } as never} />);
    await connected();
    fireEvent.click(await screen.findByRole('button', { name: 'Log time' }));
    const date = (await screen.findByLabelText('Date')) as HTMLInputElement;
    expect(date.value).toBe('2026-11-20');
    // Nothing typed or moved: Cancel closes at once, with no question.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: /Log time/ })).toBeNull();
    expect(screen.queryByText('Discard your changes?')).toBeNull();
  });

  it('asks before discarding once the day is moved, and a form with no date still starts today', async () => {
    const view = render(<Harness spot={{ ...SPOT, date: '2026-11-20' } as never} />);
    await connected();
    fireEvent.click(await screen.findByRole('button', { name: 'Log time' }));
    fireEvent.change(await screen.findByLabelText('Date'), { target: { value: '2026-11-21' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Discard your changes?')).toBeTruthy();
    view.unmount();

    render(<Harness />);
    await connected();
    fireEvent.click(await screen.findByRole('button', { name: 'Log time' }));
    expect(((await screen.findByLabelText('Date')) as HTMLInputElement).value).toBe('2026-11-28');
  });
});

describe('Log time buttons and form details', () => {
  it('gives Start timer the same clock icon as Log time', async () => {
    render(<Harness />);
    await connected();
    const log = await screen.findByRole('button', { name: 'Log time' });
    const start = screen.getByRole('button', { name: 'Start timer' });
    expect(log.querySelector('svg')).not.toBeNull();
    expect(start.querySelector('svg')).not.toBeNull();
  });

  it('shows Saving… while Save is on its way', async () => {
    let finish: (v: unknown) => void = () => {};
    api.timeLog.mockReturnValue(new Promise((r) => (finish = r)));
    render(<Harness />);
    await connected();
    fireEvent.click(await screen.findByRole('button', { name: 'Log time' }));
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('button', { name: 'Saving…' })).toBeTruthy();
    await act(async () => {
      finish({ day: {}, entryId: 'e1' });
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Saving…' })).toBeNull());
  });
});

describe('the stylesheets', () => {
  const css = (name: string) => readFileSync(join(process.cwd(), 'client/src/styles', name), 'utf8');
  it('starts the floating docks, the viewer and the task panel below the timer bar', () => {
    expect(css('shell.css')).toMatch(
      /\.dock\[data-overlay="true"\] \.dock-panel \{[^}]*top: calc\(var\(--desk-pad\) \+ var\(--timer-bar-h, 0px\)\)/,
    );
    expect(css('viewer.css')).toMatch(
      /\.viewer-drawer \{[^}]*top: calc\(var\(--viewer-pad\) \+ var\(--timer-bar-h, 0px\)\)/,
    );
    expect(css('todo-panel.css')).toMatch(
      /\.todo-panel \{[^}]*top: calc\(var\(--desk-pad\) \+ var\(--timer-bar-h, 0px\)\)/,
    );
  });
  it('makes the timer a green chip in a zone that opens, with hands that stop for reduced motion', () => {
    const t = css('time.css');
    expect(t).toMatch(
      /\.timer-chip \{[^}]*height: 44px[^}]*background: var\(--state-ok\)[^}]*color: var\(--on-accent\)/,
    );
    expect(t).not.toMatch(/background: var\(--navy\)/);
    // The zone opens by grid row, with padding (never margin: TimerBar measures offsetHeight).
    expect(t).toMatch(/\.timer-zone \{[^}]*display: grid[^}]*grid-template-rows: 1fr[^}]*padding:/);
    expect(t).not.toMatch(/\.timer-zone \{[^}]*margin/);
    expect(t).toMatch(/\.timer-zone\[data-open="false"\] \{[^}]*grid-template-rows: 0fr/);
    expect(t).toMatch(/\.timer-zone\[data-open="false"\] \.timer-chip \{[^}]*translateY\(-18px\)/);
    expect(t).toMatch(/\.timer-zone-in > \* \{[^}]*border-radius: var\(--r-18\)/);
    expect(t).not.toMatch(/\.timer-zone \{[^}]*background:/);
    expect(t).toMatch(/\.timer-hand-long \{[^}]*animation: timer-turn 4s/);
    expect(t).toMatch(/\.timer-hand-short \{[^}]*animation: timer-turn 48s/);
    expect(t).toMatch(/\.timer-swap > \[data-unused\] \{[^}]*visibility: hidden/);
    expect(t).toMatch(
      /prefers-reduced-motion: reduce\) \{\s*\.timer-zone,\s*\.timer-chip \{\s*transition: none/,
    );
    expect(t).toMatch(/prefers-reduced-motion: reduce\) \{[^}]*\.timer-hand-long[^}]*animation: none/);
  });
  it('puts the rail at full height, with the timer zone in the column beside it', () => {
    const s = css('shell.css');
    expect(s).toMatch(/\.desk \{[^}]*height: 100dvh/);
    expect(s).toMatch(/\.desk-main \{[^}]*flex-direction: column/);
    expect(s).toMatch(/\.desk-row \{[^}]*display: flex/);
  });
});

describe('watching the Toolbox connection', () => {
  const origin = 'https://toolbox.example';
  const states = {
    lost: { state: 'lost', origin, reason: 'expired' },
    notConnected: { state: 'not-connected', origin, pending: false },
    waiting: { state: 'not-connected', origin, pending: true },
    noAddress: { state: 'no-address' },
    soon: { state: 'connected', origin, expiresAt: '2026-12-01T00:00:00Z', reconnectSoon: true },
  } as const;
  const asStatus = (c: (typeof states)[keyof typeof states]) => status({ connection: c as never });
  const strip = () => screen.queryByRole('region', { name: 'Toolbox connection' });

  it('reads the status on every poll, whatever the state', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<TimerBar />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const first = api.timeStatus.mock.calls.length;
    expect(first).toBe(1);
    expect(time.get().connected).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TIMER_POLL_MS);
    });
    expect(api.timeStatus.mock.calls.length).toBe(first + 1);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(api.timeStatus.mock.calls.length).toBe(first + 2);
  });

  it('while waiting for Allow, reads the status every 2 seconds, then the strip and My day follow', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.timeStatus.mockResolvedValue(asStatus(states.waiting));
    render(<TimerBar />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(strip()?.textContent).toContain('Waiting for you to press Allow in Toolbox.');
    const before = api.timeStatus.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PENDING_POLL_MS * 3 + 100);
    });
    expect(api.timeStatus.mock.calls.length).toBeGreaterThanOrEqual(before + 3);
    api.timeStatus.mockResolvedValue(status());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PENDING_POLL_MS + 100);
    });
    // The strip stays for its slide-out, then goes.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LEAVE_MS + 50);
    });
    expect(strip()).toBeNull();
    expect(time.get().connected).toBe(true);
    expect(myDay.get().status?.connection.state).toBe('connected');
    expect(api.timeWorkItems).toHaveBeenCalled();
  });

  it('stops asking every 2 seconds after 10 minutes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.timeStatus.mockResolvedValue(asStatus(states.waiting));
    render(<TimerBar />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PENDING_POLL_FOR_MS + 5000);
    });
    const after = api.timeStatus.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PENDING_POLL_MS * 5);
    });
    expect(api.timeStatus.mock.calls.length).toBe(after);
  });

  it('a connection that goes from connected to lost updates the strip and My day', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<TimerBar />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(strip()).toBeNull();
    expect(time.get().connected).toBe(true);
    api.timeStatus.mockResolvedValue(asStatus(states.lost));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TIMER_POLL_MS);
    });
    expect(strip()?.textContent).toContain('Cortex has lost its Toolbox connection');
    expect(time.get().connected).toBe(false);
    expect(myDay.get().status?.connection.state).toBe('lost');
  });

  it('shows the right words and button for each state', async () => {
    const cases: [keyof typeof states, string, string | null][] = [
      ['lost', "Cortex has lost its Toolbox connection, so your time isn't being sent.", 'Reconnect'],
      [
        'notConnected',
        "Cortex isn't connected to Toolbox, so your time isn't being sent.",
        'Connect to Toolbox',
      ],
      ['waiting', 'Waiting for you to press Allow in Toolbox.', null],
      ['noAddress', 'Add the Toolbox address in Settings to record time.', 'Open Settings'],
      ['soon', 'Your Toolbox connection runs out soon.', 'Reconnect'],
    ];
    for (const [key, words, button] of cases) {
      cleanup();
      time.reset();
      myDay.reset();
      api.timeStatus.mockResolvedValue(asStatus(states[key]));
      render(<TimerBar />);
      await waitFor(() => expect(strip()).not.toBeNull());
      expect(strip()?.textContent).toContain(words);
      if (button) expect(within(strip() as HTMLElement).getByRole('button', { name: button })).toBeTruthy();
      else expect(within(strip() as HTMLElement).queryByRole('button')).toBeNull();
      // Announced once, by the live region, with the same words.
      expect(screen.getByTestId('connection-status').textContent).toBe(words);
    }
  });

  it('Connect asks Toolbox, and the waiting strip then offers the link', async () => {
    api.timeStatus.mockResolvedValue(asStatus(states.notConnected));
    api.timeConnect.mockResolvedValue({ url: 'https://toolbox.example/time-connect?x=1' });
    render(<TimerBar />);
    const button = await screen.findByRole('button', { name: 'Connect to Toolbox' });
    api.timeStatus.mockResolvedValue(asStatus(states.waiting));
    fireEvent.click(button);
    const link = await screen.findByRole('link', { name: 'Open Toolbox yourself' });
    expect(link.getAttribute('href')).toBe('https://toolbox.example/time-connect?x=1');
    expect(api.timeConnect).toHaveBeenCalledTimes(1);
  });

  it('Connect failing says so in the strip', async () => {
    api.timeStatus.mockResolvedValue(asStatus(states.notConnected));
    api.timeConnect.mockRejectedValue(new Error('Toolbox said no'));
    render(<TimerBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Connect to Toolbox' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe("Couldn't start the connection. Try again.");
    expect(strip()?.contains(alert)).toBe(true);
    // The button is still there to try again.
    expect(within(strip() as HTMLElement).getByRole('button', { name: 'Connect to Toolbox' })).toBeTruthy();
  });

  describe('focus', () => {
    it('Connect pressed by keyboard: the button goes, focus moves to the strip message', async () => {
      api.timeStatus.mockResolvedValue(asStatus(states.notConnected));
      api.timeConnect.mockResolvedValue({ url: 'https://toolbox.example/time-connect?x=1' });
      render(<TimerBar />);
      const button = await screen.findByRole('button', { name: 'Connect to Toolbox' });
      act(() => button.focus());
      api.timeStatus.mockResolvedValue(asStatus(states.waiting));
      fireEvent.click(button);
      await screen.findByRole('link', { name: 'Open Toolbox yourself' });
      const text = (strip() as HTMLElement).querySelector('.conn-text');
      await waitFor(() => expect(document.activeElement).toBe(text));
      expect(text?.getAttribute('tabindex')).toBe('-1');
    });

    it('does not take focus when the keyboard was elsewhere', async () => {
      api.timeStatus.mockResolvedValue(asStatus(states.notConnected));
      api.timeConnect.mockResolvedValue({ url: 'https://toolbox.example/time-connect?x=1' });
      render(<TimerBar />);
      const button = await screen.findByRole('button', { name: 'Connect to Toolbox' });
      api.timeStatus.mockResolvedValue(asStatus(states.waiting));
      fireEvent.click(button);
      await screen.findByRole('link', { name: 'Open Toolbox yourself' });
      expect(document.activeElement).toBe(document.body);
    });

    it('the strip going entirely (with no timer) sends focus to the main area', async () => {
      api.timeStatus.mockResolvedValue(asStatus(states.lost));
      api.timeConnect.mockResolvedValue({ url: 'https://toolbox.example/time-connect?x=1' });
      render(
        <>
          <TimerBar />
          <main id="main" tabIndex={-1} />
        </>,
      );
      const button = await screen.findByRole('button', { name: 'Reconnect' });
      act(() => button.focus());
      api.timeStatus.mockResolvedValue(status());
      fireEvent.click(button);
      await waitFor(() => expect(strip()).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(document.getElementById('main')));
    });

    it('the strip going while a timer keeps the bar up sends focus to Stop', async () => {
      api.timeStatus.mockResolvedValue(asStatus(states.lost));
      api.timeTimer.mockResolvedValue(running());
      api.timeConnect.mockResolvedValue({ url: 'https://toolbox.example/time-connect?x=1' });
      render(
        <>
          <TimerBar />
          <main id="main" tabIndex={-1} />
        </>,
      );
      const button = await screen.findByRole('button', { name: 'Reconnect' });
      await screen.findByRole('button', { name: 'Stop' });
      act(() => button.focus());
      api.timeStatus.mockResolvedValue(status());
      fireEvent.click(button);
      await waitFor(() => expect(strip()).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Stop' })));
    });
  });

  it('Open Settings goes to the address field', async () => {
    api.timeStatus.mockResolvedValue(asStatus(states.noAddress));
    render(<TimerBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Settings' }));
    expect(openSettings).toHaveBeenCalledWith('general', 'toolbox-address');
  });

  it('is hidden when connected normally', async () => {
    render(<TimerBar />);
    await waitFor(() => expect(api.timeStatus).toHaveBeenCalled());
    expect(strip()).toBeNull();
    expect(screen.getByTestId('connection-status').textContent).toBe('');
  });

  it('is hidden for the team role, which reads no status', async () => {
    who.role = 'member';
    api.timeStatus.mockResolvedValue(asStatus(states.lost));
    const { container } = render(<TimerBar />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(strip()).toBeNull();
    expect(container.innerHTML).toBe('');
    expect(api.timeStatus).not.toHaveBeenCalled();
  });
});

describe('Add to Toolbox (Log time and Start timer)', () => {
  const NEW = { at: 'project:acme/new-site', project: 'acme/new-site', taskId: null, title: 'New site' };
  const NOTE = 'Added New site to Toolbox.';
  const added = (over = {}) => ({
    workItemId: 'wi-new',
    message: NOTE,
    workItems: {
      items: [
        ...WORK_ITEMS,
        {
          id: 'wi-new',
          name: 'New site',
          kind: 'project',
          cortexKey: 'acme/new-site',
          clientId: null,
          parentId: null,
          month: null,
        },
      ],
      stale: false,
      fetchedAt: null,
    },
    ...over,
  });
  const open = async (spot: typeof NEW = NEW, name = 'Log time') => {
    render(<Harness spot={spot as never} />);
    await connected();
    fireEvent.click(await screen.findByRole('button', { name }));
    await waitFor(() => expect(screen.getByRole('option', { name: 'Acme retainer' })).toBeTruthy());
  };
  const addButton = () => screen.queryByRole('button', { name: 'Add to Toolbox' });

  it('shows the quiet line and button for a project with no work item, and starts nothing by itself', async () => {
    await open();
    expect(
      await screen.findByText(
        "Cortex has no work item for New site yet. Pick one above if it's already in Toolbox, or add it below.",
      ),
    ).toBeTruthy();
    expect(addButton()).toBeTruthy();
    expect(api.timeProjectItem).not.toHaveBeenCalled();
  });

  it('says why, with no button, for a restricted project', async () => {
    api.projects.mockResolvedValue({
      projects: [
        {
          key: 'acme/new-site',
          title: 'New site',
          client: 'acme',
          space: 'client',
          visibility: 'restricted',
        },
      ],
    });
    await open();
    expect(
      await screen.findByText(
        "New site is restricted, so it can't be added to Toolbox, where everyone would see its name. Pick a work item above, or ask a Toolbox admin.",
      ),
    ).toBeTruthy();
    expect(addButton()).toBeNull();
    expect(api.timeProjectItem).not.toHaveBeenCalled();
  });

  it('waits for the projects list before offering the button, so it is never swapped for the line', async () => {
    let loaded: (list: unknown) => void = () => {};
    api.projects.mockReturnValue(new Promise((done) => (loaded = done)));
    await open();
    expect(addButton()).toBeNull();
    await act(async () => {
      loaded({ projects: [{ key: 'acme/new-site', title: 'New site', client: 'acme', space: 'client' }] });
    });
    expect(await screen.findByRole('button', { name: 'Add to Toolbox' })).toBeTruthy();
  });

  it('shows on the Start timer form too', async () => {
    render(<LogTimeForm spot={NEW} mode="start" hold="panel" onClose={() => {}} />);
    await connected();
    expect(await screen.findByRole('button', { name: 'Add to Toolbox' })).toBeTruthy();
  });

  it('is hidden for a personal project', async () => {
    await open({ ...NEW, at: 'project:personal/diary', project: 'personal/diary' });
    expect(addButton()).toBeNull();
  });

  it('is hidden when this Mac remembers a work item for the project', async () => {
    api.timeProjectLinks.mockResolvedValue({ projects: { 'acme/new-site': 'wi-1' } });
    await open();
    await waitFor(() => expect((screen.getByLabelText('Work item') as HTMLSelectElement).value).toBe('wi-1'));
    expect(addButton()).toBeNull();
  });

  it('is hidden when a listed work item carries the key, and that item is preset', async () => {
    api.timeWorkItems.mockResolvedValue({
      items: [
        ...WORK_ITEMS,
        {
          id: 'wi-key',
          name: 'New site build',
          kind: 'project',
          cortexKey: 'acme/new-site',
          clientId: null,
          parentId: null,
          month: null,
        },
      ],
      stale: false,
      fetchedAt: null,
    });
    await open();
    await waitFor(() =>
      expect((screen.getByLabelText('Work item') as HTMLSelectElement).value).toBe('wi-key'),
    );
    expect(addButton()).toBeNull();
  });

  it('stays hidden when the work item is cleared back to empty with a remembered link', async () => {
    api.timeProjectLinks.mockResolvedValue({ projects: { 'acme/new-site': 'wi-1' } });
    await open();
    await waitFor(() => expect((screen.getByLabelText('Work item') as HTMLSelectElement).value).toBe('wi-1'));
    fireEvent.change(screen.getByLabelText('Work item'), { target: { value: '' } });
    expect((screen.getByLabelText('Work item') as HTMLSelectElement).value).toBe('');
    expect(addButton()).toBeNull();
  });

  it('stays hidden when the work item is cleared back to empty with a keyed item listed', async () => {
    api.timeWorkItems.mockResolvedValue({
      items: [
        ...WORK_ITEMS,
        {
          id: 'wi-key',
          name: 'New site build',
          kind: 'project',
          cortexKey: 'acme/new-site',
          clientId: null,
          parentId: null,
          month: null,
        },
      ],
      stale: false,
      fetchedAt: null,
    });
    await open();
    await waitFor(() =>
      expect((screen.getByLabelText('Work item') as HTMLSelectElement).value).toBe('wi-key'),
    );
    fireEvent.change(screen.getByLabelText('Work item'), { target: { value: '' } });
    expect((screen.getByLabelText('Work item') as HTMLSelectElement).value).toBe('');
    expect(addButton()).toBeNull();
  });

  it('the remembered link wins over a keyed item', async () => {
    api.timeProjectLinks.mockResolvedValue({ projects: { 'acme/new-site': 'wi-1' } });
    api.timeWorkItems.mockResolvedValue({
      items: [
        ...WORK_ITEMS,
        {
          id: 'wi-key',
          name: 'New site build',
          kind: 'project',
          cortexKey: 'acme/new-site',
          clientId: null,
          parentId: null,
          month: null,
        },
      ],
      stale: false,
      fetchedAt: null,
    });
    await open();
    await waitFor(() => expect((screen.getByLabelText('Work item') as HTMLSelectElement).value).toBe('wi-1'));
  });

  it('is hidden once a work item is picked in the form', async () => {
    await open();
    expect(await screen.findByRole('button', { name: 'Add to Toolbox' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Work item'), { target: { value: 'wi-3' } });
    expect(addButton()).toBeNull();
  });

  it('is hidden while Toolbox is not connected', async () => {
    api.timeStatus.mockResolvedValue(
      status({ connection: { state: 'not-connected', pending: false } as never }),
    );
    render(<Harness spot={NEW as never} />);
    await connected();
    expect(screen.queryByRole('button', { name: 'Log time' })).toBeNull();
    expect(addButton()).toBeNull();
  });

  it('asks first, naming what Toolbox already has for the client (six at most)', async () => {
    api.timeWorkItems.mockResolvedValue({
      items: ['G', 'F', 'E', 'D', 'C', 'B', 'A'].map((n) => ({
        id: `x-${n}`,
        name: `Item ${n}`,
        kind: 'project',
        cortexKey: null,
        clientId: null,
        clientName: 'ACME ltd',
        parentId: null,
        month: null,
      })),
      stale: false,
      fetchedAt: null,
    });
    render(<Harness spot={NEW as never} />);
    await connected();
    fireEvent.click(await screen.findByRole('button', { name: 'Log time' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add to Toolbox' }));
    const box = screen.getByRole('group', { name: 'Add to Toolbox' });
    expect(box.textContent).toContain(
      "Add New site to Toolbox? It's shared: everyone's time on this project goes to it unless they've picked another. Only a Toolbox admin can remove it.",
    );
    expect(box.textContent).toContain(
      'Toolbox already has these for Acme Ltd: Item A, Item B, Item C, Item D, Item E, Item F and 1 more.',
    );
    expect(api.timeProjectItem).not.toHaveBeenCalled();
    // Cancel puts focus back on Add.
    fireEvent.click(within(box).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add to Toolbox' })),
    );
    expect(api.timeProjectItem).not.toHaveBeenCalled();
  });

  it('leaves the "already has" sentence out when there is nothing to name', async () => {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Add to Toolbox' }));
    expect(screen.getByRole('group', { name: 'Add to Toolbox' }).textContent).not.toContain('already has');
  });

  it('adds, selects the new work item, focuses the field and shows the message', async () => {
    api.timeProjectItem.mockResolvedValue(added());
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Add to Toolbox' }));
    const box = screen.getByRole('group', { name: 'Add to Toolbox' });
    fireEvent.click(within(box).getAllByRole('button')[0] as HTMLElement);
    await waitFor(() => expect(api.timeProjectItem).toHaveBeenCalledWith({ project: 'acme/new-site' }));
    expect((await screen.findByRole('status')).textContent).toBe(NOTE);
    expect((screen.getByLabelText('Work item') as HTMLSelectElement).value).toBe('wi-new');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Work item')));
    expect(addButton()).toBeNull();
    expect(time.get().workItems.some((w) => w.id === 'wi-new')).toBe(true);
    expect(myDay.get().workItems.some((w) => w.id === 'wi-new')).toBe(true);
  });

  it('shows the error message when it fails, and leaves Add there with focus back on it', async () => {
    api.timeProjectItem.mockRejectedValue(new Error('Toolbox needs an update first.'));
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Add to Toolbox' }));
    const box = screen.getByRole('group', { name: 'Add to Toolbox' });
    fireEvent.click(within(box).getAllByRole('button')[0] as HTMLElement);
    expect((await screen.findByRole('alert')).textContent).toBe('Toolbox needs an update first.');
    const again = screen.getByRole('button', { name: 'Add to Toolbox' });
    await waitFor(() => expect(document.activeElement).toBe(again));
  });

  it('keeps the confirm open and busy while the add runs, and sends it once', async () => {
    let finish: (answer: unknown) => void = () => {};
    api.timeProjectItem.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Add to Toolbox' }));
    const box = screen.getByRole('group', { name: 'Add to Toolbox' });
    const action = within(box).getAllByRole('button')[0] as HTMLElement;
    fireEvent.click(action);
    await waitFor(() => expect(action.getAttribute('aria-disabled')).toBe('true'));
    expect(action.textContent).toContain('Adding');
    // A second press, and Cancel, do nothing while it runs.
    fireEvent.click(action);
    fireEvent.click(within(box).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('group', { name: 'Add to Toolbox' })).toBeTruthy();
    expect(api.timeProjectItem).toHaveBeenCalledTimes(1);
    finish(added());
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Add to Toolbox' })).toBeNull());
  });
});
