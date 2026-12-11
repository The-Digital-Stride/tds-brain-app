// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfirmAnswer } from '../../../../shared/time-contract.ts';
import { day, entry, status, TASK_ITEMS, WORK_ITEMS } from './testing.ts';

const api = vi.hoisted(() => ({
  timeStatus: vi.fn(),
  timeConnect: vi.fn(),
  timeDisconnect: vi.fn(),
  timeWorkItems: vi.fn(),
  timeDay: vi.fn(),
  timeRefresh: vi.fn(),
  timeAddEntry: vi.fn(),
  timeChangeEntry: vi.fn(),
  timeDeleteEntry: vi.fn(),
  timeConfirm: vi.fn(),
  timeSuggest: vi.fn(),
  timeLog: vi.fn(),
  timeRemoveTaskRecord: vi.fn(),
  timeTimer: vi.fn(),
  timeProjectLinks: vi.fn(),
  timeProjectItem: vi.fn(),
  projects: vi.fn(),
}));
const openSettings = vi.hoisted(() => vi.fn());
const openPast = vi.hoisted(() => vi.fn());
const dispatch = vi.hoisted(() => vi.fn());
const shellModes = vi.hoisted(() => ({ panelOverlays: false }));
vi.mock('../../api.ts', () => ({ api }));
vi.mock('../../store.tsx', () => ({
  useStore: () => ({
    openSettings,
    openPast,
    boot: { identity: { role: 'owner' }, clients: [{ slug: 'acme', name: 'Acme Ltd' }] },
  }),
}));
// A small stand-in for the shell's panel hold: typed work makes guardPanel ask instead of run.
const hold = vi.hoisted(() => ({ dirty: false, asking: false, held: null as null | (() => void) }));
const guardPanel = vi.hoisted(() => vi.fn());
vi.mock('../../shell/ShellProvider.tsx', () => ({
  useShell: () => ({
    state: { panelOpen: true, singleKeys: true },
    dispatch,
    modes: { panelOverlays: shellModes.panelOverlays },
    guardPanel,
    panelHold: { dirty: hold.dirty, asking: hold.asking },
  }),
}));

const { MyDaySheet } = await import('./MyDaySheet.tsx');
const { MyDayPanel } = await import('./MyDayPanel.tsx');
const { TimerBar, TimerStatus } = await import('../../time/TimerBar.tsx');
const { time } = await import('../../time/store.ts');
const { myDay } = await import('./store.ts');
const { projectsStore } = await import('../../state/projects.ts');

const ID = entry().id;
const screenUi = () => (
  <>
    <TimerStatus />
    <TimerBar />
    <MyDaySheet />
    <MyDayPanel />
  </>
);

beforeEach(() => {
  myDay.reset();
  time.reset();
  projectsStore.reset();
  for (const fn of Object.values(api)) fn.mockReset();
  openSettings.mockReset();
  openPast.mockReset();
  openPast.mockResolvedValue(true);
  dispatch.mockReset();
  dispatch.mockImplementation((a: { type: string; dirty?: boolean }) => {
    if (a.type === 'set-panel-dirty') hold.dirty = a.dirty === true;
  });
  hold.dirty = false;
  shellModes.panelOverlays = false;
  hold.asking = false;
  hold.held = null;
  guardPanel.mockReset();
  guardPanel.mockImplementation((run: () => void) => {
    if (hold.dirty) hold.held = run;
    else run();
  });
  api.timeStatus.mockResolvedValue(status());
  api.timeTimer.mockResolvedValue({ state: 'idle' });
  api.timeProjectLinks.mockResolvedValue({ projects: {} });
  api.timeDay.mockResolvedValue(day());
  api.projects.mockResolvedValue({
    projects: [{ key: 'acme/new-site', title: 'New site', client: 'acme', space: 'client' }],
  });
  api.timeWorkItems.mockResolvedValue({ items: WORK_ITEMS, fetchedAt: '2026-11-28T08:00:00Z' });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function shown() {
  render(screenUi());
  await screen.findByText('Planning the launch');
}

describe('work items', () => {
  it('asks again when the list came back empty while connected (a slow Toolbox just after Allow)', async () => {
    api.timeWorkItems
      .mockResolvedValueOnce({ items: [], fetchedAt: null })
      .mockResolvedValue({ items: WORK_ITEMS, fetchedAt: '2026-11-28T08:00:00Z' });
    // Newly connected: not connected a moment ago, connected now.
    api.timeStatus.mockResolvedValueOnce(
      status({ connection: { state: 'not-connected', origin: 'https://toolbox.example', pending: true } }),
    );
    await myDay.loadStatus();
    await shown();
    await vi.waitFor(() => expect(api.timeWorkItems).toHaveBeenCalledTimes(2));
  });
});

describe('the global status poll', () => {
  const notConnected = () =>
    status({ connection: { state: 'not-connected', origin: 'https://toolbox.example', pending: false } });

  it('does not choose the day: My day goes to today when it opens, and keeps the day while open', async () => {
    api.timeStatus.mockResolvedValue(status({ today: '2026-11-30' }));
    await myDay.loadStatus();
    expect(myDay.get().date).toBeNull();
    api.timeDay.mockResolvedValue(day());
    render(screenUi());
    await vi.waitFor(() => expect(myDay.get().date).toBe('2026-11-30'));
    await myDay.loadDay('2026-11-27');
    api.timeStatus.mockResolvedValue(status({ today: '2026-12-01' }));
    await myDay.loadStatus();
    expect(myDay.get().date).toBe('2026-11-27');
  });

  it('start-up (no status yet to connected) reads nothing but the status', async () => {
    await myDay.loadStatus();
    expect(api.timeStatus).toHaveBeenCalledTimes(1);
    expect(api.timeWorkItems).not.toHaveBeenCalled();
    expect(api.timeDay).not.toHaveBeenCalled();
  });

  it('not connected to connected reloads the work items only, while My day is closed', async () => {
    api.timeStatus.mockResolvedValue(notConnected());
    await myDay.loadStatus();
    api.timeStatus.mockResolvedValue(status());
    await myDay.loadStatus();
    expect(api.timeWorkItems).toHaveBeenCalledTimes(1);
    expect(api.timeWorkItems).toHaveBeenCalledWith(true);
    expect(api.timeDay).not.toHaveBeenCalled();
  });

  it('two status reads at once make one request and one reload', async () => {
    api.timeStatus.mockResolvedValue(notConnected());
    await myDay.loadStatus();
    api.timeStatus.mockClear();
    api.timeStatus.mockResolvedValue(status());
    await Promise.all([myDay.loadStatus(), myDay.loadStatus()]);
    expect(api.timeStatus).toHaveBeenCalledTimes(1);
    expect(api.timeWorkItems).toHaveBeenCalledTimes(1);
  });

  it('a fresh read (after Connect) waits for a read in flight and reads again', async () => {
    let finishOld: (s: ReturnType<typeof notConnected>) => void = () => {};
    api.timeStatus.mockReturnValueOnce(new Promise((resolve) => (finishOld = resolve)));
    const old = myDay.loadStatus();
    const waiting = status({
      connection: { state: 'not-connected', origin: 'https://toolbox.example', pending: true },
    });
    api.timeStatus.mockResolvedValueOnce(waiting);
    const fresh = myDay.loadStatus({ fresh: true });
    finishOld(notConnected());
    await Promise.all([old, fresh]);
    expect(api.timeStatus).toHaveBeenCalledTimes(2);
    expect(myDay.get().status).toEqual(waiting);
  });

  it('a day once shown is not reloaded in the background after My day closes', async () => {
    api.timeStatus.mockResolvedValue(notConnected());
    await myDay.loadStatus({ open: true });
    myDay.setOpen(false);
    expect(myDay.get().date).not.toBeNull();
    api.timeStatus.mockResolvedValue(status());
    await myDay.loadStatus();
    expect(api.timeWorkItems).toHaveBeenCalledTimes(1);
    expect(api.timeDay).not.toHaveBeenCalled();
  });
});

describe('the day', () => {
  it('shows the date, status, total, entries, chips and totals by work item', async () => {
    api.timeDay.mockResolvedValue(
      day({
        entries: [
          entry({
            id: 'b0000000-0000-4000-8000-000000000002',
            values: {
              ...entry().values,
              startAt: '2026-11-27T13:00:00+00:00',
              description: 'Afternoon call',
            },
            certainty: 'suggested',
            edited: ['description'],
            missing: true,
            workItemClosed: true,
            problems: ['That work item is closed.'],
          }),
          entry(),
        ],
        totalMinutes: 90,
        gaps: [{ startAt: '2026-11-27T09:45:00+00:00', minutes: 195 }],
        captureNotes: ['No chat history is kept this far back.'],
      }),
    );
    render(screenUi());
    await screen.findByText('Planning the launch');
    expect(screen.getByRole('heading', { level: 2, name: 'Today, Saturday 28 November' })).toBeTruthy();
    expect(screen.getByText('Not confirmed')).toBeTruthy();
    expect(screen.getByText('1:30')).toBeTruthy();
    const rows = screen.getAllByRole('listitem');
    // Time order: the morning entry, the quiet gap, then the afternoon one.
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Planning the launch'),
      expect.stringContaining('09:45–13:00 · Nothing recorded (3:15'),
      expect.stringContaining('Afternoon call'),
    ]);
    expect(within(rows[0] as HTMLElement).getByText('09:00–09:45')).toBeTruthy();
    // The evidence line already says where it came from, so there is no source chip.
    expect(within(rows[0] as HTMLElement).queryByText('From chat')).toBeNull();
    expect(within(rows[0] as HTMLElement).getByText('Strong')).toBeTruthy();
    expect(within(rows[0] as HTMLElement).getByText('Acme retainer')).toBeTruthy();
    expect(within(rows[0] as HTMLElement).getByText('Billable')).toBeTruthy();
    const late = within(rows[2] as HTMLElement);
    for (const word of [
      'Check',
      'Edited',
      'No longer found',
      'Closed in Toolbox',
      'That work item is closed.',
    ])
      expect(late.getByText(word)).toBeTruthy();
    expect(screen.getByText('No chat history is kept this far back.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Totals by work item' })).toBeTruthy();
    expect(late.getByText('Check').getAttribute('data-tone')).toBe('warn');
    // "Edited" ends the meta line; the chips line keeps only the warnings.
    const lateRow = rows[2] as HTMLElement;
    expect(lateRow.querySelector('.line-meta')?.textContent).toBe(
      'Work item no longer listed · Billable · Acme website · Edited',
    );
    expect(lateRow.querySelector('.myday-chips')?.textContent).not.toContain('Edited');
  });

  it('"Edited" stands alone on the meta line when there is nothing else to say', async () => {
    api.timeDay.mockResolvedValue(
      day({
        entries: [
          entry({
            values: { ...entry().values, workItemId: null, billable: false },
            evidence: null,
            placeLabel: null,
            certainty: 'unassigned',
            edited: ['minutes'],
          }),
        ],
      }),
    );
    render(screenUi());
    await screen.findByText('Planning the launch');
    const row = screen.getByRole('listitem');
    expect(row.querySelector('.line-meta')?.textContent).toBe('Edited');
    expect(row.querySelector('.myday-chips')?.textContent).not.toContain('Edited');
  });

  it('says a duration in words as well as digits', async () => {
    await shown();
    expect(screen.getAllByText('45 minutes').length).toBeGreaterThan(0);
    expect(document.querySelector('.myday-mins [aria-hidden="true"]')?.textContent).toBe('0:45');
  });

  it('marks the open row as current', async () => {
    await shown();
    fireEvent.click(screen.getByText('Planning the launch'));
    await screen.findByRole('form', { name: 'Edit entry' });
    expect(document.querySelector('.myday-row')?.getAttribute('aria-current')).toBe('true');
  });

  it('shows a placeholder, not data, for an empty description, and counts what needs attention', async () => {
    api.timeDay.mockResolvedValue(
      day({ entries: [entry({ values: { ...entry().values, description: '', workItemId: null } })] }),
    );
    render(screenUi());
    const placeholder = await screen.findByText('Add a description');
    expect(placeholder.className).toBe('myday-placeholder');
    expect(screen.getByText('1 of 1 need a description or work item')).toBeTruthy();
    expect(screen.queryByText('No work item')).toBeNull();
  });

  it('has no Today button on today, and drops the year for this year', async () => {
    await shown();
    expect(screen.queryByRole('button', { name: 'Today' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await screen.findByRole('heading', { level: 2, name: 'Friday 27 November' });
    expect(screen.getByRole('button', { name: 'Today' })).toBeTruthy();
  });

  it('shows plain text on today and a warn badge on a past day that was never confirmed', async () => {
    await shown();
    expect(screen.getByText('Not confirmed').className).toBe('myday-sum');
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await waitFor(() => expect(screen.getByText('Not confirmed').getAttribute('data-tone')).toBe('warn'));
  });

  it('explains an empty day without mentioning Refresh when the day is confirmed', async () => {
    api.timeDay.mockResolvedValue(day({ entries: [], status: 'confirmed', totals: [], totalMinutes: 0 }));
    render(screenUi());
    const text = await screen.findByText(/Nothing recorded for this day/);
    expect(text.textContent).not.toMatch(/refresh/i);
    cleanup();
    myDay.reset();
    api.timeDay.mockResolvedValue(day({ entries: [], totals: [], totalMinutes: 0 }));
    render(screenUi());
    expect((await screen.findByText(/Nothing recorded for this day yet/)).textContent).toMatch(/refresh/i);
  });

  it('Confirm day is the one primary button, disabled with its reason shown', async () => {
    api.timeDay.mockResolvedValue(day({ confirmBlocked: 'Pick a work item for 2 entries first.' }));
    await shown();
    const confirm = screen.getByRole('button', { name: 'Confirm day' });
    expect(confirm.getAttribute('data-variant')).toBe('primary');
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    expect(confirm.getAttribute('aria-describedby')).toBe('myday-reason');
    expect(screen.getByText('Pick a work item for 2 entries first.')).toBeTruthy();
    fireEvent.click(confirm);
    expect(api.timeConfirm).not.toHaveBeenCalled();
  });

  it('hides Refresh on a confirmed day', async () => {
    api.timeDay.mockResolvedValue(day({ status: 'confirmed', revision: 2 }));
    await shown();
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
    expect(screen.getByText('Confirmed')).toBeTruthy();
  });

  it('moves between days, never past today or before the earliest day', async () => {
    api.timeStatus.mockResolvedValue(status({ today: '2026-11-27', earliest: '2026-11-26' }));
    await shown();
    expect(screen.getByRole('button', { name: 'Next day' }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await waitFor(() => expect(api.timeDay).toHaveBeenCalledWith('2026-11-26'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Previous day' }).getAttribute('aria-disabled')).toBe('true'),
    );
  });

  it('Refresh re-reads the chats', async () => {
    api.timeRefresh.mockResolvedValue(day({ captureNotes: ['Read again.'] }));
    await shown();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByText('Read again.');
    expect(api.timeRefresh).toHaveBeenCalledWith('2026-11-28');
  });
});

describe('confirming', () => {
  const answer = (a: ConfirmAnswer) => api.timeConfirm.mockResolvedValue(a);

  it('says so when the day is confirmed', async () => {
    answer({ outcome: 'confirmed', day: day({ status: 'confirmed', revision: 1 }), repeated: false });
    await shown();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm day' }));
    await screen.findByText('Day confirmed.');
    expect(screen.getByText('Confirmed')).toBeTruthy();
  });

  it.each([
    ['conflict', 'This day was changed somewhere else. Check it, then confirm again.'],
    ['invalid', 'Toolbox could not accept some entries. Check the notes on each one.'],
    ['locked', 'This month is closed in Toolbox.'],
  ] as const)('shows the %s notice', async (outcome, text) => {
    const d = day({ status: outcome === 'conflict' ? 'conflict' : 'not-confirmed' });
    answer(
      outcome === 'conflict'
        ? { outcome, day: d, stored: { personId: 'p', workDate: d.workDate, revision: 3, entries: [] } }
        : { outcome, day: d },
    );
    await shown();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm day' }));
    await screen.findByText(text);
  });

  it('keeps the day and says "Not sent" when the send fails', async () => {
    answer({ outcome: 'not-sent', day: day({ status: 'not-sent' }), message: 'x' });
    await shown();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm day' }));
    await screen.findByText('Not sent. Your day is kept on this Mac; try again.');
    expect(screen.getByText('Not sent', { selector: '.badge' })).toBeTruthy();
  });
});

describe('connecting', () => {
  it('with no address, points to Settings', async () => {
    api.timeStatus.mockResolvedValue(
      status({ connection: { state: 'no-address' }, address: { url: null, source: 'default' } }),
    );
    await shown();
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }));
    expect(openSettings).toHaveBeenCalledWith('general', 'toolbox-address');
  });

  it('not connected: the strip says it once, with its button; the page repeats nothing', async () => {
    api.timeDay.mockResolvedValue(day({ confirmBlocked: 'Connect to Toolbox to confirm this day.' }));
    api.timeStatus.mockResolvedValue(
      status({ connection: { state: 'not-connected', origin: 'http://localhost:3999', pending: false } }),
    );
    await shown();
    const strips = screen.getAllByRole('region', { name: 'Toolbox connection' });
    expect(strips).toHaveLength(1);
    expect(strips[0]?.textContent).toContain("Cortex isn't connected to Toolbox");
    expect(within(strips[0] as HTMLElement).getByRole('button', { name: 'Connect to Toolbox' })).toBeTruthy();
    // Nothing from the connect panel: no second notice, no second button, no second live region for it.
    expect(document.querySelectorAll('.notice[data-level="info"]')).toHaveLength(0);
    expect(document.querySelector('.myday-summary')?.textContent ?? '').not.toContain('Connected to Toolbox');
    expect(screen.getAllByRole('button', { name: 'Connect to Toolbox' })).toHaveLength(1);
    expect(screen.queryByText('Connect to Toolbox to confirm this day.')).toBeNull();
    expect(document.body.textContent).not.toContain('localhost:3999');
    expect(document.querySelector('.myday > .card')).toBeNull();
    // Confirm day still says why it can't send: it points at the strip.
    const confirm = screen.getByRole('button', { name: 'Confirm day' });
    const target = document.getElementById(confirm.getAttribute('aria-describedby') ?? 'none');
    expect(target).toBe(strips[0]);
  });

  it('not connected: shows the day and a Connect to Toolbox button', async () => {
    api.timeStatus.mockResolvedValue(
      status({ connection: { state: 'not-connected', origin: 'https://toolbox.example', pending: false } }),
    );
    api.timeConnect.mockResolvedValue({ url: 'https://toolbox.example/time-connect?x=1' });
    await shown();
    api.timeStatus.mockResolvedValue(
      status({ connection: { state: 'not-connected', origin: 'https://toolbox.example', pending: true } }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Connect to Toolbox' }));
    await screen.findByRole('link', { name: 'Open Toolbox yourself' });
    expect(screen.getByRole('region', { name: 'Toolbox connection' }).textContent).toContain(
      'Waiting for you to press Allow in Toolbox.',
    );
    expect(screen.getAllByRole('link', { name: 'Open Toolbox yourself' })).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Open Toolbox yourself' }).getAttribute('href')).toBe(
      'https://toolbox.example/time-connect?x=1',
    );
  });

  it('lost: says why and offers Reconnect', async () => {
    api.timeStatus.mockResolvedValue(
      status({ connection: { state: 'lost', origin: 'https://toolbox.example', reason: 'expired' } }),
    );
    await shown();
    expect(screen.getByRole('region', { name: 'Toolbox connection' }).textContent).toContain(
      'lost its Toolbox connection',
    );
    expect(screen.getAllByRole('button', { name: 'Reconnect' })).toHaveLength(1);
  });

  it('connected with a connection running out: the strip says it, the page keeps its connected line', async () => {
    api.timeStatus.mockResolvedValue(
      status({
        connection: {
          state: 'connected',
          origin: 'https://toolbox.example',
          expiresAt: '2026-12-01T00:00:00Z',
          reconnectSoon: true,
        },
      }),
    );
    await shown();
    expect(screen.getByRole('region', { name: 'Toolbox connection' }).textContent).toContain('runs out soon');
    expect(screen.getAllByText(/runs out soon/)).toHaveLength(2); // the strip and its hidden live region
    expect(screen.getAllByRole('button', { name: 'Reconnect' })).toHaveLength(1);
    // The summary line says it; Disconnect now lives in Settings.
    expect(document.querySelector('.myday-summary')?.textContent).toContain('· Connected to Toolbox');
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
  });
});

describe('the edit panel', () => {
  const open = async () => {
    await shown();
    fireEvent.click(screen.getByText('Planning the launch'));
    return screen.findByRole('form', { name: 'Edit entry' });
  };

  it('opens from a row, with every field labelled and Remember on by default', async () => {
    const form = await open();
    expect(dispatch).not.toHaveBeenCalledWith({ type: 'set-panel', open: true }); // the panel is already open
    const f = within(form);
    expect((f.getByLabelText('Description') as HTMLTextAreaElement).value).toBe('Planning the launch');
    expect((f.getByLabelText('Work item') as HTMLSelectElement).value).toBe('wi-1');
    expect((f.getByLabelText('Start time') as HTMLInputElement).value).toBe('09:00');
    expect((f.getByLabelText('Minutes') as HTMLInputElement).value).toBe('45');
    expect((f.getByLabelText('Billable') as HTMLInputElement).checked).toBe(true);
    expect((f.getByLabelText('Remember for Acme website') as HTMLInputElement).checked).toBe(true);
    expect(f.queryByLabelText('This removes private detail')).toBeNull();
  });

  it('sends only what changed, with the private flag and the remember choice', async () => {
    api.timeChangeEntry.mockResolvedValue(day());
    const form = await open();
    const f = within(form);
    fireEvent.change(f.getByLabelText('Description'), { target: { value: 'Planning' } });
    fireEvent.click(f.getByLabelText('This removes private detail'));
    fireEvent.change(f.getByLabelText('Work item'), { target: { value: 'wi-2' } });
    fireEvent.click(f.getByLabelText('Remember for Acme website'));
    fireEvent.change(f.getByLabelText('Minutes'), { target: { value: '60' } });
    fireEvent.click(f.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.timeChangeEntry).toHaveBeenCalled());
    expect(api.timeChangeEntry).toHaveBeenCalledWith('2026-11-28', ID, {
      description: 'Planning',
      workItemId: 'wi-2',
      minutes: 60,
      privateEdit: true,
      remember: false,
    });
  });

  it('rejects minutes out of range: one error tied to the field, focus on it, no server call', async () => {
    const form = await open();
    const mins = within(form).getByLabelText('Minutes') as HTMLInputElement;
    fireEvent.change(mins, { target: { value: '0' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/whole minutes, from 1 to 1440/);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(mins.getAttribute('aria-invalid')).toBe('true');
    expect(mins.getAttribute('aria-describedby')).toBe(alert.id);
    expect(document.activeElement).toBe(mins);
    expect(api.timeChangeEntry).not.toHaveBeenCalled();
    fireEvent.change(mins, { target: { value: '20' } });
    expect(mins.getAttribute('aria-invalid')).toBeNull();
  });

  it('puts the cursor in Description when the form opens, and shows the entry times and a label', async () => {
    const form = await open();
    await waitFor(() => expect(document.activeElement).toBe(within(form).getByLabelText('Description')));
    expect(within(form).getByText('09:00–09:45')).toBeTruthy();
    expect(within(form).getByRole('heading', { name: 'Edit entry' })).toBeTruthy();
  });

  it('labels the add form "Add an entry"', async () => {
    await shown();
    fireEvent.click(screen.getByRole('button', { name: 'Add an entry' }));
    expect(await screen.findByRole('form', { name: 'Add an entry' })).toBeTruthy();
  });

  it('after Save, opens the next entry still short of a description or work item; with none left, closes', async () => {
    const second = entry({
      id: 'b0000000-0000-4000-8000-000000000002',
      values: { ...entry().values, startAt: '2026-11-27T13:00:00+00:00', description: '', workItemId: null },
    });
    api.timeDay.mockResolvedValue(day({ entries: [entry(), second] }));
    const fixed = entry({
      id: second.id,
      values: { ...second.values, description: 'Call', workItemId: 'wi-1' },
    });
    api.timeChangeEntry.mockResolvedValueOnce(day({ entries: [entry(), second] }));
    render(screenUi());
    await screen.findByText('Planning the launch');
    fireEvent.click(screen.getByText('Planning the launch'));
    const form = await screen.findByRole('form', { name: 'Edit entry' });
    fireEvent.change(within(form).getByLabelText('Minutes'), { target: { value: '50' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    // The second entry needs attention, so it opens.
    await waitFor(() => expect(myDay.get().editing).toBe(second.id));
    api.timeChangeEntry.mockResolvedValueOnce(day({ entries: [entry(), fixed] }));
    const form2 = await screen.findByRole('form', { name: 'Edit entry' });
    fireEvent.change(within(form2).getByLabelText('Description'), { target: { value: 'Call' } });
    fireEvent.change(within(form2).getByLabelText('Work item'), { target: { value: 'wi-1' } });
    fireEvent.click(within(form2).getByRole('button', { name: 'Save' }));
    // Nothing is left to fix: the form closes and focus returns to the row.
    await waitFor(() => expect(myDay.get().editing).toBeNull());
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-focus')).toBe(`myday:${second.id}`),
    );
  });

  it('steps between entries with the buttons and with N, not while typing', async () => {
    const second = entry({
      id: 'b0000000-0000-4000-8000-000000000002',
      values: { ...entry().values, startAt: '2026-11-27T13:00:00+00:00', description: 'Afternoon call' },
    });
    api.timeDay.mockResolvedValue(day({ entries: [entry(), second] }));
    render(screenUi());
    await screen.findByText('Planning the launch');
    fireEvent.click(screen.getByText('Planning the launch'));
    const form = await screen.findByRole('form', { name: 'Edit entry' });
    expect(within(form).getByRole('button', { name: 'Previous entry' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    fireEvent.keyDown(within(form).getByLabelText('Description'), { key: 'n' });
    expect(myDay.get().editing).toBe(ID);
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: 'n' });
    await waitFor(() => expect(myDay.get().editing).toBe(second.id));
    fireEvent.click(await screen.findByRole('button', { name: 'Previous entry' }));
    await waitFor(() => expect(myDay.get().editing).toBe(ID));
  });

  it('asks before leaving unsaved typing: another row, and Cancel', async () => {
    const second = entry({
      id: 'b0000000-0000-4000-8000-000000000002',
      values: { ...entry().values, startAt: '2026-11-27T13:00:00+00:00', description: 'Afternoon call' },
    });
    api.timeDay.mockResolvedValue(day({ entries: [entry(), second] }));
    render(screenUi());
    await screen.findByText('Planning the launch');
    fireEvent.click(screen.getByText('Planning the launch'));
    const form = await screen.findByRole('form', { name: 'Edit entry' });
    fireEvent.change(within(form).getByLabelText('Description'), { target: { value: 'Changed' } });
    await waitFor(() => expect(dispatch).toHaveBeenCalledWith({ type: 'set-panel-dirty', dirty: true }));
    fireEvent.click(screen.getByText('Afternoon call'));
    // Held: the form has not switched, and the shell has the move to run if "Discard changes" is pressed.
    expect(myDay.get().editing).toBe(ID);
    expect(hold.held).not.toBeNull();
    hold.held = null;
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(myDay.get().editing).toBe(ID);
    expect(hold.held).not.toBeNull();
  });

  it('saves on Cmd+Enter', async () => {
    api.timeChangeEntry.mockResolvedValue(day());
    const form = await open();
    fireEvent.change(within(form).getByLabelText('Minutes'), { target: { value: '50' } });
    fireEvent.keyDown(within(form).getByLabelText('Minutes'), { key: 'Enter', metaKey: true });
    await waitFor(() => expect(api.timeChangeEntry).toHaveBeenCalled());
  });

  it('Cancel returns focus to the row it was opened from', async () => {
    const form = await open();
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement?.getAttribute('data-focus')).toBe(`myday:${ID}`));
  });

  it('keeps Delete on the left, neutral, and returns focus to it when the question is cancelled', async () => {
    const form = await open();
    const del = within(form).getByRole('button', { name: 'Delete' });
    expect(del.getAttribute('data-variant')).toBeNull();
    fireEvent.click(del);
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Delete this entry' })).getByRole('button', {
        name: 'Cancel',
      }),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(within(form).getByRole('button', { name: 'Delete' })),
    );
  });

  it('after a delete, focus goes to the Add button', async () => {
    api.timeDeleteEntry.mockResolvedValue(day({ entries: [], totals: [], totalMinutes: 0 }));
    const form = await open();
    fireEvent.click(within(form).getByRole('button', { name: 'Delete' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Delete this entry' })).getByRole('button', {
        name: 'Remove as private',
      }),
    );
    await waitFor(() => expect(document.activeElement?.getAttribute('data-focus')).toBe('myday:add'));
  });

  it('after the first confirmation: no private option, and a quiet note on a changed description', async () => {
    api.timeDay.mockResolvedValue(day({ revision: 1, privateAllowed: false, status: 'confirmed' }));
    const form = await open();
    fireEvent.change(within(form).getByLabelText('Description'), { target: { value: 'New wording' } });
    expect(within(form).queryByLabelText('This removes private detail')).toBeNull();
    expect(within(form).getByText('Toolbox already holds the earlier wording.')).toBeTruthy();
  });

  it('Delete asks first, and offers Remove as private only while allowed', async () => {
    api.timeDeleteEntry.mockResolvedValue(day({ entries: [] }));
    const form = await open();
    fireEvent.click(within(form).getByRole('button', { name: 'Delete' }));
    const group = screen.getByRole('group', { name: 'Delete this entry' });
    expect(api.timeDeleteEntry).not.toHaveBeenCalled();
    fireEvent.click(within(group).getByRole('button', { name: 'Remove as private' }));
    await waitFor(() => expect(api.timeDeleteEntry).toHaveBeenCalledWith('2026-11-28', ID, true));
  });

  it('Add entry opens an empty form and adds a manual entry', async () => {
    api.timeAddEntry.mockResolvedValue(day());
    await shown();
    fireEvent.click(screen.getByRole('button', { name: 'Add an entry' }));
    const form = await screen.findByRole('form', { name: 'Add an entry' });
    const f = within(form);
    expect((f.getByLabelText('Billable') as HTMLInputElement).disabled).toBe(true);
    fireEvent.change(f.getByLabelText('Description'), { target: { value: 'Phone call' } });
    fireEvent.change(f.getByLabelText('Work item'), { target: { value: 'wi-1' } });
    fireEvent.change(f.getByLabelText('Start time'), { target: { value: '10:30' } });
    fireEvent.click(f.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.timeAddEntry).toHaveBeenCalled());
    expect(api.timeAddEntry).toHaveBeenCalledWith('2026-11-28', {
      values: {
        startAt: '2026-11-28T10:30:00+00:00',
        minutes: 30,
        workItemId: 'wi-1',
        description: 'Phone call',
        billable: true,
      },
    });
  });

  it('asks to choose an entry when none is open', async () => {
    await shown();
    expect(screen.getByText('Choose an entry to edit it, or add a new one.')).toBeTruthy();
  });
});

describe('chat titles and the chat link (decisions 32 and A)', () => {
  const CHAT = '5d0c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b';
  const fromChat = (over: Parameters<typeof entry>[0] = {}) =>
    entry({ chatId: CHAT, titleHint: 'Homepage audit', hintAcceptable: true, ...over });

  it("says a non-chat row's project once when the work item has the same name, and both when they differ", async () => {
    const plain = (id: string, placeLabel: string) => entry({ id, evidence: null, chatId: null, placeLabel });
    api.timeDay.mockResolvedValue(
      day({
        entries: [
          plain('b0000000-0000-4000-8000-0000000000a1', 'Acme retainer'),
          {
            ...plain('b0000000-0000-4000-8000-0000000000a2', 'Acme website'),
            values: { ...entry().values, startAt: '2026-11-27T13:00:00+00:00', description: 'Other' },
          },
        ],
      }),
    );
    await shown();
    const [same, differ] = screen.getAllByRole('listitem') as [HTMLElement, HTMLElement];
    const meta = (row: HTMLElement) => row.querySelector('.line-meta')?.textContent;
    expect(meta(same)).toBe('Acme retainer · Billable');
    expect(meta(differ)).toBe('Acme retainer · Billable · Acme website');
  });

  it("keeps a chat row's meta short: the place name only, and Billable only when it is", async () => {
    const unbilled = fromChat({
      id: 'b0000000-0000-4000-8000-000000000002',
      values: {
        ...entry().values,
        startAt: '2026-11-27T13:00:00+00:00',
        description: 'Call',
        billable: false,
      },
      placeLabel: null,
      evidence: 'Cortex chat',
    });
    api.timeDay.mockResolvedValue(day({ entries: [fromChat(), unbilled] }));
    await shown();
    const [first, second] = screen.getAllByRole('listitem') as [HTMLElement, HTMLElement];
    const meta = (row: HTMLElement) => row.querySelector('.line-meta')?.textContent;
    expect(meta(first)).toBe('Acme retainer · Billable · Acme website');
    // No place, and the chat button already says it came from a chat.
    expect(meta(second)).toBe('Acme retainer');
    expect(screen.queryByText('Not billable')).toBeNull();
  });

  it('closes an empty docked panel when the window narrows so it would overlay, never one being edited', async () => {
    const view = render(screenUi());
    await screen.findByText('Planning the launch');
    dispatch.mockClear();
    shellModes.panelOverlays = true;
    view.rerender(screenUi());
    expect(dispatch).toHaveBeenCalledWith({ type: 'set-panel', open: false });

    shellModes.panelOverlays = false;
    view.rerender(screenUi());
    fireEvent.click(screen.getByText('Planning the launch'));
    await screen.findByRole('form', { name: 'Edit entry' });
    dispatch.mockClear();
    shellModes.panelOverlays = true;
    view.rerender(screenUi());
    expect(dispatch).not.toHaveBeenCalledWith({ type: 'set-panel', open: false });
  });

  it('opens the chat in the drawer from a button beside the row, never writing a prompt', async () => {
    api.timeDay.mockResolvedValue(day({ entries: [fromChat()] }));
    await shown();
    const button = screen.getByRole('button', { name: 'Open chat: Homepage audit' });
    // A sibling of the row's main button, not inside it.
    expect(button.closest('.myday-open')).toBeNull();
    expect(button.closest('li')?.querySelector('.myday-open')).not.toBeNull();
    fireEvent.click(button);
    expect(openPast).toHaveBeenCalledWith(CHAT, { in: 'drawer' });
    expect(myDay.get().editing).toBeNull();
    expect(api.timeChangeEntry).not.toHaveBeenCalled();
  });

  it('names the button plainly when the chat has no title, and has none without a chat', async () => {
    const other = entry({
      id: 'b0000000-0000-4000-8000-000000000002',
      values: { ...entry().values, startAt: '2026-11-27T13:00:00+00:00', description: 'Afternoon call' },
    });
    api.timeDay.mockResolvedValue(day({ entries: [fromChat({ titleHint: null }), other] }));
    await shown();
    expect(screen.getAllByRole('button', { name: /Open (chat|the chat)/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Open the chat this came from' })).toBeTruthy();
  });

  it('shows the title as a quiet second line only while the description is empty', async () => {
    const empty = fromChat({ values: { ...entry().values, description: '' } });
    api.timeDay.mockResolvedValue(day({ entries: [empty] }));
    render(screenUi());
    expect(await screen.findByText('Chat title: Homepage audit')).toBeTruthy();
    cleanup();
    api.timeDay.mockResolvedValue(day({ entries: [fromChat()] }));
    await shown();
    expect(screen.queryByText('Chat title: Homepage audit')).toBeNull();
  });

  it('"Use as description" saves the title as an ordinary description edit', async () => {
    api.timeDay.mockResolvedValue(day({ entries: [fromChat()] }));
    api.timeChangeEntry.mockResolvedValue(
      day({ entries: [fromChat({ values: { ...entry().values, description: 'Homepage audit' } })] }),
    );
    await shown();
    fireEvent.click(screen.getByText('Planning the launch'));
    const form = within(await screen.findByRole('form', { name: 'Edit entry' }));
    expect(form.getByText('Chat title: Homepage audit')).toBeTruthy();
    fireEvent.click(form.getByRole('button', { name: 'Use as description' }));
    await waitFor(() =>
      expect(api.timeChangeEntry).toHaveBeenCalledWith('2026-11-28', ID, { description: 'Homepage audit' }),
    );
    // Saved and in step: the box shows the title and the form holds no unsaved work.
    await waitFor(() =>
      expect((form.getByLabelText('Description') as HTMLTextAreaElement).value).toBe('Homepage audit'),
    );
    expect(hold.dirty).toBe(false);
    expect(form.queryByRole('button', { name: 'Use as description' })).toBeNull();
  });

  it('asks before "Use as description" drops unsaved typing', async () => {
    api.timeDay.mockResolvedValue(day({ entries: [fromChat()] }));
    api.timeChangeEntry.mockResolvedValue(day({ entries: [fromChat()] }));
    await shown();
    fireEvent.click(screen.getByText('Planning the launch'));
    const form = within(await screen.findByRole('form', { name: 'Edit entry' }));
    fireEvent.change(form.getByLabelText('Minutes'), { target: { value: '50' } });
    await waitFor(() => expect(dispatch).toHaveBeenCalledWith({ type: 'set-panel-dirty', dirty: true }));
    fireEvent.click(form.getByRole('button', { name: 'Use as description' }));
    expect(hold.held).not.toBeNull();
    expect(api.timeChangeEntry).not.toHaveBeenCalled();
  });

  it('a restricted project: the title is shown, with no one-click use', async () => {
    api.timeDay.mockResolvedValue(day({ entries: [fromChat({ hintAcceptable: false })] }));
    await shown();
    fireEvent.click(screen.getByText('Planning the launch'));
    const form = within(await screen.findByRole('form', { name: 'Edit entry' }));
    expect(form.getByText('Chat title: Homepage audit')).toBeTruthy();
    expect(form.queryByRole('button', { name: 'Use as description' })).toBeNull();
    expect(form.getByText(/restricted project/)).toBeTruthy();
  });
});

describe('done rows (Ian, 2026-11-28)', () => {
  it('ticks a row with a description and a work item, says "Done" to a screen reader, and leaves the rest', async () => {
    const todo = entry({
      id: 'b0000000-0000-4000-8000-000000000002',
      values: { ...entry().values, startAt: '2026-11-27T13:00:00+00:00', description: '' },
    });
    const noItem = entry({
      id: 'b0000000-0000-4000-8000-000000000003',
      values: {
        ...entry().values,
        startAt: '2026-11-27T15:00:00+00:00',
        description: 'Call',
        workItemId: null,
      },
    });
    api.timeDay.mockResolvedValue(day({ entries: [entry(), todo, noItem] }));
    await shown();
    const [done, empty, missing] = screen.getAllByRole('listitem') as [HTMLElement, HTMLElement, HTMLElement];
    expect(done.getAttribute('data-done')).toBe('true');
    expect(done.querySelector('.myday-state .icon')).not.toBeNull();
    expect(within(done).getByRole('button', { name: /Done:\s*Planning the launch/ })).toBeTruthy();
    for (const row of [empty, missing]) {
      expect(row.getAttribute('data-done')).toBeNull();
      // The slot is still there, empty, so the text lines up.
      expect(row.querySelector('.myday-state')?.childElementCount).toBe(0);
      expect(row.textContent).not.toContain('Done');
    }
    expect(within(empty).getByText('Add a description').className).toBe('myday-placeholder');
    expect(screen.getByText('2 of 3 need a description or work item')).toBeTruthy();
  });

  it('says so in the header when every entry is done', async () => {
    await shown();
    expect(screen.getByText('All entries have a description and work item')).toBeTruthy();
    expect(screen.queryByText(/need a description/)).toBeNull();
  });

  it('a closed work item is not done', async () => {
    api.timeDay.mockResolvedValue(day({ entries: [entry({ workItemClosed: true })] }));
    await shown();
    expect(screen.getByRole('listitem').getAttribute('data-done')).toBeNull();
  });
});

describe('Suggest from chat (decision 33)', () => {
  const CHAT = '5d0c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b';
  const blank = { ...entry().values, description: '' };
  const fromChat = (over: Parameters<typeof entry>[0] = {}) =>
    entry({ chatId: CHAT, suggestAllowed: true, values: blank, ...over });
  const openForm = async () => {
    render(screenUi());
    fireEvent.click(await screen.findByText('Add a description'));
    return within(await screen.findByRole('form', { name: 'Edit entry' }));
  };

  it('is offered only when suggestAllowed, with or without a title hint', async () => {
    api.timeDay.mockResolvedValue(day({ entries: [fromChat({ titleHint: null })] }));
    expect((await openForm()).getByRole('button', { name: 'Suggest from chat' })).toBeTruthy();
    cleanup();
    myDay.reset();
    api.timeDay.mockResolvedValue(
      day({ entries: [fromChat({ suggestAllowed: false, titleHint: 'Audit' })] }),
    );
    expect((await openForm()).queryByRole('button', { name: 'Suggest from chat' })).toBeNull();
  });

  it('shows a busy state, then fills an empty Description, unsaved', async () => {
    let answer: (v: { suggestion: string }) => void = () => {};
    api.timeSuggest.mockReturnValue(
      new Promise((r) => {
        answer = r;
      }),
    );
    api.timeDay.mockResolvedValue(day({ entries: [fromChat()] }));
    const form = await openForm();
    fireEvent.click(form.getByRole('button', { name: 'Suggest from chat' }));
    const busy = form.getByRole('button', { name: 'Suggesting…' });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    expect(api.timeSuggest).toHaveBeenCalledWith('2026-11-28', ID);
    await act(async () => answer({ suggestion: 'Audited the homepage' }));
    const box = form.getByLabelText('Description') as HTMLTextAreaElement;
    expect(box.value).toBe('Audited the homepage');
    expect(document.activeElement).toBe(box);
    expect(form.getByRole('status').textContent).toContain('Check it, then save');
    // Not saved: the person presses Save, and the unsaved-work hold covers it until then.
    expect(api.timeChangeEntry).not.toHaveBeenCalled();
    await waitFor(() => expect(dispatch).toHaveBeenCalledWith({ type: 'set-panel-dirty', dirty: true }));
    expect(form.getByRole('button', { name: 'Suggest from chat' })).toBeTruthy();
  });

  it('keeps words already typed, offering the suggestion beneath with "Use this"', async () => {
    api.timeSuggest.mockResolvedValue({ suggestion: 'Audited the homepage' });
    api.timeDay.mockResolvedValue(day({ entries: [fromChat()] }));
    const form = await openForm();
    const box = form.getByLabelText('Description') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'My own words' } });
    fireEvent.click(form.getByRole('button', { name: 'Suggest from chat' }));
    expect(await form.findByText('Suggestion: Audited the homepage')).toBeTruthy();
    expect(box.value).toBe('My own words');
    fireEvent.click(form.getByRole('button', { name: 'Use this' }));
    expect(box.value).toBe('Audited the homepage');
    expect(form.queryByRole('button', { name: 'Use this' })).toBeNull();
    expect(api.timeChangeEntry).not.toHaveBeenCalled();
  });

  it('hides "Use as description" while Description holds the latest suggestion', async () => {
    api.timeSuggest.mockResolvedValue({ suggestion: 'Audited the homepage' });
    api.timeDay.mockResolvedValue(
      day({ entries: [fromChat({ titleHint: 'Homepage audit', hintAcceptable: true })] }),
    );
    const form = await openForm();
    expect(form.getByRole('button', { name: 'Use as description' })).toBeTruthy();
    fireEvent.click(form.getByRole('button', { name: 'Suggest from chat' }));
    const box = form.getByLabelText('Description') as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).toBe('Audited the homepage'));
    expect(form.queryByRole('button', { name: 'Use as description' })).toBeNull();
    // Once the person changes the words, the title can be used again (the unsaved-work hold asks first).
    fireEvent.change(box, { target: { value: 'Audited the homepage and the menu' } });
    expect(form.getByRole('button', { name: 'Use as description' })).toBeTruthy();
  });

  it('shows a failure as an alert in the panel and leaves the box alone', async () => {
    api.timeSuggest.mockRejectedValue(
      new Error("Claude couldn't suggest a description this time. Try again."),
    );
    api.timeDay.mockResolvedValue(day({ entries: [fromChat()] }));
    const form = await openForm();
    fireEvent.click(form.getByRole('button', { name: 'Suggest from chat' }));
    const alert = await form.findByRole('alert');
    expect(alert.textContent).toBe("Claude couldn't suggest a description this time. Try again.");
    expect((form.getByLabelText('Description') as HTMLTextAreaElement).value).toBe('');
    expect(form.getByRole('button', { name: 'Suggest from chat' }).getAttribute('aria-busy')).toBeNull();
  });
});

describe('projects and tasks', () => {
  const withTasks = (stale = false) =>
    api.timeWorkItems.mockResolvedValue({
      items: [...WORK_ITEMS, ...TASK_ITEMS],
      stale,
      fetchedAt: '2026-11-28T08:00:00Z',
    });
  const open = async () => {
    await shown();
    fireEvent.click(screen.getByText('Planning the launch'));
    return within(await screen.findByRole('form', { name: 'Edit entry' }));
  };
  const taskNames = (f: ReturnType<typeof within>) =>
    Array.from((f.getByLabelText('Sub-item (optional)') as HTMLSelectElement).options).map((o) => o.text);

  it('lists only top-level items, and shows Task only for a project that has tasks', async () => {
    withTasks();
    const f = await open();
    const items = Array.from((f.getByLabelText('Work item') as HTMLSelectElement).options).map((o) => o.text);
    expect(items).toEqual(['None', 'Acme retainer', 'Acme website build', 'TDS admin']);
    expect(f.getByLabelText('Sub-item (optional)')).toBeTruthy();
    fireEvent.change(f.getByLabelText('Work item'), { target: { value: 'wi-3' } });
    expect(f.queryByLabelText('Sub-item (optional)')).toBeNull();
  });

  it("offers a retainer only the day's month and month-less tasks, plus the current task", async () => {
    withTasks();
    const f = await open();
    // The day is 2026-11-28 (November): October's task is left out.
    expect(taskNames(f)).toEqual(['No sub-item (whole work item)', 'November SEO', 'Reporting']);
    // A project shows all its tasks.
    fireEvent.change(f.getByLabelText('Work item'), { target: { value: 'wi-2' } });
    expect(taskNames(f)).toEqual(['No sub-item (whole work item)', 'Homepage design']);
  });

  it("always shows the entry's current task, whatever its month", async () => {
    withTasks();
    api.timeDay.mockResolvedValue(
      day({
        entries: [entry({ values: { ...entry().values, workItemId: 'tk-oct' } })],
        totals: [{ workItemId: 'tk-oct', minutes: 45, billableMinutes: 45 }],
      }),
    );
    const f = await open();
    expect((f.getByLabelText('Work item') as HTMLSelectElement).value).toBe('wi-1');
    expect((f.getByLabelText('Sub-item (optional)') as HTMLSelectElement).value).toBe('tk-oct');
    expect(taskNames(f)).toContain('October SEO');
  });

  const MANY = Array.from({ length: 6 }, (_, i) => ({
    ...(WORK_ITEMS[2] as (typeof WORK_ITEMS)[number]),
    id: `wi-x${i}`,
    name: `Extra project ${i}`,
  }));
  const withMany = () =>
    api.timeWorkItems.mockResolvedValue({
      items: [...WORK_ITEMS, ...MANY, ...TASK_ITEMS],
      stale: false,
      fetchedAt: '2026-11-28T08:00:00Z',
    });

  it('finds a task as "Project › Task" and picking the first match fills both fields', async () => {
    withMany();
    const f = await open();
    fireEvent.change(f.getByLabelText('Find a work item'), { target: { value: 'website home' } });
    const list = f.getByRole('list', { name: 'Matches' });
    const buttons = within(list).getAllByRole('button');
    // No client names here (an older Toolbox): a flat list, the task under its project, named in full for a screen reader.
    expect(buttons.map((b) => b.textContent)).toEqual(['Homepage design']);
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Acme website build › Homepage design',
    ]);
    fireEvent.click(buttons[0] as HTMLElement);
    expect((f.getByLabelText('Work item') as HTMLSelectElement).value).toBe('wi-2');
    expect((f.getByLabelText('Sub-item (optional)') as HTMLSelectElement).value).toBe('tk-build');
    expect((f.getByLabelText('Find a work item') as HTMLInputElement).value).toBe('');
  });

  const withClients = () => {
    const client = (id: string) =>
      id === 'wi-1' || id === 'wi-2' || id.startsWith('tk-') ? 'Brightside Dental' : 'Northwind Heating';
    api.timeWorkItems.mockResolvedValue({
      items: [...WORK_ITEMS, ...MANY, ...TASK_ITEMS].map((w) => ({
        ...w,
        clientName: w.id === 'wi-3' ? null : client(w.id),
      })),
      stale: false,
      fetchedAt: '2026-11-28T08:00:00Z',
    });
  };

  it('groups the Work item field by client with optgroups, No client last', async () => {
    withClients();
    const f = await open();
    const select = f.getByLabelText('Work item') as HTMLSelectElement;
    const groups = Array.from(select.querySelectorAll('optgroup'));
    expect(groups.map((g) => g.label)).toEqual(['Brightside Dental', 'Northwind Heating', 'No client']);
    expect(Array.from(groups[0]?.querySelectorAll('option') ?? []).map((o) => o.textContent)).toEqual([
      'Acme retainer',
      'Acme website build',
    ]);
  });

  it('search by client name lists its projects with tasks under them, in a labelled group', async () => {
    withClients();
    const f = await open();
    fireEvent.change(f.getByLabelText('Find a work item'), { target: { value: 'brightside' } });
    const group = within(f.getByRole('list', { name: 'Matches' })).getByRole('group', {
      name: 'Brightside Dental',
    });
    const names = within(group)
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(names).toEqual([
      'Acme retainer',
      'November SEO',
      'Reporting',
      'Acme website build',
      'Homepage design',
    ]);
    expect(within(group).queryByText('Northwind Heating')).toBeNull();
    // The client heading is not a button, so it cannot be picked.
    expect(f.queryByRole('button', { name: 'Brightside Dental' })).toBeNull();
    fireEvent.click(f.getByRole('button', { name: 'Acme website build › Homepage design' }));
    expect((f.getByLabelText('Sub-item (optional)') as HTMLSelectElement).value).toBe('tk-build');
  });

  it('hides search with 8 or fewer projects', async () => {
    withTasks();
    const f = await open();
    expect(f.queryByLabelText('Find a work item')).toBeNull();
  });

  it('shows search after the Task field when the list is longer', async () => {
    withMany();
    const g = await open();
    const find = g.getByLabelText('Find a work item');
    const task = g.getByLabelText('Sub-item (optional)');
    expect(task.compareDocumentPosition(find) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('sends the task id when a task is picked, and the project id for "No task"', async () => {
    withTasks();
    api.timeChangeEntry.mockResolvedValue(day());
    const f = await open();
    fireEvent.change(f.getByLabelText('Sub-item (optional)'), { target: { value: 'tk-nov' } });
    fireEvent.click(f.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.timeChangeEntry).toHaveBeenCalled());
    expect(api.timeChangeEntry).toHaveBeenCalledWith('2026-11-28', ID, {
      workItemId: 'tk-nov',
      remember: true,
    });
  });

  it('rolls task time into its project in the totals, with the task listed under it', async () => {
    withTasks();
    api.timeDay.mockResolvedValue(
      day({
        totals: [
          { workItemId: 'wi-1', minutes: 30, billableMinutes: 30 },
          { workItemId: 'tk-nov', minutes: 45, billableMinutes: 45 },
          { workItemId: 'wi-3', minutes: 15, billableMinutes: 0 },
        ],
      }),
    );
    await shown();
    const rows = Array.from(document.querySelectorAll('.myday-totals .myday-total-row')).map((r) => ({
      name: r.querySelector('dt')?.firstChild?.textContent?.trim(),
      time: r.querySelector('dd [aria-hidden="true"]')?.textContent,
      task: r.hasAttribute('data-task'),
    }));
    expect(document.querySelector('[data-task] dt .visually-hidden')?.textContent).toContain(
      'part of Acme retainer',
    );
    expect(rows).toEqual([
      { name: 'Acme retainer', time: '1:15', task: false },
      { name: 'November SEO', time: '0:45', task: true },
      { name: 'TDS admin', time: '0:15', task: false },
    ]);
  });

  it('says so when the list is the saved one', async () => {
    withTasks(true);
    const f = await open();
    expect(
      f.getByText(
        /Couldn't refresh work items from Toolbox\. Showing the list saved at \d\d:\d\d\. Press Refresh to try again\./,
      ),
    ).toBeTruthy();
    expect(screen.getAllByText(/Couldn't refresh work items from Toolbox/).length).toBe(2);
  });

  it('says nothing about the list when it is fresh', async () => {
    withTasks(false);
    const f = await open();
    expect(f.queryByText(/Couldn't refresh/)).toBeNull();
  });
});

describe('Add to Toolbox (entry panel)', () => {
  const NOTE = 'Added New site to Toolbox.';
  const NEW_ITEM = {
    id: 'wi-new',
    name: 'New site',
    kind: 'project' as const,
    cortexKey: 'acme/new-site',
    clientId: null,
    parentId: null,
    month: null,
  };
  const added = () => ({
    workItemId: 'wi-new',
    message: NOTE,
    workItems: { items: [...WORK_ITEMS, NEW_ITEM], stale: false, fetchedAt: null },
  });
  const unplaced = (over = {}) =>
    entry({
      project: 'acme/new-site',
      projectAddable: true,
      placeLabel: 'New site',
      certainty: 'unassigned',
      values: {
        startAt: '2026-11-27T09:00:00+00:00',
        minutes: 45,
        workItemId: null,
        description: 'Timer work',
        billable: false,
      },
      ...over,
    });
  const open = async (e = unplaced()) => {
    api.timeDay.mockResolvedValue(day({ entries: [e] }));
    render(screenUi());
    fireEvent.click(await screen.findByText('Timer work'));
    return screen.findByRole('form', { name: 'Edit entry' });
  };

  it('offers Add under the Work item field when the server says it is addable', async () => {
    const form = await open();
    expect(
      within(form).getByText(
        "Cortex has no work item for New site yet. Pick one above if it's already in Toolbox, or add it below.",
      ),
    ).toBeTruthy();
    expect(within(form).getByRole('button', { name: 'Add to Toolbox' })).toBeTruthy();
  });

  it.each([
    ['a personal project', { project: null, projectAddable: false }],
    ['a project this Mac remembers a work item for', { projectAddable: false }],
    ['a project whose key is on a listed work item', { projectAddable: false }],
    ['Toolbox not connected', { projectAddable: false }],
  ])('hides it for %s', async (_name, over) => {
    const form = await open(unplaced(over));
    expect(within(form).queryByRole('button', { name: 'Add to Toolbox' })).toBeNull();
  });

  it('says why a restricted project has no Add button, until a work item is picked', async () => {
    const line =
      "New site is restricted, so it can't be added to Toolbox, where everyone would see its name. Pick a work item above, or ask a Toolbox admin.";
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
    const form = await open(unplaced({ projectAddable: false, projectAddBlocked: 'restricted' }));
    expect(await within(form).findByText(line)).toBeTruthy();
    expect(within(form).queryByRole('button', { name: 'Add to Toolbox' })).toBeNull();
    fireEvent.change(within(form).getByLabelText('Work item'), { target: { value: 'wi-3' } });
    expect(within(form).queryByText(line)).toBeNull();
  });

  it('offers Add without waiting for the projects list: the server has already checked', async () => {
    api.projects.mockReturnValue(new Promise(() => {}));
    const form = await open(unplaced({ projectAddBlocked: null }));
    expect(within(form).getByRole('button', { name: 'Add to Toolbox' })).toBeTruthy();
  });

  it("gives no reason when the project's card doesn't say restricted (the server's check fails closed)", async () => {
    const form = await open(unplaced({ projectAddable: false, projectAddBlocked: 'restricted' }));
    await waitFor(() => expect(api.projects).toHaveBeenCalled());
    expect(within(form).queryByText(/is restricted/)).toBeNull();
    expect(within(form).queryByRole('button', { name: 'Add to Toolbox' })).toBeNull();
  });

  it('hides it when the entry already has a work item, and once one is picked', async () => {
    const form = await open();
    fireEvent.change(within(form).getByLabelText('Work item'), { target: { value: 'wi-3' } });
    expect(within(form).queryByRole('button', { name: 'Add to Toolbox' })).toBeNull();
    cleanup();
    const again = await open(
      unplaced({
        values: {
          startAt: '2026-11-27T09:00:00+00:00',
          minutes: 45,
          workItemId: 'wi-3',
          description: 'Timer work',
          billable: true,
        },
      }),
    );
    expect(within(again).queryByRole('button', { name: 'Add to Toolbox' })).toBeNull();
  });

  it('names what Toolbox already has for the client in the confirm', async () => {
    api.timeWorkItems.mockResolvedValue({
      items: [...WORK_ITEMS, { ...WORK_ITEMS[0], id: 'wi-x', name: 'Acme SEO', clientName: 'Acme Ltd' }],
      fetchedAt: '2026-11-28T08:00:00Z',
    });
    const form = await open();
    fireEvent.click(within(form).getByRole('button', { name: 'Add to Toolbox' }));
    const box = within(form).getByRole('group', { name: 'Add to Toolbox' });
    expect(box.textContent).toContain(
      "Add New site to Toolbox? It's shared: everyone's time on this project",
    );
    expect(box.textContent).toContain('Toolbox already has these for Acme Ltd: Acme SEO.');
  });

  it('adds, selects the new item, reloads the day, keeps the panel open and shows the message', async () => {
    api.timeProjectItem.mockResolvedValue(added());
    const form = await open();
    fireEvent.click(within(form).getByRole('button', { name: 'Add to Toolbox' }));
    const box = within(form).getByRole('group', { name: 'Add to Toolbox' });
    const days = api.timeDay.mock.calls.length;
    fireEvent.click(within(box).getAllByRole('button')[0] as HTMLElement);
    await waitFor(() => expect(api.timeProjectItem).toHaveBeenCalledWith({ project: 'acme/new-site' }));
    expect((await within(form).findByRole('status')).textContent).toBe(NOTE);
    expect((within(form).getByLabelText('Work item') as HTMLSelectElement).value).toBe('wi-new');
    await waitFor(() => expect(api.timeDay.mock.calls.length).toBe(days + 1));
    expect(screen.getByRole('form', { name: 'Edit entry' })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(within(form).getByLabelText('Work item')));
    expect(within(form).queryByRole('button', { name: 'Add to Toolbox' })).toBeNull();
  });

  const addAndReload = async (kind: 'project' | 'internal') => {
    const item = { ...NEW_ITEM, kind };
    api.timeProjectItem.mockResolvedValue({
      ...added(),
      workItems: { items: [...WORK_ITEMS, item], stale: false, fetchedAt: null },
    });
    const form = await open();
    // The server fills the entry in when the day is read again.
    api.timeDay.mockResolvedValue(
      day({
        entries: [
          unplaced({
            projectAddable: false,
            values: {
              startAt: '2026-11-27T09:00:00+00:00',
              minutes: 45,
              workItemId: 'wi-new',
              description: 'Timer work',
              billable: kind === 'project',
            },
          }),
        ],
      }),
    );
    const days = api.timeDay.mock.calls.length;
    fireEvent.click(within(form).getByRole('button', { name: 'Add to Toolbox' }));
    const box = within(form).getByRole('group', { name: 'Add to Toolbox' });
    fireEvent.click(within(box).getAllByRole('button')[0] as HTMLElement);
    await waitFor(() => expect(api.timeDay.mock.calls.length).toBe(days + 1));
    await within(form).findByRole('status');
    return form;
  };

  it('ticks Billable for the new project item, so the panel is not dirty and Save sends nothing', async () => {
    const form = await addAndReload('project');
    await waitFor(() =>
      expect((within(form).getByLabelText('Billable') as HTMLInputElement).checked).toBe(true),
    );
    await waitFor(() => expect(hold.dirty).toBe(false));
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    // With one entry, a clean Save closes the form: proof the press was handled, and that it sent nothing.
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit entry' })).toBeNull());
    expect(api.timeChangeEntry).not.toHaveBeenCalled();
  });

  it('leaves Billable unticked for a new internal item', async () => {
    const form = await addAndReload('internal');
    expect((within(form).getByLabelText('Work item') as HTMLSelectElement).value).toBe('wi-new');
    expect((within(form).getByLabelText('Billable') as HTMLInputElement).checked).toBe(false);
    await waitFor(() => expect(hold.dirty).toBe(false));
  });

  it('shows the error message when adding fails', async () => {
    api.timeProjectItem.mockRejectedValue(new Error('Toolbox needs an update first.'));
    const form = await open();
    fireEvent.click(within(form).getByRole('button', { name: 'Add to Toolbox' }));
    const box = within(form).getByRole('group', { name: 'Add to Toolbox' });
    fireEvent.click(within(box).getAllByRole('button')[0] as HTMLElement);
    expect((await within(form).findByRole('alert')).textContent).toBe('Toolbox needs an update first.');
  });

  it('shows the project on a timer or Log time row', async () => {
    api.timeDay.mockResolvedValue(
      day({ entries: [unplaced({ source: 'timer', evidence: null, projectAddable: false })] }),
    );
    render(screenUi());
    await screen.findByText('Timer work');
    expect(screen.getByText('New site')).toBeTruthy();
  });
});

describe('Tasks with no time yet', () => {
  const rec = (taskId: string, title: string, over: Record<string, unknown> = {}) => ({
    taskId,
    title,
    project: 'acme/new-site',
    projectLabel: 'Acme website',
    how: 'opened' as const,
    at: '2026-11-27T10:42:00Z',
    ...over,
  });
  const two = () => [rec('a.md', 'Write the copy'), rec('b.md', 'Check the menu', { how: 'created' })];
  const card = () => screen.getByRole('region', { name: /Tasks with no time yet/ });

  it('shows nothing without records, and Entries counts only entries', async () => {
    await shown();
    expect(screen.queryByText('Tasks with no time yet')).toBeNull();
  });

  it('lists each task with its project, how and when, an Add time and a Remove button; Entries ignores them', async () => {
    api.timeDay.mockResolvedValue(day({ taskRecords: two() }));
    await shown();
    const c = within(card());
    expect(c.getByRole('heading', { name: 'Tasks with no time yet' })).toBeTruthy();
    expect(c.getByText('2')).toBeTruthy();
    expect(c.getByText('Write the copy')).toBeTruthy();
    expect(c.getByText('Opened 10:42')).toBeTruthy();
    expect(c.getByText('Added 10:42')).toBeTruthy();
    expect(c.getAllByText('Acme website')).toHaveLength(2);
    await waitFor(() => expect(c.getAllByRole('button', { name: /^Add time to / })).toHaveLength(2));
    expect(c.getByRole('button', { name: /Remove Write the copy/ })).toBeTruthy();
    const entries = screen.getByRole('region', { name: 'Entries' });
    expect(within(entries).getByText('1')).toBeTruthy();
    expect(within(entries).queryByText('Write the copy')).toBeNull();
  });

  it('has no Add time while Toolbox is not connected, but keeps the row and Remove', async () => {
    api.timeStatus.mockResolvedValue(
      status({ connection: { state: 'not-connected', pending: false } as never }),
    );
    api.timeDay.mockResolvedValue(day({ taskRecords: two() }));
    render(screenUi());
    await screen.findByText('Write the copy');
    expect(screen.queryByRole('button', { name: /^Add time to / })).toBeNull();
    expect(screen.getByRole('button', { name: /Remove Write the copy/ })).toBeTruthy();
  });

  it('opens the Log time form under the row on the day shown, one at a time, and Cancel returns focus', async () => {
    api.timeDay.mockResolvedValue(day({ taskRecords: two() }));
    await shown();
    const first = await screen.findByRole('button', { name: 'Add time to Write the copy' });
    fireEvent.click(first);
    const form = await screen.findByRole('form', { name: /Log time/ });
    expect((within(form).getByLabelText('Date') as HTMLInputElement).value).toBe('2026-11-27');
    expect((within(form).getByLabelText('Description') as HTMLInputElement).value).toBe('Write the copy');
    expect(first.closest('li')?.contains(form)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Add time to Check the menu' }));
    await waitFor(() => expect(screen.getAllByRole('form', { name: /Log time/ })).toHaveLength(1));
    expect(
      screen.getByRole('button', { name: 'Add time to Check the menu' }).closest('li')?.querySelector('form'),
    ).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole('form', { name: /Log time/ })).getByRole('button', { name: 'Cancel' }),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add time to Check the menu' })),
    );
    expect(screen.queryByRole('form', { name: /Log time/ })).toBeNull();
  });

  it('after a save the line is announced once, the row goes, and focus lands on a real control', async () => {
    api.timeDay.mockResolvedValue(day({ taskRecords: [rec('a.md', 'Write the copy')] }));
    api.timeLog.mockResolvedValue({});
    await shown();
    fireEvent.click(await screen.findByRole('button', { name: 'Add time to Write the copy' }));
    const form = await screen.findByRole('form', { name: /Log time/ });
    fireEvent.change(within(form).getByLabelText('Minutes'), { target: { value: '20' } });
    api.timeDay.mockResolvedValue(day({ taskRecords: [] }));
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByText('Write the copy')).toBeNull());
    expect(api.timeLog).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2026-11-27', minutes: 20, taskId: 'a.md', project: 'acme/new-site' }),
    );
    const said = screen.getAllByText(/^Added 20 minutes to My day for 27 November\.$/);
    expect(said).toHaveLength(1);
    expect(said[0]?.closest('[role="status"]')).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.getAttribute('data-focus')).toBe('myday:add'));
  });

  it('time put on another day says which day, names the list it came from, and the row goes', async () => {
    api.timeDay.mockResolvedValue(day({ taskRecords: [rec('a.md', 'Write the copy')] }));
    api.timeLog.mockResolvedValue({});
    await shown();
    fireEvent.click(await screen.findByRole('button', { name: 'Add time to Write the copy' }));
    const form = await screen.findByRole('form', { name: /Log time/ });
    fireEvent.change(within(form).getByLabelText('Date'), { target: { value: '2026-11-26' } });
    fireEvent.change(within(form).getByLabelText('Minutes'), { target: { value: '30' } });
    // The server takes the line off the day it was listed on (it is told which: `listedOn`).
    api.timeDay.mockResolvedValue(day({ taskRecords: [] }));
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByText('Write the copy')).toBeNull());
    expect(api.timeLog).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2026-11-26', listedOn: '2026-11-27', taskId: 'a.md' }),
    );
    const said = screen.getAllByText(/^Added 30 minutes to My day for 26 November\.$/);
    expect(said).toHaveLength(1);
    expect(said[0]?.closest('[role="status"]')).toBeTruthy();
  });

  it('says where the time went right under the card, not at the top of the sheet', async () => {
    api.timeDay.mockResolvedValue(day({ taskRecords: two() }));
    api.timeLog.mockResolvedValue({});
    await shown();
    fireEvent.click(await screen.findByRole('button', { name: 'Add time to Write the copy' }));
    const form = await screen.findByRole('form', { name: /Log time/ });
    fireEvent.change(within(form).getByLabelText('Minutes'), { target: { value: '20' } });
    api.timeDay.mockResolvedValue(day({ taskRecords: [rec('b.md', 'Check the menu')] }));
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    const said = await screen.findByText(/^Added 20 minutes to My day for 27 November\.$/);
    expect(card().nextElementSibling?.contains(said)).toBe(true);
  });

  it('keeps the saved line when the day fails to load again straight after the save', async () => {
    api.timeDay.mockResolvedValue(day({ taskRecords: [rec('a.md', 'Write the copy')] }));
    api.timeLog.mockResolvedValue({});
    await shown();
    fireEvent.click(await screen.findByRole('button', { name: 'Add time to Write the copy' }));
    const form = await screen.findByRole('form', { name: /Log time/ });
    fireEvent.change(within(form).getByLabelText('Minutes'), { target: { value: '20' } });
    api.timeDay.mockRejectedValueOnce(new Error('No answer.'));
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    // The time was saved: once the day is back, the line that says so is still there.
    expect(await screen.findByText(/^Added 20 minutes to My day for 27 November\.$/)).toBeTruthy();
  });

  it('Remove calls the route, the answer replaces the day, and focus goes to the next row', async () => {
    api.timeDay.mockResolvedValue(day({ taskRecords: two() }));
    api.timeRemoveTaskRecord.mockResolvedValue(
      day({ taskRecords: [rec('b.md', 'Check the menu', { how: 'created' })] }),
    );
    await shown();
    fireEvent.click(screen.getByRole('button', { name: /Remove Write the copy/ }));
    await waitFor(() => expect(screen.queryByText('Write the copy')).toBeNull());
    expect(api.timeRemoveTaskRecord).toHaveBeenCalledWith('2026-11-28', { taskId: 'a.md' });
    const next = screen.getByRole('button', { name: 'Add time to Check the menu' });
    await waitFor(() => expect(document.activeElement).toBe(next));
  });

  it('closes an open form when the day on show changes, even if the same task has a line there', async () => {
    api.timeDay.mockResolvedValue(day({ taskRecords: [rec('a.md', 'Write the copy')] }));
    await shown();
    fireEvent.click(await screen.findByRole('button', { name: 'Add time to Write the copy' }));
    await screen.findByRole('form', { name: /Log time/ });
    api.timeDay.mockResolvedValue(
      day({ workDate: '2026-11-26', taskRecords: [rec('a.md', 'Write the copy')] }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await waitFor(() => expect(api.timeDay).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('form', { name: /Log time/ })).toBeNull());
    expect(screen.getByText('Write the copy')).toBeTruthy();
  });

  it('says how many tasks have no time yet in the summary beside Confirm day', async () => {
    api.timeDay.mockResolvedValue(day({ taskRecords: two() }));
    await shown();
    expect(screen.getByText('2 tasks with no time yet')).toBeTruthy();
    cleanup();
    api.timeDay.mockResolvedValue(day({ taskRecords: [rec('a.md', 'Write the copy')] }));
    await shown();
    expect(screen.getByText('1 task with no time yet')).toBeTruthy();
    cleanup();
    api.timeDay.mockResolvedValue(day({ taskRecords: [] }));
    await shown();
    expect(screen.queryByText(/with no time yet$/)).toBeNull();
  });

  it('Remove says what happened and how to get the line back, once, in a status region', async () => {
    api.timeDay.mockResolvedValue(day({ taskRecords: two() }));
    api.timeRemoveTaskRecord.mockResolvedValue(
      day({ taskRecords: [rec('b.md', 'Check the menu', { how: 'created' })] }),
    );
    await shown();
    fireEvent.click(screen.getByRole('button', { name: /Remove Write the copy/ }));
    const said = await screen.findAllByText(
      'Removed Write the copy from this list. Open the task again to bring it back.',
    );
    expect(said).toHaveLength(1);
    expect(said[0]?.closest('[role="status"]')).toBeTruthy();
  });

  it('says nothing was removed when Remove fails', async () => {
    api.timeDay.mockResolvedValue(day({ taskRecords: [rec('a.md', 'Write the copy')] }));
    api.timeRemoveTaskRecord.mockRejectedValueOnce(new Error('Not now.'));
    await shown();
    fireEvent.click(screen.getByRole('button', { name: /Remove Write the copy/ }));
    await screen.findByText('Not now.');
    expect(screen.queryByText(/^Removed Write the copy/)).toBeNull();
  });

  it('shows five rows, then the rest behind Show more', async () => {
    const seven = Array.from({ length: 7 }, (_, i) => rec(`t${i}.md`, `Task number ${i + 1}`));
    api.timeDay.mockResolvedValue(day({ taskRecords: seven }));
    await shown();
    const c = within(card());
    expect(c.getByText('7')).toBeTruthy();
    expect(c.getAllByRole('listitem')).toHaveLength(5);
    expect(c.queryByText('Task number 6')).toBeNull();
    fireEvent.click(c.getByRole('button', { name: 'Show 2 more tasks' }));
    expect(c.getAllByRole('listitem')).toHaveLength(7);
    expect(c.getByText('Task number 7')).toBeTruthy();
  });

  it('Remove on the last row puts focus on the card above, and a failure shows the usual notice', async () => {
    api.timeDay.mockResolvedValue(day({ taskRecords: [rec('a.md', 'Write the copy')] }));
    api.timeRemoveTaskRecord.mockRejectedValueOnce(new Error('Not now.'));
    await shown();
    const remove = screen.getByRole('button', { name: /Remove Write the copy/ });
    fireEvent.click(remove);
    await screen.findByText('Not now.');
    expect(screen.getByText('Write the copy')).toBeTruthy();
    api.timeRemoveTaskRecord.mockResolvedValueOnce(day({ taskRecords: [] }));
    fireEvent.click(screen.getByRole('button', { name: /Remove Write the copy/ }));
    await waitFor(() => expect(screen.queryByText('Write the copy')).toBeNull());
    await waitFor(() => expect(document.activeElement?.getAttribute('data-focus')).toBe('myday:add'));
  });
});
