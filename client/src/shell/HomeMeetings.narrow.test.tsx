// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeMeeting, HomeMeetingsResponse } from '../../../shared/home-meetings-contract.ts';

const store = vi.hoisted(() => ({
  openView: vi.fn(),
  boot: {
    clients: [
      { slug: 'acme', name: 'Acme' },
      { slug: 'other', name: 'Other Ltd' },
    ],
  },
}));
const api = vi.hoisted(() => ({ homeMeetings: vi.fn() }));
vi.mock('../api.ts', () => ({ api }));
vi.mock('../store.tsx', () => ({ useStore: () => store }));

const { HomeMeetings } = await import('./HomeMeetings.tsx');
const { setChoice } = await import('../state/client-choice.ts');
const { showAllStore } = await import('../state/place-fit.ts');
const { projectsStore } = await import('../state/projects.ts');
const siteCard = {
  key: 'acme/projects/site',
  client: 'acme',
  space: 'client',
  title: 'Site',
  slug: 'site',
  archived: false,
  status: 'active',
};

const NOW = new Date(2026, 10, 24, 10, 0);
const at = (day: number, h: number, m = 0) => new Date(2026, 10, day, h, m).toISOString();
const meeting = (over: Partial<HomeMeeting>): HomeMeeting => ({
  id: 'm',
  title: 'Meeting',
  start: at(24, 14),
  end: at(24, 15),
  allDay: false,
  day: '2026-11-24',
  lastDay: null,
  people: [],
  others: 0,
  project: null,
  client: null,
  calendar: 'https://www.google.com/calendar/event?eid=abc',
  calendarKind: 'event',
  join: null,
  ...over,
});
const acme = { slug: 'acme', name: 'Acme' };
const other = { slug: 'other', name: 'Other Ltd' };
const site = { key: 'acme/projects/site', title: 'Site', ref: null };
const data: HomeMeetingsResponse = {
  cache: 'fresh',
  checked: at(24, 8),
  meetings: [
    meeting({ id: 'a', title: 'Acme call', client: acme }),
    meeting({ id: 'b', title: 'Acme site call', client: acme, project: site }),
    meeting({ id: 'c', title: 'Other call', client: other }),
    meeting({ id: 'd', title: 'Team huddle' }),
    meeting({
      id: 'e',
      title: 'Acme other project',
      client: acme,
      project: { ...site, key: 'acme/projects/x', title: 'X' },
    }),
  ],
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  api.homeMeetings.mockReset();
  setChoice({ client: '', project: '' });
  showAllStore.reset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setChoice({ client: '', project: '' });
});

async function show(res: HomeMeetingsResponse) {
  api.homeMeetings.mockResolvedValue(res);
  render(<HomeMeetings />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}
const titles = () => Array.from(document.querySelectorAll('.line-title')).map((e) => e.textContent);

describe('Home Meetings follows Working on', () => {
  it('shows everything and no line when Working on is off', async () => {
    await show(data);
    expect(titles()).toHaveLength(5);
    expect(screen.queryByRole('button', { name: 'Show all meetings' })).toBeNull();
  });

  it('a client alone shows that client only', async () => {
    setChoice({ client: 'client:acme', project: '' });
    await show(data);
    expect(titles()).toEqual(['Acme call', 'Acme site call', 'Acme other project']);
    expect(screen.getByText('Acme only')).toBeTruthy();
  });

  it('a project shows its meetings plus the client ones with no project', async () => {
    projectsStore.reset();
    projectsStore.apply({ projects: [siteCard] } as never);
    setChoice({ client: 'client:acme', project: 'acme/projects/site' });
    await show(data);
    expect(titles()).toEqual(['Acme call', 'Acme site call']);
  });

  it('never narrows while the project is not known yet (no line, nothing hidden)', async () => {
    projectsStore.reset();
    setChoice({ client: 'client:acme', project: 'acme/projects/site' });
    await show(data);
    expect(titles()).toHaveLength(5);
    expect(screen.queryByRole('button', { name: 'Show all meetings' })).toBeNull();
  });

  it('Show all lists everything, Back returns, and changing Working on resets it', async () => {
    setChoice({ client: 'client:acme', project: '' });
    await show(data);
    fireEvent.click(screen.getByRole('button', { name: 'Show all meetings' }));
    expect(titles()).toHaveLength(5);
    expect(screen.getByText('Showing all meetings')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Acme' }));
    expect(titles()).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Show all meetings' }));
    act(() => setChoice({ client: 'client:other', project: '' }));
    expect(titles()).toEqual(['Other call']);
    expect(screen.getByText('Other Ltd only')).toBeTruthy();
  });

  it('says so when nothing is left', async () => {
    setChoice({ client: 'client:acme', project: '' });
    await show({ ...data, meetings: [meeting({ id: 'c', client: other })] });
    expect(screen.getByText('No meetings coming up for Acme.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show all meetings' })).toBeTruthy();
  });

  it('never hides a call in progress or within the hour', async () => {
    setChoice({ client: 'client:acme', project: '' });
    await show({
      ...data,
      meetings: [
        meeting({ id: 'n', title: 'Next call', client: other, start: at(24, 10, 30), end: at(24, 11) }),
        meeting({ id: 'c', title: 'Later call', client: other }),
      ],
    });
    expect(titles()).toEqual(['Next call']);
    expect(screen.getByText('Acme only, plus calls now or soon')).toBeTruthy();
  });

  it('My projects does not narrow meetings', async () => {
    setChoice({ client: 'personal', project: '' });
    await show(data);
    expect(titles()).toHaveLength(5);
    expect(screen.queryByRole('button', { name: 'Show all meetings' })).toBeNull();
  });
});
