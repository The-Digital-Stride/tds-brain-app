import { describe, expect, it } from 'vitest';
import type { WorkItemOption } from '../../../../shared/time-contract.ts';
import { searchItems } from './workItems.ts';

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
