// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TodoAction, TodoList } from '../../shared/contract.ts';
import type { ChangeTodosResult, Store } from './store.tsx';

const api = vi.hoisted(() => ({
  bootstrap: vi.fn(),
  todos: vi.fn(),
  sessions: vi.fn(),
  sync: vi.fn(async () => ({ lastSync: null })),
  changeTodo: vi.fn(),
  completeTodo: vi.fn(),
  updatePrefs: vi.fn(),
}));
class TestFailure extends Error {
  code = 'internal';
}
vi.mock('./api.ts', () => ({ api, streamUrl: () => '/api/stream', ApiFailure: TestFailure }));

const { StoreProvider, useStore, TODO_UNDO_MS } = await import('./store.tsx');

const list = (title: string): TodoList => ({
  mine: [
    {
      id: 'a.md',
      scope: 'tds',
      key: 'a.md',
      path: 'todo/a.md',
      handover: null,
      createdBy: null,
      title,
      assignee: null,
      due: null,
      surfaceDate: null,
      project: null,
      client: null,
      created: null,
      source: null,
      details: '',
      version: 'v1',
      attachments: [],
    },
  ],
  open: [],
  othersCount: 0,
  team: [],
  changes: 'on',
  canAddOpen: false,
  canAttach: false,
  canUpload: false,
  canUsePersonal: false,
});

let store: Store | undefined;
function Grab() {
  store = useStore();
  return null;
}

afterEach(cleanup);

describe('store.changeTodos', () => {
  it('sends in order, stops at the first failure and keeps the last good list', async () => {
    api.bootstrap.mockRejectedValue(new Error('no boot'));
    api.todos.mockResolvedValue(list('start'));
    api.sessions.mockResolvedValue({ live: [], past: [] });
    api.changeTodo.mockReset();
    api.changeTodo
      .mockResolvedValueOnce(list('after first'))
      .mockRejectedValueOnce(new TestFailure('Bad date.'))
      .mockResolvedValue(list('should not happen'));
    render(
      <StoreProvider>
        <Grab />
      </StoreProvider>,
    );
    const actions: TodoAction[] = [
      { kind: 'edit', id: 'a.md', title: 'T' },
      { kind: 'due', id: 'a.md', due: '2030-01-01' },
      { kind: 'assignee', id: 'a.md', assignee: null },
    ];
    let result: ChangeTodosResult | undefined;
    await act(async () => {
      result = await store?.changeTodos(actions);
    });
    expect(api.changeTodo.mock.calls.map((c) => (c[0] as TodoAction).kind)).toEqual(['edit', 'due']);
    expect(result).toMatchObject({ done: 1, error: { code: 'internal', message: 'Bad date.' } });
    expect(store?.todos?.mine[0]?.title).toBe('after first');
  });

  it('reloads the tasks when the "Let the app change tasks" switch changes', async () => {
    api.bootstrap.mockRejectedValue(new Error('no boot'));
    api.sessions.mockResolvedValue({ live: [], past: [] });
    api.todos.mockReset();
    api.todos.mockResolvedValueOnce({ ...list('start'), changes: 'switched-off' });
    api.todos.mockResolvedValue(list('after switch'));
    api.updatePrefs.mockResolvedValue({
      pins: [],
      lastClient: null,
      todoPanelOpen: true,
      directWrites: true,
    });
    render(
      <StoreProvider>
        <Grab />
      </StoreProvider>,
    );
    await act(async () => {});
    expect(store?.todos?.changes).toBe('switched-off');
    await act(async () => {
      await store?.updatePrefs({ directWrites: true });
    });
    expect(store?.todos?.changes).toBe('on');
  });

  it('does not reload the tasks for other preferences', async () => {
    api.bootstrap.mockRejectedValue(new Error('no boot'));
    api.sessions.mockResolvedValue({ live: [], past: [] });
    api.todos.mockReset();
    api.todos.mockResolvedValue(list('start'));
    api.updatePrefs.mockResolvedValue({
      pins: ['x'],
      lastClient: null,
      todoPanelOpen: true,
      directWrites: false,
    });
    render(
      <StoreProvider>
        <Grab />
      </StoreProvider>,
    );
    await act(async () => {});
    const before = api.todos.mock.calls.length;
    await act(async () => {
      await store?.updatePrefs({ pins: ['x'] });
    });
    expect(api.todos.mock.calls.length).toBe(before);
  });
});

describe('store.changeTodos, a task that is in no list (plan 2026-12-07-task-files-anywhere)', () => {
  const start = async () => {
    api.bootstrap.mockRejectedValue(new Error('no boot'));
    api.todos.mockResolvedValue(list('start'));
    api.sessions.mockResolvedValue({ live: [], past: [] });
    api.changeTodo.mockReset();
    render(
      <StoreProvider>
        <Grab />
      </StoreProvider>,
    );
    await act(async () => {});
  };
  const wrote = (version: string, id = 'asked.md'): TodoList => ({
    ...list('after'),
    written: { id, scope: 'tds', version },
  });

  it("takes the next step's expect from what the reply says it wrote, and hands the last one back", async () => {
    await start();
    api.changeTodo
      .mockResolvedValueOnce(wrote('w1'))
      .mockResolvedValueOnce(wrote('w2'))
      .mockResolvedValueOnce(wrote('w3'));
    let result: ChangeTodosResult | undefined;
    await act(async () => {
      result = await store?.changeTodos([
        { kind: 'attach', id: 'asked.md', path: 'templates/a.md', expect: 'w0' },
        { kind: 'attach', id: 'asked.md', path: 'templates/b.md' },
        { kind: 'link', id: 'asked.md', url: 'https://example.com' },
      ]);
    });
    expect(api.changeTodo.mock.calls.map((c) => (c[0] as { expect?: string }).expect)).toEqual([
      'w0',
      'w1',
      'w2',
    ]);
    expect(result).toMatchObject({ done: 3, written: { id: 'asked.md', scope: 'tds', version: 'w3' } });
    expect(result?.error).toBeUndefined();
  });

  it('prefers the list when the task is in it, and never chains from another task', async () => {
    await start();
    // The reply names a different task: a listed one still reads its version from the list.
    api.changeTodo.mockResolvedValueOnce(wrote('zz', 'other.md')).mockResolvedValueOnce(list('done'));
    await act(async () => {
      await store?.changeTodos([
        { kind: 'due', id: 'a.md', due: null, expect: 'v1' },
        { kind: 'due', id: 'a.md', due: '2030-01-01' },
      ]);
    });
    expect(api.changeTodo.mock.calls[1]?.[0]).toMatchObject({ kind: 'due', expect: 'v1' });
    // An unlisted task the reply did not name: the save stops, as before.
    api.changeTodo.mockReset();
    api.changeTodo.mockResolvedValueOnce(wrote('zz', 'other.md'));
    let result: ChangeTodosResult | undefined;
    await act(async () => {
      result = await store?.changeTodos([
        { kind: 'attach', id: 'asked.md', path: 'templates/a.md', expect: 'w0' },
        { kind: 'attach', id: 'asked.md', path: 'templates/b.md' },
      ]);
    });
    expect(api.changeTodo).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ done: 1, error: { code: 'not-found' } });
  });

  it('hands back the new task after an add', async () => {
    await start();
    api.changeTodo.mockResolvedValueOnce(wrote('n1', 'new.md'));
    let result: ChangeTodosResult | undefined;
    await act(async () => {
      result = await store?.changeTodos([{ kind: 'add', title: 'T', due: null, assignee: 'alex-sample' }]);
    });
    expect(result?.written).toEqual({ id: 'new.md', scope: 'tds', version: 'n1' });
  });
});

describe('store.changeTodos, moving a task', () => {
  it('addresses later steps to the new id and version after a name clash', async () => {
    api.bootstrap.mockRejectedValue(new Error('no boot'));
    api.todos.mockResolvedValue(list('start'));
    api.sessions.mockResolvedValue({ live: [], past: [] });
    api.changeTodo.mockReset();
    const moved = list('moved');
    const item = moved.mine[0];
    if (!item) throw new Error('fixture');
    moved.mine = [{ ...item, id: 'a-2.md', scope: 'personal', key: 'personal/a-2.md', version: 'v7' }];
    moved.moved = { from: 'a.md', to: 'personal/a-2.md' };
    api.changeTodo.mockResolvedValueOnce(moved).mockResolvedValueOnce(list('done'));
    render(
      <StoreProvider>
        <Grab />
      </StoreProvider>,
    );
    await act(async () => {});
    let result: ChangeTodosResult | undefined;
    await act(async () => {
      result = await store?.changeTodos([
        { kind: 'move', id: 'a.md', scope: 'tds', to: 'personal', expect: 'v1' },
        { kind: 'due', id: 'a.md', scope: 'personal', due: '2030-01-01' },
      ]);
    });
    expect(api.changeTodo.mock.calls[1]?.[0]).toEqual({
      kind: 'due',
      id: 'a-2.md',
      scope: 'personal',
      due: '2030-01-01',
      expect: 'v7',
    });
    expect(result?.moved).toEqual({ from: 'a.md', to: 'personal/a-2.md' });
  });
});

describe('store.holdTodo, personal ticks', () => {
  const tick = {
    todoId: 'personal/a.md',
    title: 'A',
    kind: 'tick' as const,
    label: 'Marked as done',
    action: null,
    tick: { id: 'a.md', scope: 'personal' as const, expect: 'v5' },
  };
  const start = async () => {
    api.bootstrap.mockRejectedValue(new Error('no boot'));
    api.sessions.mockResolvedValue({ live: [], past: [] });
    api.todos.mockResolvedValue(list('start'));
    api.completeTodo.mockReset();
    api.completeTodo.mockResolvedValue(list('after'));
    render(
      <StoreProvider>
        <Grab />
      </StoreProvider>,
    );
    await act(async () => {});
  };
  afterEach(() => vi.useRealTimers());

  it('sends the file name, scope and version once the undo time is up', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await start();
    act(() => store?.holdTodo(tick));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TODO_UNDO_MS + 100);
    });
    expect(api.completeTodo).toHaveBeenCalledWith('a.md', undefined, { scope: 'personal', expect: 'v5' });
  });

  it('sends it with keepalive when the page closes', async () => {
    await start();
    act(() => store?.holdTodo(tick));
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(api.completeTodo).toHaveBeenCalledWith(
      'a.md',
      { keepalive: true },
      { scope: 'personal', expect: 'v5' },
    );
  });
});

describe('store.holdTodo (undo)', () => {
  const start = async () => {
    api.bootstrap.mockRejectedValue(new Error('no boot'));
    api.sessions.mockResolvedValue({ live: [], past: [] });
    api.todos.mockReset();
    api.todos.mockResolvedValue(list('start'));
    api.completeTodo.mockReset();
    api.changeTodo.mockReset();
    render(
      <StoreProvider>
        <Grab />
      </StoreProvider>,
    );
    await act(async () => {});
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds a tick, then sends it once the undo time is up', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await start();
    api.completeTodo.mockResolvedValue(list('after tick'));
    act(() =>
      store?.holdTodo({ todoId: 'a.md', title: 'A', kind: 'tick', label: 'Marked as done', action: null }),
    );
    expect(store?.heldTodos.map((h) => h.todoId)).toEqual(['a.md']);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TODO_UNDO_MS - 100);
    });
    expect(api.completeTodo).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(api.completeTodo).toHaveBeenCalledWith('a.md');
    expect(store?.heldTodos).toEqual([]);
    expect(store?.todos?.mine[0]?.title).toBe('after tick');
  });

  // New with the shared Undo line (plan 2026-11-22-ux-consistency, decision 12): a held to-do pauses like a file.
  it('pausing holds the clock; resuming runs the full time again', async () => {
    vi.useFakeTimers();
    await start();
    api.completeTodo.mockResolvedValue(list('after tick'));
    act(() =>
      store?.holdTodo({ todoId: 'a.md', title: 'A', kind: 'tick', label: 'Marked as done', action: null }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TODO_UNDO_MS - 1000);
    });
    act(() => store?.pauseHeld('a.md'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TODO_UNDO_MS * 5);
    });
    expect(api.completeTodo).not.toHaveBeenCalled();
    act(() => store?.resumeHeld('a.md'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TODO_UNDO_MS - 1);
    });
    expect(api.completeTodo).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(api.completeTodo).toHaveBeenCalledExactlyOnceWith('a.md');
  });

  it('undo cancels a held change, so nothing is sent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await start();
    act(() =>
      store?.holdTodo({
        todoId: 'a.md',
        title: 'A',
        kind: 'delete',
        label: 'Deleted',
        action: { kind: 'delete', id: 'a.md' },
      }),
    );
    act(() => store?.undoHeld('a.md'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TODO_UNDO_MS * 2);
    });
    expect(api.changeTodo).not.toHaveBeenCalled();
    expect(store?.heldTodos).toEqual([]);
  });

  it('sends a held change straight away when the page is closed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await start();
    api.changeTodo.mockResolvedValue(list('after'));
    const action: TodoAction = { kind: 'assignee', id: 'a.md', assignee: 'pete-tyler' };
    act(() =>
      store?.holdTodo({ todoId: 'a.md', title: 'A', kind: 'assignee', label: 'Passed to Pete', action }),
    );
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(api.changeTodo).toHaveBeenCalledWith(action, { keepalive: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TODO_UNDO_MS * 2);
    });
    expect(api.changeTodo).toHaveBeenCalledTimes(1);
  });

  it('once a held change is on its way, Undo does nothing and the row says it is sending', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await start();
    let finish: (v: TodoList) => void = () => {};
    api.changeTodo.mockReturnValue(new Promise<TodoList>((r) => (finish = r)));
    const action: TodoAction = { kind: 'delete', id: 'a.md' };
    act(() => store?.holdTodo({ todoId: 'a.md', title: 'A', kind: 'delete', label: 'Deleted', action }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TODO_UNDO_MS + 10);
    });
    expect(api.changeTodo).toHaveBeenCalledTimes(1);
    expect(store?.heldTodos[0]?.sending).toBe(true);
    act(() => store?.undoHeld('a.md'));
    expect(store?.heldTodos.map((h) => h.todoId)).toEqual(['a.md']);
    await act(async () => finish(list('after')));
    expect(store?.heldTodos).toEqual([]);
  });

  it('closing the page sends a change still queued behind another', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await start();
    let finishA: (v: TodoList) => void = () => {};
    api.changeTodo.mockReturnValueOnce(new Promise<TodoList>((r) => (finishA = r)));
    api.changeTodo.mockResolvedValue(list('after'));
    const a: TodoAction = { kind: 'delete', id: 'a.md' };
    const b: TodoAction = { kind: 'delete', id: 'b.md' };
    act(() => store?.holdTodo({ todoId: 'a.md', title: 'A', kind: 'delete', label: 'Deleted', action: a }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TODO_UNDO_MS / 2);
    });
    act(() => store?.holdTodo({ todoId: 'b.md', title: 'B', kind: 'delete', label: 'Deleted', action: b }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TODO_UNDO_MS);
    });
    // A is still on its way, B is queued behind it.
    expect(api.changeTodo).toHaveBeenCalledTimes(1);
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(api.changeTodo).toHaveBeenCalledWith(b, { keepalive: true });
    await act(async () => finishA(list('after')));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    // B went once, by the page-closing send only.
    expect(api.changeTodo.mock.calls.filter(([x]) => x === b)).toHaveLength(1);
  });

  it('shows the error and gives the task back when a held change fails', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await start();
    api.completeTodo.mockRejectedValue(new TestFailure('That task could not be found.'));
    act(() =>
      store?.holdTodo({ todoId: 'a.md', title: 'A', kind: 'tick', label: 'Marked as done', action: null }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TODO_UNDO_MS + 100);
    });
    expect(store?.actionError).toBe('That task could not be found.');
    expect(store?.heldTodos).toEqual([]);
    // The panel keeps what was typed for a task whose change failed, until that task is held again.
    expect(store?.failedHeld).toEqual(['a.md']);
    api.completeTodo.mockResolvedValue(list('A'));
    act(() =>
      store?.holdTodo({ todoId: 'a.md', title: 'A', kind: 'tick', label: 'Marked as done', action: null }),
    );
    expect(store?.failedHeld).toEqual([]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TODO_UNDO_MS + 100);
    });
    expect(store?.failedHeld).toEqual([]);
  });

  it('tells the person how to carry on when a held change is refused as changed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await start();
    api.changeTodo.mockRejectedValue(
      Object.assign(
        new TestFailure('Someone else changed this task since you opened it, so your change was not made.'),
        {
          code: 'changed',
        },
      ),
    );
    act(() =>
      store?.holdTodo({
        todoId: 'a.md',
        title: 'A',
        kind: 'delete',
        label: 'Deleted',
        action: { kind: 'delete', id: 'a.md', expect: 'v1' },
      }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TODO_UNDO_MS + 100);
    });
    expect(store?.actionError).toBe(
      'Someone else changed this task since you opened it, so your change was not made. Open it to see the latest, then try again.',
    );
  });

  const withVersions = (title: string, version: string): TodoList => {
    const l = list(title);
    for (const t of l.mine) t.version = version;
    return l;
  };
  const boot = async () => {
    api.bootstrap.mockRejectedValue(new Error('no boot'));
    api.todos.mockResolvedValue(list('start'));
    api.sessions.mockResolvedValue({ live: [], past: [] });
    api.changeTodo.mockReset();
    render(
      <StoreProvider>
        <Grab />
      </StoreProvider>,
    );
  };

  it('gives each later step the version the previous step returned, and keeps the first as sent', async () => {
    await boot();
    api.changeTodo
      .mockResolvedValueOnce(withVersions('one', 'v2'))
      .mockResolvedValueOnce(withVersions('two', 'v3'));
    let result: ChangeTodosResult | undefined;
    await act(async () => {
      result = await store?.changeTodos([
        { kind: 'edit', id: 'a.md', title: 'T', expect: 'v1' },
        { kind: 'due', id: 'a.md', due: '2030-01-01', expect: 'stale' },
      ]);
    });
    expect(api.changeTodo.mock.calls.map((c) => (c[0] as { expect?: string }).expect)).toEqual(['v1', 'v2']);
    expect(result?.todos?.mine[0]?.version).toBe('v3');
  });

  it('stops the save when the task is missing from the list a step returned', async () => {
    await boot();
    api.changeTodo.mockResolvedValue({ ...list('x'), mine: [] });
    let result: ChangeTodosResult | undefined;
    await act(async () => {
      result = await store?.changeTodos([
        { kind: 'edit', id: 'a.md', title: 'T', expect: 'v1' },
        { kind: 'due', id: 'a.md', due: null },
      ]);
    });
    expect(api.changeTodo).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ done: 1, error: { code: 'not-found' } });
  });

  it('reloads the list on a changed refusal and returns it', async () => {
    await boot();
    api.changeTodo.mockRejectedValueOnce(Object.assign(new TestFailure('Changed.'), { code: 'changed' }));
    api.todos.mockResolvedValue(withVersions('theirs', 'v8'));
    let result: ChangeTodosResult | undefined;
    await act(async () => {
      result = await store?.changeTodos([{ kind: 'edit', id: 'a.md', title: 'T', expect: 'v1' }]);
    });
    expect(result?.error).toEqual({ code: 'changed', message: 'Changed.' });
    expect(result?.todos?.mine[0]?.version).toBe('v8');
    expect(store?.todos?.mine[0]?.title).toBe('theirs');
  });
});
