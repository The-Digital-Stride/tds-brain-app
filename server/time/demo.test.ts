import { describe, expect, it } from 'vitest';
import { createDemoTime, DEMO_TODAY, DEMO_WORK_ITEMS } from './demo.ts';

describe('the demo My day', () => {
  it('is connected and made up: 4 entries today, a retainer with tasks, totals that add up', async () => {
    const time = createDemoTime();
    const status = await time.status();
    expect(status.connection.state).toBe('connected');
    expect(status.today).toBe(DEMO_TODAY);
    const day = await time.day(DEMO_TODAY);
    expect(day.entries).toHaveLength(4);
    expect(day.totals.reduce((n, t) => n + t.minutes, 0)).toBe(day.totalMinutes);
    const ids = new Set(DEMO_WORK_ITEMS.map((i) => i.id));
    for (const e of day.entries) expect(ids.has(e.values.workItemId ?? '')).toBe(true);
    expect(
      DEMO_WORK_ITEMS.some((i) => i.kind === 'retainer' && DEMO_WORK_ITEMS.some((t) => t.parentId === i.id)),
    ).toBe(true);
    expect(day.gaps.length).toBeGreaterThan(0);
  });

  it('is empty on other days and keeps edits in memory only', async () => {
    const time = createDemoTime();
    expect((await time.day('2026-11-26')).entries).toHaveLength(0);
    const first = (await time.day(DEMO_TODAY)).entries[0];
    const changed = await time.changeEntry(DEMO_TODAY, first?.id ?? '', { minutes: 50 });
    expect(changed.entries[0]?.values.minutes).toBe(50);
    expect((await createDemoTime().day(DEMO_TODAY)).entries[0]?.values.minutes).toBe(40);
  });
});
