// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pickOption } from '../../test/pick.ts';
import { card, projectList } from '../projects/testing.ts';
import { doc, item, listing, SCOPES } from './testing.ts';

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
}));
vi.mock('../../api.ts', () => ({ api }));
vi.mock('../../store.tsx', () => ({ useStore: () => store }));
vi.mock('../../shell/ShellProvider.tsx', () => ({
  useShell: () => ({ state: shell.state, dispatch: shell.dispatch, modes: {} }),
}));

const { LibraryBrowser } = await import('./LibraryBrowser.tsx');
const { DOCUMENTS } = await import('../documents/kind.tsx');
const { DocumentsSheet } = await import('../documents/DocumentsSheet.tsx');
const { ImagesSheet } = await import('../images/ImagesSheet.tsx');
const { docsStore } = await import('../documents/store.ts');
const { imagesStore } = await import('../images/store.ts');
const { libraryScope } = await import('./store.ts');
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
  imagesStore.reset();
  api.libraryScopes.mockResolvedValue(SCOPES);
  api.library.mockImplementation(async (scope: string) =>
    listing(scope, [doc({ id: `${scope}.d` })], ['Reports']),
  );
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

describe('the line that says what narrows the library', () => {
  it('says "{label} only · Clear" while Working on holds a project, and Clear is the chip clear', async () => {
    projectChoice.set(rebuildKey as never);
    host();
    expect(await screen.findByText(/only ·/)).toBeTruthy();
    expect(screen.getByText(/Acme Heating Ltd · Rebuild only/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Clear / }));
    expect(projectChoice.get()).toEqual({ client: '', project: '' });
    expect(screen.queryByText(/only ·/)).toBeNull();
  });

  it('puts the keyboard on the chip when Clear (which leaves with its line) is pressed', async () => {
    const chip = document.createElement('button');
    chip.id = 'working-on';
    document.body.append(chip);
    try {
      projectChoice.set(rebuildKey as never);
      host();
      const clear = await screen.findByRole('button', { name: /^Clear / });
      clear.focus();
      fireEvent.click(clear);
      expect(screen.queryByRole('button', { name: /^Clear / })).toBeNull();
      expect(document.activeElement).toBe(chip);
    } finally {
      chip.remove();
    }
  });

  it('says nothing for a client alone, or when Working on is off', async () => {
    projectChoice.set('' as never);
    clientChoice.set('client:acme');
    host();
    await act(async () => {});
    expect(screen.queryByText(/only ·/)).toBeNull();
    expect(screen.queryByText(/Outside Working on/)).toBeNull();
    clientChoice.set('');
    await act(async () => {});
    expect(screen.queryByText(/Outside Working on/)).toBeNull();
  });
});

describe('picking a client in the library box', () => {
  it('makes that client Working on; the same client keeps the project; your own files leave it be', async () => {
    projectChoice.set(rebuildKey as never);
    render(<DocumentsSheet />);
    await waitFor(() => expect(docsStore.get().scope).toBe('client:acme'));
    pickOption('Library', 'Acme Heating Ltd');
    expect(projectChoice.get()).toEqual({ client: 'client:acme', project: rebuildKey });
    pickOption('Library', 'My personal files');
    expect(projectChoice.get()).toEqual({ client: 'client:acme', project: rebuildKey });
    expect(await screen.findByText(/Outside Working on/)).toBeTruthy();
    pickOption('Library', 'Northwind');
    expect(projectChoice.get()).toEqual({ client: 'client:northwind', project: '' });
    expect(docsStore.get().scope).toBe('client:northwind');
    await waitFor(() => expect(screen.queryByText(/Outside Working on/)).toBeNull());
  });
});

describe('Working on Acme · Rebuild, browsing another client', () => {
  it('leaves Working on alone, Images follows, and Back restores Acme', async () => {
    projectChoice.set(rebuildKey as never);
    render(<DocumentsSheet />);
    // On Acme the library is narrowed to the project.
    await waitFor(() => expect(api.projectFiles).toHaveBeenCalledWith(rebuildKey, 'document'));
    expect(docsStore.get().scope).toBe('client:acme');

    act(() => docsStore.set({ scope: 'client:northwind' }));
    // Working on is unchanged and Images follows to the other client.
    expect(projectChoice.get()).toEqual({ client: 'client:acme', project: rebuildKey });
    expect(imagesStore.get().scope).toBe('client:northwind');
    // The whole library of the other client, not narrowed.
    await waitFor(() => expect(api.library).toHaveBeenCalledWith('client:northwind'));
    api.projectFiles.mockClear();
    expect(await screen.findByText(/Outside Working on/)).toBeTruthy();
    expect(screen.queryByText(/only ·/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Back to Acme Heating Ltd' }));
    expect(docsStore.get().scope).toBe('client:acme');
    expect(imagesStore.get().scope).toBe('client:acme');
    expect(projectChoice.get()).toEqual({ client: 'client:acme', project: rebuildKey });
    await waitFor(() => expect(api.projectFiles).toHaveBeenCalledWith(rebuildKey, 'document'));
    expect(screen.queryByText(/Outside Working on/)).toBeNull();
  });

  it('Images shows the same line when its library is outside Working on', async () => {
    projectChoice.set(rebuildKey as never);
    render(<ImagesSheet />);
    await act(async () => {});
    act(() => imagesStore.set({ scope: 'client:northwind' }));
    expect(await screen.findByText(/Outside Working on/)).toBeTruthy();
    expect(projectChoice.get().project).toBe(rebuildKey);
    expect(docsStore.get().scope).toBe('client:northwind');
  });

  it('clearing Working on leaves the library where it is', async () => {
    projectChoice.set(rebuildKey as never);
    render(<DocumentsSheet />);
    await waitFor(() => expect(docsStore.get().scope).toBe('client:acme'));
    act(() => projectChoice.set(''));
    await act(async () => {});
    expect(docsStore.get().scope).toBe('client:acme');
    expect(item()).toBeTruthy();
  });
});
