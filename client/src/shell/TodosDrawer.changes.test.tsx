// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoChangeAccess, TodoItem, TodoList } from '../../../shared/contract.ts';
import type { HeldTodo } from '../store.tsx';

const store = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const uploads = vi.hoisted(() => ({ uploadFile: vi.fn(), discardUpload: vi.fn() }));
vi.mock('../api.ts', async (original) => ({ ...(await original<typeof import('../api.ts')>()), ...uploads }));
vi.mock('../store.tsx', () => ({ useStore: () => store.current, TODO_UNDO_MS: 10_000 }));
vi.mock('./ShellProvider.tsx', async () => ({
  useShell: (await import('./todo-test-kit.tsx')).useFakeShell,
}));
vi.mock('./TodoDetailsEditor.tsx', async () => ({
  default: (await import('./todo-test-kit.tsx')).FakeDetailsEditor,
}));
vi.mock('../todo-doc/index.ts', async () => (await import('./todo-test-kit.tsx')).todoDocFake);
const { askedStoreFields } = await import('./todo-test-kit.tsx');

const { fakeShell, sent } = await import('./todo-test-kit.tsx');

const { TodosDrawer, resetTodoFolds, rebase } = await import('./TodosDrawer.tsx');

const todo = (over: Partial<TodoItem> = {}): TodoItem => ({
  id: 't1.md',
  scope: 'tds',
  key: 't1.md',
  path: 'todo/t1.md',
  handover: null,
  createdBy: null,
  title: 'Renew contract',
  assignee: 'sam-example',
  due: '2030-01-01',
  surfaceDate: null,
  project: null,
  client: null,
  created: null,
  source: null,
  details: 'Some notes',
  version: 'v1',
  attachments: [],
  ...over,
});
let canAddOpen = false;
let canUsePersonal = false;
/** Files and links can be added (canAttach, canUpload, canLink). */
let filesOn = false;
const list = (changes: TodoChangeAccess, items: TodoItem[] = [todo()]): TodoList => ({
  mine: items,
  open: [],
  othersCount: 0,
  team: [
    { slug: 'sam-example', name: 'Sam Example' },
    { slug: 'ben-mcadam', name: 'Ben McAdam' },
  ],
  changes,
  canAddOpen,
  canAttach: filesOn,
  canUpload: filesOn,
  ...(filesOn ? { canLink: true } : {}),
  canUsePersonal,
});

const changeTodos = vi.fn();
const uploadTodoFile = vi.fn();
const openView = vi.fn();
const openSettings = vi.fn();
const holdTodo = vi.fn();
const undoHeld = vi.fn();

function setStore(changes: TodoChangeAccess, items?: TodoItem[], heldTodos: HeldTodo[] = []) {
  store.current = {
    ...askedStoreFields,
    changeTodos,
    openView,
    openSettings,
    heldTodos,
    holdTodo,
    undoHeld,
    pauseHeld: vi.fn(),
    resumeHeld: vi.fn(),
    completeTodo: vi.fn(),
    uploadTodoFile,
    newChat: vi.fn(),
    openChat: vi.fn(),
    view: 'chat',
    activeChat: { kind: 'new', key: 1, draft: '', skill: null, todoId: null },
    boot: { clients: [], identity: { slug: 'sam-example' }, prefs: { directWrites: true } },
    todos: list(changes, items),
    sessions: { live: [], past: [] },
  };
}

/** Opens the panel's add form (the panel loads the first time, hence the wait). */
const openAdd = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Add a task' }));
  await screen.findByRole('form', { name: 'Add a task' });
};
/** Opens a to-do in the panel, already editing. */
const openEdit = async (title = 'Renew contract') => {
  // The row has no Edit button (2026-12-07): the title opens the task, and Edit is in the panel's header band.
  fireEvent.click(screen.getByRole('button', { name: title }));
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await screen.findByRole('form', { name: /^Edit/ });
};

/** The task's read view, as pressing its title opens it. */
const openRead = async (title = 'Renew contract') => {
  fireEvent.click(screen.getByRole('button', { name: title }));
  return screen.findByRole('dialog');
};

beforeEach(() => {
  resetTodoFolds();
  canAddOpen = false;
  canUsePersonal = false;
  filesOn = false;
  uploadTodoFile.mockReset();
  uploads.uploadFile.mockReset();
  uploads.uploadFile.mockImplementation(async (_f: File, name: string) => ({ id: `u-${name}` }));
  uploads.discardUpload.mockReset();
  changeTodos.mockReset();
  changeTodos.mockResolvedValue({ done: 1, todos: list('on', [todo({ version: 'v2' })]) });
  openView.mockReset();
  openSettings.mockReset();
  holdTodo.mockReset();
  undoHeld.mockReset();
  setStore('on');
});
afterEach(cleanup);
beforeEach(() => fakeShell.reset());

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('Tasks drawer, changing tasks', () => {
  it('shows the controls only when changes are on', () => {
    render(<TodosDrawer />);
    expect(screen.getByRole('button', { name: 'Add a task' })).toBeTruthy();
    // A row never has an Edit button: Edit is in the open task's header band.
    expect(screen.queryByRole('button', { name: /^Edit/ })).toBeNull();
    cleanup();
    fakeShell.reset();
    for (const c of ['restricted', 'no-skill', 'switched-off'] as const) {
      setStore(c);
      render(<TodosDrawer />);
      expect(screen.queryByRole('button', { name: 'Add a task' })).toBeNull();
      expect(screen.queryByRole('button', { name: /^Edit/ })).toBeNull();
      cleanup();
      fakeShell.reset();
    }
  });

  it('shows the switched-off line with a Settings link, and nothing for restricted', () => {
    setStore('switched-off');
    render(<TodosDrawer />);
    expect(screen.getByText(/Adding and editing tasks is switched off/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(openSettings).toHaveBeenCalledWith('general', 'set-direct');
    cleanup();
    fakeShell.reset();
    setStore('restricted');
    render(<TodosDrawer />);
    expect(screen.queryByText(/switched off/)).toBeNull();
  });

  it('the Settings link closes a floating drawer first, so the sheet is not inert', () => {
    setStore('switched-off');
    fakeShell.reset({}, true);
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(sent.map((a) => a.type)).toContain('close-drawer');
    expect(openSettings).toHaveBeenCalledWith('general', 'set-direct');
  });

  it('with the drawer floating, the link closes only the drawer (which closes the panel), never asking twice', async () => {
    setStore('switched-off');
    (store.current as { view: string }).view = 'settings';
    fakeShell.reset({}, true);
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: 'Renew contract' }));
    await waitFor(() => expect(fakeShell.state.todoPanel).not.toBeNull());
    sent.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    // Other actions (the panel's list order) may arrive while it loads; what matters is one close, no second question.
    const types = sent.map((a) => a.type);
    expect(types).toContain('close-drawer');
    expect(types).not.toContain('close-todo');
    expect(types).not.toContain('ask-todo');
  });

  it('already on Settings, the link closes an open task panel without putting focus back on its row', async () => {
    setStore('switched-off');
    (store.current as { view: string }).view = 'settings';
    render(<TodosDrawer />);
    const row = screen.getByRole('button', { name: 'Renew contract' });
    fireEvent.click(row);
    await waitFor(() => expect(fakeShell.state.todoPanel).not.toBeNull());
    const link = screen.getByRole('button', { name: 'Settings' });
    link.focus();
    fireEvent.click(link);
    expect(fakeShell.state.todoPanel).toBeNull();
    expect(openSettings).toHaveBeenCalledWith('general', 'set-direct');
    // Give the drawer's focus-return effects a chance to run: the row must not take focus.
    await new Promise((r) => setTimeout(r, 20));
    expect(document.activeElement).not.toBe(row);
  });

  it('adds with the person themselves as the default assignee', async () => {
    render(<TodosDrawer />);
    await openAdd();
    type('What needs doing?', '  Ring the client ');
    const who = screen.getByLabelText('Assigned to') as HTMLSelectElement;
    expect(who.value).toBe('sam-example');
    expect([...who.options].map((o) => o.text)).toEqual(['Me', 'Ben McAdam']);
    fireEvent.submit(screen.getByRole('form', { name: 'Add a task' }));
    await waitFor(() =>
      expect(changeTodos).toHaveBeenCalledWith([
        { kind: 'add', title: 'Ring the client', due: null, assignee: 'sam-example' },
      ]),
    );
  });

  it('cancels the add form with Escape', async () => {
    render(<TodosDrawer />);
    await openAdd();
    fireEvent.keyDown(screen.getByLabelText('What needs doing?'), { key: 'Escape' });
    expect(screen.queryByLabelText('What needs doing?')).toBeNull();
    expect(changeTodos).not.toHaveBeenCalled();
  });

  it('saves title and date now, in order, and holds the pass-on with an Undo', async () => {
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Assigned to', 'ben-mcadam');
    type('Due date', '2030-02-02');
    type('Title', 'Renew the contract');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(holdTodo).toHaveBeenCalled());
    expect(changeTodos).toHaveBeenCalledWith([
      { kind: 'edit', id: 't1.md', title: 'Renew the contract', expect: 'v1' },
      { kind: 'due', id: 't1.md', due: '2030-02-02' },
    ]);
    expect(holdTodo).toHaveBeenCalledWith({
      todoId: 't1.md',
      title: 'Renew the contract',
      kind: 'assignee',
      label: 'Passed to Ben McAdam',
      action: { kind: 'assignee', id: 't1.md', assignee: 'ben-mcadam', expect: 'v2' },
    });
    expect(await screen.findByText('Passed to Ben McAdam. You can undo this for 10 seconds.')).toBeTruthy();
    expect(screen.queryByRole('form', { name: /^Edit/ })).toBeNull();
  });

  it('holds a pass-on alone without sending anything yet', async () => {
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Assigned to', '');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(holdTodo).toHaveBeenCalled());
    expect(changeTodos).not.toHaveBeenCalled();
    expect(holdTodo.mock.calls[0]?.[0]).toMatchObject({ label: 'Made open to anyone' });
  });

  it('sends details only when they changed, and Clear date sends null', async () => {
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Details', 'New notes');
    fireEvent.click(screen.getByRole('button', { name: 'Clear date' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    expect(changeTodos).toHaveBeenCalledWith([
      { kind: 'edit', id: 't1.md', title: 'Renew contract', details: 'New notes', expect: 'v1' },
      { kind: 'due', id: 't1.md', due: null },
    ]);
  });

  it('keeps the editor open and says so when only part of a save went through', async () => {
    changeTodos.mockResolvedValue({
      done: 1,
      error: { code: 'internal', message: 'The change could not be made.' },
    });
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Title', 'Renew it');
    type('Due date', '2030-03-03');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText(
        'Some of your changes were saved, but not all. Your other changes are still here. Press Save to try again.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('form', { name: /^Edit/ })).toBeTruthy();
  });

  it('shows the server message and keeps the editor when nothing was saved', async () => {
    changeTodos.mockResolvedValue({
      done: 0,
      error: { code: 'not-found', message: 'That task could not be found.' },
    });
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Title', 'Renew it');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('That task could not be found. Your changes are still here.'),
    ).toBeTruthy();
    expect(screen.getByRole('form', { name: /^Edit/ })).toBeTruthy();
  });

  it('deletes without a second question, held with an Undo and nothing sent yet', async () => {
    render(<TodosDrawer />);
    await openRead('Renew contract');
    // Delete has an Undo, so it is a neutral row in the More menu, not red (design-system.md rule 5).
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.getByRole('menuitem', { name: 'Delete' }).getAttribute('data-variant')).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    await waitFor(() => expect(holdTodo).toHaveBeenCalled());
    expect(holdTodo).toHaveBeenCalledWith({
      todoId: 't1.md',
      title: 'Renew contract',
      kind: 'delete',
      label: 'Deleted',
      action: { kind: 'delete', id: 't1.md', expect: 'v1' },
    });
    expect(changeTodos).not.toHaveBeenCalled();
    expect(screen.getByText('Deleted. You can undo this for 10 seconds.')).toBeTruthy();
    expect(screen.queryByRole('form', { name: /^Edit/ })).toBeNull();
  });

  it('has no tick box: Mark as done in the opened task holds it instead of sending it', async () => {
    render(<TodosDrawer />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    await openRead('Renew contract');
    fireEvent.click(screen.getByRole('button', { name: 'Mark as done' }));
    expect(holdTodo).toHaveBeenCalledWith({
      todoId: 't1.md',
      title: 'Renew contract',
      kind: 'tick',
      label: 'Marked as done',
      action: null,
    });
    expect(changeTodos).not.toHaveBeenCalled();
    expect(screen.queryByRole('form', { name: /^Edit/ })).toBeNull();
  });

  it('edit mode has only Save and Cancel: no Start a chat, Mark as done or Delete, and no note about them', async () => {
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Title', 'Renew it');
    const form = screen.getByRole('form', { name: /^Edit/ });
    const foot = form.querySelector('.todo-foot') as HTMLElement;
    expect([...foot.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual([
      'Save',
      'Cancel',
    ]);
    for (const name of ['Start a chat', 'Mark as done', 'Delete'])
      expect(within(form).queryByRole('button', { name })).toBeNull();
    expect(screen.queryByText('Save or cancel your changes before marking it as done.')).toBeNull();
  });

  // A held row is the shared Undo line now (plan 2026-11-22-ux-consistency, decision 12): a sentence saying what
  // happened in place of the struck-through title and its label.
  it('shows a held task as an Undo line, and Undo puts it back', () => {
    const held: HeldTodo = {
      todoId: 't1.md',
      title: 'Renew contract',
      kind: 'delete',
      label: 'Deleted',
      action: { kind: 'delete', id: 't1.md', expect: 'v1' },
    };
    setStore('on', undefined, [held]);
    render(<TodosDrawer />);
    expect(screen.queryByRole('button', { name: 'Pin: Renew contract' })).toBeNull();
    const line = screen.getByText('"Renew contract" deleted.').closest('li') as HTMLElement;
    expect(line.classList.contains('undo-line')).toBe(true);
    expect(line.querySelector('.undo-line-bar')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Undo deleting "Renew contract"' }));
    expect(undoHeld).toHaveBeenCalledWith('t1.md');
    expect(screen.getByText('Undone.')).toBeTruthy();
  });

  it('says who a held task was passed to', () => {
    setStore('on', undefined, [
      {
        todoId: 't1.md',
        title: 'Renew contract',
        kind: 'assignee',
        label: 'Passed to Ben McAdam',
        action: { kind: 'assignee', id: 't1.md', assignee: 'ben-mcadam' },
      },
    ]);
    render(<TodosDrawer />);
    expect(screen.getByText('"Renew contract" passed to Ben McAdam.')).toBeTruthy();
  });

  it('does not hold the pass-on when the title or date part of the save fails', async () => {
    changeTodos.mockResolvedValue({ done: 0, error: { code: 'internal', message: 'Nope.' } });
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Title', 'Renew it');
    type('Assigned to', 'ben-mcadam');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Nope. Your changes are still here.');
    expect(holdTodo).not.toHaveBeenCalled();
    expect(screen.getByRole('form', { name: /^Edit/ })).toBeTruthy();
  });

  it('shows Sending… in place of Undo once the change is on its way', () => {
    setStore('on', undefined, [
      {
        todoId: 't1.md',
        title: 'Renew contract',
        kind: 'delete',
        label: 'Deleted',
        action: { kind: 'delete', id: 't1.md', expect: 'v1' },
        sending: true,
      },
    ]);
    render(<TodosDrawer />);
    expect(screen.getByText('Sending…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull();
  });

  it('shows over-long details read-only and never sends them', async () => {
    setStore('on', [todo({ details: 'x'.repeat(8001) })]);
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    // Read only: shown, but with no text box to type in.
    expect(screen.getByLabelText('Details').getAttribute('role')).toBe('group');
    expect(screen.queryByRole('textbox', { name: 'Details' })).toBeNull();
    expect(
      screen.getByText('These details are too long to edit here. Change them in a chat instead.'),
    ).toBeTruthy();
    type('Title', 'Renew it');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    expect(changeTodos).toHaveBeenCalledWith([
      { kind: 'edit', id: 't1.md', title: 'Renew it', expect: 'v1' },
    ]);
  });
});

describe('Tasks drawer, conflict check and open adds', () => {
  it('sends the version captured when the editor opened, not a refreshed one', async () => {
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    // The list refreshes behind the open editor.
    (store.current.todos as TodoList).mine[0] = todo({ version: 'v9' });
    type('Title', 'Renew it');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    expect(changeTodos.mock.calls[0]?.[0][0]).toMatchObject({ kind: 'edit', expect: 'v1' });
  });

  it('carries the opened version on a pass-on that is the only change', async () => {
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Assigned to', 'ben-mcadam');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(holdTodo).toHaveBeenCalled());
    expect(holdTodo.mock.calls[0]?.[0].action).toMatchObject({ kind: 'assignee', expect: 'v1' });
  });

  it('does not hold the pass-on when the task is missing after the save', async () => {
    changeTodos.mockResolvedValue({ done: 1, todos: list('on', []) });
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Assigned to', 'ben-mcadam');
    type('Title', 'Renew it');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/no longer in your list/)).toBeTruthy();
    expect(holdTodo).not.toHaveBeenCalled();
  });

  it('on a changed refusal keeps the editor and draft, shows the message and adopts the new version', async () => {
    changeTodos.mockResolvedValueOnce({
      done: 0,
      error: { code: 'changed', message: 'Someone else changed this.' },
      todos: list('on', [todo({ title: 'Theirs', version: 'v7' })]),
    });
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Title', 'Mine');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const msg = await screen.findByText('Someone else changed this. Your changes are still here.');
    expect(msg.getAttribute('role')).toBe('status');
    expect(msg.getAttribute('data-tone')).toBe('error');
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Mine');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(2));
    expect(changeTodos.mock.calls[1]?.[0][0]).toMatchObject({ kind: 'edit', title: 'Mine', expect: 'v7' });
  });

  it('rebases on a changed refusal: only what the person edited is sent, and the note lists the differences', async () => {
    const fresh = list('on', [
      todo({ title: 'Theirs', due: '2031-05-05', details: 'Ben notes', version: 'v7' }),
    ]);
    changeTodos.mockImplementationOnce(async () => {
      store.current.todos = fresh; // the store reloads the list
      return { done: 0, error: { code: 'changed', message: 'Someone else changed this.' }, todos: fresh };
    });
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Title', 'Mine');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/Your changes are still here/);
    expect((screen.getByLabelText('Details') as HTMLTextAreaElement).value).toBe('Ben notes');
    expect((screen.getByLabelText('Due date') as HTMLInputElement).value).toBe('2031-05-05');
    const note = screen.getByText(/Someone else changed this task while you were editing/);
    expect(note.textContent).toContain('\u201cTheirs\u201d');
    expect(note.textContent).not.toContain('different details');
    expect(note.textContent).toContain('Press Save to replace it with yours, or Cancel to keep theirs.');
    expect(screen.getByRole('form', { name: /^Edit/ }).getAttribute('aria-describedby')).toBe(note.id);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(2));
    expect(changeTodos.mock.calls[1]?.[0]).toEqual([
      { kind: 'edit', id: 't1.md', title: 'Mine', expect: 'v7' },
    ]);
  });

  // The title and details step went through (the script added a title history line) and the date step failed:
  // pressing Save again must send only the date, never the typed details without that line.
  it('after a save that half went through, Save again sends only what is still unsaved', async () => {
    const fresh = list('on', [
      todo({
        title: 'Renew it',
        details: 'New notes\n\n## Title history\n\n- 2030-01-01: was "Renew contract"',
        version: 'v2',
      }),
    ]);
    changeTodos.mockImplementationOnce(async () => {
      store.current.todos = fresh;
      return { done: 1, error: { code: 'internal', message: 'Nope.' }, todos: fresh };
    });
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Title', 'Renew it ');
    type('Details', 'New notes');
    type('Due date', '2030-02-02');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/Some of your changes were saved, but not all/);
    expect((screen.getByLabelText('Details') as HTMLTextAreaElement).value).toContain('## Title history');
    changeTodos.mockResolvedValueOnce({ done: 1, todos: fresh });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(2));
    expect(changeTodos.mock.calls[1]?.[0]).toEqual([
      { kind: 'due', id: 't1.md', due: '2030-02-02', expect: 'v2' },
    ]);
  });

  it('keeps text typed while a failing save is in flight', async () => {
    let fail: (v: unknown) => void = () => {};
    changeTodos.mockImplementationOnce(
      () =>
        new Promise((r) => {
          fail = r;
        }),
    );
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Title', 'Mine');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    type('Details', 'typed meanwhile');
    fail({
      done: 0,
      error: { code: 'changed', message: 'Someone else changed this.' },
      todos: list('on', [todo({ title: 'Theirs', version: 'v7' })]),
    });
    await screen.findByText(/Your changes are still here/);
    expect((screen.getByLabelText('Details') as HTMLTextAreaElement).value).toBe('typed meanwhile');
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Mine');
  });

  it('Cancel after a conflict asks, and on Discard closes the editor and the row shows the fresh title', async () => {
    const fresh = list('on', [todo({ title: 'Theirs', version: 'v7' })]);
    changeTodos.mockImplementationOnce(async () => {
      store.current.todos = fresh;
      return { done: 0, error: { code: 'changed', message: 'Someone else changed this.' }, todos: fresh };
    });
    const view = render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Title', 'Mine');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/Your changes are still here/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    // Cancel asks first now (rule 9); do what the real shell does on Discard: drop the dirt, then go on.
    expect(screen.getByText('Discard your changes?')).toBeTruthy();
    const after = fakeShell.state.todoPanel?.ask;
    fakeShell.dispatch({ type: 'set-todo-dirty', dirty: false });
    if (after) fakeShell.dispatch(after);
    view.rerender(<TodosDrawer />);
    expect(screen.queryByRole('form', { name: /^Edit/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Theirs' })).toBeTruthy();
  });

  it('offers Open to anyone when adding only with canAddOpen, and sends assignee null', async () => {
    render(<TodosDrawer />);
    await openAdd();
    expect(screen.queryByRole('option', { name: 'Open to anyone' })).toBeNull();
    cleanup();
    fakeShell.reset();
    canAddOpen = true;
    setStore('on');
    render(<TodosDrawer />);
    await openAdd();
    type('What needs doing?', 'Anyone can do this');
    type('Assigned to', '');
    fireEvent.submit(screen.getByRole('form', { name: 'Add a task' }));
    await waitFor(() =>
      expect(changeTodos).toHaveBeenCalledWith([
        { kind: 'add', title: 'Anyone can do this', due: null, assignee: null },
      ]),
    );
  });
});

describe('Tasks drawer, edge cases', () => {
  it('after a part-saved edit keeps the unsaved date and sends only that next', async () => {
    changeTodos.mockImplementationOnce(async () => {
      const fresh = list('on', [todo({ title: 'Renew it', version: 'v2' })]);
      store.current.todos = fresh;
      return { done: 1, todos: fresh, error: { code: 'internal', message: 'The change could not be made.' } };
    });
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Title', 'Renew it');
    type('Due date', '2030-03-03');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/Some of your changes were saved/);
    expect((screen.getByLabelText('Due date') as HTMLInputElement).value).toBe('2030-03-03');
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Renew it');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(2));
    expect(changeTodos).toHaveBeenLastCalledWith([
      { kind: 'due', id: 't1.md', due: '2030-03-03', expect: 'v2' },
    ]);
  });

  it('marks errors in the status line', async () => {
    changeTodos.mockResolvedValue({ done: 0, error: { code: 'internal', message: 'Nope.' } });
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    type('Title', 'x');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByText('Nope. Your changes are still here.')).getAttribute('data-tone')).toBe(
      'error',
    );
  });

  it('drops the "You can undo" line once the held change is sent, but keeps "Undone."', async () => {
    const held: HeldTodo = {
      todoId: 't1.md',
      title: 'Renew contract',
      kind: 'tick',
      label: 'Marked as done',
      action: null,
    };
    const { rerender } = render(<TodosDrawer />);
    await openRead('Renew contract');
    fireEvent.click(screen.getByRole('button', { name: 'Mark as done' }));
    setStore('on', undefined, [held]);
    rerender(<TodosDrawer />);
    expect(screen.getByText('Marked as done. You can undo this for 10 seconds.')).toBeTruthy();
    setStore('on', [], []);
    rerender(<TodosDrawer />);
    expect(screen.queryByText(/You can undo this/)).toBeNull();

    cleanup();
    fakeShell.reset();
    setStore('on', undefined, [held]);
    const second = render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo marking as done "Renew contract"' }));
    setStore('on', undefined, []);
    second.rerender(<TodosDrawer />);
    expect(screen.getByText('Undone.')).toBeTruthy();
  });

  it('puts focus on the Add button when a held row is sent and leaves the list', () => {
    const held: HeldTodo = {
      todoId: 't1.md',
      title: 'Renew contract',
      kind: 'tick',
      label: 'Marked as done',
      action: null,
    };
    setStore('on', undefined, [held]);
    const { rerender } = render(<TodosDrawer />);
    const undoButton = screen.getByRole('button', { name: /^Undo/ });
    undoButton.focus();
    setStore('on', [], []);
    rerender(<TodosDrawer />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add a task' }));
  });
});

// Files chosen in the Add form go on once the task exists (plan 2026-12-07-task-files-anywhere, decisions 3, 5, 7).
describe('adding a task with files and links', () => {
  const file = (name: string) => new File(['x'], name);
  const added = (id: string) => todo({ id, key: id, title: 'Job', version: 'n1' });
  /** The add reply: the new task named in `written`, and in the list too when it is the person's own. */
  const addReply = (own: boolean) => ({
    done: 1,
    todos: list('on', own ? [todo(), added('n.md')] : [todo()]),
    written: { id: own ? 'n.md' : 'x.md', scope: 'tds', version: 'n1' },
  });
  /** The reply for the person's own task; the store shows the new task from then on, as the real one does. */
  const ownAdd = async () => {
    const reply = addReply(true);
    store.current = { ...store.current, todos: reply.todos };
    return reply;
  };
  const status = () => screen.getAllByRole('status').map((s) => s as HTMLElement);
  const said = async (text: string) => (await screen.findAllByText(text))[0] as HTMLElement;
  const stageLink = (url: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Add a link' }));
    type('Web address', url);
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
  };
  const stageFile = (...names: string[]) => {
    fireEvent.click(screen.getByRole('button', { name: 'Add a file' }));
    fireEvent.change(screen.getByLabelText('Choose files to upload'), {
      target: { files: names.map(file) },
    });
  };
  const addIt = async (title = 'Job', who = 'sam-example') => {
    await openAdd();
    type('What needs doing?', title);
    if (who !== 'sam-example') type('Assigned to', who);
  };
  const submit = () => fireEvent.submit(screen.getByRole('form', { name: 'Add a task' }));
  const ok = (version: string) => ({
    ok: true as const,
    path: 'personal/files/a.pdf',
    personal: true,
    todos: list('on', []),
    version,
  });

  beforeEach(() => {
    filesOn = true;
    setStore('on');
  });

  it('adds the task, then its link, for your own task, and opens it to read', async () => {
    changeTodos.mockImplementationOnce(ownAdd).mockResolvedValueOnce({ done: 1 });
    render(<TodosDrawer />);
    await addIt();
    stageLink('https://example.com/brief');
    submit();
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(2));
    expect(changeTodos.mock.calls[0]?.[0]).toEqual([
      { kind: 'add', title: 'Job', due: null, assignee: 'sam-example' },
    ]);
    expect(changeTodos.mock.calls[1]?.[0]).toEqual([
      { kind: 'link', id: 'n.md', url: 'https://example.com/brief', expect: 'n1' },
    ]);
    await said('Added, with 1 link.');
    expect(fakeShell.state.todoPanel).toMatchObject({ key: 'n.md', mode: 'read' });
  });

  it('for someone else, finds the task from the reply, adds a file then a link, and closes the panel', async () => {
    changeTodos.mockResolvedValueOnce(addReply(false)).mockResolvedValueOnce({ done: 1 });
    uploadTodoFile.mockResolvedValueOnce(ok('w2'));
    render(<TodosDrawer />);
    await addIt('Job', 'ben-mcadam');
    stageLink('https://example.com/brief');
    stageFile('quote.pdf');
    submit();
    await said('Added for Ben, with 1 file and 1 link.');
    expect(uploadTodoFile).toHaveBeenCalledWith({ upload: 'u-quote.pdf', id: 'x.md', expect: 'n1' });
    expect(changeTodos.mock.calls[1]?.[0]).toEqual([
      { kind: 'link', id: 'x.md', url: 'https://example.com/brief', expect: 'w2' },
    ]);
    expect(fakeShell.state.todoPanel).toBeNull();
  });

  it('says how far it got, and where to add the rest, when a file fails for someone else', async () => {
    changeTodos.mockResolvedValueOnce(addReply(false));
    uploadTodoFile.mockResolvedValueOnce(ok('w2')).mockResolvedValueOnce({
      ok: false,
      error: { code: 'bad-request', message: 'That file is too big.' },
    });
    render(<TodosDrawer />);
    await addIt('Job', 'ben-mcadam');
    stageFile('a.pdf', 'quote.pdf');
    submit();
    const line = await said(
      'The task was added, with 1 of 2 files and links. "quote.pdf" couldn\'t be added: That file is too big. Open it in Asked to add the rest.',
    );
    expect(status().some((s) => s.dataset.tone === 'error' && s.textContent === line.textContent)).toBe(true);
    expect(uploads.discardUpload).toHaveBeenCalledWith('u-quote.pdf');
    expect(fakeShell.state.todoPanel).toBeNull();
  });

  it('names the file that failed when none went on, and keeps your own task open', async () => {
    changeTodos.mockImplementationOnce(ownAdd);
    uploadTodoFile.mockResolvedValueOnce({
      ok: false,
      error: { code: 'bad-request', message: 'That file is too big.' },
    });
    render(<TodosDrawer />);
    await addIt();
    stageFile('quote.pdf');
    submit();
    await said('The task was added, but "quote.pdf" couldn\'t be added: That file is too big.');
    expect(fakeShell.state.todoPanel).toMatchObject({ key: 'n.md', mode: 'read' });
  });

  it('says the files were not added when the reply names no task', async () => {
    changeTodos.mockResolvedValueOnce({ done: 1, todos: list('on', [todo()]) });
    render(<TodosDrawer />);
    await addIt('Job', 'ben-mcadam');
    stageLink('https://example.com/brief');
    submit();
    await said('The task was added, but its files and links were not. Open it in Asked to add them.');
    expect(changeTodos).toHaveBeenCalledTimes(1);
  });

  it('shows the progress while it adds, and holds the form until it is done', async () => {
    changeTodos.mockImplementationOnce(ownAdd);
    let finish: (v: unknown) => void = () => {};
    uploadTodoFile.mockReturnValueOnce(new Promise((r) => (finish = r)));
    render(<TodosDrawer />);
    await addIt();
    stageFile('a.pdf');
    submit();
    await said('Adding 1 of 1…');
    finish(ok('w2'));
    await said('Added, with 1 file.');
  });

  it('adds with nothing staged exactly as before', async () => {
    changeTodos.mockImplementationOnce(ownAdd);
    render(<TodosDrawer />);
    await addIt();
    submit();
    await said('Added.');
    expect(changeTodos).toHaveBeenCalledTimes(1);
  });

  it('says where a task open to anyone is, when a file fails on it', async () => {
    canAddOpen = true;
    setStore('on');
    changeTodos.mockResolvedValueOnce(addReply(false));
    uploadTodoFile.mockResolvedValueOnce({
      ok: false,
      error: { code: 'bad-request', message: 'That file is too big.' },
    });
    render(<TodosDrawer />);
    await addIt('Job', '');
    stageFile('quote.pdf');
    submit();
    await said(
      'The task was added, but "quote.pdf" couldn\'t be added: That file is too big. Find it under Open to add the rest.',
    );
  });

  it.each([
    ['their own task', true],
    ['a task for someone else', false],
  ])('leaves the panel alone when the person moved on while the files of %s went up', async (_name, own) => {
    if (own) changeTodos.mockImplementationOnce(ownAdd);
    else changeTodos.mockResolvedValueOnce(addReply(false));
    let finish: (v: unknown) => void = () => {};
    uploadTodoFile.mockReturnValueOnce(new Promise((r) => (finish = r)));
    render(<TodosDrawer />);
    await addIt('Job', own ? 'sam-example' : 'ben-mcadam');
    stageFile('a.pdf');
    submit();
    await said('Adding 1 of 1…');
    // The person closes the form and starts editing another task before the upload ends.
    act(() => fakeShell.dispatch({ type: 'open-todo', key: 't1.md', mode: 'edit', force: true }));
    finish(ok('w2'));
    await said(own ? 'Added, with 1 file.' : 'Added for Ben, with 1 file.');
    expect(fakeShell.state.todoPanel).toMatchObject({ key: 't1.md', mode: 'edit' });
  });
});

describe('an add whose files finish after the person started another Add form', () => {
  it('leaves the new form alone (one opened from a project page)', async () => {
    filesOn = true;
    setStore('on');
    changeTodos.mockImplementationOnce(async () => {
      const todos = list('on', [todo(), todo({ id: 'n.md', key: 'n.md', title: 'Job', version: 'n1' })]);
      store.current = { ...store.current, todos };
      return { done: 1, todos, written: { id: 'n.md', scope: 'tds', version: 'n1' } };
    });
    let finish: (v: unknown) => void = () => {};
    uploadTodoFile.mockReturnValueOnce(new Promise((r) => (finish = r)));
    render(<TodosDrawer />);
    await openAdd();
    type('What needs doing?', 'Job');
    fireEvent.click(screen.getByRole('button', { name: 'Add a file' }));
    fireEvent.change(screen.getByLabelText('Choose files to upload'), {
      target: { files: [new File(['x'], 'a.pdf')] },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Add a task' }));
    await screen.findAllByText('Adding 1 of 1…');
    act(() =>
      fakeShell.dispatch({
        type: 'open-todo',
        key: null,
        mode: 'add',
        start: { project: 'acme/site', personal: false },
        force: true,
      }),
    );
    finish({ ok: true, path: 'personal/files/a.pdf', personal: true, todos: list('on', []), version: 'w2' });
    await screen.findAllByText('Added, with 1 file.');
    expect(fakeShell.state.todoPanel).toMatchObject({ key: null, mode: 'add' });
  });
});

describe('a file change that finishes after the person moved on', () => {
  it("never puts one task's text into the editor of another", async () => {
    filesOn = true;
    const second = todo({
      id: 't2.md',
      key: 't2.md',
      path: 'todo/t2.md',
      title: 'Second job',
      details: 'Other notes',
      version: 'b1',
    });
    setStore('on', [todo(), second]);
    let finish: (v: unknown) => void = () => {};
    changeTodos.mockReturnValueOnce(new Promise((r) => (finish = r)));
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    fireEvent.click(screen.getByRole('button', { name: 'Add a link' }));
    type('Web address', 'https://example.com/x');
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(1));
    // While the link is still being saved, the person opens the other task and edits it.
    await openEdit('Second job');
    const title = () => (screen.getByLabelText('Title') as HTMLInputElement).value;
    expect(title()).toBe('Second job');
    await act(async () => {
      finish({ done: 1, todos: list('on', [todo({ version: 'v2' }), second]) });
    });
    expect(title()).toBe('Second job');
    expect(screen.queryByText(/Your changes are still here/)).toBeNull();
  });
});

describe('rebase (a draft moved onto a fresh version)', () => {
  const base = {
    title: 'Renew contract',
    details: 'Some notes',
    due: '2030-01-01',
    assignee: 'sam-example',
    scope: 'tds' as const,
  };

  it('keeps a stage picked and not yet saved, and drops it once the task has it', () => {
    const draft = { ...base, stage: 'Build', version: 'v1', base };
    expect(rebase(draft, todo({ version: 'v2' }), false, true)).toMatchObject({
      stage: 'Build',
      version: 'v2',
    });
    expect('stage' in rebase(draft, todo({ version: 'v3', stage: 'Build' }), false, true)).toBe(false);
  });
});
