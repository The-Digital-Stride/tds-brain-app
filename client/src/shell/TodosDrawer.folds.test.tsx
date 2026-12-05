// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoItem, TodoList } from '../../../shared/contract.ts';
import { todayIso } from '../format.ts';
import { pickOption } from '../test/pick.ts';

const store = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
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
const { projectChoice, clientChoice } = await import('../state/client-choice.ts');

const { TodosDrawer, resetTodoFolds } = await import('./TodosDrawer.tsx');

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

const expanded = (name: RegExp) => screen.getByRole('button', { name }).getAttribute('aria-expanded');
const section = (name: RegExp) => screen.getByRole('button', { name });
const late = todo('late.md', 'Late thing', { due: '2000-01-01' });
const now = todo('now.md', 'Today thing', { due: todayIso() });
const later = todo('later.md', 'Later thing', { due: '2999-01-01' });
const undated = todo('none.md', 'Undated thing', { due: null });
const urgent = todo('urg.md', 'Urgent thing', { urgent: true });

describe('which sections start open', () => {
  it('opens only Urgent and Today; every other section starts closed', () => {
    setStore([urgent, late, now, later, undated]);
    render(<TodosDrawer />);
    expect(expanded(/^Urgent\s*\d/)).toBe('true');
    expect(expanded(/^Today\s*\d/)).toBe('true');
    expect(expanded(/^Overdue\s*\d/)).toBe('false');
    expect(expanded(/^Later\s*\d/)).toBe('false');
    expect(expanded(/^No date/)).toBe('false');
  });

  it('shows a list with only one section open', () => {
    setStore([undated]);
    render(<TodosDrawer />);
    expect(expanded(/^No date/)).toBe('true');
    expect(screen.queryByRole('button', { name: /^(Collapse|Open) all$/ })).toBeNull();
  });

  it('opens every section while a filter of the drawer is on, and goes back when it is lifted', () => {
    setStore([
      todo('a.md', 'Acme late', { due: '2000-01-01', client: 'acme' }),
      todo('b.md', 'Acme undated', { due: null, client: 'acme' }),
      todo('c.md', 'Bolt later', { due: '2999-01-01', client: 'bolt' }),
    ]);
    render(<TodosDrawer />);
    expect(expanded(/^Overdue\s*\d/)).toBe('false');
    // A client picked here is Working on now (the whole app follows), not a filter of the drawer's own: the
    // sections keep their choices, as they do for Working on.
    pickOption('Client', 'Acme');
    expect(projectChoice.get()).toMatchObject({ client: 'client:acme', project: '' });
    expect(expanded(/^Overdue\s*\d/)).toBe('false');
    expect(screen.getByText(/Acme only/)).toBeTruthy();
    act(() => projectChoice.set(''));
    clientChoice.set('');
  });

  it('holds open the section the global search revealed, and only that one', () => {
    setStore([late, later, undated]);
    (store.current as Record<string, unknown>).reveal = { todo: undated, n: 1 };
    render(<TodosDrawer />);
    expect(expanded(/^No date/)).toBe('true');
    expect(expanded(/^Overdue\s*\d/)).toBe('false');
    expect(expanded(/^Later\s*\d/)).toBe('false');
  });
});

describe('choices survive closing the drawer', () => {
  it('keeps a section opened by hand, and one closed by hand, when the drawer closes and opens again', () => {
    setStore([urgent, late, now, later]);
    const first = render(<TodosDrawer />);
    fireEvent.click(section(/^Overdue\s*\d/));
    fireEvent.click(section(/^Today\s*\d/));
    expect(expanded(/^Overdue\s*\d/)).toBe('true');
    expect(expanded(/^Today\s*\d/)).toBe('false');
    first.unmount();
    render(<TodosDrawer />);
    expect(expanded(/^Overdue\s*\d/)).toBe('true');
    expect(expanded(/^Today\s*\d/)).toBe('false');
    expect(expanded(/^Urgent\s*\d/)).toBe('true');
    expect(expanded(/^Later\s*\d/)).toBe('false');
  });

  it('keeps the choices apart for each tab', () => {
    setStore([late, later]);
    render(<TodosDrawer />);
    fireEvent.click(section(/^Overdue\s*\d/));
    fireEvent.click(screen.getByRole('radio', { name: /^Open,/ }));
    fireEvent.click(screen.getByRole('radio', { name: /^Mine/ }));
    expect(expanded(/^Overdue\s*\d/)).toBe('true');
  });

  it('starts them over when Working on changes', async () => {
    const { projectChoice } = await import('../state/client-choice.ts');
    const inSite = (t: TodoItem) => ({ ...t, projectMatch: { how: 'key', key: 'acme/site' } }) as TodoItem;
    setStore([inSite(late), inSite(now), inSite(later)]);
    projectChoice.set('acme/site');
    const first = render(<TodosDrawer />);
    fireEvent.click(section(/^Overdue\s*\d/));
    fireEvent.click(section(/^Today\s*\d/));
    expect(expanded(/^Overdue\s*\d/)).toBe('true');
    first.unmount();
    // Same Working on: kept.
    const second = render(<TodosDrawer />);
    expect(expanded(/^Overdue\s*\d/)).toBe('true');
    expect(expanded(/^Today\s*\d/)).toBe('false');
    second.unmount();
    // A different Working on: back to the defaults.
    act(() => projectChoice.set('acme/other'));
    setStore([
      { ...late, projectMatch: { how: 'key', key: 'acme/other' } } as TodoItem,
      { ...now, projectMatch: { how: 'key', key: 'acme/other' } } as TodoItem,
    ]);
    render(<TodosDrawer />);
    expect(expanded(/^Overdue\s*\d/)).toBe('false');
    expect(expanded(/^Today\s*\d/)).toBe('true');
  });
});

describe('Collapse all / Open all', () => {
  const toggle = (name: string) => screen.getByRole('button', { name });
  // The icon button is portalled into the dock header's actions slot (App.tsx).
  beforeEach(() => document.body.insertAdjacentHTML('beforeend', '<span id="todo-dock-actions"></span>'));
  afterEach(() => document.getElementById('todo-dock-actions')?.remove());

  it('is an icon button in the drawer header, with a tooltip, and the old text button row is gone', () => {
    setStore([late, now]);
    render(<TodosDrawer />);
    const button = toggle('Open all sections');
    expect(button.closest('#todo-dock-actions')).not.toBeNull();
    expect(button.classList.contains('icon-btn')).toBe(true);
    expect(button.getAttribute('data-tip')).toBe('Open all sections');
    expect(button.textContent).toBe('');
    expect(document.querySelector('.todo-folds-bar')).toBeNull();
    fireEvent.click(button);
    expect(toggle('Collapse all sections').getAttribute('data-tip')).toBe('Collapse all sections');
  });

  it('is not offered with fewer than two sections', () => {
    setStore([now]);
    render(<TodosDrawer />);
    expect(screen.queryByRole('button', { name: /all sections$/ })).toBeNull();
  });

  it('says Open all at first, opens every section, then Collapse all closes every one, and says so', () => {
    setStore([urgent, late, now, later]);
    render(<TodosDrawer />);
    fireEvent.click(toggle('Open all sections'));
    for (const name of [/^Urgent\s*\d/, /^Today\s*\d/, /^Overdue\s*\d/, /^Later\s*\d/])
      expect(expanded(name)).toBe('true');
    expect(screen.getByText('All sections open.')).toBeTruthy();
    fireEvent.click(toggle('Collapse all sections'));
    for (const name of [/^Urgent\s*\d/, /^Today\s*\d/, /^Overdue\s*\d/, /^Later\s*\d/])
      expect(expanded(name)).toBe('false');
    expect(screen.getByText('All sections collapsed.')).toBeTruthy();
    expect(toggle('Open all sections')).toBeTruthy();
  });

  it('says Collapse all once the last closed section is opened by hand', () => {
    setStore([late, now]);
    render(<TodosDrawer />);
    expect(toggle('Open all sections')).toBeTruthy();
    fireEvent.click(section(/^Overdue\s*\d/));
    expect(toggle('Collapse all sections')).toBeTruthy();
  });

  it('is kept after the drawer closes and opens again', () => {
    setStore([late, now, later]);
    const first = render(<TodosDrawer />);
    fireEvent.click(toggle('Open all sections'));
    first.unmount();
    render(<TodosDrawer />);
    expect(expanded(/^Overdue\s*\d/)).toBe('true');
    expect(toggle('Collapse all sections')).toBeTruthy();
  });

  it('announces in a hidden status line, which is empty again once Working on changes', async () => {
    const { projectChoice } = await import('../state/client-choice.ts');
    setStore([late, now]);
    const first = render(<TodosDrawer />);
    fireEvent.click(toggle('Open all sections'));
    const said = screen.getByText('All sections open.');
    expect(said.className).toContain('visually-hidden');
    first.unmount();
    act(() => projectChoice.set('acme/other'));
    setStore([
      { ...late, projectMatch: { how: 'key', key: 'acme/other' } } as TodoItem,
      { ...now, projectMatch: { how: 'key', key: 'acme/other' } } as TodoItem,
    ]);
    render(<TodosDrawer />);
    expect(screen.queryByText('All sections open.')).toBeNull();
    expect(toggle('Open all sections')).toBeTruthy();
  });

  it('colours a closed Overdue count as danger, and the usual colour once open', () => {
    setStore([late, now]);
    render(<TodosDrawer />);
    const count = () => section(/^Overdue\s*\d/).querySelector('.count');
    expect(count()?.getAttribute('data-tone')).toBe('danger');
    fireEvent.click(section(/^Overdue\s*\d/));
    expect(count()?.getAttribute('data-tone')).toBeNull();
  });
});
