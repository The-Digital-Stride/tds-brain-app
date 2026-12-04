// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { TodoItem } from '../../../shared/contract.ts';
import { buildEditActions, type EditDraft, todoProjectValue } from './TodoForms.tsx';

const todo = (over: Partial<TodoItem> = {}): TodoItem => ({
  id: 't1',
  scope: 'tds',
  key: 't1',
  path: 'todo/t1.md',
  handover: null,
  createdBy: null,
  title: 'Title',
  assignee: 'sam',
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
const draftOf = (t: TodoItem, over: Partial<EditDraft> = {}): EditDraft => {
  const base = { title: t.title, details: '', due: t.due ?? '', assignee: t.assignee ?? '', scope: t.scope };
  return { ...base, version: t.version, base, ...over };
};
const kinds = (a: { kind: string }[]) => a.map((x) => x.kind);

describe('buildEditActions with a project', () => {
  it('saves in the order edit, due, project, assignee, each step after the first without a version', () => {
    const t = todo();
    const actions = buildEditActions(
      t,
      draftOf(t, { title: 'New', due: '2026-12-01', project: 'acme/site', stage: 'Build', assignee: 'jo' }),
      false,
      false,
      true,
    );
    expect(kinds(actions)).toEqual(['edit', 'due', 'project', 'assignee']);
    expect(actions[0]).toMatchObject({ expect: 'v1' });
    expect(actions[2]).toEqual({
      kind: 'project',
      id: 't1',
      client: 'acme',
      project: 'acme/site',
      stage: 'Build',
    });
    expect(actions[1]).not.toHaveProperty('expect');
  });

  it('a team save never sends a personal key left in the draft, and keeps the team project', () => {
    const t = todo({ projectMatch: { how: 'key', key: 'acme/site' }, stage: 'Build', client: 'acme' });
    // Switched to Personal, picked a private project, switched back to the team, saved.
    const kept = buildEditActions(
      t,
      draftOf(t, { project: 'personal/diary', stage: 'Ideas' }),
      false,
      false,
      true,
    );
    expect(kept).toEqual([]);
    const none = todo();
    const cleared = buildEditActions(none, draftOf(none, { project: 'personal/diary' }), false, false, true);
    expect(cleared.filter((a) => a.kind === 'project')).toEqual([]);
  });

  it('sends nothing for the project when it is not touched, or the server cannot save one', () => {
    const t = todo({ projectMatch: { how: 'key', key: 'acme/site' }, stage: 'Build', client: 'acme' });
    expect(buildEditActions(t, draftOf(t), false, false, true)).toEqual([]);
    expect(buildEditActions(t, draftOf(t, { project: '' }), false, false, false)).toEqual([]);
  });

  it('does not clobber an old free-text label that never resolved', () => {
    const t = todo({ project: 'misc', projectMatch: { how: 'loose', label: 'misc' } });
    expect(buildEditActions(t, draftOf(t), false, false, true)).toEqual([]);
  });

  it("clearing the project removes it and its stage but keeps the task's client", () => {
    const t = todo({ projectMatch: { how: 'key', key: 'acme/site' }, stage: 'Build', client: 'acme' });
    const [a] = buildEditActions(t, draftOf(t, { project: '' }), false, false, true);
    expect(a).toMatchObject({ kind: 'project', client: 'acme', project: null, stage: null });
  });

  it('a personal project has no client', () => {
    const t = todo({ scope: 'personal' });
    const [a] = buildEditActions(t, draftOf(t, { project: 'personal/diary' }), false, false, true);
    expect(a).toMatchObject({ kind: 'project', scope: 'personal', client: null, project: 'personal/diary' });
  });

  it('moving a personal task out of a private project asks to drop it and sends dropProject', () => {
    const t = todo({ scope: 'personal', projectMatch: { how: 'key', key: 'personal/diary' }, stage: 'x' });
    const actions = buildEditActions(t, draftOf(t, { scope: 'tds' }), false, false, true);
    expect(actions).toEqual([
      { kind: 'move', id: 't1', scope: 'personal', to: 'tds', dropProject: true, expect: 'v1' },
    ]);
  });

  it('after the drop it can still put the task in a team project, addressed at its new place', () => {
    const t = todo({ scope: 'personal', projectMatch: { how: 'key', key: 'personal/diary' } });
    const actions = buildEditActions(
      t,
      draftOf(t, { scope: 'tds', project: 'acme/site' }),
      false,
      false,
      true,
    );
    expect(kinds(actions)).toEqual(['move', 'project']);
    expect(actions[1]).toMatchObject({ project: 'acme/site', client: 'acme' });
    expect(actions[1]).not.toHaveProperty('scope');
  });

  it('never sends a personal project for a task that is moving to the team', () => {
    const t = todo({ scope: 'personal' });
    const actions = buildEditActions(
      t,
      draftOf(t, { scope: 'tds', project: 'personal/diary' }),
      false,
      false,
      true,
    );
    expect(kinds(actions)).toEqual(['move']);
    expect(actions[0]).not.toHaveProperty('dropProject');
  });

  it('a move without a private project sends no dropProject', () => {
    const t = todo({ scope: 'personal' });
    const [a] = buildEditActions(t, draftOf(t, { scope: 'tds' }), false, false, true);
    expect(a).not.toHaveProperty('dropProject');
  });
});

describe('buildEditActions with Urgent', () => {
  const build = (t: TodoItem, d: EditDraft, canUrgent: boolean) =>
    buildEditActions(t, d, false, false, true, false, canUrgent);

  it('sends an urgent action only when the box changed, only when the script knows urgent', () => {
    const t = todo();
    expect(build(t, draftOf(t, { urgent: true }), true)).toEqual([
      { kind: 'urgent', id: 't1', urgent: true, expect: 'v1' },
    ]);
    // The same as it is now: nothing to send. An untouched box (absent) is unchanged too.
    expect(build(t, draftOf(t, { urgent: false }), true)).toEqual([]);
    expect(build(t, draftOf(t), true)).toEqual([]);
    // An older script would ignore the action: it is never built without canUrgent.
    expect(build(t, draftOf(t, { urgent: true }), false)).toEqual([]);
  });

  it('removes the mark with urgent: false, and keeps it when the box is left alone', () => {
    const t = todo({ urgent: true });
    expect(build(t, draftOf(t, { urgent: false }), true)).toEqual([
      { kind: 'urgent', id: 't1', urgent: false, expect: 'v1' },
    ]);
    expect(build(t, draftOf(t), true)).toEqual([]);
  });

  it('comes after the project step and before a pass-on; a personal task sends its scope', () => {
    const t = todo();
    const actions = build(
      t,
      draftOf(t, { title: 'New', project: 'acme/site', urgent: true, assignee: 'jo' }),
      true,
    );
    expect(kinds(actions)).toEqual(['edit', 'project', 'urgent', 'assignee']);
    expect(actions[2]).not.toHaveProperty('expect');
    const p = todo({ scope: 'personal', assignee: 'sam' });
    expect(build(p, draftOf(p, { urgent: true }), true)).toEqual([
      { kind: 'urgent', id: 't1', urgent: true, scope: 'personal', expect: 'v1' },
    ]);
  });
});

describe('todoProjectValue', () => {
  it('reads the key for a key, legacy or missing match, and nothing for the rest or an older server', () => {
    expect(todoProjectValue({ projectMatch: { how: 'legacy', key: 'a/b' } })).toBe('a/b');
    expect(todoProjectValue({ projectMatch: { how: 'missing', key: 'a/b' } })).toBe('a/b');
    expect(todoProjectValue({ projectMatch: { how: 'client', client: 'a' } })).toBe('');
    expect(todoProjectValue({})).toBe('');
  });
});
