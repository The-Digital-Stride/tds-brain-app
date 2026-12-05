// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROUTES } from '../../../../shared/contract.ts';
import { doc, item, listing, SCOPES } from '../shared/testing.ts';

const store = vi.hoisted(() => ({
  newChat: vi.fn(),
  libraryVersion: 0,
  deleteFile: vi.fn(),
  undoDeleteFile: vi.fn(),
  heldFiles: [] as { id: string; title: string; phase: 'waiting' | 'sending' }[],
  hiddenFileIds: new Set<string>() as ReadonlySet<string>,
  fileDeleteBusy: false,
  boot: { prefs: { lastClient: null as string | null } },
}));
const shell = vi.hoisted(() => ({ dispatch: vi.fn(), state: { panelOpen: false } }));
const api = vi.hoisted(() => ({ libraryScopes: vi.fn(), library: vi.fn(), libraryText: vi.fn() }));
vi.mock('../../api.ts', () => ({ api }));
vi.mock('../../store.tsx', () => ({ useStore: () => store }));
vi.mock('../../shell/ShellProvider.tsx', () => ({
  useShell: () => ({ state: shell.state, dispatch: shell.dispatch, modes: {} }),
}));

const { FilesSheet } = await import('./FilesSheet.tsx');
const { FilesPanel } = await import('./FilesPanel.tsx');
const { docsStore, showFileType } = await import('./store.ts');
const { libraryScope } = await import('../shared/store.ts');

const audit = doc({
  id: 'client:acme.d1',
  title: 'Google Ads audit',
  name: 'audit.pdf',
  modified: '2026-09-15T09:00:00.000Z',
});
const lead = doc({
  id: 'client:acme.d2',
  title: 'Lead quality',
  name: 'lead.pdf',
  modified: '2026-11-03T09:00:00.000Z',
  view: 'pdf',
  thumb: true,
});
const plan = doc({
  id: 'client:acme.d3',
  group: 'Plans',
  format: 'doc',
  ext: 'md',
  title: 'Winter boiler campaign',
  name: 'winter.md',
  path: 'clients/acme/plans/winter.md',
  bytes: 3000,
  modified: '2026-10-28T09:00:00.000Z',
  view: 'text',
});
const prices = doc({
  id: 'client:acme.d4',
  group: 'Plans',
  format: 'sheet',
  ext: 'xlsx',
  title: 'Winter budget split',
  name: 'split.xlsx',
  path: 'clients/acme/plans/split.xlsx',
  modified: '2026-10-21T09:00:00.000Z',
});
const page = doc({
  id: 'client:acme.d5',
  group: 'Plans',
  format: 'doc',
  ext: 'html',
  title: 'Explainer',
  name: 'explainer.html',
  path: 'clients/acme/plans/explainer.html',
  modified: '2026-10-01T09:00:00.000Z',
  view: 'page',
});
const picture = item({ id: 'client:acme.i1', group: 'Brand' });

beforeEach(() => {
  docsStore.reset();
  // Working on is off here: a fresh Files opens on All work, so these cases start on Acme's library.
  libraryScope.set('client:acme');
  store.libraryVersion = 0;
  store.heldFiles = [];
  store.hiddenFileIds = new Set();
  store.fileDeleteBusy = false;
  store.boot.prefs.lastClient = null;
  shell.state = { panelOpen: false };
  api.libraryScopes.mockResolvedValue(SCOPES);
  api.library.mockImplementation(async (scope: string) =>
    listing(scope, [audit, lead, plan, prices, page, picture], ['Reports', 'Plans', 'Brand']),
  );
  api.libraryText.mockResolvedValue({ text: '# Hello\n\nSome *words*.', truncated: false });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const card = (name: string) => screen.findByRole('region', { name });
const titles = (region: HTMLElement) =>
  [...region.querySelectorAll('.line-title')].map((el) => el.textContent);

describe('FilesSheet', () => {
  it('lists pictures and documents by card, with type, size and a changed date on each document row', async () => {
    render(<FilesSheet />);
    expect((await card('Reports')).textContent).toContain('2');
    expect(screen.getByRole('heading', { level: 2, name: 'Files in Acme Heating Ltd' })).toBeTruthy();
    expect(screen.getByText(/^6 files, /)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Brand' })).toBeTruthy();
    const row = screen.getByRole('button', { name: /^Google Ads audit/ });
    expect(row.textContent).toContain('PDF, 840 KB');
    expect(row.querySelector('.lib-type')?.textContent).toBe('PDF');
    expect(row.querySelector('.line-meta')?.textContent).toBe('PDF, 840 KB');
    expect(row.textContent).toContain('Changed 15 Sep 2026');
    expect(row.textContent).not.toMatch(/Final|By |Draft/);
    expect(row.querySelector('.line-title')?.getAttribute('title')).toBe('audit.pdf');
  });

  it('has seven type tabs, counted by what each file is, and the search hint', async () => {
    render(<FilesSheet />);
    await card('Reports');
    expect(screen.getByLabelText('Search files').getAttribute('placeholder')).toBe('Search by name');
    expect(screen.getAllByRole('radio', { name: /, \d+$/ }).map((r) => r.textContent)).toEqual([
      'All, 6',
      'Images, 1',
      'PDFs, 2',
      'Docs, 2',
      'Sheets, 1',
      'Decks, 0',
      'Links, 0',
    ]);
    expect(screen.getByRole('radio', { name: 'PDFs, 2' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Docs, 2' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Sheets, 1' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Decks, 0' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Sheets, 1' }));
    expect(screen.getByText(/^1 file, /)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Decks, 0' }));
    expect(screen.getByText('No files match. Try another search or tab.')).toBeTruthy();
  });

  it('lists the newest first, or A to Z', async () => {
    render(<FilesSheet />);
    const reports = await card('Reports');
    expect(titles(reports)).toEqual(['Lead quality', 'Google Ads audit']);
    fireEvent.click(screen.getByRole('radio', { name: 'A to Z' }));
    expect(titles(reports)).toEqual(['Google Ads audit', 'Lead quality']);
  });

  it('searches the title, the file name and the card', async () => {
    render(<FilesSheet />);
    await card('Reports');
    const search = screen.getByLabelText('Search files');
    fireEvent.change(search, { target: { value: 'split.xlsx' } });
    expect(screen.getByText(/^1 file, /)).toBeTruthy();
    fireEvent.change(search, { target: { value: 'plans winter' } });
    expect(screen.getByText(/^2 files, /)).toBeTruthy();
  });

  it('has the Library picker with each client, then My files, and shows the failure with Try again', async () => {
    api.libraryScopes.mockRejectedValueOnce(new Error('Could not reach TDS Cortex.'));
    render(<FilesSheet />);
    expect(await screen.findByText('Could not reach TDS Cortex.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await card('Reports');
    fireEvent.click(screen.getByRole('combobox', { name: 'Library' }));
    expect(
      screen
        .getAllByRole('group')
        .map((g) => document.getElementById(g.getAttribute('aria-labelledby') ?? '')?.textContent),
    ).toEqual(['Acme Heating Ltd', 'Northwind', 'My files']);
  });

  it('says so when the library has no files', async () => {
    api.library.mockResolvedValue(listing('client:acme', []));
    render(<FilesSheet />);
    expect(
      await screen.findByText("Nothing here yet. Files saved in this library's folders will appear here."),
    ).toBeTruthy();
  });

  it('choosing a document marks it current and opens the panel', async () => {
    render(<FilesSheet />);
    await card('Reports');
    const row = screen.getByRole('button', { name: /^Lead quality/ });
    fireEvent.click(row);
    expect(row.getAttribute('aria-current')).toBe('true');
    expect(shell.dispatch).toHaveBeenCalledWith({ type: 'set-panel', open: true });
    expect(docsStore.get().current?.id).toBe(lead.id);
  });
  it('ticks documents as well as pictures, with a bar that starts a chat naming each path', async () => {
    render(<FilesSheet />);
    await card('Plans');
    expect(screen.getAllByRole('checkbox')).toHaveLength(6);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Winter boiler campaign' }));
    const bar = screen.getByRole('group', { name: 'Selected files' });
    expect(within(bar).getByText('1 file selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select acme-logo.png' }));
    expect(within(bar).getByText('2 files selected')).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: 'Ask Claude about them' }));
    expect(store.newChat).toHaveBeenCalledWith({
      draft: `Help me with these 2 files:\n- ${plan.path}\n- ${picture.path}`,
    });
    // A tab or a search that hides part of the selection says so.
    fireEvent.click(screen.getByRole('radio', { name: 'Docs, 2' }));
    expect(within(bar).getByText('2 files selected, 1 hidden by your search or tab')).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: 'Clear selection' }));
    expect(screen.queryByRole('group', { name: 'Selected files' })).toBeNull();
  });

  it('ticks a saved link too', async () => {
    const saved = {
      ...page,
      id: 'client:acme.d8',
      title: 'Staging login',
      link: {
        url: 'https://staging.example.com/login',
        title: 'Staging login',
        note: '',
        added: '2026-11-30',
        type: 'staging',
      },
    } as typeof page;
    api.library.mockImplementation(async (scope: string) => listing(scope, [page, saved], ['Plans']));
    render(<FilesSheet />);
    await card('Plans');
    fireEvent.click(screen.getByRole('radio', { name: 'Links, 1' }));
    const tick = screen.getByRole('checkbox', { name: 'Select Staging login' });
    // The tick comes first in the row, so the keyboard meets it before the link and its Edit button.
    const row = tick.closest('li') as HTMLElement;
    const focusable = [...row.querySelectorAll('input, a, button')];
    expect(focusable[0]).toBe(tick);
    fireEvent.click(tick);
    expect(
      within(screen.getByRole('group', { name: 'Selected files' })).getByText('1 file selected'),
    ).toBeTruthy();
  });
  it('Open on a row shows the document in the viewer drawer; one the app cannot show has no Open', async () => {
    render(<FilesSheet />);
    await card('Plans');
    expect(screen.queryByRole('button', { name: 'Open Winter budget split' })).toBeNull();
    // Its row keeps the same room at the end, so the dates still line up.
    const split = screen.getByRole('button', { name: /^Winter budget split/ }).closest('li') as HTMLElement;
    expect(split.querySelector('.lib-view-gap')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open Winter boiler campaign' }));
    expect(docsStore.get().current).toBe(plan);
    expect(shell.dispatch).toHaveBeenCalledWith({
      type: 'open-viewer',
      viewer: { item: plan, place: 'Acme Heating Ltd' },
    });
    // The list stays: the drawer slides over it.
    expect(screen.getByRole('region', { name: 'Plans' })).toBeTruthy();
  });
  it('opens as a list; Grid shows each document as a tile with its page picture, or its icon', async () => {
    const { container } = render(<FilesSheet />);
    await card('Reports');
    expect(container.querySelector('.files')?.getAttribute('data-layout')).toBe('list');
    expect(container.querySelector('.img-tile')).toBeNull();
    // Document rows keep the small icon box and ask for no pictures.
    expect(screen.getByRole('button', { name: /^Lead quality/ }).querySelector('img')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Grid' }));
    expect(container.querySelector('.files')?.getAttribute('data-layout')).toBe('grid');
    const tile = screen.getByRole('button', { name: /^Lead quality/ }).closest('.img-tile') as HTMLElement;
    // A page tile is portrait (its own class); a picture's tile stays landscape.
    expect(tile.classList.contains('doc-tile')).toBe(true);
    expect(
      screen
        .getByRole('button', { name: /^acme-logo\.png/ })
        .closest('.img-tile')
        ?.classList.contains('doc-tile'),
    ).toBe(false);
    const img = tile.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(
      `/api/library/thumb/${encodeURIComponent(lead.id)}?w=320&v=${encodeURIComponent(lead.modified)}`,
    );
    expect(tile.textContent).toContain('PDF, 840 KB');
    expect(tile.querySelector('.lib-tile-pic > .lib-type')?.textContent).toBe('PDF');
    const note = screen
      .getByRole('button', { name: /^Winter boiler campaign/ })
      .closest('.img-tile') as HTMLElement;
    expect(note.querySelector('img')).toBeNull();
    expect(note.querySelector('.img-thumb[data-plain="true"] svg.icon')).not.toBeNull();
    // A tile has Open too, for a document the app can show.
    fireEvent.click(within(tile).getByRole('button', { name: 'Open Lead quality' }));
    expect(docsStore.get().current).toBe(lead);
    expect(shell.dispatch).toHaveBeenCalledWith({
      type: 'open-viewer',
      viewer: { item: lead, place: 'Acme Heating Ltd' },
    });
  });
});

describe('FilesPanel', () => {
  it('shows the page picture above the title when there is one, and the icon if it fails', () => {
    docsStore.set({ current: lead });
    const { container } = render(<FilesPanel />);
    const img = container.querySelector('.lib-preview img') as HTMLImageElement;
    expect(img.getAttribute('alt')).toBe('Preview of Lead quality');
    expect(img.getAttribute('src')).toContain('w=320');
    expect(screen.getByRole('heading', { level: 3, name: 'Lead quality' })).toBeTruthy();
    expect(screen.getByText('lead.pdf')).toBeTruthy();
    fireEvent.error(img);
    expect(container.querySelector('.lib-preview img')).toBeNull();
    expect(container.querySelector('.lib-preview svg.icon')).not.toBeNull();
  });

  it('asks for a choice until a document is chosen', () => {
    render(<FilesPanel />);
    expect(screen.getByText('Choose a file to see its details.')).toBeTruthy();
  });

  it('shows a cover card and the facts the file holds, with no sketch, tags or status', () => {
    docsStore.set({ current: plan });
    const { container } = render(<FilesPanel />);
    expect(screen.getByRole('heading', { level: 3, name: 'Winter boiler campaign' })).toBeTruthy();
    expect(screen.getByText('winter.md')).toBeTruthy();
    // No picture of a note: the format's icon stands in, in the preview box.
    expect(container.querySelector('.lib-preview .img-thumb[data-plain="true"] svg.icon')).not.toBeNull();
    expect(container.querySelector('.lib-preview img')).toBeNull();
    expect(container.querySelector('.doc-sketch')).toBeNull();
    expect(screen.getByText('Markdown')).toBeTruthy();
    expect(screen.getByText('3 KB')).toBeTruthy();
    expect(screen.getByText('Plans')).toBeTruthy();
    expect(screen.getByText('28 Oct 2026')).toBeTruthy();
    expect(screen.getByText('clients/acme/plans/winter.md')).toBeTruthy();
    for (const gone of ['Status', 'Length', 'Updated', 'Contents', 'Goes with', 'Tags']) {
      expect(screen.queryByText(gone)).toBeNull();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Ask Claude about it' }));
    expect(store.newChat).toHaveBeenCalledWith({
      draft: 'Help me with this file: clients/acme/plans/winter.md',
    });
  });

  it('has no Open for a file the app cannot open, but can still download it', () => {
    docsStore.set({ current: audit });
    render(<FilesPanel />);
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
    const save = screen.getByRole('link', { name: `Download ${audit.name}` });
    expect(save.getAttribute('href')).toBe(ROUTES.libraryFile(audit.id));
    expect(save.getAttribute('download')).toBe(audit.name);
  });
});

describe('a claude.ai artifact among the documents', () => {
  const artifactPage = {
    ...page,
    id: 'client:acme.d6',
    title: 'Campaign page',
    artifact: {
      url: 'https://claude.ai/artifact/AbC123',
      copied: '2026-11-23',
      kind: 'copy',
      partial: false,
    },
  } as typeof page;

  it('says "from claude.ai" in the row, and only for an artifact', async () => {
    api.library.mockImplementation(async (scope: string) => listing(scope, [page, artifactPage], ['Plans']));
    render(<FilesSheet />);
    await card('Plans');
    expect(screen.getByRole('button', { name: /^Campaign page/ }).textContent).toContain(
      'HTML, 840 KB, from claude.ai',
    );
    expect(screen.getByRole('button', { name: /^Explainer/ }).textContent).not.toContain('claude.ai');
  });

  it('calls a link card a link in the row, not a page with a size (UX review)', async () => {
    const card = {
      ...artifactPage,
      id: 'client:acme.d7',
      title: 'Budget sheet',
      artifact: { ...artifactPage.artifact!, kind: 'link' as const },
    } as typeof page;
    api.library.mockImplementation(async (scope: string) => listing(scope, [page, card], ['Plans']));
    render(<FilesSheet />);
    // A link card is on the Links tab, drawn as a link row that goes to its page.
    const row = (await screen.findByRole('link', { name: /Budget sheet/ })).textContent ?? '';
    expect(row).toContain('claude.ai page');
    expect(row).not.toContain('KB');
  });

  it('draws a saved web link as a link row with its domain, and no size', async () => {
    const saved = {
      ...page,
      id: 'client:acme.d8',
      title: 'Staging login',
      link: {
        url: 'https://staging.example.com/umbraco/login',
        title: 'Staging login',
        note: '',
        added: '2026-11-30',
        type: 'staging',
      },
    } as typeof page;
    api.library.mockImplementation(async (scope: string) => listing(scope, [page, saved], ['Plans']));
    render(<FilesSheet />);
    const row = (await screen.findByRole('link', { name: /Staging login/ })).textContent ?? '';
    expect(row).toContain('staging.example.com');
    expect(row).not.toContain('KB');
  });

  it('shows a type badge on every row and tile, and says the type in the meta line', async () => {
    api.library.mockImplementation(async (scope: string) => listing(scope, [page, artifactPage], ['Plans']));
    const { container } = render(<FilesSheet />);
    await card('Plans');
    const row = screen.getByRole('button', { name: /^Campaign page/ });
    const badge = row.querySelector('.lib-type');
    expect(badge?.textContent).toBe('HTML');
    expect(badge?.getAttribute('aria-hidden')).toBe('true');
    expect(badge?.getAttribute('data-tone')).toBe('muted');
    // Straight after the icon box, before the title.
    expect(row.querySelector('.doc-glyph')?.nextElementSibling).toBe(badge);
    expect(badge?.nextElementSibling?.className).toBe('line-text');
    expect(row.querySelector('.line-meta .visually-hidden')?.textContent).toBe('HTML, ');
    expect(row.querySelector('.line-meta')?.textContent).toBe('HTML, 840 KB, from claude.ai');
    fireEvent.click(screen.getByRole('radio', { name: 'Grid' }));
    const tile = screen.getByRole('button', { name: /^Campaign page/ }).closest('.img-tile') as HTMLElement;
    const pic = tile.querySelector('.lib-tile-pic') as HTMLElement;
    expect(pic.querySelector(':scope > .lib-type')?.textContent).toBe('HTML');
    expect(tile.querySelector('.line-meta .visually-hidden')?.textContent).toBe('HTML, ');
    expect(container.querySelectorAll('.lib-type').length).toBe(2);
  });

  it('labels a PDF, a Word file and a link card by their own extension', async () => {
    const docx = {
      ...page,
      id: 'client:acme.d9',
      title: 'Brief',
      name: 'brief.docx',
      ext: 'docx',
    } as typeof page;
    const linkCard = {
      ...artifactPage,
      id: 'client:acme.d8',
      title: 'Linked',
      artifact: { ...artifactPage.artifact, kind: 'link' as const },
    } as typeof page;
    api.library.mockImplementation(async (scope: string) => listing(scope, [docx, linkCard], ['Plans']));
    render(<FilesSheet />);
    await card('Plans');
    expect(screen.getByRole('button', { name: /^Brief\s*DOCX,\s*840 KB/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Linked/ }).textContent).toContain('claude.ai page');
  });

  it('gives the panel one Source row, and none for an ordinary page', () => {
    docsStore.set({ current: artifactPage });
    const { unmount } = render(<FilesPanel />);
    expect(screen.getByText('Source')).toBeTruthy();
    expect(screen.getByText('Copied from claude.ai on 23 November 2026')).toBeTruthy();
    unmount();
    docsStore.set({ current: page });
    render(<FilesPanel />);
    expect(screen.queryByText('Source')).toBeNull();
  });
});

describe('opening a document from the panel', () => {
  it('Open shows it in the viewer drawer, and a floating panel closes so it is not under the drawer', async () => {
    docsStore.set({ current: plan });
    render(<FilesPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(shell.dispatch).toHaveBeenCalledWith({ type: 'open-viewer', viewer: { item: plan } });
    expect(shell.dispatch).not.toHaveBeenCalledWith({ type: 'set-panel', open: false });
  });
});

describe('the details pane actions (UX consistency, release 2B)', () => {
  it('has the bin after the star, only where canDelete is true, and deletes through the same hold', () => {
    docsStore.set({ current: { ...audit, canDelete: true } });
    render(<FilesPanel />);
    const row = screen.getByRole('button', { name: 'Ask Claude about it' }).parentElement as HTMLElement;
    const names = within(row)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label') ?? b.textContent);
    // Open isn't offered for a file that can't be shown; Ask, the star, then the bin.
    expect(names).toEqual(['Ask Claude about it', 'Pin: Google Ads audit', 'Delete file: Google Ads audit']);
    fireEvent.click(screen.getByRole('button', { name: 'Delete file: Google Ads audit' }));
    expect(store.deleteFile).toHaveBeenCalledWith(expect.objectContaining({ id: audit.id }));
    cleanup();
    docsStore.set({ current: { ...audit, canDelete: false } });
    render(<FilesPanel />);
    expect(screen.queryByRole('button', { name: /^Delete file/ })).toBeNull();
  });
});

describe('deleting a document', () => {
  it('shows a bin only where canDelete is true, and holds the delete when it is pressed', async () => {
    api.library.mockImplementation(async (scope: string) =>
      listing(
        scope,
        [{ ...audit, canDelete: true }, { ...lead, canDelete: false }, plan],
        ['Reports', 'Plans', 'Brand'],
      ),
    );
    store.deleteFile.mockImplementation((i: { id: string }) => {
      store.hiddenFileIds = new Set([...store.hiddenFileIds, i.id]);
    });
    render(<FilesSheet />);
    await card('Reports');
    expect(screen.getAllByRole('button', { name: /^Delete file: / })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Delete file: Google Ads audit' }));
    expect(store.deleteFile).toHaveBeenCalledWith(expect.objectContaining({ id: audit.id }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Delete file: Google Ads audit' })).toBeNull(),
    );
  });

  it('keeps the bin\u2019s place in a list row that has none, so the rows line up', async () => {
    api.library.mockImplementation(async (scope: string) =>
      listing(scope, [{ ...audit, canDelete: true }, { ...lead, canDelete: false }, plan], ['Reports']),
    );
    const { container } = render(<FilesSheet />);
    await card('Reports');
    fireEvent.click(screen.getByRole('radio', { name: 'List' }));
    await waitFor(() => expect(container.querySelector('.lib-row')).not.toBeNull());
    expect(container.querySelectorAll('.lib-row .lib-delete')).toHaveLength(1);
    expect(container.querySelectorAll('.lib-row .lib-delete-gap')).toHaveLength(
      container.querySelectorAll('.lib-row').length - 1,
    );
  });
});

describe('the type tabs (plan 2026-12-05-files-area)', () => {
  it('opens on All as a list, and the Images tab as a grid that is remembered apart from the list', async () => {
    const { container } = render(<FilesSheet />);
    await card('Reports');
    const root = () => container.querySelector('.files') as HTMLElement;
    expect(screen.getByRole('radio', { name: 'All, 6' }).getAttribute('aria-checked')).toBe('true');
    expect(root().getAttribute('data-layout')).toBe('list');
    fireEvent.click(screen.getByRole('radio', { name: 'Images, 1' }));
    expect(root().getAttribute('data-layout')).toBe('grid');
    // Choose the list on Images: the other tabs keep theirs.
    fireEvent.click(screen.getByRole('radio', { name: 'List' }));
    expect(docsStore.get()).toMatchObject({ layout: 'list', imageLayout: 'list' });
    fireEvent.click(screen.getByRole('radio', { name: 'Sheets, 1' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Grid' }));
    expect(docsStore.get()).toMatchObject({ layout: 'grid', imageLayout: 'list' });
    fireEvent.click(screen.getByRole('radio', { name: 'Images, 1' }));
    expect(root().getAttribute('data-layout')).toBe('list');
  });

  it('shows only that tab, sorted by the same Newest and A to Z', async () => {
    render(<FilesSheet />);
    await card('Reports');
    fireEvent.click(screen.getByRole('radio', { name: 'Docs, 2' }));
    expect(screen.getByText(/^2 files, /)).toBeTruthy();
    expect(titles(await card('Plans'))).toEqual(['Winter boiler campaign', 'Explainer']);
    fireEvent.click(screen.getByRole('radio', { name: 'A to Z' }));
    expect(titles(await card('Plans'))).toEqual(['Explainer', 'Winter boiler campaign']);
  });

  it('showFileType picks a tab, and openItem lands on the tab the file belongs to', () => {
    showFileType('sheet');
    expect(docsStore.get().format).toBe('sheet');
    docsStore.set({ query: 'x' });
    docsStore.openItem('client:acme', picture);
    expect(docsStore.get()).toMatchObject({ format: 'image', query: '', current: picture });
    docsStore.openItem('client:acme', prices);
    expect(docsStore.get().format).toBe('sheet');
  });
});

describe('FilesPanel by kind', () => {
  it('shows a picture with its dimensions, and a document with its type and no dimensions', () => {
    docsStore.set({ current: picture });
    const { unmount } = render(<FilesPanel />);
    expect(screen.getByText('Dimensions')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ask Claude about it' }));
    expect(store.newChat).toHaveBeenCalledWith({ draft: `Help me with this file: ${picture.path}` });
    unmount();
    docsStore.set({ current: plan });
    render(<FilesPanel />);
    expect(screen.queryByText('Dimensions')).toBeNull();
    expect(screen.getByText('Markdown')).toBeTruthy();
  });

  it('deletes a picture by its file name and a document by its title', () => {
    docsStore.set({ current: { ...picture, canDelete: true } });
    const { unmount } = render(<FilesPanel />);
    fireEvent.click(screen.getByRole('button', { name: `Delete file: ${picture.name}` }));
    expect(store.deleteFile).toHaveBeenCalledWith(expect.objectContaining({ id: picture.id }), picture.name);
    unmount();
    docsStore.set({ current: { ...plan, canDelete: true } });
    render(<FilesPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete file: Winter boiler campaign' }));
    expect(store.deleteFile).toHaveBeenLastCalledWith(expect.objectContaining({ id: plan.id }));
  });
});
