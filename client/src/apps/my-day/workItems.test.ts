import { describe, expect, it } from 'vitest';
import type { WorkItemOption } from '../../../../shared/time-contract.ts';
import { clientOf, matchGroups, NO_CLIENT, projectGroups, searchItems, topLevel } from './workItems.ts';

const item = (over: Partial<WorkItemOption> & Pick<WorkItemOption, 'id' | 'name'>): WorkItemOption => ({
  kind: 'project',
  cortexKey: null,
  clientId: null,
  parentId: null,
  month: null,
  ...over,
});

const items: WorkItemOption[] = [
  item({ id: 'r', name: 'Acme retainer', kind: 'retainer' }),
  item({ id: 'oct', name: 'October SEO', parentId: 'r', month: '2026-10' }),
  item({ id: 'nov', name: 'November SEO', parentId: 'r', month: '2026-11' }),
  item({ id: 'any', name: 'Ad hoc SEO', parentId: 'r' }),
  item({ id: 'p', name: 'Acme site', kind: 'project' }),
  item({ id: 'old', name: 'Old SEO', parentId: 'p', month: '2026-01' }),
];

describe('searchItems', () => {
  it('offers a retainer only the day’s month and month-less tasks, like the Task field', () => {
    const ids = searchItems(items, 'seo', '2026-11-27', null).map((i) => i.id);
    expect(ids).toEqual(['nov', 'any', 'old']);
  });

  it('still finds the entry’s current task from another month', () => {
    const ids = searchItems(items, 'seo', '2026-11-27', 'oct').map((i) => i.id);
    expect(ids).toContain('oct');
  });

  it('finds projects by name and needs every word', () => {
    expect(searchItems(items, 'acme site', '2026-11-27', null).map((i) => i.id)).toEqual(['p', 'old']);
    expect(searchItems(items, '  ', '2026-11-27', null)).toEqual([]);
  });
});

const named: WorkItemOption[] = [
  item({ id: 'z', name: 'Zed site', clientName: 'Northwind Heating' }),
  item({ id: 'b2', name: 'Brightside SEO', clientName: 'Brightside Dental', kind: 'retainer' }),
  item({ id: 'b1', name: 'Brightside Ads', clientName: 'Brightside Dental' }),
  item({ id: 'b2n', name: 'November', parentId: 'b2', month: '2026-11', clientName: 'Brightside Dental' }),
  item({ id: 'b2a', name: 'Ad hoc', parentId: 'b2', clientName: 'Brightside Dental' }),
  item({ id: 'admin', name: 'TDS Admin', kind: 'internal', clientName: null }),
  item({ id: 'n1', name: 'Northwind SEO', clientName: 'Northwind Heating' }),
];

describe('projectGroups', () => {
  it('orders clients A to Z, projects A to Z inside, and No client last', () => {
    const groups = projectGroups(topLevel(named), named);
    expect(groups.map((g) => g.label)).toEqual(['Brightside Dental', 'Northwind Heating', NO_CLIENT]);
    expect(groups.map((g) => g.entries.map((p) => p.name))).toEqual([
      ['Brightside Ads', 'Brightside SEO'],
      ['Northwind SEO', 'Zed site'],
      ['TDS Admin'],
    ]);
  });

  it('never lists a task as a project', () => {
    const ids = projectGroups(topLevel(named), named).flatMap((g) => g.entries.map((p) => p.id));
    expect(ids).not.toContain('b2n');
  });

  it('older Toolbox with no client names at all: one flat, unlabelled list', () => {
    const groups = projectGroups(topLevel(items), items);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.label).toBeNull();
    expect(groups[0]?.entries.map((p) => p.name)).toEqual(['Acme retainer', 'Acme site']);
  });

  it('a task with no name of its own takes its project’s client', () => {
    const list = [
      item({ id: 'p', name: 'P', clientName: 'Brightside Dental' }),
      item({ id: 't', name: 'T', parentId: 'p' }),
    ];
    expect(clientOf(list[1] as WorkItemOption, list)).toBe('Brightside Dental');
  });

  it('when only some items have a name, the rest are under No client', () => {
    const list = [item({ id: 'a', name: 'A', clientName: 'Zeta Ltd' }), item({ id: 'b', name: 'B' })];
    expect(projectGroups(list, list).map((g) => g.label)).toEqual(['Zeta Ltd', NO_CLIENT]);
  });

  it('a client literally named "No client" keeps its own group, with a key apart from the real No client', () => {
    const list = [item({ id: 'a', name: 'A', clientName: NO_CLIENT }), item({ id: 'b', name: 'B' })];
    const groups = projectGroups(list, list);
    expect(groups.map((g) => [g.key, g.entries.map((e) => e.id)])).toEqual([
      [`client:${NO_CLIENT}`, ['a']],
      ['none', ['b']],
    ]);
  });
});

describe('search and matchGroups', () => {
  const find = (q: string) => searchItems(named, q, '2026-11-27', null);

  it('a client name finds that client’s projects and tasks', () => {
    expect(find('brightside dental').map((i) => i.id)).toEqual(['b2', 'b1', 'b2n', 'b2a']);
  });

  it('still finds by project and task name', () => {
    expect(find('november').map((i) => i.id)).toEqual(['b2n']);
    expect(find('zed').map((i) => i.id)).toEqual(['z']);
  });

  it('puts tasks under their project, projects under their client, No client last', () => {
    const groups = matchGroups(find('brightside dental').concat(find('admin')), named);
    expect(groups.map((g) => g.label)).toEqual(['Brightside Dental', NO_CLIENT]);
    const first = groups[0]?.entries ?? [];
    expect(first.map((r) => r.project.name)).toEqual(['Brightside Ads', 'Brightside SEO']);
    expect(first[1]?.tasks.map((t) => t.name)).toEqual(['Ad hoc', 'November']);
    expect(first[1]?.selectable).toBe(true);
  });

  it('a task whose project did not match sits under it but the project is not selectable', () => {
    const groups = matchGroups(find('november'), named);
    const row = groups[0]?.entries[0];
    expect(row?.project.id).toBe('b2');
    expect(row?.selectable).toBe(false);
    expect(row?.tasks.map((t) => t.id)).toEqual(['b2n']);
  });

  it('an older Toolbox answer without clientName still searches and gives a flat list', () => {
    const ids = searchItems(items, 'acme site', '2026-11-27', null);
    const groups = matchGroups(ids, items);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.label).toBeNull();
    expect(groups[0]?.entries.map((r) => r.project.id)).toEqual(['p']);
  });
});
