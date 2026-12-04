import { describe, expect, it } from 'vitest';
import type { AskedTodo, TodoItem } from '../../../shared/contract.ts';
import {
  EMPTY_FILTER,
  filterActive,
  filterAsked,
  filterTodos,
  isUrgent,
  narrowToWorkingOn,
  todoFit,
} from './todo-filter.ts';
import { WORKING_ON_OFF } from './working-on.ts';

const clients = [
  { slug: 'acme', name: 'Acme Café' },
  { slug: 'bolt', name: 'Bolt Ltd' },
];
const todo = (id: string, over: Partial<TodoItem> = {}): TodoItem => ({
  id,
  scope: 'tds',
  key: id,
  path: `todo/${id}`,
  handover: null,
  createdBy: null,
  title: id,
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
  ...over,
});
const ids = (items: TodoItem[]) => items.map((t) => t.id);

describe('filterTodos', () => {
  const items = [
    todo('a', { title: 'Renew contract', client: 'acme' }),
    todo('b', { title: 'Ring Bob', details: 'About the RESIDENCE', client: 'bolt' }),
    todo('c', { title: 'Plan', project: 'acme', scope: 'personal' }),
  ];
  it('returns the same list for an empty filter', () => {
    expect(filterTodos(items, EMPTY_FILTER, clients)).toBe(items);
    expect(filterActive(EMPTY_FILTER)).toBe(false);
  });
  it('filters by scope and by client, and combines them', () => {
    expect(ids(filterTodos(items, { ...EMPTY_FILTER, scope: 'personal' }, clients))).toEqual(['c']);
    expect(ids(filterTodos(items, { ...EMPTY_FILTER, scope: 'tds' }, clients))).toEqual(['a', 'b']);
    expect(ids(filterTodos(items, { ...EMPTY_FILTER, client: 'bolt' }, clients))).toEqual(['b']);
    expect(ids(filterTodos(items, { ...EMPTY_FILTER, scope: 'personal', client: 'bolt' }, clients))).toEqual(
      [],
    );
    expect(filterActive({ ...EMPTY_FILTER, client: 'bolt' })).toBe(true);
  });
});

describe('the project filter', () => {
  const inProject = (id: string, key: string) =>
    todo(id, { projectMatch: { how: 'key', key }, project: key });
  const items = [
    inProject('a', 'acme/website'),
    inProject('b', 'bolt/seo'),
    todo('c'),
    todo('d', { projectMatch: { how: 'loose', label: 'website' }, project: 'website' }),
  ];

  it('keeps only the tasks whose project resolves to the key', () => {
    expect(ids(filterTodos(items, { ...EMPTY_FILTER, project: 'acme/website' }, clients))).toEqual(['a']);
    expect(filterActive({ ...EMPTY_FILTER, project: 'acme/website' })).toBe(true);
  });

  it('treats an older server (no projectMatch) as no project', () => {
    expect(
      ids(filterTodos(items, { scope: 'all', client: null, project: 'acme/website' }, clients)),
    ).not.toContain('c');
    expect(filterTodos(items, { scope: 'all', client: null }, clients)).toBe(items);
  });

  it('combines with the client filter', () => {
    const f = { scope: 'all' as const, client: 'bolt', project: 'acme/website' };
    expect(
      filterTodos(
        [todo('x', { client: 'bolt', projectMatch: { how: 'key', key: 'acme/website' } })],
        f,
        clients,
      ),
    ).toHaveLength(1);
    expect(filterTodos(items, f, clients)).toEqual([]);
  });
});

describe('filterAsked', () => {
  const asked = (id: string, over: Partial<AskedTodo> = {}) => ({ key: id, ...over }) as AskedTodo;
  const rows = [
    asked('a', { client: 'acme', projectMatch: { how: 'key', key: 'acme/site' } }),
    asked('b', { client: 'bolt' }),
    // An older server sends neither: it matches only "All".
    asked('c'),
  ];
  it('narrows by client and project, and returns the list itself with no filter', () => {
    expect(filterAsked(rows, EMPTY_FILTER)).toBe(rows);
    expect(filterAsked(rows, { ...EMPTY_FILTER, project: 'acme/site' }).map((t) => t.key)).toEqual(['a']);
    expect(filterAsked(rows, { ...EMPTY_FILTER, client: 'bolt' }).map((t) => t.key)).toEqual(['b']);
  });
});

describe('Working on over tasks', () => {
  const cards = [
    { key: 'acme/site', client: 'acme', space: 'client' },
    { key: 'bolt/seo', client: 'bolt', space: 'client' },
  ];
  const inKey = (key: string) => ({ projectMatch: { how: 'key' as const, key } });
  const rows = [
    todo('a', { client: 'acme', ...inKey('acme/site') }),
    todo('b', { client: 'bolt', ...inKey('bolt/seo') }),
    todo('c', { client: 'acme' }),
    todo('d', { client: 'bolt', urgent: true, ...inKey('bolt/seo') }),
  ];
  const project = { client: 'client:acme', project: 'acme/site' } as const;
  const clientAlone = { client: 'client:acme', project: '' } as const;

  it('returns the same list when Working on is off', () => {
    expect(narrowToWorkingOn(rows, WORKING_ON_OFF, cards)).toBe(rows);
    expect(todoFit(rows[0] as TodoItem, WORKING_ON_OFF, cards)).toBe('all');
  });

  it("keeps a project's tasks, and open urgent tasks from outside it", () => {
    expect(ids(narrowToWorkingOn(rows, project, cards))).toEqual(['a', 'd']);
    expect(todoFit(rows[3] as TodoItem, project, cards)).toBe('urgent-outside');
    expect(todoFit(rows[0] as TodoItem, project, cards)).toBe('in');
    expect(todoFit(rows[1] as TodoItem, project, cards)).toBe('out');
  });

  it("a client alone keeps that client's tasks, by client or by one of its projects", () => {
    expect(ids(narrowToWorkingOn(rows, clientAlone, cards))).toEqual(['a', 'c', 'd']);
  });

  it('a finished task never cuts through, urgent or not', () => {
    const doneRows = [rows[3] as TodoItem, rows[0] as TodoItem];
    expect(ids(narrowToWorkingOn(doneRows, project, cards, true))).toEqual(['a']);
    expect(todoFit(rows[3] as TodoItem, project, cards, true)).toBe('out');
  });

  it('reads urgent only when it is exactly true, and an older server (no field) as not urgent', () => {
    expect(isUrgent({ urgent: true })).toBe(true);
    expect(isUrgent({ urgent: false })).toBe(false);
    expect(isUrgent({})).toBe(false);
    expect(isUrgent({ urgent: 'true' })).toBe(false);
  });
});
