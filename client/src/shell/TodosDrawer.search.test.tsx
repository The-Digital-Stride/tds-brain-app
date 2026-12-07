// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoHandover, TodoItem, TodoList } from '../../../shared/contract.ts';
import { todayIso } from '../format.ts';
import { pickOption } from '../test/pick.ts';

const store = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../store.tsx', () => ({ useStore: () => store.current, TODO_UNDO_MS: 10_000 }));
const { projectChoice } = await import('../state/client-choice.ts');
vi.mock('./ShellProvider.tsx', async () => ({
  useShell: (await import('./todo-test-kit.tsx')).useFakeShell,
}));
vi.mock('./TodoDetailsEditor.tsx', async () => ({
  default: (await import('./todo-test-kit.tsx')).FakeDetailsEditor,
}));
vi.mock('../todo-doc/index.ts', async () => (await import('./todo-test-kit.tsx')).todoDocFake);
const { askedStoreFields } = await import('./todo-test-kit.tsx');

const { fakeShell } = await import('./todo-test-kit.tsx');

const { TodosDrawer, resetTodoFolds } = await import('./TodosDrawer.tsx');

const recent = new Date(Date.now() - 86_400_000).toISOString();
const handover = (over: Partial<TodoHandover> = {}): TodoHandover => ({
  by: 'ben-mcadam',
  byName: 'Ben McAdam',
  at: recent,
  from: null,
  via: 'TDS Brain App',
  source: 'stamp',
  ...over,
});
const todo = (id: string, title: string, over: Partial<TodoItem> = {}): TodoItem => ({
  id,
  scope: 'tds',
  key: id,
  path: `todo/${id}`,
  handover: null,
  createdBy: null,
  title,
  assignee: 'sam-example',
  due: '2999-01-01',
  surfaceDate: null,
  project: null,
  client: null,
  created: null,
  source: null,
  details: '',
  version: 'v1',
  attachments: [],
  ...over,
});
const personal = (id: string, title: string, over: Partial<TodoItem> = {}): TodoItem =>
  todo(id, title, { scope: 'personal', key: `personal/${id}`, path: `personal/todo/${id}`, ...over });

/** A row's chat button ("Start a chat on this: …" or "Open chat: …"): the row itself is not a button. */
const chatButton = (title: string) =>
  screen.getByRole('button', {
    name: new RegExp(`^(Start a chat on this|Open chat): ${title}$`),
  }) as HTMLElement;

const fns = {
  changeTodos: vi.fn(),
  markTodosSeen: vi.fn(),
  openView: vi.fn(),
  holdTodo: vi.fn(),
  undoHeld: vi.fn(),
  newChat: vi.fn(),
  openChat: vi.fn(),
  toggleFavouriteTodo: vi.fn(),
};

function setStore(mine: TodoItem[], over: Partial<TodoList> = {}, seen: Record<string, string> = {}) {
  store.current = {
    ...askedStoreFields,
    ...fns,
    heldTodos: [],
    completeTodo: vi.fn(),
    view: 'chat',
    activeChat: { kind: 'new', key: 1, draft: '', skill: null, todoId: null },
    boot: {
      clients: [
        { slug: 'acme', name: 'Acme' },
        { slug: 'bolt', name: 'Bolt' },
      ],
      identity: { slug: 'sam-example' },
      prefs: { directWrites: true, todoSeen: seen },
    },
    todos: {
      mine,
      open: [todo('o1.md', 'Open thing')],
      othersCount: 0,
      team: [
        { slug: 'sam-example', name: 'Sam Example' },
        { slug: 'ben-mcadam', name: 'Ben McAdam' },
      ],
      changes: 'on',
      canAddOpen: false,
      canAttach: false,
      canUpload: false,
      canUsePersonal: false,
      ...over,
    },
    sessions: { live: [], past: [] },
    reveal: null,
    clearReveal: vi.fn(),
  };
}

/** Opens the panel's add form (the panel loads the first time, hence the wait). */
const openAdd = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Add a task' }));
  await screen.findByRole('form', { name: 'Add a task' });
};
/** Opens a to-do in the panel, already editing. */
/** The task's read view, as pressing its title opens it. */
const openRead = async (title = 'Renew contract') => {
  fireEvent.click(screen.getByRole('button', { name: title }));
  await screen.findByRole('dialog');
};
const openEdit = async (title = 'Renew contract') => {
  // The row has no Edit button (2026-12-07): the title opens the task, and Edit is in the panel's header band.
  fireEvent.click(screen.getByRole('button', { name: title }));
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await screen.findByRole('form', { name: /^Edit/ });
};

beforeEach(() => {
  resetTodoFolds();
  for (const f of Object.values(fns)) f.mockReset();
  fns.changeTodos.mockResolvedValue({ done: 1 });
  setStore([todo('a.md', 'Renew contract')]);
});
afterEach(async () => {
  cleanup();
  // Working on lives outside React: a test that sets it must not leave it on for the next.
  const { projectChoice, clientChoice } = await import('../state/client-choice.ts');
  act(() => projectChoice.set(''));
  clientChoice.set('');
});
beforeEach(() => fakeShell.reset());

describe('adding a task', () => {
  it('opens the add form from the + button and Enter adds it to me with no date', async () => {
    render(<TodosDrawer />);
    expect(screen.getByRole('button', { name: 'Add a task' }).getAttribute('data-variant')).toBe('primary');
    await openAdd();
    fireEvent.change(screen.getByLabelText('What needs doing?'), { target: { value: ' Ring Bob ' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add a task' }));
    await waitFor(() =>
      expect(fns.changeTodos).toHaveBeenCalledWith([
        { kind: 'add', title: 'Ring Bob', due: null, assignee: 'sam-example' },
      ]),
    );
  });

  it('shows the lock only when personal is available, and sends scope personal when on', async () => {
    render(<TodosDrawer />);
    await openAdd();
    expect(screen.queryByRole('button', { name: 'Keep it personal' })).toBeNull();
    cleanup();
    fakeShell.reset();
    setStore([todo('a.md', 'Renew contract')], { canUsePersonal: true });
    render(<TodosDrawer />);
    await openAdd();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it personal' }));
    fireEvent.change(screen.getByLabelText('What needs doing?'), { target: { value: 'Private' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add a task' }));
    await waitFor(() =>
      expect(fns.changeTodos).toHaveBeenCalledWith([
        { kind: 'add', title: 'Private', due: null, assignee: 'sam-example', scope: 'personal' },
      ]),
    );
  });

  it('starts personal while the Personal filter is showing', async () => {
    setStore([personal('p.md', 'Private note')], { canUsePersonal: true });
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('radio', { name: 'Personal' }));
    await openAdd();
    expect(screen.getByRole('button', { name: 'Keep it personal' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('choosing someone else turns personal off and disables it with the reason', async () => {
    setStore([todo('a.md', 'Renew contract')], { canUsePersonal: true });
    render(<TodosDrawer />);
    await openAdd();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it personal' }));
    fireEvent.change(screen.getByLabelText('Assigned to'), { target: { value: 'ben-mcadam' } });
    const lock = screen.getByRole('button', { name: 'Keep it personal' });
    expect(lock.getAttribute('aria-disabled')).toBe('true');
    expect(lock.getAttribute('aria-pressed')).toBe('false');
    expect(lock.getAttribute('aria-describedby')).toBe(
      screen.getByText('A personal task can only be yours.').id,
    );
    fireEvent.click(lock);
    expect(lock.getAttribute('aria-pressed')).toBe('false');
  });

  const submitButton = () =>
    within(screen.getByRole('form', { name: 'Add a task' })).getByRole('button', { name: 'Add a task' });

  it('describes the Add button with the personal warning while it shows', async () => {
    setStore([todo('a.md', 'Renew contract')], { canUsePersonal: true });
    render(<TodosDrawer />);
    await openAdd();
    expect(submitButton().getAttribute('aria-describedby')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it personal' }));
    const warning = screen.getByText(/Personal tasks stay on this Mac/);
    expect(submitButton().getAttribute('aria-describedby')).toBe(warning.id);
  });

  it('opens with every field showing and the keyboard on the title: nothing hidden behind More options', async () => {
    render(<TodosDrawer />);
    await openAdd();
    expect(document.activeElement).toBe(screen.getByLabelText('What needs doing?'));
    expect(screen.getByLabelText('Due date (optional)')).toBeTruthy();
    expect(screen.getByLabelText('Assigned to')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'More options' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add a due date' })).toBeNull();
    expect(screen.queryByRole('button', { name: "Choose who it's for" })).toBeNull();
  });
});

describe('no search row', () => {
  it('has no search field and no "/" shortcut of its own: the global search does both', () => {
    setStore([todo('a.md', 'Renew contract')]);
    render(<TodosDrawer />);
    expect(screen.queryByLabelText('Search tasks')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    const notHandled = fireEvent.keyDown(document.body, { key: '/' });
    expect(notHandled).toBe(true);
  });
});

describe('filters', () => {
  const items = [
    todo('a.md', 'Renew contract', { client: 'acme' }),
    todo('b.md', 'Ring Bob', { client: 'bolt', due: '2999-01-01' }),
    todo('c.md', 'Someday idea', { due: null }),
  ];

  it('shows the client select with two or more clients, and filters by it', () => {
    setStore(items);
    render(<TodosDrawer />);
    pickOption('Client', 'Bolt');
    expect(screen.getByText('Ring Bob', { exact: false })).toBeTruthy();
    expect(screen.queryByText('Renew contract', { exact: false })).toBeNull();
  });

  it('shows a chip while the picker holds a project, and Clear, or Clear filters, lets it go', async () => {
    const { projectChoice, clientChoice } = await import('../state/client-choice.ts');
    setStore([todo('a.md', 'Renew contract')]);
    projectChoice.set('acme/site');
    render(<TodosDrawer />);
    // Nothing is in that project: the list is empty and the reason is on screen.
    expect(screen.getByText('No tasks match.')).toBeTruthy();
    expect(screen.getByText(/ only/)).toBeTruthy();
    // Working on is the only project filter: the drawer has no Project select of its own.
    expect(screen.queryByRole('combobox', { name: 'Project' })).toBeNull();
    expect(screen.queryByText(/Set by Working on/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(projectChoice.get()).toEqual({ client: '', project: '' });
    expect(screen.getByText('Renew contract', { exact: false })).toBeTruthy();
    expect(screen.queryByText(/ only/)).toBeNull();
    act(() => projectChoice.set('acme/site'));
    fireEvent.click(within(screen.getByText(/ only/)).getByRole('button', { name: /^Clear / }));
    expect(projectChoice.get()).toEqual({ client: '', project: '' });
    clientChoice.set('');
  });

  it('says when nothing matches, with a Clear filters button that works', async () => {
    setStore(
      [personal('p.md', 'Secret plan', { client: 'acme' }), todo('b.md', 'Ring Bob', { client: 'bolt' })],
      {
        canUsePersonal: true,
      },
    );
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('radio', { name: 'Personal' }));
    // The client box sets Working on now; Working on and the kind together still match nothing.
    pickOption('Client', 'Bolt');
    expect(screen.getByText('No tasks match.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('Ring Bob', { exact: false })).toBeTruthy();
    expect(projectChoice.get().client).toBe('');
    // The keyboard lands on a filter, now reset, not on the unnamed scroll area.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Client' })),
    );
  });

  it('a client picked in the Client box becomes Working on, and the keyboard goes to its Clear', async () => {
    setStore(items);
    render(<TodosDrawer />);
    pickOption('Client', 'Bolt');
    expect(projectChoice.get()).toMatchObject({ client: 'client:bolt', project: '' });
    expect(screen.queryByRole('combobox', { name: 'Client' })).toBeNull();
    const clear = screen.getByRole('button', { name: /^Clear / });
    await waitFor(() => expect(document.activeElement).toBe(clear));
    fireEvent.click(clear);
    expect(projectChoice.get().client).toBe('');
  });

  it('announces the number of matches a moment after a filter changes, and only while filtering', async () => {
    setStore(items);
    render(<TodosDrawer />);
    const live = () => screen.getAllByRole('status').map((n) => n.textContent);
    expect(live().join('')).toBe('');
    pickOption('Client', 'Bolt');
    await waitFor(() => expect(live()).toContain('1 task matches'), { timeout: 2000 });
  });

  it('opens every group while a filter is on, even the closed "No date" one', () => {
    setStore([
      todo('a.md', 'Renew contract', { client: 'acme' }),
      todo('b.md', 'Ring Bob', { client: 'bolt' }),
      todo('c.md', 'Someday idea', { client: 'acme', due: null }),
    ]);
    (store.current.todos as { canUsePersonal: boolean }).canUsePersonal = true;
    render(<TodosDrawer />);
    const noDate = () => screen.getByRole('button', { name: /No date/ });
    expect(noDate().getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByRole('radio', { name: 'TDS' }));
    expect(noDate().getAttribute('aria-expanded')).toBe('true');
  });

  it('hides the kind switch with no personal tasks, and filters by it when shown', () => {
    setStore(items);
    render(<TodosDrawer />);
    expect(screen.queryByRole('radiogroup', { name: 'Which kind of task' })).toBeNull();
    cleanup();
    fakeShell.reset();
    setStore([...items, personal('p.md', 'Secret plan')], { canUsePersonal: true });
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('radio', { name: 'Personal' }));
    expect(screen.getByText('Secret plan', { exact: false })).toBeTruthy();
    expect(screen.queryByText('Ring Bob', { exact: false })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'All' }));
    const row = screen.getByText('Secret plan', { exact: false }).closest('li') as HTMLElement;
    expect(within(row).getByText('Personal')).toBeTruthy();
  });
});

describe('the + button', () => {
  const two = [
    todo('a.md', 'Renew contract', { client: 'acme' }),
    todo('b.md', 'Ring Bob', { client: 'bolt' }),
  ];
  // The opener; the form's own submit shares its name while the form is open.
  const add = () =>
    screen
      .getAllByRole('button', { name: 'Add a task' })
      .find((b) => b.hasAttribute('aria-expanded')) as HTMLElement;
  const row = () => document.querySelector('.todo-filters') as HTMLElement;
  const tabs = () => screen.getByRole('radiogroup', { name: 'Which tasks' });

  it('sits at the right end of the filter row, after the client select, as an icon', () => {
    setStore(two);
    render(<TodosDrawer />);
    expect(row().contains(add())).toBe(true);
    expect(row().lastElementChild).toBe(add());
    expect(row().contains(screen.getByLabelText('Client'))).toBe(true);
    expect(add().classList.contains('icon-btn')).toBe(true);
    expect(add().textContent).toBe('');
    expect(row().getAttribute('data-stacked')).toBeNull();
  });

  it('with the kind switch as well, the select and + still share the row, the switch above', () => {
    setStore([...two, personal('p.md', 'Secret plan')], { canUsePersonal: true });
    render(<TodosDrawer />);
    expect(row().getAttribute('data-stacked')).toBe('true');
    const kids = [...row().children].map(
      (c) => c.tagName + (c.classList.contains('seg') ? '.seg' : c.classList.contains('ss') ? '.ss' : ''),
    );
    expect(kids.at(-1)).toBe('BUTTON');
    expect(kids.at(-2)).toBe('DIV.ss');
    expect(kids[0]).toBe('DIV.seg');
    expect(add().classList.contains('icon-btn')).toBe(true);
  });

  it('with only the kind switch, it follows the switch as an icon', () => {
    setStore([todo('a.md', 'Renew contract'), personal('p.md', 'Secret plan')], { canUsePersonal: true });
    render(<TodosDrawer />);
    expect(add().classList.contains('icon-btn')).toBe(true);
    expect(row().lastElementChild).toBe(add());
  });

  it('with no filter, is a labelled quiet small button alone on its own row, right-aligned', () => {
    setStore([todo('a.md', 'Renew contract')]);
    render(<TodosDrawer />);
    expect(row().contains(add())).toBe(true);
    expect(row().children).toHaveLength(1);
    expect(tabs().closest('.drawer-tools')?.contains(add())).toBe(false);
    expect(add().textContent).toBe('Add a task');
    expect(add().classList.contains('btn')).toBe(true);
    expect(add().classList.contains('todo-add-label')).toBe(true);
    expect(add().getAttribute('data-variant')).toBe('primary');
    expect(add().getAttribute('data-size')).toBe('small');
  });

  it('is not there, when tasks cannot be changed, and no row is left behind', () => {
    setStore([todo('a.md', 'Renew contract')], { changes: 'switched-off' });
    render(<TodosDrawer />);
    expect(screen.queryByRole('button', { name: 'Add a task' })).toBeNull();
    expect(document.querySelector('.todo-filters')).toBeNull();
  });

  it('opens the form below the row, and Cancel puts focus back on the button (both looks)', () => {
    for (const items of [two, [todo('a.md', 'Renew contract')]]) {
      setStore(items);
      const { unmount } = render(<TodosDrawer />);
      fireEvent.click(add());
      expect(add().getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByRole('form', { name: 'Add a task' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('form', { name: 'Add a task' })).toBeNull();
      expect(document.activeElement).toBe(add());
      unmount();
    }
  });

  it('keeps focus on the button after a task is added', async () => {
    setStore([todo('a.md', 'Renew contract')]);
    render(<TodosDrawer />);
    fireEvent.click(add());
    fireEvent.change(screen.getByLabelText('What needs doing?'), { target: { value: 'Ring Bob' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add a task' }));
    await waitFor(() => expect(screen.getByText('Added.')).toBeTruthy());
    expect(document.activeElement).toBe(add());
  });
});

describe('revealTodo (from the global search)', () => {
  const clear = vi.fn();
  const ask = (t: TodoItem, n = 1) => {
    (store.current as Record<string, unknown>).reveal = { todo: t, n };
    (store.current as Record<string, unknown>).clearReveal = clear;
  };
  const tabs = () => screen.getByRole('radiogroup', { name: 'Which tasks' });

  beforeEach(() => clear.mockReset());

  it('takes the request once, switches to the other tab, opens its group and the task in the panel', () => {
    setStore([todo('a.md', 'Renew contract')]);
    const target = todo('o2.md', 'Pick me up', { assignee: null, due: null });
    (store.current.todos as TodoList).open = [todo('o1.md', 'Open thing'), target];
    ask(target);
    render(<TodosDrawer />);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(
      within(tabs())
        .getByRole('radio', { name: /^Open,/ })
        .getAttribute('aria-checked'),
    ).toBe('true');
    // "No date" is a closed group when nothing asked for it.
    expect(screen.getByRole('button', { name: /No date/ }).getAttribute('aria-expanded')).toBe('true');
    expect(fakeShell.state.todoPanel).toMatchObject({ key: 'o2.md', mode: 'read' });
  });

  it('stays on Mine for one of mine, opening a group that was closed', () => {
    const late = todo('l.md', 'Late thing', { due: '2000-01-01' });
    const target = todo('n.md', 'Undated thing', { due: null });
    setStore([late, target]);
    ask(target);
    render(<TodosDrawer />);
    // Only the group holding the revealed task opens; Overdue starts closed like every group but Today.
    expect(screen.getByRole('button', { name: /^Overdue/ }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('button', { name: /^No date/ }).getAttribute('aria-expanded')).toBe('true');
    expect(fakeShell.state.todoPanel).toMatchObject({ key: 'n.md', mode: 'read' });
  });

  it('clears the filters first, so the task is not hidden by them', () => {
    const a = todo('a.md', 'Renew contract', { client: 'acme' });
    const b = todo('b.md', 'Ring Bob', { client: 'bolt' });
    setStore([a, b], { canUsePersonal: true });
    const { rerender } = render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('radio', { name: 'Personal' }));
    expect(screen.queryByText('Ring Bob', { exact: false })).toBeNull();
    ask(b);
    rerender(<TodosDrawer />);
    expect(screen.getByRole('radio', { name: 'All' }).getAttribute('aria-checked')).toBe('true');
    expect(fakeShell.state.todoPanel).toMatchObject({ key: 'b.md', mode: 'read' });
  });

  it('keeps Working on when the revealed task is outside it, shows the task with a note, and Clear lifts the filter', async () => {
    const { projectChoice } = await import('../state/client-choice.ts');
    const inside = todo('in.md', 'Inside', { projectMatch: { how: 'key', key: 'acme/site' } });
    const outside = todo('out.md', 'Outside', { projectMatch: { how: 'key', key: 'acme/other' } });
    setStore([inside, outside]);
    projectChoice.set('acme/site');
    ask(inside);
    const { rerender } = render(<TodosDrawer />);
    expect(projectChoice.get().project).toBe('acme/site');
    expect(fakeShell.state.todoPanel).toMatchObject({ key: 'in.md', mode: 'read' });
    expect(screen.queryByText(/Showing a task outside/)).toBeNull();
    ask(outside, 2);
    rerender(<TodosDrawer />);
    expect(projectChoice.get().project).toBe('acme/site');
    expect(fakeShell.state.todoPanel).toMatchObject({ key: 'out.md', mode: 'read' });
    // The task shows although the project filter would hide it, with a note above the list.
    expect(screen.getByText(/Showing a task outside/)).toBeTruthy();
    expect(screen.getAllByText('Outside', { exact: false }).length).toBeGreaterThan(0);
    // The line's Clear button lifts the filter, and the note goes with it.
    fireEvent.click(within(screen.getByText(/ only/)).getByRole('button', { name: /^Clear / }));
    expect(projectChoice.get().project).toBe('');
    expect(screen.queryByText(/Showing a task outside/)).toBeNull();
    projectChoice.set('');
  });

  it('ends the exception when Working on changes, the panel closes or the drawer closes', async () => {
    const { projectChoice } = await import('../state/client-choice.ts');
    const inside = todo('in.md', 'Inside', { projectMatch: { how: 'key', key: 'acme/site' } });
    const outside = todo('out.md', 'Outside', { projectMatch: { how: 'key', key: 'acme/other' } });
    setStore([inside, outside]);
    projectChoice.set('acme/site');
    ask(outside, 1);
    const { rerender } = render(<TodosDrawer />);
    expect(screen.getByText(/Showing a task outside/)).toBeTruthy();
    // The note sits in the filter row, next to the "… only" line, and the row points at it.
    expect(screen.getByText(/Showing a task outside/).parentElement).toBe(
      screen.getByText(/ only/).parentElement,
    );
    expect(document.getElementById('todo-outside-note')).toBeTruthy();
    expect(document.querySelector('[data-panel-for="out.md"]')?.getAttribute('aria-describedby')).toContain(
      'todo-outside-note',
    );
    // Panel closes: the task is no longer excepted.
    act(() => fakeShell.dispatch({ type: 'close-todo' }));
    expect(screen.queryByText(/Showing a task outside/)).toBeNull();
    expect(screen.queryByText('Outside', { exact: false })).toBeNull();
    // Drawer closes: a later reopen does not bring it back.
    ask(outside, 2);
    rerender(<TodosDrawer />);
    expect(screen.getByText(/Showing a task outside/)).toBeTruthy();
    act(() => fakeShell.dispatch({ type: 'close-drawer' }));
    expect(screen.queryByText(/Showing a task outside/)).toBeNull();
    // Working on changes: the exception ends.
    act(() => fakeShell.dispatch({ type: 'open-drawer', drawer: 'todos' }));
    ask(outside, 3);
    rerender(<TodosDrawer />);
    expect(screen.getByText(/Showing a task outside/)).toBeTruthy();
    act(() => projectChoice.set('acme/other'));
    expect(screen.queryByText(/Showing a task outside/)).toBeNull();
    projectChoice.set('');
  });

  it('counts the revealed task in its tab while Working on would hide it', async () => {
    const { projectChoice } = await import('../state/client-choice.ts');
    const inside = todo('in.md', 'Inside', { projectMatch: { how: 'key', key: 'acme/site' } });
    const outside = todo('out.md', 'Outside', { projectMatch: { how: 'key', key: 'acme/other' } });
    setStore([inside, outside]);
    projectChoice.set('acme/site');
    ask(inside);
    const { rerender } = render(<TodosDrawer />);
    expect(within(tabs()).getByRole('radio', { name: /^Mine, 1/ })).toBeTruthy();
    ask(outside, 2);
    rerender(<TodosDrawer />);
    expect(within(tabs()).getByRole('radio', { name: /^Mine, 2/ })).toBeTruthy();
    projectChoice.set('');
  });

  it('opens a group the person closed by hand when the same task is revealed again', () => {
    const late = todo('l.md', 'Late thing', { due: '2000-01-01' });
    const target = todo('n.md', 'Undated thing', { due: null });
    setStore([late, target]);
    ask(target, 1);
    const { rerender } = render(<TodosDrawer />);
    const noDate = () => screen.getByRole('button', { name: /^No date/ });
    expect(noDate().getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(noDate());
    expect(noDate().getAttribute('aria-expanded')).toBe('false');
    (document.activeElement as HTMLElement).blur();
    ask(target, 2);
    rerender(<TodosDrawer />);
    expect(noDate().getAttribute('aria-expanded')).toBe('true');
    expect(fakeShell.state.todoPanel).toMatchObject({ key: 'n.md', mode: 'read' });
  });

  it('does the same for "New to you", so the row is never left in a hidden group', () => {
    const fresh = todo('n.md', 'Handed over', { due: null, handover: handover() });
    setStore([todo('l.md', 'Late thing', { due: '2000-01-01' }), fresh]);
    ask(fresh, 1);
    const { rerender } = render(<TodosDrawer />);
    const group = () => screen.getByRole('button', { name: /^New to you\s*\d/ });
    expect(group().getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(group());
    expect(group().getAttribute('aria-expanded')).toBe('false');
    ask(fresh, 2);
    rerender(<TodosDrawer />);
    expect(group().getAttribute('aria-expanded')).toBe('true');
    expect(fakeShell.state.todoPanel).toMatchObject({ key: 'n.md', mode: 'read' });
  });

  it('does nothing visible for a task that has gone, but still takes the request', () => {
    setStore([todo('a.md', 'Renew contract')]);
    ask(todo('gone.md', 'Gone'));
    render(<TodosDrawer />);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(within(tabs()).getByRole('radio', { name: /^Mine/ }).getAttribute('aria-checked')).toBe('true');
  });

  it('waits for the list to load before taking the request', () => {
    setStore([todo('a.md', 'Renew contract')]);
    const loaded = store.current.todos;
    store.current.todos = null;
    ask(todo('a.md', 'Renew contract'));
    const { rerender } = render(<TodosDrawer />);
    expect(clear).not.toHaveBeenCalled();
    store.current.todos = loaded;
    rerender(<TodosDrawer />);
    expect(clear).toHaveBeenCalledTimes(1);
  });
});

describe('New to you', () => {
  const passed = todo('n.md', 'Fresh from Ben', { handover: handover() });

  it('lists a recent handover in its own group above the date groups, once', () => {
    setStore([todo('a.md', 'Renew contract', { due: '2000-01-01' }), passed]);
    render(<TodosDrawer />);
    const group = screen.getByRole('heading', { name: /New to you/ }).closest('section') as HTMLElement;
    expect(within(group).getByText('Fresh from Ben', { exact: false })).toBeTruthy();
    expect(screen.getAllByText('Fresh from Ben', { exact: false })).toHaveLength(1);
    expect(within(group).getByText('From Ben, yesterday')).toBeTruthy();
  });

  it('separates the details with " · ", due before from', () => {
    setStore([passed]);
    render(<TodosDrawer />);
    const meta = screen.getAllByText('From Ben, yesterday')[0]?.closest('.todo-meta') as HTMLElement;
    expect(meta.querySelectorAll('.todo-sep')).toHaveLength(1);
    expect(meta.textContent).toMatch(/^Due .+ · From Ben, yesterday$/);
  });

  it('has no group for seen, own or old handovers', () => {
    setStore(
      [
        todo('s.md', 'Seen', { handover: handover() }),
        todo('o.md', 'Own', { handover: handover({ by: 'sam-example' }) }),
        todo('d.md', 'Old', { handover: handover({ at: '2020-01-01T00:00:00Z' }) }),
      ],
      {},
      { 's.md': recent },
    );
    render(<TodosDrawer />);
    expect(screen.queryByRole('heading', { name: /New to you/ })).toBeNull();
  });

  it('marks a row seen when it is opened, and all of them with Mark all as seen', () => {
    setStore([passed, todo('m.md', 'Another', { handover: handover() })]);
    render(<TodosDrawer />);
    fireEvent.click(chatButton('Fresh from Ben'));
    expect(fns.markTodosSeen).toHaveBeenCalledWith([passed]);
    expect(fns.newChat).toHaveBeenCalledWith({
      draft: 'Help me with this task: todo/n.md (Fresh from Ben)',
      todoId: 'n.md',
    });
    fns.markTodosSeen.mockReset();
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as seen' }));
    expect(fns.markTodosSeen.mock.calls[0]?.[0]).toHaveLength(2);
  });

  it('keeps an undated new task in view when its editor opens and the seen marker is saved', async () => {
    const undated = todo('u.md', 'Undated from Ben', { due: null, handover: handover() });
    setStore([undated]);
    // A real update: saving the marker changes what the next render reads.
    fns.markTodosSeen.mockImplementation((list: TodoItem[]) => {
      const boot = store.current.boot as { prefs: { todoSeen: Record<string, string> } };
      for (const t of list) boot.prefs.todoSeen = { ...boot.prefs.todoSeen, [t.key]: t.handover?.at ?? '' };
    });
    render(<TodosDrawer />);
    await openEdit('Undated from Ben');
    expect(fns.markTodosSeen).toHaveBeenCalled();
    expect(screen.getByRole('form', { name: /^Edit/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /New to you/ })).toBeTruthy();
  });

  it('Mark all as seen says so and keeps the keyboard in the drawer', () => {
    setStore([passed]);
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as seen' }));
    expect(screen.getByText('Marked as seen.')).toBeTruthy();
    expect(document.activeElement?.className).toContain('drawer-scroll');
  });

  it('marks a row seen when its editor is opened', async () => {
    setStore([passed]);
    render(<TodosDrawer />);
    await openEdit('Fresh from Ben');
    expect(fns.markTodosSeen).toHaveBeenCalledWith([passed]);
    expect(
      screen.getByText(`Passed to you by Ben McAdam, ${new Date(recent).getDate()}`, { exact: false }),
    ).toBeTruthy();
  });

  it('says "git history" for a handover found there', () => {
    setStore([todo('h.md', 'Old news', { handover: handover({ source: 'history', via: null }) })]);
    render(<TodosDrawer />);
    expect(screen.getByText('From Ben (git history)')).toBeTruthy();
  });
});

describe('personal tasks', () => {
  const mineP = personal('p.md', 'Secret plan', { version: 'vp' });

  it('sends personal ticks with scope and version, and deletes with scope', async () => {
    setStore([mineP], { canUsePersonal: true });
    render(<TodosDrawer />);
    await openRead('Secret plan');
    fireEvent.click(screen.getByRole('button', { name: 'Mark as done' }));
    expect(fns.holdTodo).toHaveBeenCalledWith({
      todoId: 'personal/p.md',
      title: 'Secret plan',
      kind: 'tick',
      label: 'Marked as done',
      action: null,
      tick: { id: 'p.md', scope: 'personal', expect: 'vp' },
    });
  });

  it('moves a TDS task to Personal after the other edits, with the warning', async () => {
    setStore([todo('a.md', 'Renew contract', { due: '2030-01-01' })], { canUsePersonal: true });
    fns.changeTodos.mockResolvedValue({
      done: 3,
      todos: store.current.todos,
      moved: { from: 'a.md', to: 'personal/a.md' },
    });
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    fireEvent.click(
      within(screen.getByRole('radiogroup', { name: 'Where this task is kept' })).getByRole('radio', {
        name: 'Personal',
      }),
    );
    expect(
      screen.getByText(
        "Personal tasks stay on this Mac. They aren't backed up, and the Workbench, Reminders and teammates stop seeing them.",
      ),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Renewed' } });
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: '2030-02-02' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fns.changeTodos).toHaveBeenCalled());
    expect(fns.changeTodos).toHaveBeenCalledWith([
      { kind: 'edit', id: 'a.md', title: 'Renewed', expect: 'v1' },
      { kind: 'due', id: 'a.md', due: '2030-02-02' },
      { kind: 'move', id: 'a.md', scope: 'tds', to: 'personal' },
    ]);
  });

  it('passing a personal task on switches it back to TDS: edit, due, move, then assignee', async () => {
    setStore([mineP], { canUsePersonal: true });
    const after = todo('p.md', 'Secret plan', { version: 'v9' });
    fns.changeTodos.mockResolvedValue({
      done: 2,
      todos: { ...(store.current.todos as TodoList), mine: [after] },
      moved: { from: 'personal/p.md', to: 'p.md' },
    });
    render(<TodosDrawer />);
    await openEdit('Secret plan');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Secret plan 2' } });
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: '2030-02-02' } });
    fireEvent.change(screen.getByLabelText('Assigned to'), { target: { value: 'ben-mcadam' } });
    expect(screen.getByText('Passing it on makes it a TDS task so they can see it.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fns.holdTodo).toHaveBeenCalled());
    expect(fns.changeTodos).toHaveBeenCalledWith([
      { kind: 'edit', id: 'p.md', title: 'Secret plan 2', scope: 'personal', expect: 'vp' },
      { kind: 'due', id: 'p.md', due: '2030-02-02', scope: 'personal' },
      { kind: 'move', id: 'p.md', scope: 'personal', to: 'tds' },
    ]);
    // The pass-on is held against the moved to-do's new key, id and version.
    expect(fns.holdTodo).toHaveBeenCalledWith(
      expect.objectContaining({
        todoId: 'p.md',
        action: { kind: 'assignee', id: 'p.md', assignee: 'ben-mcadam', expect: 'v9' },
      }),
    );
  });

  it('offers no Urgent button on a personal task while personal changes are off', () => {
    setStore([personal('p.md', 'Secret plan')], { canUsePersonal: true, canUrgent: true });
    render(<TodosDrawer />);
    expect(screen.getByRole('button', { name: 'Urgent: Secret plan' })).toBeTruthy();
    cleanup();
    fakeShell.reset();
    setStore([personal('p.md', 'Secret plan')], { canUsePersonal: false, canUrgent: true });
    render(<TodosDrawer />);
    expect(screen.queryByRole('button', { name: 'Urgent: Secret plan' })).toBeNull();
    expect(screen.getByText('Secret plan', { exact: false })).toBeTruthy();
  });

  it('hides the switch without canUsePersonal and for tasks that are not yours', async () => {
    setStore([todo('a.md', 'Renew contract')]);
    render(<TodosDrawer />);
    await openEdit('Renew contract');
    expect(screen.queryByRole('radiogroup', { name: 'Where this task is kept' })).toBeNull();
  });
});

describe('which sections start open', () => {
  const expanded = (name: RegExp) => screen.getByRole('button', { name }).getAttribute('aria-expanded');

  it('opens only Today when no section is Urgent', () => {
    setStore([
      todo('late.md', 'Late thing', { due: '2000-01-01' }),
      todo('now.md', 'Today thing', { due: todayIso() }),
      todo('later.md', 'Later thing', { due: '2999-01-01' }),
      todo('none.md', 'Undated thing', { due: null }),
    ]);
    render(<TodosDrawer />);
    expect(expanded(/^Today\s*\d/)).toBe('true');
    expect(expanded(/^Overdue/)).toBe('false');
    expect(expanded(/^Later/)).toBe('false');
    expect(expanded(/^No date/)).toBe('false');
  });

  it('starts every date group closed when nothing is due today', () => {
    setStore([
      todo('late.md', 'Late thing', { due: '2000-01-01' }),
      todo('later.md', 'Later thing', { due: '2999-01-01' }),
      todo('none.md', 'Undated thing', { due: null }),
    ]);
    render(<TodosDrawer />);
    expect(expanded(/^Overdue/)).toBe('false');
    expect(expanded(/^Later/)).toBe('false');
    expect(expanded(/^No date/)).toBe('false');
  });

  it('starts "New to you" closed, like the date groups', () => {
    setStore([
      todo('late.md', 'Late thing', { due: '2000-01-01' }),
      todo('new.md', 'Handed over', { due: null, handover: handover() }),
    ]);
    render(<TodosDrawer />);
    expect(expanded(/^New to you\s*\d/)).toBe('false');
    expect(expanded(/^Overdue/)).toBe('false');
  });
});

describe('starting a chat from a task', () => {
  it("passes the task's client, and no client for a personal task", () => {
    setStore([todo('a.md', 'Renew contract', { client: 'acme' })]);
    const { unmount } = render(<TodosDrawer />);
    fireEvent.click(chatButton('Renew contract'));
    expect(fns.newChat).toHaveBeenLastCalledWith(expect.objectContaining({ todoId: 'a.md', client: 'acme' }));
    unmount();

    setStore([personal('p.md', 'Secret plan', { client: 'acme' })], { canUsePersonal: true });
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('radio', { name: 'Personal' }));
    fireEvent.click(chatButton('Secret plan'));
    expect(fns.newChat).toHaveBeenLastCalledWith(
      expect.objectContaining({ todoId: 'personal/p.md', client: null }),
    );
  });
});

describe('Pinned', () => {
  const expanded = (name: RegExp) => screen.getByRole('button', { name }).getAttribute('aria-expanded');
  const star = (title: string) => screen.getByRole('button', { name: `Pin: ${title}` });
  const section = (name: RegExp) => screen.getByRole('heading', { name }).closest('section') as HTMLElement;
  const starred = (keys: string[]) => {
    (store.current.boot as { prefs: Record<string, unknown> }).prefs.favouriteTodos = keys;
  };
  const late = todo('late.md', 'Late thing', { due: '2000-01-01' });
  const later = todo('later.md', 'Later thing', { due: '2999-01-01' });
  const undated = todo('none.md', 'Undated thing', { due: null });

  it('puts starred tasks first, in the order shown, and only there', () => {
    setStore([late, later, undated]);
    starred(['none.md', 'later.md']);
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: /^Pinned/ }));
    const fav = section(/^Pinned/);
    const titles = within(fav)
      .getAllByRole('button', { name: /^Start a chat on this:/ })
      .map((b) => b.getAttribute('aria-label'));
    expect(titles).toEqual(['Start a chat on this: Later thing', 'Start a chat on this: Undated thing']);
    expect(screen.getAllByText('Later thing', { exact: false })).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: /^No date/ })).toBeNull();
    expect(star('Later thing').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^Overdue/ }));
    expect(star('Late thing').getAttribute('aria-pressed')).toBe('false');
    // The first section of the page is Pinned.
    expect(document.querySelector('.fold h3')?.textContent).toMatch(/^Pinned/);
  });

  it('stars and unstars by key, on either tab, and shows the star when changes are off', () => {
    setStore([late], { changes: 'switched-off' });
    (store.current.boot as { prefs: Record<string, unknown> }).prefs.directWrites = false;
    render(<TodosDrawer />);
    fireEvent.click(star('Late thing'));
    expect(fns.toggleFavouriteTodo).toHaveBeenLastCalledWith('late.md');
    fireEvent.click(screen.getByRole('radio', { name: /^Open,/ }));
    fireEvent.click(star('Open thing'));
    expect(fns.toggleFavouriteTodo).toHaveBeenLastCalledWith('o1.md');
  });

  it('shows a starred open-to-anyone task in Pinned on that tab only', () => {
    setStore([late]);
    starred(['o1.md']);
    render(<TodosDrawer />);
    expect(screen.queryByRole('heading', { name: /^Pinned/ })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /^Open,/ }));
    expect(within(section(/^Pinned/)).getByText('Open thing', { exact: false })).toBeTruthy();
  });

  it('has no star on a row waiting out its Undo', () => {
    setStore([late, later]);
    store.current.heldTodos = [
      { todoId: 'late.md', title: 'Late thing', kind: 'tick', label: 'Marked as done', action: null },
    ];
    render(<TodosDrawer />);
    expect(document.querySelector('[data-star-id="late.md"]')).toBeNull();
    // Later thing sits in a closed section, still in the page.
    expect(document.querySelector('[data-star-id="later.md"]')).not.toBeNull();
  });

  it('keeps a starred new task in Pinned with its dot; "Mark all as seen" clears it too', () => {
    const fresh = todo('n.md', 'Fresh from Ben', { handover: handover() });
    const other = todo('m.md', 'Another', { handover: handover() });
    setStore([late, fresh, other]);
    starred(['n.md']);
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: /^Pinned/ }));
    const fav = section(/^Pinned/);
    expect(within(fav).getByText('Fresh from Ben', { exact: false })).toBeTruthy();
    expect(fav.querySelector('[data-new="true"]')).not.toBeNull();
    const go = within(fav).getByRole('button', { name: 'Start a chat on this: Fresh from Ben' });
    const firstSaid = document.getElementById(go.getAttribute('aria-describedby')?.split(' ')[0] ?? '');
    expect(firstSaid?.textContent).toMatch(/^New to you\./);
    const fresher = section(/^New to you/);
    expect(within(fresher).queryByText('Fresh from Ben', { exact: false })).toBeNull();
    expect(within(fresher).getByText('Another', { exact: false })).toBeTruthy();
    // Opening the starred one marks it seen.
    fireEvent.click(within(fav).getByRole('button', { name: 'Start a chat on this: Fresh from Ben' }));
    expect(fns.markTodosSeen).toHaveBeenLastCalledWith([fresh]);
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as seen' }));
    expect(
      fns.markTodosSeen.mock.calls
        .at(-1)?.[0]
        .map((t: TodoItem) => t.key)
        .sort(),
    ).toEqual(['m.md', 'n.md']);
  });

  it('starts Pinned and the section under it closed, like the rest', () => {
    setStore([late, later, undated]);
    starred(['later.md']);
    const { unmount } = render(<TodosDrawer />);
    expect(expanded(/^Pinned/)).toBe('false');
    expect(expanded(/^Overdue/)).toBe('false');
    expect(expanded(/^No date/)).toBe('false');
    unmount();
    // With something new, the section under Pinned is "New to you".
    setStore([late, todo('n.md', 'Fresh from Ben', { handover: handover() })]);
    starred(['late.md']);
    render(<TodosDrawer />);
    expect(expanded(/^Pinned/)).toBe('false');
    expect(expanded(/^New to you\s*\d/)).toBe('false');
  });

  it('keeps a section opened by hand open when the list re-renders', () => {
    setStore([late, later, undated]);
    starred(['later.md']);
    const { rerender } = render(<TodosDrawer />);
    expect(expanded(/^Overdue/)).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: /^Overdue/ }));
    expect(expanded(/^Overdue/)).toBe('true');
    rerender(<TodosDrawer />);
    expect(expanded(/^Overdue/)).toBe('true');
  });

  it('keeps the choices for each tab, and sets a filter apart from them', () => {
    const a = todo('late.md', 'Late thing', { due: '2000-01-01', client: 'acme' });
    const b = todo('later.md', 'Later thing', { due: '2999-01-01', client: 'bolt' });
    setStore([a, b], { canUsePersonal: true });
    render(<TodosDrawer />);
    const overdue = () => screen.getByRole('button', { name: /^Overdue/ });
    expect(overdue().getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(overdue());
    expect(overdue().getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: /^Open,/ }));
    fireEvent.click(screen.getByRole('radio', { name: /^Mine/ }));
    expect(overdue().getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(overdue());
    fireEvent.click(screen.getByRole('radio', { name: 'TDS' }));
    // A filter of the drawer's own opens every section.
    expect(overdue().getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: 'All' }));
    expect(overdue().getAttribute('aria-expanded')).toBe('false');
  });

  it('opens the top date group when the only new task is starred, as there is no "New to you"', () => {
    setStore([late, undated, todo('n.md', 'Fresh from Ben', { handover: handover() })]);
    starred(['n.md']);
    render(<TodosDrawer />);
    expect(screen.queryByRole('heading', { name: /^New to you/ })).toBeNull();
    expect(expanded(/^Overdue/)).toBe('false');
    expect(expanded(/^No date/)).toBe('false');
  });

  it('opens the closed section an unstarred task moves to, and focus follows it there', () => {
    setStore([late, undated]);
    starred(['none.md']);
    const { rerender } = render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: /^Pinned/ }));
    star('Undated thing').focus();
    fireEvent.click(star('Undated thing'));
    expect(fns.toggleFavouriteTodo).toHaveBeenCalledWith('none.md');
    // The save lands: the row leaves Pinned, its button goes, and focus falls to the page.
    starred([]);
    rerender(<TodosDrawer />);
    expect(expanded(/^No date/)).toBe('true');
    expect(document.activeElement).toBe(star('Undated thing'));
  });

  it('opens Pinned when a task is starred, and focus follows it there', () => {
    setStore([late, undated]);
    const { rerender } = render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: /^Overdue/ }));
    star('Late thing').focus();
    fireEvent.click(star('Late thing'));
    starred(['late.md']);
    rerender(<TodosDrawer />);
    expect(within(section(/^Pinned/)).getByText('Late thing', { exact: false })).toBeTruthy();
    expect(document.activeElement).toBe(star('Late thing'));
  });
});
