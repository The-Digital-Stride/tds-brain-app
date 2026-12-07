import { describe, expect, it, vi } from 'vitest';
import type { LibrarySearchHit, TodoAction, TodoItem, TodoList } from '../../../shared/contract.ts';
import type { ChangeTodosResult, UploadTodoFileResult } from '../store.tsx';
import { applyStagedFiles, NO_STAGED, type StagedTodoFiles, stagedCount } from './todo-staged-files.ts';

const hit = (path: string, name = path.split('/').pop() ?? path, title = ''): LibrarySearchHit =>
  ({
    item: { path, name, title, id: path, kind: 'image' },
    scope: { id: 's', name: 'S' },
  }) as unknown as LibrarySearchHit;
const file = (name: string) => new File(['x'], name);

/** A list holding one task with this key and version (all applyStagedFiles reads from it). */
const listWith = (key: string, version: string): TodoList =>
  ({ mine: [{ key, version } as TodoItem], open: [] }) as unknown as TodoList;

const TARGET = { id: 'a.md', scope: 'tds' as const, version: 'v0' };

function deps() {
  const changeTodos = vi.fn<(a: TodoAction[]) => Promise<ChangeTodosResult>>();
  const uploadTodoFile = vi.fn<(r: { upload: string; expect: string }) => Promise<UploadTodoFileResult>>();
  const uploadFile = vi.fn(async (f: File) => ({ id: `up-${f.name}` }));
  const discardUpload = vi.fn();
  return { changeTodos, uploadTodoFile, uploadFile, discardUpload };
}
const staged = (over: Partial<StagedTodoFiles>): StagedTodoFiles => ({ ...NO_STAGED, ...over });
const upOk = (version: string): UploadTodoFileResult => ({
  ok: true,
  path: 'personal/x.pdf',
  personal: true,
  todos: listWith('a.md', version),
});

describe('stagedCount', () => {
  it('adds picks, uploads and links', () => {
    expect(stagedCount(NO_STAGED)).toBe(0);
    expect(
      stagedCount(
        staged({
          picks: [hit('clients/a/files/x.pdf')],
          uploads: [file('b.pdf')],
          links: [{ url: 'https://a.b', name: '' }],
        }),
      ),
    ).toBe(3);
  });
});

describe('applyStagedFiles', () => {
  it('does nothing when nothing is staged', async () => {
    const d = deps();
    expect(await applyStagedFiles(TARGET, NO_STAGED, d)).toEqual({ added: 0, total: 0, failure: null });
    expect(d.changeTodos).not.toHaveBeenCalled();
  });

  it('adds picks, then uploads, then links, each carrying the version the step before left', async () => {
    const d = deps();
    d.changeTodos
      .mockResolvedValueOnce({ done: 2, todos: listWith('a.md', 'v1') })
      .mockResolvedValueOnce({ done: 1, todos: listWith('a.md', 'v4') });
    d.uploadTodoFile.mockResolvedValueOnce(upOk('v2')).mockResolvedValueOnce(upOk('v3'));
    const out = await applyStagedFiles(
      TARGET,
      staged({
        picks: [hit('clients/a/files/one.pdf'), hit('clients/a/files/two.pdf')],
        uploads: [file('a.pdf'), file('b.pdf')],
        links: [{ url: 'https://example.com/x', name: 'Brief' }],
      }),
      d,
    );
    expect(out).toEqual({ added: 5, total: 5, failure: null });
    const picks = d.changeTodos.mock.calls[0]?.[0];
    expect(picks).toEqual([
      { kind: 'attach', id: 'a.md', path: 'clients/a/files/one.pdf', expect: 'v0' },
      { kind: 'attach', id: 'a.md', path: 'clients/a/files/two.pdf' },
    ]);
    expect(d.uploadTodoFile.mock.calls.map((c) => c[0].expect)).toEqual(['v1', 'v2']);
    expect(d.changeTodos.mock.calls[1]?.[0]).toEqual([
      { kind: 'link', id: 'a.md', url: 'https://example.com/x', name: 'Brief', expect: 'v3' },
    ]);
  });

  it("chains from 'written' or the upload's version when the task is in no list", async () => {
    const d = deps();
    d.changeTodos
      .mockResolvedValueOnce({ done: 1, written: { id: 'a.md', scope: 'tds', version: 'w1' } })
      .mockResolvedValueOnce({ done: 1 });
    d.uploadTodoFile.mockResolvedValueOnce({
      ok: true,
      path: 'clients/a/files/x.pdf',
      personal: false,
      todos: { mine: [], open: [] } as unknown as TodoList,
      version: 'w2',
    });
    const out = await applyStagedFiles(
      TARGET,
      staged({
        picks: [hit('clients/a/files/one.pdf')],
        uploads: [file('a.pdf')],
        links: [{ url: 'https://a.b/c', name: '' }],
      }),
      d,
    );
    expect(out.failure).toBeNull();
    expect(d.uploadTodoFile.mock.calls[0]?.[0].expect).toBe('w1');
    expect(d.changeTodos.mock.calls[1]?.[0]).toEqual([
      { kind: 'link', id: 'a.md', url: 'https://a.b/c', expect: 'w2' },
    ]);
  });

  it('stops at a failed upload, discards it and says how far it got', async () => {
    const d = deps();
    d.uploadTodoFile.mockResolvedValueOnce(upOk('v1')).mockResolvedValueOnce({
      ok: false,
      error: { code: 'bad-request', message: 'That file is too big.' },
    });
    const out = await applyStagedFiles(
      TARGET,
      staged({
        uploads: [file('a.pdf'), file('quote.pdf'), file('c.pdf')],
        links: [{ url: 'https://a.b', name: '' }],
      }),
      d,
    );
    expect(out).toEqual({
      added: 1,
      total: 4,
      failure: { name: 'quote.pdf', message: 'That file is too big.' },
    });
    expect(d.discardUpload).toHaveBeenCalledTimes(1);
    expect(d.discardUpload).toHaveBeenCalledWith('up-quote.pdf');
    expect(d.uploadFile).toHaveBeenCalledTimes(2);
    expect(d.changeTodos).not.toHaveBeenCalled();
  });

  it('discards an upload when linking it throws', async () => {
    const d = deps();
    d.uploadTodoFile.mockRejectedValueOnce(new Error('Network down'));
    const out = await applyStagedFiles(TARGET, staged({ uploads: [file('a.pdf')] }), d);
    expect(out).toEqual({ added: 0, total: 1, failure: { name: 'a.pdf', message: 'Network down' } });
    expect(d.discardUpload).toHaveBeenCalledWith('up-a.pdf');
  });

  it('names the pick that failed in a batch and does not go on to uploads', async () => {
    const d = deps();
    d.changeTodos.mockResolvedValueOnce({
      done: 1,
      error: { code: 'changed', message: 'Changed by someone else.' },
    });
    const out = await applyStagedFiles(
      TARGET,
      staged({
        picks: [hit('clients/a/files/one.pdf'), hit('clients/a/files/two.pdf', 'two.pdf', 'Second file')],
        uploads: [file('a.pdf')],
      }),
      d,
    );
    expect(out).toEqual({
      added: 1,
      total: 3,
      failure: { name: 'two.pdf', message: 'Changed by someone else.' },
    });
    expect(d.uploadFile).not.toHaveBeenCalled();
  });

  it('stops with a plain message when no fresh version can be found for the next step', async () => {
    const d = deps();
    d.changeTodos.mockResolvedValueOnce({ done: 1, todos: { mine: [], open: [] } as unknown as TodoList });
    const out = await applyStagedFiles(
      TARGET,
      staged({ picks: [hit('clients/a/files/one.pdf')], uploads: [file('a.pdf')] }),
      d,
    );
    expect(out).toEqual({
      added: 1,
      total: 2,
      failure: { name: 'a.pdf', message: 'This task is no longer in your list, so the rest were not added.' },
    });
    expect(d.uploadFile).not.toHaveBeenCalled();
  });

  it('addresses a personal task by its key and scope', async () => {
    const d = deps();
    d.changeTodos.mockResolvedValueOnce({ done: 1, todos: listWith('personal/a.md', 'v1') });
    d.uploadTodoFile.mockResolvedValueOnce({ ...upOk('x'), todos: listWith('personal/a.md', 'v2') });
    const out = await applyStagedFiles(
      { id: 'a.md', scope: 'personal', version: 'v0' },
      staged({ picks: [hit('clients/a/files/one.pdf')], uploads: [file('a.pdf')] }),
      d,
    );
    expect(out.failure).toBeNull();
    expect(d.changeTodos.mock.calls[0]?.[0]).toEqual([
      { kind: 'attach', id: 'a.md', path: 'clients/a/files/one.pdf', expect: 'v0', scope: 'personal' },
    ]);
    expect(d.uploadTodoFile.mock.calls[0]?.[0]).toMatchObject({
      id: 'a.md',
      scope: 'personal',
      expect: 'v1',
    });
  });

  it('reports progress as "Adding 2 of 3…"', async () => {
    const d = deps();
    d.uploadTodoFile.mockResolvedValue(upOk('v1'));
    const say = vi.fn();
    await applyStagedFiles(
      TARGET,
      staged({ uploads: [file('a.pdf'), file('b.pdf'), file('c.pdf')] }),
      d,
      say,
    );
    expect(say.mock.calls.map((c) => c[0])).toEqual(['Adding 1 of 3…', 'Adding 2 of 3…', 'Adding 3 of 3…']);
  });
});
