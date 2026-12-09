// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AskedTodo,
  AskedTodoList,
  LibraryItem,
  LibrarySearchHit,
  TodoAttachment,
  TodoItem,
  TodoList,
} from '../../../shared/contract.ts';
import { HTML_UPLOAD_MAX_BYTES, MAX_UPLOAD_BYTES, TODO_ATTACHMENTS_MAX } from '../../../shared/contract.ts';
import { card, projectList } from '../apps/projects/testing.ts';
import { projectsStore } from '../state/projects.ts';
import { pickOption } from '../test/pick.ts';
import type { ShellApi } from './contract.ts';

// Files on to-dos (plan 2026-11-16-todo-attachments): the Files block, Add a file, details-only editing.
// Same set-up as TodoPanel.test.tsx: the real shell, drawer and panel; the store, api and editor are stand-ins.
const store = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const apiMock = vi.hoisted(() => ({
  todoHistory: vi.fn(),
  libraryItems: vi.fn(),
  librarySearch: vi.fn(),
  projects: vi.fn(),
}));
const uploadFile = vi.hoisted(() => vi.fn());
const discardUpload = vi.hoisted(() => vi.fn());
vi.mock('../api.ts', () => ({ api: apiMock, uploadFile, discardUpload }));
vi.mock('../store.tsx', () => ({
  useStore: () => store.current,
  useToolSnapshot: () => ({ ads: store.current.ads ?? null }),
  TODO_UNDO_MS: 10_000,
}));
vi.mock('./TodoDetailsEditor.tsx', async () => ({
  default: (await import('./todo-test-kit.tsx')).FakeDetailsEditor,
}));
vi.mock('../todo-doc/index.ts', async () => (await import('./todo-test-kit.tsx')).todoDocFake);
const { askedStoreFields } = await import('./todo-test-kit.tsx');

const { ShellProvider, useShell } = await import('./ShellProvider.tsx');
const { TodosDrawer, resetTodoFolds } = await import('./TodosDrawer.tsx');

let api: ShellApi;
function Probe() {
  api = useShell();
  return null;
}

const PERSONAL_WARNING =
  'This task has no client in the brain, so the file saves to your personal files. Only you can open it.';
const FILES = '## Files\n\n- [logo.png](../clients/acme/images/logo.png)';
const att = (over: Partial<TodoAttachment> = {}): TodoAttachment => ({
  path: 'clients/acme/images/logo.png',
  name: 'logo.png',
  kind: 'image',
  libraryId: 'acme.1',
  personal: false,
  holder: null,
  ...over,
});

const todo = (over: Partial<TodoItem> = {}): TodoItem => ({
  id: 'a.md',
  scope: 'tds',
  key: 'a.md',
  path: 'todo/a.md',
  handover: null,
  createdBy: null,
  title: 'First',
  assignee: 'sam-example',
  due: '2999-01-01',
  surfaceDate: null,
  project: null,
  client: 'acme',
  created: null,
  source: null,
  details: `Some notes\n\n${FILES}`,
  version: 'v1',
  attachments: [att()],
  ...over,
});

const changeTodos = vi.fn();
const uploadTodoFile = vi.fn();

function setStore(
  item: TodoItem,
  {
    canAttach = true,
    canUpload = true,
    canLink = false,
    clients = ['acme'],
    changes = 'on' as TodoList['changes'],
  } = {},
) {
  store.current = {
    ...askedStoreFields,
    changeTodos,
    uploadTodoFile,
    openView: vi.fn(),
    heldTodos: [],
    holdTodo: vi.fn(),
    undoHeld: vi.fn(),
    markTodosSeen: vi.fn(),
    toggleFavouriteTodo: vi.fn(),
    clearReveal: vi.fn(),
    reveal: null,
    newChat: vi.fn(),
    openChat: vi.fn(),
    view: 'chat',
    activeChat: { kind: 'new', key: 1, draft: '', skill: null, todoId: null },
    chats: {},
    boot: {
      clients: clients.map((slug) => ({ slug, name: slug })),
      identity: { slug: 'sam-example', role: 'owner' },
      prefs: { directWrites: true },
    },
    todos: {
      mine: [item],
      open: [],
      othersCount: 0,
      team: [
        { slug: 'sam-example', name: 'Sam Example' },
        { slug: 'ben-mcadam', name: 'Ben McAdam' },
      ],
      changes,
      canAddOpen: false,
      canUsePersonal: true,
      canAttach,
      canUpload,
      ...(canLink ? { canLink: true, canUpdate: true } : {}),
    } satisfies TodoList,
    sessions: { live: [], past: [] },
  };
}

const tree = () => (
  <ShellProvider>
    <Probe />
    <TodosDrawer />
  </ShellProvider>
);
function mount() {
  const view = render(tree());
  act(() => api.dispatch({ type: 'open-drawer', drawer: 'todos' }));
  return view;
}
const openFirst = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'First' }));
  return screen.findByRole('dialog');
};
const edit = () => fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
const status = () => within(screen.getByRole('dialog')).getAllByRole('status')[0]?.textContent;

const file = (name: string, size = 10) => {
  const f = new File(['x'], name);
  Object.defineProperty(f, 'size', { value: size });
  return f;
};
const pickFiles = (files: File[]) =>
  fireEvent.change(screen.getByLabelText('Choose files to upload'), { target: { files } });
const addFile = () => fireEvent.click(screen.getByRole('button', { name: 'Add a file' }));

beforeEach(() => {
  resetTodoFolds();
  window.localStorage.clear();
  window.innerWidth = 1280;
  changeTodos.mockReset();
  changeTodos.mockResolvedValue({ done: 1 });
  uploadTodoFile.mockReset();
  uploadFile.mockReset();
  uploadFile.mockImplementation(async (_f: File, name: string) => ({ id: `u-${name}`, name }));
  discardUpload.mockReset();
  apiMock.projects.mockReset();
  apiMock.projects.mockResolvedValue(projectList([]));
  apiMock.libraryItems.mockReset();
  apiMock.librarySearch.mockReset();
  setStore(todo());
});
afterEach(cleanup);

describe('the Files block', () => {
  it('shows the details without the Files section, and the files as a list', async () => {
    mount();
    const panel = await openFirst();
    expect(within(panel).getByLabelText('Details').textContent).toBe('Some notes');
    expect(within(panel).getByRole('heading', { name: 'Files' })).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'logo.png' })).toBeTruthy();
  });

  it('shows the whole body and no Files block when files are not available', async () => {
    setStore(todo(), { canAttach: false, canUpload: false });
    mount();
    const panel = await openFirst();
    expect(within(panel).getByLabelText('Details').textContent).toContain('## Files');
    expect(within(panel).queryByRole('heading', { name: 'Files' })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Add a file' })).toBeNull();
  });

  it("says why a file can't be opened, and that your own personal file stays on your Mac", async () => {
    setStore(
      todo({
        attachments: [
          att({ name: 'gone.pdf', path: 'clients/acme/files/gone.pdf', libraryId: null }),
          att({
            name: 'ben.pdf',
            path: 'personal/files/ben.pdf',
            libraryId: null,
            personal: true,
            holder: 'ben-mcadam',
          }),
          att({
            name: 'mine.pdf',
            path: 'personal/files/mine.pdf',
            libraryId: 'p.1',
            personal: true,
            holder: 'sam-example',
          }),
        ],
      }),
    );
    mount();
    const panel = await openFirst();
    expect(within(panel).getByText("Can't be found")).toBeTruthy();
    expect(within(panel).getByText("Only on Ben's Mac")).toBeTruthy();
    expect(within(panel).getByText('Only on your Mac')).toBeTruthy();
    // Only the file that can be found is a button.
    expect(within(panel).queryByRole('button', { name: 'gone.pdf' })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'ben.pdf' })).toBeNull();
    expect(within(panel).getByRole('button', { name: 'mine.pdf' })).toBeTruthy();
  });

  it('opens a file in the viewer', async () => {
    const item = { id: 'acme.1', kind: 'image', path: 'clients/acme/images/logo.png' } as LibraryItem;
    apiMock.libraryItems.mockResolvedValue({ files: [{ item, scope: { id: 'acme', name: 'Acme' } }] });
    mount();
    fireEvent.click(await within(await openFirst()).findByRole('button', { name: 'logo.png' }));
    await waitFor(() => expect(api.state.viewer).toMatchObject({ item: { id: 'acme.1' }, place: 'Acme' }));
    expect(apiMock.libraryItems).toHaveBeenCalledWith(['acme.1']);
  });

  it('shows the files read only, and opens one, to someone who cannot change tasks here', async () => {
    setStore(todo(), { canAttach: false, canUpload: false, changes: 'switched-off' });
    const item = { id: 'acme.1', kind: 'image', path: 'clients/acme/images/logo.png' } as LibraryItem;
    apiMock.libraryItems.mockResolvedValue({ files: [{ item, scope: { id: 'acme', name: 'Acme' } }] });
    mount();
    const panel = await openFirst();
    expect(within(panel).queryByText(/## Files/)).toBeNull();
    expect(within(panel).queryByRole('button', { name: /Remove/ })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Add a file' })).toBeNull();
    fireEvent.click(await within(panel).findByRole('button', { name: 'logo.png' }));
    await waitFor(() => expect(api.state.viewer).toMatchObject({ item: { id: 'acme.1' } }));
  });

  it('removes a file with the version it was read at, and says the file stays in the library', async () => {
    mount();
    const panel = await openFirst();
    const remove = within(panel).getByRole('button', { name: 'Remove logo.png from this task' });
    expect(remove.getAttribute('data-tip')).toContain('stays in the library');
    fireEvent.click(remove);
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    expect(changeTodos).toHaveBeenCalledWith([
      { kind: 'detach', id: 'a.md', path: 'clients/acme/images/logo.png', expect: 'v1' },
    ]);
    await waitFor(() => expect(status()).toContain('The file is still in the library'));
  });

  it('shows the files, read only, on a task you passed on', async () => {
    const asked: AskedTodo = {
      key: 'asked:todo/x.md',
      id: 'x.md',
      state: 'waiting',
      path: 'todo/x.md',
      title: 'Send the quote',
      assignee: 'ben-mcadam',
      assigneeName: 'Ben McAdam',
      due: null,
      details: `Their notes\n\n${FILES}`,
      asked: { slug: 'sam-example', name: 'Sam Example', at: '2026-11-13T12:00:00+00:00', source: 'stamp' },
      done: null,
      version: 'v1',
      attachments: [att()],
    };
    store.current = {
      ...store.current,
      asked: { waiting: [asked], done: [], historyRead: true } as AskedTodoList,
    };
    mount();
    fireEvent.click(await screen.findByRole('radio', { name: 'Asked, 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send the quote' }));
    const panel = await screen.findByRole('dialog');
    expect(within(panel).getByLabelText('Details').textContent).toBe('Their notes');
    expect(within(panel).getByRole('button', { name: 'logo.png' })).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: /Remove/ })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Add a file' })).toBeNull();
  });
});

describe('ticking and editing the details', () => {
  it('ticks a box on the details part and sends only that', async () => {
    setStore(todo({ details: `- [ ] one\n\n${FILES}` }));
    mount();
    const panel = await openFirst();
    fireEvent.click(within(panel).getByRole('button', { name: 'Tick 1' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    expect(changeTodos).toHaveBeenCalledWith([
      expect.objectContaining({ kind: 'edit', id: 'a.md', details: '- [x] one', expect: 'v1' }),
    ]);
  });

  it('edits only the details part and sends only that', async () => {
    mount();
    await openFirst();
    edit();
    const box = screen.getByLabelText('Details') as HTMLTextAreaElement;
    expect(box.value).toBe('Some notes');
    fireEvent.change(box, { target: { value: 'New notes' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    const [actions] = changeTodos.mock.calls[0] as [{ details?: string }[]];
    expect(actions).toEqual([
      expect.objectContaining({ kind: 'edit', details: 'New notes', detailsOnly: true, expect: 'v1' }),
    ]);
    expect(JSON.stringify(actions)).not.toContain('Files');
  });

  it('sends the whole body when files are not available', async () => {
    setStore(todo(), { canAttach: false, canUpload: false });
    mount();
    await openFirst();
    edit();
    const box = screen.getByLabelText('Details') as HTMLTextAreaElement;
    expect(box.value).toContain('## Files');
    fireEvent.change(box, { target: { value: 'Replaced' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    expect(changeTodos.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ kind: 'edit', details: 'Replaced' }),
    ]);
    expect(changeTodos.mock.calls[0]?.[0][0]).not.toHaveProperty('detailsOnly');
  });
});

describe('adding a task with details', () => {
  const openAdd = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Add a task' }));
    return screen.findByRole('form', { name: 'Add a task' });
  };

  it('sends the details with the new task when files are available', async () => {
    mount();
    const form = await openAdd();
    fireEvent.change(within(form).getByLabelText('What needs doing?'), { target: { value: 'New job' } });
    fireEvent.change(within(form).getByLabelText('Details'), { target: { value: 'What to do' } });
    fireEvent.submit(form);
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    expect(changeTodos.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ kind: 'add', title: 'New job', details: 'What to do' }),
    ]);
  });

  it('has no details field when files are not available', async () => {
    setStore(todo(), { canAttach: false, canUpload: false });
    mount();
    const form = await openAdd();
    expect(within(form).queryByLabelText('Details')).toBeNull();
    fireEvent.change(within(form).getByLabelText('What needs doing?'), { target: { value: 'New job' } });
    fireEvent.submit(form);
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    expect(changeTodos.mock.calls[0]?.[0]).toEqual([
      { kind: 'add', title: 'New job', due: null, assignee: 'sam-example' },
    ]);
  });
});

describe('adding a file from the library', () => {
  const hit = (id: string, name: string, path: string): LibrarySearchHit =>
    ({
      item: { id, kind: 'document', name, title: name, path },
      scope: { id: 'acme', name: 'Acme' },
    }) as LibrarySearchHit;

  it('links two picked files in turn, the first at the version read', async () => {
    apiMock.librarySearch.mockImplementation(async (_q: string, kind: string) => ({
      hits:
        kind === 'document'
          ? [
              hit('d1', 'Brief.pdf', 'clients/acme/files/Brief.pdf'),
              hit('d2', 'Plan.pdf', 'clients/acme/files/Plan.pdf'),
            ]
          : [],
      total: 2,
      partial: false,
    }));
    mount();
    await openFirst();
    addFile();
    fireEvent.click(screen.getByRole('button', { name: 'From the library' }));
    fireEvent.change(await screen.findByLabelText('Search the library'), { target: { value: 'brief' } });
    fireEvent.click(await screen.findByLabelText(/Brief\.pdf/));
    fireEvent.click(screen.getByLabelText(/Plan\.pdf/));
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 files' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    // The store gives every step after the first the version the step before left behind.
    expect(changeTodos).toHaveBeenCalledWith([
      { kind: 'attach', id: 'a.md', path: 'clients/acme/files/Brief.pdf', expect: 'v1' },
      { kind: 'attach', id: 'a.md', path: 'clients/acme/files/Plan.pdf' },
    ]);
    await waitFor(() => expect(status()).toBe('Added 2 files.'));
    // The keyboard comes back to the button that opened the picker.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add a file' })),
    );
  });

  it('names the file that failed and how many went in', async () => {
    apiMock.librarySearch.mockResolvedValue({
      hits: [
        hit('d1', 'Brief.pdf', 'clients/acme/files/Brief.pdf'),
        hit('d2', 'Plan.pdf', 'clients/acme/files/Plan.pdf'),
      ],
      total: 2,
      partial: false,
    });
    changeTodos.mockResolvedValue({
      done: 1,
      error: { code: 'changed', message: 'Someone else changed it.' },
    });
    mount();
    await openFirst();
    addFile();
    fireEvent.click(screen.getByRole('button', { name: 'From the library' }));
    fireEvent.change(await screen.findByLabelText('Search the library'), { target: { value: 'pdf' } });
    fireEvent.click((await screen.findAllByLabelText(/Brief\.pdf/))[0] as HTMLElement);
    fireEvent.click(screen.getAllByLabelText(/Plan\.pdf/)[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 files' }));
    await waitFor(() => expect(status()).toContain('1 of 2 added.'));
    expect(status()).toContain('"Plan.pdf" couldn\'t be added');
  });

  it('closes the picker with Esc, leaving the panel open', async () => {
    mount();
    await openFirst();
    addFile();
    fireEvent.click(screen.getByRole('button', { name: 'From the library' }));
    fireEvent.keyDown(await screen.findByLabelText('Search the library'), { key: 'Escape' });
    expect(screen.queryByLabelText('Search the library')).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('uploading files', () => {
  const saved = (path: string, version: string, personal = false) => ({
    ok: true as const,
    path,
    personal,
    todos: { ...(store.current.todos as TodoList), mine: [todo({ version })] },
  });

  it('uploads one at a time, each with the version the one before left, and says where it went', async () => {
    uploadTodoFile
      .mockResolvedValueOnce(saved('clients/acme/files/a.pdf', 'v2'))
      .mockResolvedValueOnce(saved('clients/acme/files/b.pdf', 'v3'));
    mount();
    await openFirst();
    addFile();
    pickFiles([file('a.pdf'), file('b.pdf')]);
    await waitFor(() => expect(uploadTodoFile).toHaveBeenCalledTimes(2));
    expect(uploadTodoFile.mock.calls.map((c) => c[0])).toEqual([
      { upload: 'u-a.pdf', id: 'a.md', expect: 'v1' },
      { upload: 'u-b.pdf', id: 'a.md', expect: 'v2' },
    ]);
    await waitFor(() => expect(status()).toBe("Added 2 files. Saved in acme's Files."));
  });

  it('says "2 of 3 added" and names the file that failed', async () => {
    uploadTodoFile
      .mockResolvedValueOnce(saved('clients/acme/files/a.pdf', 'v2'))
      .mockResolvedValueOnce(saved('clients/acme/files/b.pdf', 'v3'))
      .mockResolvedValueOnce({ ok: false, error: { code: 'changed', message: 'It changed.' } });
    mount();
    await openFirst();
    addFile();
    pickFiles([file('a.pdf'), file('b.pdf'), file('c.pdf')]);
    await waitFor(() => expect(status()).toContain('2 of 3 added.'));
    expect(status()).toContain('"c.pdf" couldn\'t be added: It changed.');
    expect(discardUpload).toHaveBeenCalledWith('u-c.pdf');
  });

  it('refuses a type that is not allowed, and a file over 32 MB, before sending anything', async () => {
    mount();
    await openFirst();
    addFile();
    pickFiles([file('run.exe'), file('huge.pdf', 33 * 1024 * 1024)]);
    await waitFor(() => expect(status()).toContain('"run.exe" wasn\'t added: that type can\'t be added.'));
    expect(status()).toContain('Only PNG, JPG, WebP, GIF, PDF, Word, Excel, PowerPoint, CSV, Markdown');
    expect(status()).toContain('"huge.pdf" wasn\'t added: it is over 32 MB.');
    expect(uploadFile).not.toHaveBeenCalled();
  });

  it('warns once before saving to personal files, and says so after', async () => {
    setStore(todo({ client: null }));
    uploadTodoFile.mockResolvedValue(saved('personal/files/a.pdf', 'v2', true));
    mount();
    await openFirst();
    addFile();
    pickFiles([file('a.pdf')]);
    expect(await screen.findByText(PERSONAL_WARNING)).toBeTruthy();
    expect(uploadFile).not.toHaveBeenCalled();
    // Cancel: nothing goes up.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(uploadFile).not.toHaveBeenCalled();
    expect(screen.queryByText(PERSONAL_WARNING)).toBeNull();
    // Continue: it goes up, and the status line says where.
    addFile();
    pickFiles([file('a.pdf')]);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(uploadTodoFile).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(status()).toBe('Added a.pdf. Saved in your personal files.'));
    // Not asked again for the next file on this to-do.
    addFile();
    pickFiles([file('b.pdf')]);
    await waitFor(() => expect(uploadTodoFile).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  });

  it('has no Upload choice when uploads are not available', async () => {
    setStore(todo(), { canAttach: true, canUpload: false });
    mount();
    await openFirst();
    addFile();
    expect(screen.getByRole('button', { name: 'From the library' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Upload' })).toBeNull();
  });
});

describe('rejected files, progress and extras', () => {
  const saved = (path: string, version: string) => ({
    ok: true as const,
    path,
    personal: false,
    todos: { ...(store.current.todos as TodoList), mine: [todo({ version })] },
  });

  it('keeps the rejected-file notes in the final line after the others are added', async () => {
    uploadTodoFile.mockResolvedValueOnce(saved('clients/acme/images/a.png', 'v2'));
    mount();
    await openFirst();
    addFile();
    pickFiles([file('a.png'), file('IMG_01.heic')]);
    await waitFor(() => expect(status()).toContain('Added a.png.'));
    expect(status()).toContain("Saved in acme's Files.");
    expect(status()).toContain('"IMG_01.heic" wasn\'t added: that type can\'t be added.');
    expect(status()).not.toContain('The others');
  });

  it('says which file is being added, one by one', async () => {
    const seen: string[] = [];
    uploadTodoFile.mockImplementation(async (a: { upload: string }) => {
      await act(async () => {});
      seen.push(status() ?? '');
      return saved(`clients/acme/files/${a.upload.slice(2)}`, `v${seen.length + 1}`);
    });
    mount();
    await openFirst();
    addFile();
    pickFiles([file('a.pdf'), file('b.pdf')]);
    // Generous wait: two uploads in sequence are slow when the whole suite runs at once. Wait for both lines, not
    // just the second call: each call records its line only after an awaited act, so under load the call count
    // reaches 2 before the second line is in.
    await waitFor(() => expect(seen).toHaveLength(2), { timeout: 5000 });
    expect(seen).toEqual(['Adding 1 of 2…', 'Adding 2 of 2…']);
  });

  it('shows other lines under Files as plain text', async () => {
    setStore(todo({ details: `Notes\n\n${FILES}\n- <b>Link</b> https://example.com` }));
    mount();
    const panel = await openFirst();
    const list = within(panel).getByText('- <b>Link</b> https://example.com');
    expect(list.tagName).toBe('LI');
    expect(list.querySelector('b')).toBeNull();
  });
});

describe('picking from the library, again', () => {
  const hit = (id: string, name: string, path: string): LibrarySearchHit =>
    ({
      item: { id, kind: 'document', name, title: name, path },
      scope: { id: 'acme', name: 'Acme' },
    }) as LibrarySearchHit;
  const search = (term: string) =>
    fireEvent.change(screen.getByLabelText('Search the library'), { target: { value: term } });
  const toLibrary = () => {
    addFile();
    fireEvent.click(screen.getByRole('button', { name: 'From the library' }));
  };

  it('keeps a pick from an earlier search, lists it as chosen, and counts results', async () => {
    apiMock.librarySearch.mockImplementation(async (q: string, kind: string) => ({
      hits:
        kind !== 'document'
          ? []
          : q === 'brief'
            ? [hit('d1', 'Brief.pdf', 'clients/acme/files/Brief.pdf')]
            : [hit('d2', 'Plan.pdf', 'clients/acme/files/Plan.pdf')],
      total: 1,
      partial: false,
    }));
    mount();
    await openFirst();
    toLibrary();
    search('brief');
    fireEvent.click(await screen.findByLabelText(/Brief\.pdf/));
    await waitFor(() => expect(screen.getByText('1 found')).toBeTruthy());
    search('plan');
    // The old row is gone at once, so it can't be ticked; the pick stays chosen.
    expect(screen.queryByRole('checkbox', { name: /Brief\.pdf/ })).toBeNull();
    expect(screen.getByText('Searching…')).toBeTruthy();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Plan\.pdf/ }));
    expect(within(screen.getByLabelText('Chosen files')).getByText('Brief.pdf')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 files' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    expect(changeTodos.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ path: 'clients/acme/files/Brief.pdf' }),
      expect.objectContaining({ path: 'clients/acme/files/Plan.pdf' }),
    ]);
  });

  it('lists each file found as its type, then its title over its client; chosen files go under the results', async () => {
    const typed = (id: string, ext: string, client = 'Acme'): LibrarySearchHit =>
      ({
        item: {
          id,
          kind: 'document',
          name: `report.${ext}`,
          title: 'Postcodes report',
          ext,
          path: `clients/${client.toLowerCase()}/files/report.${ext}`,
        },
        scope: { id: client.toLowerCase(), name: client },
      }) as LibrarySearchHit;
    setStore(
      todo({
        attachments: [
          {
            path: 'clients/northwind/files/report.md',
            name: 'report.md',
            kind: 'document',
            libraryId: 'northwind.1',
            personal: false,
            holder: null,
          },
        ],
      }),
    );
    apiMock.librarySearch.mockImplementation(async (_q: string, kind: string) => ({
      hits:
        kind === 'document'
          ? [
              typed('d1', 'md'),
              typed('d2', 'html'),
              typed('d4', 'md', 'Northwind'),
              hit('d3', 'Notes', 'clients/acme/files/Notes'),
            ]
          : [],
      total: 4,
      partial: false,
    }));
    mount();
    await openFirst();
    toLibrary();
    search('report');
    const found = await screen.findByRole('list', { name: 'Files found' });
    // Each row is the shared line: the tick, then a label with the Files badge and the title over the client.
    // No kind icon: the badge says the type. A file with no extension has no badge.
    const rows = [...found.querySelectorAll(':scope > li')];
    expect(rows.every((r) => r.classList.contains('line'))).toBe(true);
    expect(found.querySelector('svg')).toBeNull();
    const badges = [...found.querySelectorAll('.lib-type')];
    // Files that share a title sit together: by client, then type (Acme's HTML and MD, then Northwind's MD).
    expect(badges.map((b) => b.textContent)).toEqual(['HTML', 'MD', 'MD']);
    expect(rows.map((r) => r.querySelector('.line-meta')?.textContent)).toEqual([
      ', HTML, Acme',
      ', MD, Acme',
      ', MD, Northwind, already added',
      'Acme',
    ]);
    for (const b of badges) {
      expect(b.getAttribute('aria-hidden')).toBe('true');
      expect(b.parentElement?.tagName).toBe('LABEL');
      expect(b.nextElementSibling?.className).toBe('line-text');
    }
    const first = rows[0] as HTMLElement;
    expect(first.querySelector('.line-text > .line-title')?.textContent).toBe('Postcodes report');
    expect(first.querySelector('.line-text > .line-title + .line-meta')?.textContent).toBe(', HTML, Acme');
    // The tick box's name says the title, the type, then the client: "Postcodes report, MD, Acme".
    expect(within(found).getByRole('checkbox', { name: /Postcodes report\s*,\s*MD,\s*Acme/ })).toBeTruthy();
    // A file already on the task keeps its client, so it can be told from its namesakes.
    const added = within(found).getByRole('checkbox', {
      name: /Postcodes report\s*,\s*MD,\s*Northwind, already added/,
    }) as HTMLInputElement;
    expect(added.disabled && added.checked).toBe(true);
    fireEvent.click(within(found).getByRole('checkbox', { name: /Postcodes report\s*,\s*HTML,\s*Acme/ }));
    // Chosen files sit under the results, so a tick never pushes the list down; each says its type and client.
    const chosen = screen.getByRole('list', { name: 'Chosen files' });
    expect(found.compareDocumentPosition(chosen) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...chosen.querySelectorAll('.lib-type')].map((b) => b.textContent)).toEqual(['HTML']);
    expect(chosen.querySelector('.line-title + .line-meta')?.textContent).toBe(', HTML, Acme');
    // Chosen files and Add share the bar that stays in view under a long list.
    expect(
      chosen.closest('.todo-picker-bar')?.contains(screen.getByRole('button', { name: 'Add file' })),
    ).toBe(true);
    expect(
      within(chosen).getByRole('button', {
        name: 'Remove Postcodes report (HTML, Acme) from the chosen files',
      }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add file' }));
    await waitFor(() =>
      expect(changeTodos).toHaveBeenCalledWith([
        expect.objectContaining({ kind: 'attach', path: 'clients/acme/files/report.html' }),
      ]),
    );
  });

  it('asks once before linking a personal file to a team task', async () => {
    apiMock.librarySearch.mockImplementation(async (_q: string, kind: string) => ({
      hits: kind === 'document' ? [hit('p1', 'Mine.pdf', 'personal/files/Mine.pdf')] : [],
      total: 1,
      partial: false,
    }));
    mount();
    await openFirst();
    toLibrary();
    search('mine');
    fireEvent.click(await screen.findByLabelText(/Mine\.pdf/));
    fireEvent.click(screen.getByRole('button', { name: 'Add file' }));
    expect(
      screen.getByText('Its name will show on this task for the team, but only you can open it.'),
    ).toBeTruthy();
    expect(changeTodos).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(1));
    // Not asked again on this panel.
    toLibrary();
    search('mine');
    fireEvent.click(await screen.findByLabelText(/Mine\.pdf/));
    fireEvent.click(screen.getByRole('button', { name: 'Add file' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(2));
  });
});

describe('the two personal warnings are separate', () => {
  it('agreeing to link a personal file still asks before an upload to personal files', async () => {
    setStore(todo({ client: null }));
    uploadTodoFile.mockResolvedValue({
      ok: true as const,
      path: 'personal/files/a.pdf',
      personal: true,
      todos: { ...(store.current.todos as TodoList), mine: [todo({ client: null, version: 'v3' })] },
    });
    apiMock.librarySearch.mockImplementation(async (_q: string, kind: string) => ({
      hits:
        kind === 'document'
          ? [
              {
                item: {
                  id: 'p1',
                  kind: 'document',
                  name: 'Mine.pdf',
                  title: 'Mine.pdf',
                  path: 'personal/files/Mine.pdf',
                },
                scope: { id: 'personal', name: 'My personal files' },
              } as LibrarySearchHit,
            ]
          : [],
      total: 1,
      partial: false,
    }));
    mount();
    await openFirst();
    addFile();
    fireEvent.click(screen.getByRole('button', { name: 'From the library' }));
    fireEvent.change(screen.getByLabelText('Search the library'), { target: { value: 'mine' } });
    fireEvent.click(await screen.findByLabelText(/Mine\.pdf/));
    fireEvent.click(screen.getByRole('button', { name: 'Add file' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(1));
    addFile();
    pickFiles([file('a.pdf')]);
    expect(await screen.findByText(PERSONAL_WARNING)).toBeTruthy();
    expect(uploadFile).not.toHaveBeenCalled();
  });
});

describe('after Add', () => {
  const addOne = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Add a task' }));
    const form = await screen.findByRole('form', { name: 'Add a task' });
    fireEvent.change(within(form).getByLabelText('What needs doing?'), { target: { value: 'New job' } });
    fireEvent.submit(form);
  };
  const withNew = (canAttach: boolean) => {
    const added = todo({ id: 'n.md', key: 'n.md', title: 'New job', details: '', attachments: [] });
    changeTodos.mockResolvedValue({
      done: 1,
      todos: { ...(store.current.todos as TodoList), canAttach, mine: [todo(), added] },
    });
  };

  it('opens the new task to read when files are available', async () => {
    mount();
    withNew(true);
    await addOne();
    await waitFor(() => expect(api.state.todoPanel).toMatchObject({ key: 'n.md', mode: 'read' }));
  });

  it('keeps edit mode when files are not available', async () => {
    setStore(todo(), { canAttach: false, canUpload: false });
    mount();
    withNew(false);
    await addOne();
    await waitFor(() => expect(api.state.todoPanel).toMatchObject({ key: 'n.md', mode: 'edit' }));
  });
});

// Web links in the Files block (plan 2026-11-27-task-updates-handback): "Files and links", Add a link.
describe('web links', () => {
  const links = [
    { url: 'https://www.drive.example.com/file/1', name: 'Quote on Drive' },
    { url: 'https://example.com/spec', name: 'The spec' },
  ];
  const addLink = () => fireEvent.click(screen.getByRole('button', { name: 'Add a link' }));
  const fill = (url: string, name = '') => {
    fireEvent.change(screen.getByLabelText('Web address'), { target: { value: url } });
    if (name) fireEvent.change(screen.getByLabelText('Name (optional)'), { target: { value: name } });
  };

  it('lists links that open in a new tab, with the host quietly beside each', async () => {
    setStore(todo({ links }), { canLink: true });
    mount();
    const panel = await openFirst();
    expect(within(panel).getByRole('heading', { name: 'Files and links' })).toBeTruthy();
    const link = within(panel).getByRole('link', { name: /Quote on Drive/ });
    expect(link.getAttribute('href')).toBe('https://www.drive.example.com/file/1');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(within(panel).getByText('drive.example.com')).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'logo.png' })).toBeTruthy();
  });

  it('keeps the heading as Files when links are off and there are none', async () => {
    setStore(todo());
    mount();
    const panel = await openFirst();
    expect(within(panel).getByRole('heading', { name: 'Files' })).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: 'Add a link' })).toBeNull();
  });

  it('lists links without controls when links cannot be changed', async () => {
    setStore(todo({ links }));
    mount();
    const panel = await openFirst();
    expect(within(panel).getByRole('heading', { name: 'Files and links' })).toBeTruthy();
    expect(within(panel).getByRole('link', { name: /The spec/ })).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: 'Add a link' })).toBeNull();
    expect(within(panel).queryByRole('button', { name: /Remove The spec/ })).toBeNull();
  });

  it('offers Add a link when the task has no links yet', async () => {
    setStore(todo({ attachments: [], details: 'Some notes' }), { canLink: true });
    mount();
    const panel = await openFirst();
    expect(within(panel).getByRole('heading', { name: 'Files and links' })).toBeTruthy();
    expect(within(panel).getByText('No files or links yet.')).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Add a link' })).toBeTruthy();
  });

  it('adds a link with the address and the name', async () => {
    setStore(todo(), { canLink: true });
    mount();
    await openFirst();
    addLink();
    fill('https://example.com/brief', 'The brief');
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    await waitFor(() =>
      expect(changeTodos).toHaveBeenCalledWith([
        { kind: 'link', id: 'a.md', url: 'https://example.com/brief', name: 'The brief', expect: 'v1' },
      ]),
    );
    expect(await screen.findByText('Added a link: The brief.')).toBeTruthy();
    expect(screen.queryByLabelText('Web address')).toBeNull();
  });

  it('sends no name when none is typed, and says the address in the status', async () => {
    setStore(todo(), { canLink: true });
    mount();
    await openFirst();
    addLink();
    fill('  https://www.example.com/brief  ');
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    await waitFor(() =>
      expect(changeTodos).toHaveBeenCalledWith([
        { kind: 'link', id: 'a.md', url: 'https://www.example.com/brief', expect: 'v1' },
      ]),
    );
    expect(await screen.findByText('Added a link: example.com.')).toBeTruthy();
  });

  it('refuses an address that is not a web address, in plain words', async () => {
    setStore(todo(), { canLink: true });
    mount();
    await openFirst();
    addLink();
    for (const bad of ['javascript:alert(1)', 'example.com', 'https://exa mple.com', 'ftp://example.com/a']) {
      fill(bad);
      fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
      expect((await screen.findByRole('alert')).textContent).toContain('start with http:// or https://');
    }
    fill('');
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Type the web address of the link.');
    expect(changeTodos).not.toHaveBeenCalled();
  });

  it('refuses a name with square brackets', async () => {
    setStore(todo(), { canLink: true });
    mount();
    await openFirst();
    addLink();
    fill('https://example.com/x', 'The [spec]');
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    expect((await screen.findByRole('alert')).textContent).toBe("The name can't hold square brackets.");
    expect(changeTodos).not.toHaveBeenCalled();
  });

  it('keeps the form and says why when the link could not be added', async () => {
    setStore(todo(), { canLink: true });
    changeTodos.mockResolvedValue({
      done: 0,
      error: { code: 'bad-request', message: 'That link is already there.' },
    });
    mount();
    await openFirst();
    addLink();
    fill('https://example.com/x');
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    expect((await screen.findByRole('alert')).textContent).toBe('That link is already there.');
    expect((screen.getByLabelText('Web address') as HTMLInputElement).value).toBe('https://example.com/x');
  });

  it('Esc closes the form and not the panel', async () => {
    setStore(todo(), { canLink: true });
    mount();
    await openFirst();
    addLink();
    fireEvent.keyDown(screen.getByLabelText('Web address'), { key: 'Escape' });
    expect(screen.queryByLabelText('Web address')).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('removes a link, saying so, and sends the address', async () => {
    setStore(todo({ links }), { canLink: true });
    mount();
    const panel = await openFirst();
    fireEvent.click(within(panel).getByRole('button', { name: 'Remove The spec from this task' }));
    await waitFor(() =>
      expect(changeTodos).toHaveBeenCalledWith([
        { kind: 'unlink', id: 'a.md', url: 'https://example.com/spec', expect: 'v1' },
      ]),
    );
    expect(await screen.findByText('Removed The spec from this task.')).toBeTruthy();
  });

  it('sends the personal scope for a personal task', async () => {
    setStore(todo({ scope: 'personal', key: 'personal/a.md', links }), { canLink: true });
    mount();
    const panel = await openFirst();
    fireEvent.click(within(panel).getByRole('button', { name: 'Remove The spec from this task' }));
    await waitFor(() =>
      expect(changeTodos).toHaveBeenCalledWith([
        { kind: 'unlink', id: 'a.md', url: 'https://example.com/spec', expect: 'v1', scope: 'personal' },
      ]),
    );
  });
});

// Files at any point (plan 2026-12-07-task-files-anywhere): no <form> inside the block, Enter caught at the group,
// the edit view, a task passed on (add only) and the Add form's held files.
const SITE = card({ slug: 'site', client: 'acme', title: 'Website' });
const docHit = (id: string, name: string, path: string): LibrarySearchHit =>
  ({
    item: { id, kind: 'document', name, title: name, path },
    scope: { id: 'acme', name: 'Acme' },
  }) as LibrarySearchHit;
const searchFinds = (...hits: LibrarySearchHit[]) =>
  apiMock.librarySearch.mockImplementation(async (_q: string, kind: string) => ({
    hits: kind === 'document' ? hits : [],
    total: hits.length,
    partial: false,
  }));
const fillLink = (url: string, name = '') => {
  fireEvent.change(screen.getByLabelText('Web address'), { target: { value: url } });
  if (name) fireEvent.change(screen.getByLabelText('Name (optional)'), { target: { value: name } });
};

describe('the Files block has no form inside it', () => {
  it('holds both pickers as groups, never as forms', async () => {
    setStore(todo(), { canLink: true });
    mount();
    const panel = await openFirst();
    addFile();
    fireEvent.click(screen.getByRole('button', { name: 'From the library' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Add a link' }));
    expect(panel.querySelector('.todo-files form')).toBeNull();
    expect(within(panel).getByRole('group', { name: 'Add files from the library' })).toBeTruthy();
    expect(within(panel).getByRole('group', { name: 'Add a link' })).toBeTruthy();
  });

  it('Enter in the library search adds what is ticked, and does nothing when nothing is', async () => {
    searchFinds(docHit('d1', 'Brief.pdf', 'clients/acme/files/Brief.pdf'));
    mount();
    await openFirst();
    addFile();
    fireEvent.click(screen.getByRole('button', { name: 'From the library' }));
    const search = await screen.findByLabelText('Search the library');
    fireEvent.change(search, { target: { value: 'brief' } });
    const tick = await screen.findByLabelText(/Brief\.pdf/);
    // false = the key's default (submitting a form around the picker) was prevented.
    expect(fireEvent.keyDown(search, { key: 'Enter' })).toBe(false);
    expect(changeTodos).not.toHaveBeenCalled();
    fireEvent.click(tick);
    expect(fireEvent.keyDown(tick, { key: 'Enter' })).toBe(false);
    await waitFor(() =>
      expect(changeTodos).toHaveBeenCalledWith([
        { kind: 'attach', id: 'a.md', path: 'clients/acme/files/Brief.pdf', expect: 'v1' },
      ]),
    );
  });

  it('Enter in either link field adds the link, but not while a word is being composed', async () => {
    setStore(todo(), { canLink: true });
    mount();
    await openFirst();
    fireEvent.click(screen.getByRole('button', { name: 'Add a link' }));
    fillLink('https://example.com/brief', 'The brief');
    fireEvent.keyDown(screen.getByLabelText('Name (optional)'), { key: 'Enter', isComposing: true });
    expect(changeTodos).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(screen.getByLabelText('Name (optional)'), { key: 'Enter' })).toBe(false);
    await waitFor(() =>
      expect(changeTodos).toHaveBeenCalledWith([
        { kind: 'link', id: 'a.md', url: 'https://example.com/brief', name: 'The brief', expect: 'v1' },
      ]),
    );
  });
});

describe('files while editing', () => {
  /** A change that reaches the store: the task is at v2 afterwards, as the real store would show. */
  const saveVersionTwo = () =>
    changeTodos.mockImplementation(async () => {
      const list = { ...(store.current.todos as TodoList), mine: [todo({ version: 'v2' })] };
      store.current = { ...store.current, todos: list };
      return { done: 1, todos: list };
    });

  it('shows the same Files block under Details, with a hint tied to it', async () => {
    setStore(todo(), { canLink: true });
    mount();
    await openFirst();
    edit();
    const form = await screen.findByRole('form', { name: /^Edit/ });
    const block = within(form)
      .getByRole('heading', { name: 'Files and links' })
      .closest('section') as HTMLElement;
    expect(within(block).getByRole('button', { name: 'logo.png' })).toBeTruthy();
    expect(within(block).getByRole('button', { name: 'Add a file' })).toBeTruthy();
    expect(within(block).getByRole('button', { name: 'Add a link' })).toBeTruthy();
    const hint = within(form).getByText('Files and links save as you add them.');
    expect(block.getAttribute('aria-describedby')).toBe(hint.id);
    expect(block.closest('form')).toBe(form);
  });

  it('holds Save while a file change is running', async () => {
    setStore(todo(), { canLink: true });
    let finish: (v: unknown) => void = () => {};
    changeTodos.mockReturnValue(new Promise((r) => (finish = r)));
    mount();
    await openFirst();
    edit();
    fireEvent.click(await screen.findByRole('button', { name: 'Add a link' }));
    fillLink('https://example.com/x');
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' }).getAttribute('aria-disabled')).toBe('true'),
    );
    finish({ done: 1 });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' }).getAttribute('aria-disabled')).toBeNull(),
    );
  });

  it('Save after a file was added sends the fresh version, with no "changed" note', async () => {
    setStore(todo(), { canLink: true });
    saveVersionTwo();
    mount();
    await openFirst();
    edit();
    fireEvent.click(await screen.findByRole('button', { name: 'Add a link' }));
    fillLink('https://example.com/x');
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(1));
    expect(changeTodos.mock.calls[0]?.[0]).toEqual([
      { kind: 'link', id: 'a.md', url: 'https://example.com/x', expect: 'v1' },
    ]);
    await screen.findByText(/Added a link/);
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(2));
    expect(changeTodos.mock.calls[1]?.[0][0]).toMatchObject({ kind: 'edit', title: 'Renamed', expect: 'v2' });
    expect(screen.queryByText(/Your changes are still here/)).toBeNull();
  });

  it('keeps a project picked in the editor when a file is added, and Save still sends it', async () => {
    setStore(todo(), { canLink: true });
    (store.current.todos as TodoList).canProject = true;
    projectsStore.apply(projectList([SITE]));
    saveVersionTwo();
    mount();
    await openFirst();
    edit();
    await screen.findByRole('form', { name: /^Edit/ });
    pickOption('Project', 'Website');
    fireEvent.click(screen.getByRole('button', { name: 'Add a link' }));
    fillLink('https://example.com/x');
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    await screen.findByText(/Added a link/);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(2));
    expect(changeTodos.mock.calls[1]?.[0]).toEqual([
      expect.objectContaining({ kind: 'project', id: 'a.md', project: 'acme/site', expect: 'v2' }),
    ]);
  });

  it('says someone else changed it when the draft was not on the version the change was sent with', async () => {
    setStore(todo(), { canLink: true });
    mount();
    await openFirst();
    edit();
    fireEvent.click(await screen.findByRole('button', { name: 'Add a link' }));
    fillLink('https://example.com/x');
    // A teammate's change reached the list first: the block now sends v3, while the draft is still on v1.
    const list = { ...(store.current.todos as TodoList), mine: [todo({ version: 'v3', title: 'Theirs' })] };
    changeTodos.mockImplementation(async () => ({ done: 1, todos: list }));
    store.current = { ...store.current, todos: list };
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    expect(changeTodos.mock.calls[0]?.[0][0].expect).toBe('v3');
    await waitFor(() =>
      expect(screen.getByRole('form', { name: /^Edit/ }).getAttribute('aria-describedby')).toBeTruthy(),
    );
  });
});

describe('a task passed on (add only)', () => {
  const askedTodo = (over: Partial<AskedTodo> = {}): AskedTodo => ({
    key: 'asked:todo/x.md',
    id: 'x.md',
    state: 'waiting',
    path: 'todo/x.md',
    title: 'Send the quote',
    assignee: 'ben-mcadam',
    assigneeName: 'Ben McAdam',
    due: null,
    details: 'Their notes',
    asked: { slug: 'sam-example', name: 'Sam Example', at: '2026-11-13T12:00:00+00:00', source: 'stamp' },
    done: null,
    version: 'v1',
    attachments: [att()],
    client: 'acme',
    canAttach: true,
    canUpload: true,
    canLink: true,
    ...over,
  });
  const askedList = (over: Partial<AskedTodo> = {}): AskedTodoList => ({
    waiting: [askedTodo(over)],
    done: [],
    historyRead: true,
  });
  const openAsked = async (over: Partial<AskedTodo> = {}) => {
    store.current = { ...store.current, asked: askedList(over) };
    const view = mount();
    fireEvent.click(await screen.findByRole('radio', { name: /^Asked, 1/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send the quote' }));
    return { view, panel: await screen.findByRole('dialog') };
  };

  it('offers Add a file and Add a link but no Remove, and says what can be added', async () => {
    const { panel } = await openAsked({ links: [{ url: 'https://example.com/spec', name: 'The spec' }] });
    expect(within(panel).getByRole('heading', { name: 'Files and links' })).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Add a file' })).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Add a link' })).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(
      within(panel).getByText(
        "This is Ben's task now, so you can't change it, but you can add a file or a link.",
      ),
    ).toBeTruthy();
  });

  it('shows the block read only when the person cannot add (older server or changes off)', async () => {
    const { panel } = await openAsked({ canAttach: undefined, canUpload: undefined, canLink: undefined });
    expect(within(panel).queryByRole('button', { name: 'Add a file' })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Add a link' })).toBeNull();
    expect(within(panel).getByText(/so you can read it but not change it/)).toBeTruthy();
  });

  it('adds only the one kind that is allowed, and words the footer to match', async () => {
    const { panel } = await openAsked({ canUpload: false, canLink: false });
    expect(within(panel).getByRole('button', { name: 'Add a file' })).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: 'Add a link' })).toBeNull();
    expect(within(panel).getByText(/but you can add a file\.$/)).toBeTruthy();
  });

  it('chains the version a change left, as the Asked list has not reloaded yet', async () => {
    changeTodos.mockResolvedValueOnce({ done: 1, written: { id: 'x.md', scope: 'tds', version: 'w2' } });
    changeTodos.mockResolvedValueOnce({ done: 1, written: { id: 'x.md', scope: 'tds', version: 'w3' } });
    await openAsked();
    fireEvent.click(screen.getByRole('button', { name: 'Add a link' }));
    fillLink('https://example.com/one');
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    await screen.findByText(/Added a link/);
    fireEvent.click(screen.getByRole('button', { name: 'Add a link' }));
    fillLink('https://example.com/two');
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(2));
    expect(changeTodos.mock.calls.map((c) => c[0][0].expect)).toEqual(['v1', 'w2']);
  });

  it('trusts the list again once its version has moved on', async () => {
    changeTodos.mockResolvedValue({ done: 1, written: { id: 'x.md', scope: 'tds', version: 'w2' } });
    const { view } = await openAsked();
    fireEvent.click(screen.getByRole('button', { name: 'Add a link' }));
    fillLink('https://example.com/one');
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    await screen.findByText(/Added a link/);
    // The Asked list reloads and now says v9.
    store.current = { ...store.current, asked: askedList({ version: 'v9' }) };
    view.rerender(tree());
    fireEvent.click(screen.getByRole('button', { name: 'Add a link' }));
    fillLink('https://example.com/two');
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(2));
    expect(changeTodos.mock.calls.map((c) => c[0][0].expect)).toEqual(['v1', 'v9']);
  });

  it('uploads to the task as the asker and chains from the version the upload returned', async () => {
    uploadTodoFile.mockResolvedValue({
      ok: true,
      path: 'clients/acme/files/a.pdf',
      personal: false,
      todos: { ...(store.current.todos as TodoList), mine: [] },
      version: 'w2',
    });
    await openAsked();
    addFile();
    pickFiles([file('a.pdf'), file('b.pdf')]);
    await waitFor(() => expect(uploadTodoFile).toHaveBeenCalledTimes(2));
    expect(uploadTodoFile.mock.calls.map((c) => c[0])).toEqual([
      { upload: 'u-a.pdf', id: 'x.md', expect: 'v1' },
      { upload: 'u-b.pdf', id: 'x.md', expect: 'w2' },
    ]);
  });

  it('names who has the task in the one-off question about a personal upload', async () => {
    await openAsked({ client: null });
    addFile();
    pickFiles([file('a.pdf')]);
    expect(
      await screen.findByText(
        "This task has no client in the brain, so the file saves to your personal files. Ben won't be able to open it.",
      ),
    ).toBeTruthy();
    expect(uploadTodoFile).not.toHaveBeenCalled();
  });

  it('names them in the question about a personal file from the library too', async () => {
    searchFinds(docHit('p1', 'Mine.pdf', 'personal/files/Mine.pdf'));
    await openAsked();
    addFile();
    fireEvent.click(screen.getByRole('button', { name: 'From the library' }));
    fireEvent.change(await screen.findByLabelText('Search the library'), { target: { value: 'mine' } });
    fireEvent.click(await screen.findByLabelText(/Mine\.pdf/));
    fireEvent.click(screen.getByRole('button', { name: 'Add file' }));
    expect(
      await screen.findByText(
        "Its name will show on this task for the team, but Ben won't be able to open it.",
      ),
    ).toBeTruthy();
  });
});

describe('files chosen in the Add form', () => {
  const openForm = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Add a task' }));
    return screen.findByRole('form', { name: 'Add a task' });
  };
  const withLinks = () => setStore(todo(), { canLink: true });

  it('holds a link, a file and a library file, each with a Remove, and has no form inside', async () => {
    searchFinds(docHit('d1', 'Brief.pdf', 'clients/acme/files/Brief.pdf'));
    withLinks();
    mount();
    const form = await openForm();
    const block = within(form)
      .getByRole('heading', { name: 'Files and links' })
      .closest('section') as HTMLElement;
    expect(block.querySelector('form')).toBeNull();
    fireEvent.click(within(block).getByRole('button', { name: 'Add a link' }));
    fillLink('https://www.example.com/brief', 'The brief');
    fireEvent.click(within(block).getByRole('button', { name: 'Add link' }));
    expect(within(block).getByText('The brief')).toBeTruthy();
    expect(within(block).getByText('example.com')).toBeTruthy();
    addFile();
    pickFiles([file('quote.pdf')]);
    expect(within(block).getByText('quote.pdf')).toBeTruthy();
    addFile();
    fireEvent.click(screen.getByRole('button', { name: 'From the library' }));
    fireEvent.change(await screen.findByLabelText('Search the library'), { target: { value: 'brief' } });
    fireEvent.click(await screen.findByLabelText(/Brief\.pdf/));
    fireEvent.click(screen.getByRole('button', { name: 'Add file' }));
    expect(within(block).getByText('Brief.pdf')).toBeTruthy();
    // Nothing is sent until the task is added, and each row comes off again.
    expect(changeTodos).not.toHaveBeenCalled();
    for (const name of ['The brief', 'quote.pdf', 'Brief.pdf (Acme)'])
      fireEvent.click(within(block).getByRole('button', { name: `Remove ${name}` }));
    expect(within(block).queryByRole('list')).toBeNull();
  });

  it('shows the type of a library file that waits in the form, and none on an upload', async () => {
    searchFinds({
      item: {
        id: 'd1',
        kind: 'document',
        name: 'report.md',
        title: 'Postcodes report',
        ext: 'md',
        path: 'clients/acme/files/report.md',
      },
      scope: { id: 'acme', name: 'Acme' },
    } as LibrarySearchHit);
    mount();
    const form = await openForm();
    const block = within(form)
      .getByRole('heading', { name: 'Files and links' })
      .closest('section') as HTMLElement;
    addFile();
    pickFiles([file('quote.pdf')]);
    addFile();
    fireEvent.click(screen.getByRole('button', { name: 'From the library' }));
    fireEvent.change(await screen.findByLabelText('Search the library'), { target: { value: 'report' } });
    fireEvent.click(await screen.findByLabelText(/Postcodes report/));
    fireEvent.click(screen.getByRole('button', { name: 'Add file' }));
    const row = within(block).getByText('Postcodes report').closest('li') as HTMLElement;
    expect(row.querySelector(':scope > .lib-type')?.textContent).toBe('MD');
    // Where it lives is the row's note, as a link's site is.
    expect(row.querySelector('.todo-file-note')?.textContent).toBe('Acme');
    // An upload is shown by its file name, which already ends in the type.
    expect(within(block).getByText('quote.pdf').closest('li')?.querySelector('.lib-type')).toBeNull();
    fireEvent.click(within(block).getByRole('button', { name: 'Remove Postcodes report (MD, Acme)' }));
    expect(within(block).queryByText('Postcodes report')).toBeNull();
  });

  it('says each choice, and who can open an upload, to a screen reader', async () => {
    withLinks();
    mount();
    const form = await openForm();
    const block = within(form)
      .getByRole('heading', { name: 'Files and links' })
      .closest('section') as HTMLElement;
    const heard = () => (within(block).getByRole('status').textContent ?? '').replace(/\s+/g, ' ').trim();
    expect(heard()).toBe('');
    fireEvent.click(within(block).getByRole('button', { name: 'Add a link' }));
    fillLink('https://www.example.com/brief', 'The brief');
    fireEvent.click(within(block).getByRole('button', { name: 'Add link' }));
    expect(heard()).toBe('Added a link: The brief. 1 file or link chosen.');
    addFile();
    pickFiles([file('quote.pdf')]);
    expect(heard()).toBe(
      'Added quote.pdf. 2 files and links chosen. This task has no client in the brain, so uploaded files save to your personal files. Only you can open them.',
    );
    fireEvent.click(within(block).getByRole('button', { name: 'Remove quote.pdf' }));
    expect(heard()).toBe('Removed quote.pdf. 1 file or link chosen.');
  });

  it('checks type, size and the cap as each file is chosen', async () => {
    withLinks();
    mount();
    const form = await openForm();
    addFile();
    pickFiles([file('virus.exe')]);
    expect((await within(form).findByRole('alert')).textContent).toContain('"virus.exe" wasn\'t added');
    addFile();
    pickFiles([file('big.pdf', MAX_UPLOAD_BYTES + 1)]);
    expect((await within(form).findByRole('alert')).textContent).toContain(
      '"big.pdf" wasn\'t added: it is over 32 MB.',
    );
    addFile();
    pickFiles(Array.from({ length: TODO_ATTACHMENTS_MAX + 1 }, (_, i) => file(`f${i}.pdf`)));
    expect((await within(form).findByRole('alert')).textContent).toBe(
      `A task can hold up to ${TODO_ATTACHMENTS_MAX} files.`,
    );
  });

  it('names the web page types and turns away a web page over 5 MB', async () => {
    withLinks();
    mount();
    const form = await openForm();
    addFile();
    pickFiles([file('virus.exe')]);
    expect((await within(form).findByRole('alert')).textContent).toContain(
      'Markdown, text and web page (HTML) files can be added.',
    );
    addFile();
    pickFiles([file('big.html', HTML_UPLOAD_MAX_BYTES + 1)]);
    expect((await within(form).findByRole('alert')).textContent).toContain(
      '"big.html" wasn\'t added: web pages can be up to 5 MB.',
    );
    addFile();
    pickFiles([file('page.htm', 1000)]);
    expect(await within(form).findByText(/Added page\.htm/)).toBeTruthy();
  });

  it('refuses a link twice and a bad address, in the block', async () => {
    withLinks();
    mount();
    const form = await openForm();
    fireEvent.click(within(form).getByRole('button', { name: 'Add a link' }));
    fillLink('https://example.com/a');
    fireEvent.click(within(form).getByRole('button', { name: 'Add link' }));
    // Once held, the first closes its form.
    await waitFor(() => expect(within(form).queryByLabelText('Web address')).toBeNull());
    fireEvent.click(within(form).getByRole('button', { name: 'Add a link' }));
    fillLink('https://example.com/a');
    fireEvent.click(within(form).getByRole('button', { name: 'Add link' }));
    expect((await within(form).findByRole('alert')).textContent).toBe('That link is already added.');
    expect(within(form).getAllByRole('button', { name: /^Remove/ })).toHaveLength(1);
  });

  it('says live where uploads and personal files will go, naming who it is for', async () => {
    searchFinds(docHit('p1', 'Mine.pdf', 'personal/files/Mine.pdf'));
    withLinks();
    mount();
    const form = await openForm();
    addFile();
    pickFiles([file('quote.pdf')]);
    const own =
      'This task has no client in the brain, so uploaded files save to your personal files. Only you can open them.';
    const note = { selector: '.todo-note' };
    expect(within(form).getByText(own, note)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText('Assigned to'), { target: { value: 'ben-mcadam' } });
    expect(within(form).queryByText(own, note)).toBeNull();
    const bens =
      "This task has no client in the brain, so uploaded files save to your personal files. Ben won't be able to open them.";
    expect(within(form).getByText(bens, note)).toBeTruthy();
    // The line a screen reader hears follows the note, as nothing else says it changed.
    expect(
      within(form)
        .getAllByRole('status')
        .some((s) => s.textContent?.includes(bens)),
    ).toBe(true);
    addFile();
    fireEvent.click(screen.getByRole('button', { name: 'From the library' }));
    fireEvent.change(await screen.findByLabelText('Search the library'), { target: { value: 'mine' } });
    fireEvent.click(await screen.findByLabelText(/Mine\.pdf/));
    fireEvent.click(screen.getByRole('button', { name: 'Add file' }));
    expect(
      within(form).getByText(
        "A personal file's name shows on this task for the team, but Ben won't be able to open it.",
        note,
      ),
    ).toBeTruthy();
    // Kept personal, nothing is shown to a team, so neither line applies.
    fireEvent.change(within(form).getByLabelText('Assigned to'), { target: { value: 'sam-example' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Keep it personal' }));
    expect(within(form).queryByText(/personal files/, note)).toBeNull();
    expect(within(form).queryByText(/A personal file's name/, note)).toBeNull();
    expect(
      within(form)
        .getAllByRole('status')
        .some((s) => /personal file/.test(s.textContent ?? '')),
    ).toBe(false);
  });

  it('counts as unsaved work: closing asks first', async () => {
    withLinks();
    mount();
    const form = await openForm();
    fireEvent.click(within(form).getByRole('button', { name: 'Add a link' }));
    fillLink('https://example.com/a');
    fireEvent.click(within(form).getByRole('button', { name: 'Add link' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close task' }));
    expect(await screen.findByText('Discard your changes?')).toBeTruthy();
  });

  it('Enter in a link field adds the link and does not add the task', async () => {
    withLinks();
    mount();
    const form = await openForm();
    fireEvent.change(within(form).getByLabelText('What needs doing?'), { target: { value: 'Job' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add a link' }));
    fillLink('https://example.com/a');
    expect(fireEvent.keyDown(screen.getByLabelText('Web address'), { key: 'Enter' })).toBe(false);
    expect(within(form).getByRole('button', { name: 'Remove example.com' })).toBeTruthy();
    expect(changeTodos).not.toHaveBeenCalled();
  });
});
