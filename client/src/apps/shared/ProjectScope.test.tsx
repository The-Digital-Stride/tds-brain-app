// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openPicker, pickerText, pickOption } from '../../test/pick.ts';
import { card, projectList } from '../projects/testing.ts';
import { doc, listing, SCOPES } from './testing.ts';

const store = vi.hoisted(() => ({
  newChat: vi.fn(),
  libraryVersion: 0,
  deleteFile: vi.fn(),
  hiddenFileIds: new Set<string>() as ReadonlySet<string>,
  fileDeleteBusy: false,
  heldFiles: [],
  boot: {
    prefs: { lastClient: null as string | null },
    clients: [
      { slug: 'acme', name: 'Acme Heating Ltd' },
      { slug: 'northwind', name: 'Northwind' },
    ],
  },
}));
const shell = vi.hoisted(() => ({ dispatch: vi.fn(), state: { panelOpen: false } }));
const api = vi.hoisted(() => ({
  libraryScopes: vi.fn(),
  library: vi.fn(),
  projects: vi.fn(),
  projectFiles: vi.fn(),
  libraryAll: vi.fn(),
}));
vi.mock('../../api.ts', () => ({ api }));
vi.mock('../../store.tsx', () => ({ useStore: () => store }));
vi.mock('../../shell/ShellProvider.tsx', () => ({
  useShell: () => ({ state: shell.state, dispatch: shell.dispatch, modes: {} }),
}));

const { LibraryBrowser } = await import('./LibraryBrowser.tsx');
const { DOCUMENTS } = await import('../documents/kind.tsx');
const { FilesSheet } = await import('../documents/FilesSheet.tsx');
const { docsStore } = await import('../documents/store.ts');

const { libraryScope } = await import('./store.ts');
const { ALL_SCOPE, libraryPickerOptions } = await import('./library.ts');
const { projectChoice, clientChoice } = await import('../../state/client-choice.ts');
const { projectsStore } = await import('../../state/projects.ts');

const rebuild = card({ client: 'acme', title: 'Rebuild' });
const rebuildKey = 'acme/website-rebuild';

const DATA = {
  status: 'ready' as const,
  message: null,
  retry: () => {},
  items: [doc({ id: 'x.a', title: 'Alpha', projects: [rebuildKey] as never })],
  order: ['Reports'],
  truncated: false,
  hiddenLinks: 0,
};

function host(over: { scope?: string; current?: ReturnType<typeof doc> | null } = {}) {
  return render(
    <LibraryBrowser
      spec={DOCUMENTS}
      view={{ query: '', layout: 'list', format: 'all', sort: 'newest', current: over.current ?? null }}
      onView={() => {}}
      data={DATA}
      onChoose={() => {}}
      pickers={{ scopes: SCOPES, scope: over.scope ?? 'client:acme', onScope: () => {} }}
    />,
  );
}

beforeEach(() => {
  projectsStore.reset();
  docsStore.reset();
  docsStore.reset();
  api.libraryScopes.mockResolvedValue(SCOPES);
  api.library.mockImplementation(async (scope: string) =>
    listing(scope, [doc({ id: `${scope}.d` })], ['Reports']),
  );
  api.libraryAll.mockResolvedValue({ files: [], total: 0, truncated: false });
  api.projects.mockResolvedValue(projectList([rebuild]));
  api.projectFiles.mockResolvedValue({ items: [doc({ id: 'p.d', title: 'Rebuild brief' })], hidden: 0 });
});
afterEach(() => {
  cleanup();
  projectChoice.set('');
  clientChoice.set('');
  libraryScope.set('');
  projectsStore.reset();
  vi.clearAllMocks();
});

describe('Working on a personal project', () => {
  it('moves the library to your own files, and leaves it there when Working on is cleared', () => {
    libraryScope.set('client:acme');
    projectChoice.set('personal/diary' as never);
    expect(libraryScope.get()).toBe('personal');
    projectChoice.set('');
    expect(libraryScope.get()).toBe('personal');
  });
});

describe('the libraries have no project filter of their own', () => {
  it('draws no Project picker, with or without Working on', async () => {
    projectChoice.set(rebuildKey as never);
    host();
    await act(async () => {});
    expect(screen.queryByRole('combobox', { name: 'Project' })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Library' })).toBeTruthy();
  });
});

describe('a file open outside Working on', () => {
  it('says so, and says nothing when the file is in the project', async () => {
    projectChoice.set(rebuildKey as never);
    const { unmount } = host({ current: doc({ projects: ['acme/other'] as never }) });
    expect(await screen.findByText('Showing a file outside Rebuild')).toBeTruthy();
    unmount();
    host({ current: doc({ projects: [rebuildKey] as never }) });
    await act(async () => {});
    expect(screen.queryByText(/Showing a file outside/)).toBeNull();
  });

  it('says nothing while the library is on another client than Working on', async () => {
    projectChoice.set(rebuildKey as never);
    host({ scope: 'client:northwind', current: doc({ projects: [] }) });
    await act(async () => {});
    expect(screen.queryByText(/Showing a file outside/)).toBeNull();
  });
});

describe('the library picker', () => {
  const optionTexts = () => screen.getAllByRole('option').map((o) => o.textContent ?? '');

  it('lists All work, then each client with its projects, then your own files', async () => {
    host();
    await act(async () => {});
    openPicker('Library');
    const rows = optionTexts().map((r) => r.replace(/, chosen$/, ''));
    expect(rows[0]).toBe('All work');
    // Acme: the whole client, then its project; then Northwind; then personal files (SCOPES has no shared place).
    expect(rows.indexOf('Whole client, Acme Heating Ltd')).toBeGreaterThan(0);
    expect(rows.indexOf('Rebuild, Acme Heating Ltd')).toBe(
      rows.indexOf('Whole client, Acme Heating Ltd') + 1,
    );
    expect(rows.indexOf('Whole client, Northwind')).toBeGreaterThan(
      rows.indexOf('Rebuild, Acme Heating Ltd'),
    );
    expect(rows.at(-1)).toBe('My personal files');
  });

  it('has the Shared places under their own heading, after your own files', () => {
    const shared = [...SCOPES, { id: 'shared:templates', name: 'Templates', kind: 'shared' as const }];
    const o = libraryPickerOptions(shared, [], store.boot.clients);
    expect(o.at(-1)).toMatchObject({ value: 'shared:templates', group: 'Shared' });
    expect(o.at(-2)).toMatchObject({ value: 'personal', group: 'My files' });
  });

  it('shows "Client · Project" when Working on holds a project on the library client', async () => {
    projectChoice.set(rebuildKey as never);
    host();
    await act(async () => {});
    expect(pickerText('Library')).toBe('Acme Heating Ltd · Rebuild');
  });

  it('shows the client alone otherwise, and All work on the All view', async () => {
    host({ scope: 'client:northwind' });
    await act(async () => {});
    expect(pickerText('Library')).toBe('Northwind');
    cleanup();
    host({ scope: ALL_SCOPE });
    await act(async () => {});
    expect(pickerText('Library')).toBe('All work');
  });

  it('a client makes it Working on alone; a project makes that Working on; All work turns it off', async () => {
    // Working on is off, so Files would open on All work: start on Acme.
    libraryScope.set('client:acme');
    render(<FilesSheet />);
    await waitFor(() => expect(docsStore.get().scope).toBe('client:acme'));
    pickOption('Library', 'Rebuild');
    expect(projectChoice.get()).toEqual({ client: 'client:acme', project: rebuildKey });
    expect(docsStore.get().scope).toBe('client:acme');
    pickOption('Library', 'Acme Heating Ltd');
    expect(projectChoice.get()).toEqual({ client: 'client:acme', project: '' });
    pickOption('Library', 'Northwind');
    expect(projectChoice.get()).toEqual({ client: 'client:northwind', project: '' });
    expect(docsStore.get().scope).toBe('client:northwind');
    pickOption('Library', 'All work');
    expect(projectChoice.get()).toEqual({ client: '', project: '' });
    expect(docsStore.get().scope).toBe(ALL_SCOPE);
  });

  it('your own files leave Working on as it is, with no line about it', async () => {
    projectChoice.set(rebuildKey as never);
    // Working on is off, so Files would open on All work: start on Acme.
    libraryScope.set('client:acme');
    render(<FilesSheet />);
    await waitFor(() => expect(docsStore.get().scope).toBe('client:acme'));
    pickOption('Library', 'My personal files');
    expect(docsStore.get().scope).toBe('personal');
    expect(projectChoice.get()).toEqual({ client: 'client:acme', project: rebuildKey });
    expect(screen.queryByText(/Outside Working on/)).toBeNull();
    expect(screen.queryByText(/only ·/)).toBeNull();
    expect(pickerText('Library')).toBe('My personal files');
  });

  it('clearing Working on from the top bar moves the library to All work', async () => {
    projectChoice.set(rebuildKey as never);
    // Working on is off, so Files would open on All work: start on Acme.
    libraryScope.set('client:acme');
    render(<FilesSheet />);
    await waitFor(() => expect(docsStore.get().scope).toBe('client:acme'));
    act(() => {
      projectChoice.set('');
      clientChoice.set('');
    });
    await waitFor(() => expect(docsStore.get().scope).toBe(ALL_SCOPE));
    await waitFor(() => expect(api.libraryAll).toHaveBeenCalled());
  });

  it('clearing Working on leaves your own files where they are', async () => {
    projectChoice.set(rebuildKey as never);
    // Working on is off, so Files would open on All work: start on Acme.
    libraryScope.set('client:acme');
    render(<FilesSheet />);
    await waitFor(() => expect(docsStore.get().scope).toBe('client:acme'));
    pickOption('Library', 'My personal files');
    act(() => {
      projectChoice.set('');
      clientChoice.set('');
    });
    await act(async () => {});
    expect(docsStore.get().scope).toBe('personal');
  });
});

describe('the All work view', () => {
  const north = doc({ id: 'client:northwind.d1', title: 'North plan', modified: '2026-11-04T10:00:00.000Z' });
  const acme = doc({ id: 'client:acme.d1', title: 'Acme audit', modified: '2026-11-05T10:00:00.000Z' });
  const all = (over: Record<string, unknown> = {}) => ({
    files: [
      { item: acme, scope: SCOPES[1] },
      { item: north, scope: SCOPES[2] },
    ],
    total: 2,
    truncated: false,
    ...over,
  });

  it('lists every client through api.libraryAll in one card each, with no Upload', async () => {
    api.libraryAll.mockResolvedValue(all());
    docsStore.set({ scope: ALL_SCOPE });
    render(<FilesSheet />);
    // A card's heading is its name and its count (the shared Fold); the card itself is named for the client.
    expect(await screen.findByRole('heading', { name: /^Acme Heating Ltd\s*1$/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /^Northwind\s*1$/ })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Acme Heating Ltd' })).toBeTruthy();
    expect(screen.getByText('Acme audit')).toBeTruthy();
    expect(screen.getByText('North plan')).toBeTruthy();
    expect(api.library).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Upload/ })).toBeNull();
    expect(screen.queryByText(/Showing the newest/)).toBeNull();
  });

  it('says so when the list was cut, or some places were not ready', async () => {
    api.libraryAll.mockResolvedValue(all({ total: 912, truncated: true, partial: true }));
    docsStore.set({ scope: ALL_SCOPE });
    render(<FilesSheet />);
    expect(await screen.findByText(/Showing the newest 2 files of 912/)).toBeTruthy();
    expect(screen.getByText(/Some places were still loading/)).toBeTruthy();
  });
});

describe('Working on Acme · Rebuild, browsing another client', () => {
  it("leaves Working on alone and shows that client's whole library, not narrowed", async () => {
    projectChoice.set(rebuildKey as never);
    render(<FilesSheet />);
    // On Acme the library is narrowed to the project.
    await waitFor(() => expect(api.projectFiles).toHaveBeenCalledWith(rebuildKey, 'document'));
    expect(docsStore.get().scope).toBe('client:acme');

    act(() => docsStore.set({ scope: 'client:northwind' }));
    expect(projectChoice.get()).toEqual({ client: 'client:acme', project: rebuildKey });
    expect(docsStore.get().scope).toBe('client:northwind');
    await waitFor(() => expect(api.library).toHaveBeenCalledWith('client:northwind'));
    expect(screen.queryByText(/Outside Working on/)).toBeNull();
    expect(screen.queryByText(/only ·/)).toBeNull();
  });
});
