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

describe('the demo timer and Log time', () => {
  it('starts, runs one timer at a time, and stop adds an entry to today in memory only', async () => {
    const time = createDemoTime();
    expect(await time.timer()).toEqual({ state: 'idle' });
    const running = await time.startTimer({
      project: 'acme/seo',
      workItemId: 'demo-northwind',
      label: 'Report',
    });
    expect(running).toMatchObject({ state: 'running', label: 'Report', pausedAt: null, pausedMs: 0 });
    expect(await time.pauseTimer()).toMatchObject({ state: 'running', pausedAt: expect.any(String) });
    expect(await time.resumeTimer()).toMatchObject({ state: 'running', pausedAt: null });
    await expect(time.startTimer({ project: null, workItemId: null, label: 'Again' })).rejects.toMatchObject({
      code: 'bad-request',
    });
    const stopped = await time.stopTimer();
    expect(stopped.timer).toEqual({ state: 'idle' });
    expect(stopped.saved).toHaveLength(1);
    expect((await time.day(DEMO_TODAY)).entries).toHaveLength(5);
    expect(await time.stopTimer()).toMatchObject({ saved: [] });
    expect((await createDemoTime().day(DEMO_TODAY)).entries).toHaveLength(4);
  });

  it('logs time and remembers the project link, in memory', async () => {
    const time = createDemoTime();
    const answer = await time.logTime({
      date: DEMO_TODAY,
      start: '16:00',
      minutes: 20,
      description: 'Call',
      workItemId: 'demo-northwind',
      project: 'acme/seo',
    });
    expect(answer.day.entries).toHaveLength(5);
    expect((await time.projectLinks()).projects).toEqual({ 'acme/seo': 'demo-northwind' });
    expect((await time.setProjectLink({ project: 'acme/seo', workItemId: null })).projects).toEqual({});
  });
});
