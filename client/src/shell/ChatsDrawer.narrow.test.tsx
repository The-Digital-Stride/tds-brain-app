// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ sessions: null as { live: unknown[]; past: unknown[] } | null }));
vi.mock('../store.tsx', () => ({
  useStore: () => ({
    sessions: store.sessions,
    boot: {
      clients: [
        { slug: 'acme', name: 'Acme Heating' },
        { slug: 'other', name: 'Other Ltd' },
      ],
      prefs: { favouriteChats: [] },
    },
    heldChats: [],
    toggleFavouriteChat: vi.fn(),
    newChat: vi.fn(),
    openChat: vi.fn(),
    openPast: vi.fn(),
    requestClose: vi.fn(),
    holdDeletePastChat: vi.fn(),
    undoDeletePastChat: vi.fn(),
    pauseChatDelete: vi.fn(),
    resumeChatDelete: vi.fn(),
    activeChat: { kind: 'new', key: 1 },
    view: 'home',
  }),
}));
vi.mock('./ShellProvider.tsx', () => ({
  useShell: () => ({ dispatch: vi.fn(), modes: { drawerOverlays: false } }),
}));
vi.mock('../state/projects.ts', async (orig) => ({
  ...(await orig<typeof import('../state/projects.ts')>()),
  useProjects: () => ({
    list: {
      projects: [
        {
          key: 'acme/projects/site',
          title: 'Site',
          slug: 'site',
          client: 'acme',
          space: 'client',
          archived: false,
          movedFrom: ['old/projects/site'],
        },
        {
          key: 'personal/projects/diary',
          title: 'Diary',
          slug: 'diary',
          client: null,
          space: 'personal',
          archived: false,
        },
      ],
    },
  }),
}));

const { ChatsDrawer } = await import('./ChatsDrawer.tsx');
const { setChoice } = await import('../state/client-choice.ts');
const { showAllStore } = await import('../state/place-fit.ts');

const past = (id: string, title: string, client: string | null, project: string | null) => ({
  sdkSessionId: id,
  title,
  summary: '',
  lastModified: '2026-12-04T09:00:00.000Z',
  client,
  project,
});
const live = {
  id: 'l1',
  sdkSessionId: null,
  title: 'Running chat',
  client: 'other',
  project: null,
  state: 'working',
};

beforeEach(() => {
  setChoice({ client: 'client:acme', project: '' });
  showAllStore.reset();
  store.sessions = {
    live: [live],
    past: [
      past('p1', 'Acme quote', 'acme', null),
      past('p2', 'Site chat', 'acme', 'acme/projects/site'),
      past('p3', 'Other chat', 'other', null),
      past('p4', 'Loose chat', null, null),
      past('p5', 'Moved chat', 'old', 'old/projects/site'),
      past('p6', 'Diary chat', null, 'personal/projects/diary'),
    ],
  };
});
afterEach(() => {
  cleanup();
  setChoice({ client: '', project: '' });
});

const earlier = () => fireEvent.click(screen.getByRole('radio', { name: 'Earlier' }));
const rows = () =>
  Array.from(document.querySelectorAll('[data-past-open]')).map((e) => (e as HTMLElement).dataset.pastOpen);

describe('Chats drawer follows Working on', () => {
  it('never hides open chats', () => {
    render(<ChatsDrawer />);
    expect(screen.getByText('Running chat')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Show all chats/ })).toBeNull();
  });

  it('narrows Earlier to the client, following a moved project', () => {
    render(<ChatsDrawer />);
    earlier();
    expect(rows().sort()).toEqual(['p1', 'p2', 'p5']);
    expect(screen.getByText('Acme Heating only')).toBeTruthy();
  });

  it('a project keeps its chats and the client ones with no project', () => {
    setChoice({ client: 'client:acme', project: 'acme/projects/site' });
    render(<ChatsDrawer />);
    earlier();
    expect(rows().sort()).toEqual(['p1', 'p2', 'p5']);
  });

  it('My projects keeps only personal-project chats', () => {
    setChoice({ client: 'personal', project: '' });
    render(<ChatsDrawer />);
    earlier();
    expect(rows()).toEqual(['p6']);
  });

  it('Show all lists every chat; changing Working on narrows again', () => {
    render(<ChatsDrawer />);
    earlier();
    fireEvent.click(screen.getByRole('button', { name: 'Show all chats' }));
    expect(rows()).toHaveLength(6);
    expect(screen.getByRole('button', { name: 'Back to Acme Heating' })).toBeTruthy();
    expect(showAllStore.get('chats')).toBe(true);
    setChoice({ client: 'client:other', project: '' });
    expect(showAllStore.get('chats')).toBe(false);
  });

  it('says so when no earlier chat fits', () => {
    setChoice({ client: 'client:acme', project: '' });
    store.sessions = { live: [], past: [past('p3', 'Other chat', 'other', null)] };
    render(<ChatsDrawer />);
    earlier();
    expect(screen.getByText('No earlier chats saved for Acme Heating.')).toBeTruthy();
  });
});
