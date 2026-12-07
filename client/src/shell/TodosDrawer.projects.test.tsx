// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AskedTodo, AskedTodoList, TodoItem } from '../../../shared/contract.ts';
import { card, projectList } from '../apps/projects/testing.ts';

// Working on as the drawer's only project filter across Mine, Open and Asked, the row chips that open project pages, and
// urgent tasks cutting through (project picking R2).

const store = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const api = vi.hoisted(() => ({ projects: vi.fn(), todoHistory: vi.fn() }));
vi.mock('../api.ts', () => ({ api }));
vi.mock('../store.tsx', () => ({ useStore: () => store.current, TODO_UNDO_MS: 10_000 }));
vi.mock('./ShellProvider.tsx', async () => ({
  useShell: (await import('./todo-test-kit.tsx')).useFakeShell,
}));
vi.mock('./TodoDetailsEditor.tsx', async () => ({
  default: (await import('./todo-test-kit.tsx')).FakeDetailsEditor,
}));
vi.mock('../todo-doc/index.ts', async () => (await import('./todo-test-kit.tsx')).todoDocFake);
const { askedStoreFields } = await import('./todo-test-kit.tsx');

const { fakeShell } = await import('./todo-test-kit.tsx');
const { projectsStore } = await import('../state/projects.ts');
const { projectChoice, clientChoice, projectPageRequest, setChoice } = await import(
  '../state/client-choice.ts'
);
const { workingOnNotice } = await import('../state/working-on.ts');
const { TodosDrawer, resetTodoFolds } = await import('./TodosDrawer.tsx');
const { looseProjectLabel, todoProjectKey } = await import('../state/todo-filter.ts');
const { todoPlaceParts, todoProjectChip } = await import('../state/projects.ts');
const { todoChatProject } = await import('../state/chat-project.ts');

const SITE = card({ slug: 'site', client: 'acme', title: 'Website' });
const SEO = card({ slug: 'seo', client: 'bolt', title: 'SEO audit' });
const inProject = (key: string) => ({ projectMatch: { how: 'key' as const, key } });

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

const asked = (id: string, title: string, over: Partial<AskedTodo> = {}): AskedTodo => ({
  key: `asked:todo/${id}`,
  id,
  state: 'waiting',
  path: `todo/${id}`,
  title,
  assignee: 'ben-mcadam',
  assigneeName: 'Ben McAdam',
  due: null,
  details: '',
  asked: { slug: 'sam-example', name: 'Sam Example', at: '2026-11-10T09:00:00Z', source: 'stamp' },
  done: null,
  version: 'v1',
  attachments: [],
  ...over,
});

function setStore(mine: TodoItem[], open: TodoItem[] = []) {
  store.current = {
    ...askedStoreFields,
    asked: ASKED,
    changeTodos: vi.fn().mockResolvedValue({ done: 1 }),
    markTodosSeen: vi.fn(),
    openView: vi.fn(),
    holdTodo: vi.fn(),
    undoHeld: vi.fn(),
    newChat: vi.fn(),
    openChat: vi.fn(),
    toggleFavouriteTodo: vi.fn(),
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
      prefs: { directWrites: true, todoSeen: {} },
    },
    todos: {
      mine,
      open,
      othersCount: 3,
      team: [
        { slug: 'sam-example', name: 'Sam Example' },
        { slug: 'ben-mcadam', name: 'Ben McAdam' },
      ],
      changes: 'on',
      canAddOpen: false,
      canAttach: false,
      canUpload: false,
      canUsePersonal: false,
      canProject: true,
    },
    sessions: { live: [], past: [] },
    reveal: null,
    clearReveal: vi.fn(),
  };
}

const ASKED: AskedTodoList = {
  waiting: [
    asked('a1.md', 'Chase the logo', { client: 'acme', project: 'acme/site', ...inProject('acme/site') }),
    asked('a2.md', 'Send SEO notes', { client: 'bolt', project: 'bolt/seo', ...inProject('bolt/seo') }),
  ],
  done: [],
  historyRead: true,
};

beforeEach(() => {
  resetTodoFolds();
  fakeShell.reset();
  api.projects.mockResolvedValue(projectList([SITE, SEO]));
  projectsStore.apply(projectList([SITE, SEO]));
  setStore(
    [
      todo('m1.md', 'Fix the header', { client: 'acme', project: 'acme/site', ...inProject('acme/site') }),
      todo('m2.md', 'Write the brief', { client: 'bolt', project: 'bolt/seo', ...inProject('bolt/seo') }),
      todo('m3.md', 'Ring the bank', { client: 'acme' }),
    ],
    [todo('o1.md', 'Open SEO thing', { client: 'bolt', project: 'bolt/seo', ...inProject('bolt/seo') })],
  );
});
afterEach(() => {
  cleanup();
  projectsStore.reset();
  act(() => projectChoice.set(''));
  clientChoice.set('');
  projectPageRequest.set('');
  workingOnNotice.clear();
});

const tabs = () => screen.getAllByRole('radio').map((r) => r.textContent);
const openView = () => store.current.openView as ReturnType<typeof vi.fn>;

describe('project chips on rows', () => {
  it('shows a known project as a chip that opens its page; a client alone stays words', () => {
    render(<TodosDrawer />);
    const chip = screen.getByRole('button', { name: 'Open project: Acme · Website' });
    expect(chip.getAttribute('data-tip')).toBe('Open Acme · Website');
    // Ring the bank is in no project: its client is plain words, not a button.
    expect(screen.queryByRole('button', { name: /Open project: Acme$/ })).toBeNull();
    fireEvent.click(chip);
    // It opens the project's page and filters nothing: every task is still listed.
    expect(projectPageRequest.get()).toBe('acme/site');
    expect(openView()).toHaveBeenCalledWith('app:projects');
    expect(screen.getByText('Write the brief', { exact: false })).toBeTruthy();
    expect(projectChoice.get().project).toBe('');
    expect(screen.queryByRole('combobox', { name: 'Project' })).toBeNull();
  });

  it('names no project on rows inside the project Working on holds: the chip in the top bar says it once', () => {
    projectChoice.set('acme/site');
    render(<TodosDrawer />);
    const row = screen.getByText('Fix the header', { exact: false }).closest('li') as HTMLElement;
    expect(screen.queryByRole('button', { name: /^Open project/ })).toBeNull();
    expect(row.textContent).not.toContain('Acme · Website');
    // A client select would be a second filter: it steps aside while Working on is on.
    expect(screen.queryByRole('combobox', { name: 'Client' })).toBeNull();
  });

  it('counts each tab as it would show, and leaves out the everyone count while filtering', async () => {
    render(<TodosDrawer />);
    await waitFor(() => expect(tabs()).toEqual(['Mine, 3', 'Open, 1', 'Asked, 2', 'Done']));
    expect(screen.getByText('3 more belong to other people.')).toBeTruthy();
    act(() => projectChoice.set('acme/site'));
    expect(tabs()).toEqual(['Mine, 1', 'Open, 0', 'Asked, 1', 'Done']);
    expect(screen.queryByText(/more belong to other people/)).toBeNull();
  });
});

describe('the rest of Mine, outside Working on', () => {
  it('says how many of yours are elsewhere; Show all lets go until Back, and the keyboard follows', async () => {
    projectChoice.set('acme/site');
    render(<TodosDrawer />);
    await waitFor(() => expect(tabs()[0]).toBe('Mine, 1'));
    const line = screen.getByText('2 more of yours elsewhere').closest('p') as HTMLElement;
    fireEvent.click(within(line).getByRole('button', { name: 'Show all tasks' }));
    expect(tabs()[0]).toBe('Mine, 3');
    expect(screen.getByText('Write the brief', { exact: false })).toBeTruthy();
    expect(screen.queryByText(/more of yours elsewhere/)).toBeNull();
    const back = screen.getByRole('button', { name: 'Back to Acme · Website' });
    expect(back.textContent).toBe('Back to Website');
    await waitFor(() => expect(document.activeElement).toBe(back));
    fireEvent.click(back);
    expect(tabs()[0]).toBe('Mine, 1');
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show all tasks' })),
    );
  });

  it('says how many of those have news, and goes back to narrowed when Working on changes', async () => {
    setStore(
      [
        todo('m1.md', 'Fix the header', { client: 'acme', project: 'acme/site', ...inProject('acme/site') }),
        todo('m2.md', 'Write the brief', {
          client: 'bolt',
          project: 'bolt/seo',
          ...inProject('bolt/seo'),
          handover: {
            by: 'ben-mcadam',
            byName: 'Ben McAdam',
            at: new Date().toISOString(),
            from: null,
            via: null,
            source: 'stamp',
          },
        }),
      ],
      [],
    );
    projectChoice.set('acme/site');
    render(<TodosDrawer />);
    expect(await screen.findByText('1 more of yours elsewhere, 1 with updates')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all tasks' }));
    // The tab says the news too (hidden words after its red dot).
    expect(tabs()[0]).toBe('Mine, 2, 1 new or updated');
    act(() => projectChoice.set('bolt/seo'));
    expect(tabs()[0]).toBe('Mine, 1, 1 new or updated');
    expect(screen.getByText('1 more of yours elsewhere')).toBeTruthy();
  });

  it('Show on the news line lets go of Working on when it hides the task, and puts the keyboard on it', async () => {
    setStore(
      [
        todo('m1.md', 'Fix the header', { client: 'acme', project: 'acme/site', ...inProject('acme/site') }),
        todo('m2.md', 'Write the brief', {
          client: 'bolt',
          project: 'bolt/seo',
          ...inProject('bolt/seo'),
          handover: {
            by: 'ben-mcadam',
            byName: 'Ben McAdam',
            at: new Date().toISOString(),
            from: null,
            via: null,
            source: 'stamp',
          },
        }),
      ],
      [],
    );
    projectChoice.set('acme/site');
    render(<TodosDrawer />);
    expect(await screen.findByText('1 new or updated in Mine')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Write the brief' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show the new or updated task in Mine' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Write the brief' })),
    );
    // The way back is the usual one.
    expect(screen.getByRole('button', { name: 'Back to Acme · Website' })).toBeTruthy();
  });

  it('Back on a tab with no Show all line puts the keyboard on Clear', async () => {
    projectChoice.set('acme/site');
    render(<TodosDrawer />);
    fireEvent.click(await screen.findByRole('button', { name: 'Show all tasks' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Open/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to Acme · Website' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Clear Acme · Website' })),
    );
  });

  it('shows no line when nothing of yours is hidden, or with Working on off', () => {
    render(<TodosDrawer />);
    expect(screen.queryByText(/more of yours elsewhere/)).toBeNull();
    cleanup();
    setStore(
      [todo('m1.md', 'Fix the header', { client: 'acme', project: 'acme/site', ...inProject('acme/site') })],
      [],
    );
    projectChoice.set('acme/site');
    render(<TodosDrawer />);
    expect(screen.queryByText(/more of yours elsewhere/)).toBeNull();
  });
});

describe('Working on is the only project filter', () => {
  it('has no Project select and no "Set by Working on" line; it says "<label> only" with a Clear that clears Working on', async () => {
    projectChoice.set('acme/site');
    render(<TodosDrawer />);
    expect(screen.queryByRole('combobox', { name: 'Project' })).toBeNull();
    expect(screen.queryByText(/Set by Working on/)).toBeNull();
    const line = screen.getByText(/Acme · Website only/);
    fireEvent.click(within(line).getByRole('button', { name: 'Clear Acme · Website' }));
    // The same clear as the chip's ✕: announced, nothing held for Undo.
    expect(projectChoice.get()).toEqual({ client: '', project: '' });
    expect(workingOnNotice.get()).toBe('Working on Acme · Website cleared');
    expect(screen.queryByText(/ only/)).toBeNull();
    // The keyboard moves on to the first filter now Working on has let go (the client select comes back).
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Client' })),
    );
  });

  it('narrows to that client with a client alone: its tasks, by client or by one of its projects', () => {
    setChoice({ client: 'client:acme', project: '' });
    render(<TodosDrawer />);
    expect(screen.getByText('Fix the header', { exact: false })).toBeTruthy();
    expect(screen.getByText('Ring the bank', { exact: false })).toBeTruthy();
    expect(screen.queryByText('Write the brief', { exact: false })).toBeNull();
    expect(screen.getByText(/Acme only/)).toBeTruthy();
    expect(tabs()).toEqual(['Mine, 2', 'Open, 0', 'Asked, 1', 'Done']);
  });
});

describe('urgent tasks', () => {
  const urgentStore = (extra: Partial<TodoItem> = {}) => {
    setStore(
      [
        todo('m1.md', 'Fix the header', { client: 'acme', project: 'acme/site', ...inProject('acme/site') }),
        todo('u1.md', 'Chase the invoice', {
          client: 'bolt',
          project: 'bolt/seo',
          ...inProject('bolt/seo'),
          urgent: true,
          ...extra,
        }),
        todo('m3.md', 'Ring the bank', { client: 'acme' }),
      ],
      [todo('o1.md', 'Open SEO thing', { client: 'bolt', project: 'bolt/seo', ...inProject('bolt/seo') })],
    );
  };

  it('shows an urgent task outside Working on, in an Urgent group at the top, marked and read as outside', () => {
    urgentStore();
    projectChoice.set('acme/site');
    render(<TodosDrawer />);
    // The task outside Working on that is not urgent stays hidden; the urgent one shows.
    expect(screen.queryByText('Ring the bank', { exact: false })).toBeNull();
    const row = screen.getByText('Chase the invoice').closest('li') as HTMLElement;
    expect(within(row).getByText('Urgent').textContent).toContain('outside Acme · Website');
    expect(within(row).getByText('Urgent').getAttribute('data-tone')).toBe('bad');
    // The title says it too when it is focused.
    const title = within(row).getByRole('button', { name: 'Chase the invoice' });
    const said = (title.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent)
      .join(' ');
    expect(said).toContain('Urgent, outside Acme · Website');
    // One group at the top, and the task shows once.
    const heading = screen.getAllByRole('button', {
      name: /^(Urgent|Overdue|Today|This week|Later|No date)/,
    })[0];
    expect(heading?.textContent).toContain('Urgent');
    expect(screen.getAllByText('Chase the invoice')).toHaveLength(1);
    // An urgent task outside Working on names its own project (the others are all in the one in the top bar).
    expect(within(row).getByRole('button', { name: 'Open project: Bolt · SEO audit' })).toBeTruthy();
    expect(tabs()[0]).toBe('Mine, 2');
  });

  it('marks an urgent task inside Working on too, but does not say "outside"', () => {
    urgentStore();
    projectChoice.set('bolt/seo');
    render(<TodosDrawer />);
    const row = screen.getByText('Chase the invoice').closest('li') as HTMLElement;
    expect(within(row).getByText('Urgent').textContent).toBe('Urgent');
  });

  it('leads Open as well, and marks nothing when no task is urgent', () => {
    urgentStore();
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('radio', { name: /^Open/ }));
    expect(screen.queryByText('Urgent')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /^Mine/ }));
    expect(screen.getByRole('button', { name: /^Urgent/ })).toBeTruthy();
    setStore([todo('x.md', 'Plain', {})]);
    cleanup();
    render(<TodosDrawer />);
    expect(screen.queryByText('Urgent')).toBeNull();
  });

  it('marks an asked task and lets it through Working on; a finished one never cuts through', async () => {
    store.current = {
      ...store.current,
      asked: {
        waiting: [
          ...ASKED.waiting,
          {
            ...asked('a3.md', 'Chase the urgent logo', {
              client: 'bolt',
              project: 'bolt/seo',
              ...inProject('bolt/seo'),
            }),
            urgent: true,
          } as AskedTodo,
        ],
        done: [
          {
            ...asked('a4.md', 'Finished urgent job', {
              state: 'done',
              client: 'bolt',
              project: 'bolt/seo',
              ...inProject('bolt/seo'),
            }),
            urgent: true,
          } as AskedTodo,
        ],
        historyRead: true,
      },
    };
    projectChoice.set('acme/site');
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('radio', { name: /^Asked/ }));
    const row = (await screen.findByText('Chase the urgent logo')).closest('li') as HTMLElement;
    expect(within(row).getByText('Urgent').textContent).toContain('outside Acme · Website');
    expect(screen.queryByText('Send SEO notes')).toBeNull();
    expect(screen.queryByText('Finished urgent job')).toBeNull();
  });

  it('shows the Urgent box in the editor and the add form only when the script knows urgent', async () => {
    urgentStore();
    store.current = { ...store.current, todos: { ...(store.current.todos as object), canUrgent: true } };
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a task' }));
    await screen.findByRole('form', { name: 'Add a task' });
    expect(screen.getByRole('checkbox', { name: 'Urgent' })).toBeTruthy();
    cleanup();
    store.current = { ...store.current, todos: { ...(store.current.todos as object), canUrgent: false } };
    fakeShell.reset();
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a task' }));
    await screen.findByRole('form', { name: 'Add a task' });
    expect(screen.queryByRole('checkbox', { name: 'Urgent' })).toBeNull();
  });

  it('adds an urgent task with urgent: true through the usual change path', async () => {
    urgentStore();
    store.current = { ...store.current, todos: { ...(store.current.todos as object), canUrgent: true } };
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a task' }));
    await screen.findByRole('form', { name: 'Add a task' });
    fireEvent.change(screen.getByLabelText('What needs doing?'), { target: { value: 'Call back' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Urgent' }));
    fireEvent.submit(screen.getByRole('form', { name: 'Add a task' }));
    const changeTodos = store.current.changeTodos as ReturnType<typeof vi.fn>;
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    expect(changeTodos.mock.calls[0]?.[0]?.[0]).toMatchObject({
      kind: 'add',
      title: 'Call back',
      urgent: true,
    });
  });

  it('saves the Urgent box in the editor as an urgent action', async () => {
    urgentStore();
    store.current = { ...store.current, todos: { ...(store.current.todos as object), canUrgent: true } };
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: /^Later/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Fix the header' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const box = (await screen.findByRole('checkbox', { name: 'Urgent' })) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const changeTodos = store.current.changeTodos as ReturnType<typeof vi.fn>;
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    expect(changeTodos.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ kind: 'urgent', id: 'm1.md', urgent: true }),
    ]);
  });

  const withUrgent = (on: boolean) => {
    store.current = { ...store.current, todos: { ...(store.current.todos as object), canUrgent: on } };
  };

  it('gives a row an Urgent button in place of Edit, only when the script knows urgent', () => {
    urgentStore();
    withUrgent(true);
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: /^Later/ }));
    const off = screen.getByRole('button', { name: 'Urgent: Fix the header' });
    expect(off.getAttribute('aria-pressed')).toBe('false');
    expect(off.getAttribute('data-tip')).toBe('Mark as urgent');
    const on = screen.getByRole('button', { name: 'Urgent: Chase the invoice' });
    expect(on.getAttribute('aria-pressed')).toBe('true');
    expect(on.getAttribute('data-tip')).toBe('Remove the urgent mark');
    // The row's Edit button has gone: Edit is in the open task's header band.
    expect(screen.queryByRole('button', { name: /^Edit/ })).toBeNull();
    cleanup();
    fakeShell.reset();
    withUrgent(false);
    render(<TodosDrawer />);
    expect(screen.queryByRole('button', { name: /^Urgent: / })).toBeNull();
  });

  it('marks a task urgent at once from its row, with the version it was pressed on, and says so', async () => {
    urgentStore();
    withUrgent(true);
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: /^Later/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Urgent: Fix the header' }));
    const changeTodos = store.current.changeTodos as ReturnType<typeof vi.fn>;
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(1));
    const sent = changeTodos.mock.calls[0]?.[0] as { kind: string; expect?: string }[];
    expect(sent).toEqual([expect.objectContaining({ kind: 'urgent', id: 'm1.md', urgent: true })]);
    expect(sent[0]?.expect).toBeTruthy();
    expect(await screen.findByText('Marked as urgent.')).toBeTruthy();
    // No panel opened: the press changes the task where it is.
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('takes the urgent mark off from the row, and says why when it could not', async () => {
    urgentStore();
    withUrgent(true);
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: 'Urgent: Chase the invoice' }));
    const changeTodos = store.current.changeTodos as ReturnType<typeof vi.fn>;
    await waitFor(() => expect(changeTodos).toHaveBeenCalledTimes(1));
    expect(changeTodos.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ kind: 'urgent', id: 'u1.md', urgent: false }),
    ]);
    expect(await screen.findByText('Urgent mark removed.')).toBeTruthy();
    changeTodos.mockResolvedValueOnce({
      done: 0,
      error: { code: 'changed', message: 'Someone else changed this task. Check it and try again.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Urgent: Chase the invoice' }));
    expect(
      await screen.findByText(
        "The urgent mark wasn't removed. Someone else changed this task. Check it and try again.",
      ),
    ).toBeTruthy();
  });

  it('keeps the keyboard on the task when its flag moves it into the Urgent group', async () => {
    urgentStore();
    withUrgent(true);
    const changeTodos = store.current.changeTodos as ReturnType<typeof vi.fn>;
    // A real change: the list the next render reads has the task marked urgent, so its row moves group.
    changeTodos.mockImplementation(async () => {
      const todos = store.current.todos as { mine: TodoItem[] };
      store.current = {
        ...store.current,
        todos: { ...todos, mine: todos.mine.map((t) => (t.key === 'm1.md' ? { ...t, urgent: true } : t)) },
      };
      return { done: 1 };
    });
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: /^Later/ }));
    const flag = screen.getByRole('button', { name: 'Urgent: Fix the header' });
    flag.focus();
    fireEvent.click(flag);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Urgent: Fix the header' }).getAttribute('aria-pressed'),
      ).toBe('true'),
    );
    // The row is a new one, in the Urgent group; focus followed it there and did not drop to the page.
    const moved = screen.getByRole('button', { name: 'Urgent: Fix the header' });
    expect(moved).not.toBe(flag);
    expect(moved.closest('li')?.querySelector('.todo-urgent')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(moved));
  });

  it('holds the flag of the task that is open in the editor, so the form never goes out of date', async () => {
    urgentStore();
    withUrgent(true);
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: /^Later/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Fix the header' }));
    // Reading: the flag still works. Editing: it waits, and says why.
    expect(
      screen.getByRole('button', { name: 'Urgent: Fix the header' }).getAttribute('aria-disabled'),
    ).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await screen.findByRole('form', { name: /^Edit/ });
    const flag = screen.getByRole('button', { name: 'Urgent: Fix the header' });
    expect(flag.getAttribute('aria-disabled')).toBe('true');
    expect(flag.getAttribute('data-tip')).toBe('Finish editing this task first');
    fireEvent.click(flag);
    expect(store.current.changeTodos as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
    // Another task's flag is not held.
    expect(
      screen.getByRole('button', { name: 'Urgent: Chase the invoice' }).getAttribute('aria-disabled'),
    ).toBeNull();
  });
});

describe('a task in a project this person cannot see', () => {
  it('says "Restricted project" in plain words: not a chip, button or link, and never a loose label', () => {
    setStore([
      todo('r1.md', 'Quiet job', { client: 'acme', projectMatch: { how: 'restricted' } }),
      todo('m3.md', 'Ring the bank', { client: 'acme' }),
    ]);
    render(<TodosDrawer />);
    const row = screen.getByText('Quiet job').closest('li') as HTMLElement;
    expect(within(row).getByText('Restricted project')).toBeTruthy();
    // The client is not named beside it, and nothing about the row can be pressed to open it.
    expect(within(row).queryByText(/Acme/)).toBeNull();
    expect(within(row).queryByRole('button', { name: /Restricted project/ })).toBeNull();
    expect(within(row).queryByRole('link')).toBeNull();
    expect(within(row).queryByRole('button', { name: /^Open project/ })).toBeNull();
  });

  it('reads as no project to the tidy-up and the chip rules', () => {
    const t = { projectMatch: { how: 'restricted' as const }, project: null };
    expect(looseProjectLabel(t)).toBeNull();
    expect(todoProjectKey(t)).toBeNull();
    expect(todoProjectChip(t, [SITE], [])).toBeNull();
    expect(todoChatProject(t, [SITE])).toBeNull();
    expect(todoPlaceParts({ client: 'acme', ...t }, [SITE], [{ slug: 'acme', name: 'Acme' }])).toEqual([
      'Restricted project',
    ]);
  });

  it('shows the same words on an Asked row', async () => {
    store.current = {
      ...store.current,
      asked: {
        waiting: [asked('a9.md', 'Hidden ask', { projectMatch: { how: 'restricted' } })],
        done: [],
        historyRead: true,
      },
    };
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('radio', { name: /^Asked/ }));
    const row = (await screen.findByText('Hidden ask')).closest('li') as HTMLElement;
    expect(within(row).getByText('Restricted project')).toBeTruthy();
    expect(within(row).queryByRole('button', { name: /Restricted project|Open project/ })).toBeNull();
  });
});

describe('the Asked tab', () => {
  it('follows the app-wide project, and says when nothing there matches', async () => {
    projectChoice.set('acme/site');
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('radio', { name: /^Asked/ }));
    await screen.findByText('Chase the logo');
    expect(screen.queryByText('Send SEO notes')).toBeNull();
    act(() => projectChoice.set('bolt/seo'));
    expect(screen.getByText('Send SEO notes')).toBeTruthy();
    expect(screen.queryByText('Chase the logo')).toBeNull();
  });

  it('opens a project page from a chip on its own rows', async () => {
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('radio', { name: /^Asked/ }));
    const row = (await screen.findByText('Chase the logo')).closest('li') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Open project: Acme · Website' }));
    expect(projectPageRequest.get()).toBe('acme/site');
    expect(openView()).toHaveBeenCalledWith('app:projects');
    // Nothing is filtered.
    expect(screen.getByText('Send SEO notes')).toBeTruthy();
  });

  it('says why it is empty when nothing asked of others is in the project, with Clear filters', async () => {
    store.current = { ...store.current, asked: { ...ASKED, waiting: [ASKED.waiting[0] as AskedTodo] } };
    projectChoice.set('bolt/seo');
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('radio', { name: /^Asked/ }));
    expect(
      await screen.findByText("None of the tasks you've asked of others are in Bolt · SEO audit."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('Chase the logo')).toBeTruthy();
    expect(projectChoice.get().project).toBe('');
  });
});

describe('review fixes', () => {
  it("doesn't repeat the Working on project on Asked rows (the Mine tab does the same)", async () => {
    projectChoice.set('acme/site');
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('radio', { name: /^Asked/ }));
    const row = (await screen.findByText('Chase the logo')).closest('li') as HTMLElement;
    expect(within(row).queryByRole('button', { name: /^Open project/ })).toBeNull();
    expect(row.textContent).not.toContain('Acme · Website');
  });

  it('gives an archived project no chip: nothing can open it from a row', () => {
    projectsStore.apply(projectList([{ ...SITE, archived: true }, SEO]));
    render(<TodosDrawer />);
    expect(screen.queryByRole('button', { name: 'Open project: Acme · Website' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open project: Bolt · SEO audit' })).toBeTruthy();
  });
});

describe('Add a task from a project page', () => {
  const addFrom = (project: string) =>
    act(() => {
      fakeShell.dispatch({ type: 'open-todo', key: null, mode: 'add', start: { project, personal: false } });
    });

  it('leaves the list alone (Working on is the only filter) and starts the form in that project', async () => {
    render(<TodosDrawer />);
    expect(screen.getByText('Write the brief', { exact: false })).toBeTruthy();
    addFrom('acme/site');
    await screen.findByRole('form', { name: 'Add a task' });
    expect(screen.getByText('Write the brief', { exact: false })).toBeTruthy();
    expect(screen.getByText('Fix the header', { exact: false })).toBeTruthy();
    expect(projectChoice.get().project).toBe('');
  });

  it('keeps Working on: the list stays on its project', async () => {
    projectChoice.set('bolt/seo');
    render(<TodosDrawer />);
    addFrom('acme/site');
    await screen.findByRole('form', { name: 'Add a task' });
    expect(screen.getByText('Write the brief', { exact: false })).toBeTruthy();
    expect(screen.queryByText('Fix the header', { exact: false })).toBeNull();
    expect(projectChoice.get().project).toBe('bolt/seo');
  });
});

describe('adding while Working on', () => {
  it('starts the new task in the project Working on holds', async () => {
    projectChoice.set('acme/site');
    render(<TodosDrawer />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a task' }));
    await screen.findByRole('form', { name: 'Add a task' });
    fireEvent.change(screen.getByLabelText('What needs doing?'), { target: { value: 'New bit' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add a task' }));
    const changeTodos = store.current.changeTodos as ReturnType<typeof vi.fn>;
    await waitFor(() => expect(changeTodos).toHaveBeenCalled());
    expect(changeTodos.mock.calls[0]?.[0]?.[0]).toMatchObject({ kind: 'add', project: 'acme/site' });
  });
});
