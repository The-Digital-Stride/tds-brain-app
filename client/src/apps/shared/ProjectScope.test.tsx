// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  deleteFile: vi.fn(),
  hiddenFileIds: new Set<string>() as ReadonlySet<string>,
  fileDeleteBusy: false,
  heldFiles: [],
  boot: { prefs: { lastClient: null as string | null }, clients: [] },
}));
vi.mock('../../store.tsx', () => ({ useStore: () => store }));
const api = vi.hoisted(() => ({ projects: vi.fn() }));
vi.mock('../../api.ts', () => ({ api }));

const { LibraryBrowser } = await import('./LibraryBrowser.tsx');
const { DOCUMENTS } = await import('../documents/kind.tsx');
const { doc, SCOPES } = await import('./testing.ts');
const { projectChoice, clientChoice, droppedProject } = await import('../../state/client-choice.ts');
const { projectsStore } = await import('../../state/projects.ts');
const { ShellContext } = await import('../../shell/shell-context.ts');
const { ProjectDroppedNotice } = await import('./parts.tsx');

const card = (key: string, client: string | null, title: string) => ({
  key,
  space: client === null ? 'personal' : 'client',
  slug: key.split('/')[1],
  client,
  folder: `clients/${client}/projects/${key.split('/')[1]}`,
  archived: false,
  status: 'active',
  title,
});

const DATA = {
  status: 'ready' as const,
  message: null,
  retry: () => {},
  items: [doc({ id: 'x.a', title: 'Alpha', projects: ['acme/site'] as never })],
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
      pickers={{
        scopes: SCOPES,
        scope: over.scope ?? 'client:acme',
        onScope: () => {},
        project: '',
        onProject: () => {},
      }}
    />,
  );
}

beforeEach(() => {
  projectsStore.reset();
  api.projects.mockResolvedValue({
    projects: [
      card('acme/site', 'acme', 'Acme site'),
      card('northwind/shop', 'northwind', 'Northwind shop'),
      card('personal/diary', null, 'My diary'),
    ],
    duplicates: [],
  });
});
afterEach(() => {
  cleanup();
  projectChoice.set('');
  clientChoice.set('');
  droppedProject.dismiss();
  projectsStore.reset();
});

const optionsOf = async () => {
  fireEvent.click(await screen.findByRole('combobox', { name: 'Project' }));
  return screen.getAllByRole('option').map((o) => o.textContent);
};

describe('the libraries project filter', () => {
  it("lists only the current client's projects", async () => {
    host();
    const options = await optionsOf();
    expect(options.some((o) => o?.includes('Acme site'))).toBe(true);
    expect(options.some((o) => o?.includes('Northwind shop'))).toBe(false);
    expect(options.some((o) => o?.includes('My diary'))).toBe(false);
  });

  it('lists only personal projects in the personal library', async () => {
    host({ scope: 'personal' });
    const options = await optionsOf();
    expect(options.some((o) => o?.includes('My diary'))).toBe(true);
    expect(options.some((o) => o?.includes('Acme site'))).toBe(false);
  });
});

describe('a file open outside Working on', () => {
  it('says so, and says nothing when the file is in the project', async () => {
    projectChoice.set('acme/site' as never);
    const { unmount } = host({ current: doc({ projects: ['acme/other'] as never }) });
    expect(await screen.findByText('Showing a file outside Acme site')).toBeTruthy();
    unmount();
    host({ current: doc({ projects: ['acme/site'] as never }) });
    await act(async () => {});
    expect(screen.queryByText(/Showing a file outside/)).toBeNull();
  });
});

describe('the Undo after a project is dropped', () => {
  it('is not shown by a screen mounted after the Undo window; a fresh drop is', async () => {
    projectChoice.set('acme/site' as never);
    const t0 = Date.now();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(t0);
    act(() => clientChoice.set('client:northwind'));
    now.mockReturnValue(t0 + 10_001);
    host();
    await act(async () => {});
    expect(screen.queryByText('Working on Acme site cleared.')).toBeNull();
    expect(screen.queryByRole('button', { name: /Undo clearing/ })).toBeNull();
    cleanup();
    droppedProject.dismiss();
    projectChoice.set('acme/site' as never);
    now.mockReturnValue(t0 + 20_000);
    act(() => clientChoice.set('client:northwind'));
    now.mockReturnValue(t0 + 21_000);
    host();
    expect((await screen.findAllByText('Working on Acme site cleared.')).length).toBeGreaterThan(0);
    now.mockRestore();
  });

  it('gives the full time again after a hold is released, like every undo line', async () => {
    projectChoice.set('acme/site' as never);
    const t0 = Date.now();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(t0);
    host();
    await act(async () => {});
    act(() => clientChoice.set('client:northwind'));
    const undo = await screen.findByRole('button', { name: 'Undo clearing Working on Acme site' });
    const strip = undo.closest('.undo-strips')?.firstElementChild as HTMLElement;
    now.mockReturnValue(t0 + 5_000);
    fireEvent.mouseEnter(strip);
    fireEvent.pointerEnter(strip);
    now.mockReturnValue(t0 + 12_000);
    fireEvent.mouseLeave(strip);
    fireEvent.pointerLeave(strip);
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Undo clearing Working on Acme site' })).not.toBeNull();
    now.mockRestore();
  });

  it('holds while the file viewer is open, and gives the full time again when it closes', async () => {
    projectChoice.set('acme/site' as never);
    const t0 = Date.now();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(t0);
    const withViewer = (open: boolean) => (
      <ShellContext.Provider value={{ state: { viewer: open ? {} : null } } as never}>
        <ProjectDroppedNotice />
      </ShellContext.Provider>
    );
    const view = render(withViewer(true));
    act(() => clientChoice.set('client:northwind'));
    now.mockReturnValue(t0 + 30_000);
    view.rerender(withViewer(true));
    expect(screen.queryByRole('button', { name: /Undo clearing/ })).not.toBeNull();
    view.rerender(withViewer(false));
    await act(async () => {});
    expect(screen.queryByRole('button', { name: /Undo clearing/ })).not.toBeNull();
    now.mockRestore();
  });

  it('shows in the library sheet and Undo brings the project back', async () => {
    projectChoice.set('acme/site' as never);
    host();
    await act(async () => {});
    act(() => clientChoice.set('client:northwind'));
    expect((await screen.findAllByText('Working on Acme site cleared.')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Undo clearing Working on Acme site' }));
    expect(projectChoice.get()).toEqual({ client: 'client:acme', project: 'acme/site' });
  });
});
