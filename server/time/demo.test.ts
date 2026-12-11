import { describe, expect, it } from 'vitest';
import { createDemoTime, DEMO_ADDABLE_PROJECT, DEMO_TASK_ID, DEMO_TODAY, DEMO_WORK_ITEMS } from './demo.ts';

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
    for (const e of day.entries) {
      if (e.values.workItemId !== null) expect(ids.has(e.values.workItemId)).toBe(true);
    }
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

// Plan 2026-12-09-cortex-projects-in-toolbox: the demo shows "Add to Toolbox" and answers it like the real thing.
describe('the demo: Cortex projects in Toolbox', () => {
  /** Log time on the demo project with no work item: the entry that offers "Add to Toolbox". */
  const logOpen = (time: ReturnType<typeof createDemoTime>) =>
    time.logTime({
      date: DEMO_TODAY,
      start: '15:00',
      minutes: 30,
      description: 'Priced the boiler options',
      workItemId: null,
      project: DEMO_ADDABLE_PROJECT,
    });

  it('the seeded day offers no Add; every entry has the two new fields', async () => {
    const day = await createDemoTime().day(DEMO_TODAY);
    for (const e of day.entries) {
      expect(e).toHaveProperty('project');
      expect(e.projectAddable).toBe(false);
    }
  });

  it('Log time on the project with no work item makes an entry that offers Add', async () => {
    const time = createDemoTime();
    const day = (await logOpen(time)).day;
    const open = day.entries.filter((e) => e.projectAddable);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      project: DEMO_ADDABLE_PROJECT,
      placeLabel: 'Boiler quote pack',
      values: { workItemId: null },
      evidence: null,
    });
  });

  it('a timer on the project, started and stopped, keeps its project and offers Add', async () => {
    const time = createDemoTime();
    await time.startTimer({ project: DEMO_ADDABLE_PROJECT, workItemId: null, label: 'Quote' });
    const { saved } = await time.stopTimer();
    const entry = (await time.day(DEMO_TODAY)).entries.find((e) => e.id === saved[0]?.entryId);
    expect(entry).toMatchObject({ project: DEMO_ADDABLE_PROJECT, projectAddable: true });
  });

  it('adds a keyed item to the list, fills the entry, and says so; a repeat says it is already there', async () => {
    const time = createDemoTime();
    await logOpen(time);
    const answer = await time.projectItem({ project: DEMO_ADDABLE_PROJECT });
    expect(answer.message).toBe('Added Boiler quote pack to Toolbox.');
    const added = answer.workItems.items.find((w) => w.id === answer.workItemId);
    expect(added).toMatchObject({
      cortexKey: DEMO_ADDABLE_PROJECT,
      parentId: null,
      name: 'Boiler quote pack',
    });
    expect((await time.workItems(false)).items.map((w) => w.id)).toContain(answer.workItemId);
    const day = await time.day(DEMO_TODAY);
    expect(day.entries.some((e) => e.projectAddable)).toBe(false);
    expect(day.entries.find((e) => e.project === DEMO_ADDABLE_PROJECT)?.values.workItemId).toBe(
      answer.workItemId,
    );
    expect((await time.projectItem({ project: DEMO_ADDABLE_PROJECT })).message).toBe(
      'Boiler quote pack is already in Toolbox.',
    );
    // Another demo is untouched.
    expect((await createDemoTime().workItems(false)).items).toEqual(DEMO_WORK_ITEMS);
  });

  it('refuses a personal project and one it does not know', async () => {
    const time = createDemoTime();
    await expect(time.projectItem({ project: 'personal/notes' })).rejects.toMatchObject({
      code: 'bad-request',
    });
    await expect(time.projectItem({ project: 'acme/unknown' })).rejects.toMatchObject({
      code: 'bad-request',
    });
  });

  it('a timer on the project uses the keyed item once it is in Toolbox', async () => {
    const time = createDemoTime();
    const { workItemId } = await time.projectItem({ project: DEMO_ADDABLE_PROJECT });
    expect(
      await time.startTimer({ project: DEMO_ADDABLE_PROJECT, workItemId: null, label: 'Quote' }),
    ).toMatchObject({ workItemId });
  });
});

// Plan 2026-12-10-task-records-in-my-day, decision 13.
describe('the demo: task records', () => {
  const log = (time: ReturnType<typeof createDemoTime>, taskId: string | null) =>
    time.logTime({
      date: DEMO_TODAY,
      start: null,
      minutes: 15,
      description: 'Checked the figures',
      workItemId: null,
      project: DEMO_ADDABLE_PROJECT,
      taskId,
    });

  it('carries one made-up record on the demo day, and an empty list on other days', async () => {
    const time = createDemoTime();
    const day = await time.day(DEMO_TODAY);
    expect(day.taskRecords).toEqual([
      expect.objectContaining({ taskId: DEMO_TASK_ID, project: DEMO_ADDABLE_PROJECT, how: 'opened' }),
    ]);
    expect(day.taskRecords[0]?.projectLabel).toBe('Boiler quote pack');
    expect(day.totalMinutes).toBe(190);
    expect((await time.day('2026-11-26')).taskRecords).toEqual([]);
    expect((await time.refresh(DEMO_TODAY)).taskRecords).toHaveLength(1);
  });

  it('answers noteTask with noted: false and changes nothing', async () => {
    const time = createDemoTime();
    expect(await time.noteTask({ taskId: DEMO_TASK_ID, how: 'opened' })).toEqual({ noted: false });
    expect((await time.day(DEMO_TODAY)).taskRecords).toHaveLength(1);
  });

  it('takes the record off with removeTaskRecord, for that task only', async () => {
    const time = createDemoTime();
    expect((await time.removeTaskRecord(DEMO_TODAY, { taskId: 'other.md' })).taskRecords).toHaveLength(1);
    expect((await time.removeTaskRecord(DEMO_TODAY, { taskId: DEMO_TASK_ID })).taskRecords).toEqual([]);
    expect((await createDemoTime().day(DEMO_TODAY)).taskRecords).toHaveLength(1);
  });

  it('takes the record off when time is logged to its task, and brings it back if that entry goes', async () => {
    const time = createDemoTime();
    expect((await log(time, 'other.md')).day.taskRecords).toHaveLength(1);
    const answer = await log(time, DEMO_TASK_ID);
    expect(answer.day.taskRecords).toEqual([]);
    expect((await time.deleteEntry(DEMO_TODAY, answer.entryId, { private: false })).taskRecords).toHaveLength(
      1,
    );
  });

  it("takes the record off when its line's time is put on another day, and only then", async () => {
    const other = { start: null, minutes: 15, description: 'x', workItemId: null, taskId: DEMO_TASK_ID };
    const plain = createDemoTime();
    await plain.logTime({ ...other, date: '2026-11-26' });
    expect((await plain.day(DEMO_TODAY)).taskRecords).toHaveLength(1);
    const time = createDemoTime();
    await time.logTime({ ...other, date: '2026-11-26', listedOn: DEMO_TODAY });
    expect((await time.day(DEMO_TODAY)).taskRecords).toEqual([]);
  });

  it('takes the record off when a timer started from its task is saved', async () => {
    const time = createDemoTime();
    await time.startTimer({
      project: DEMO_ADDABLE_PROJECT,
      workItemId: null,
      taskId: DEMO_TASK_ID,
      label: 'Quote',
    });
    await time.stopTimer();
    expect((await time.day(DEMO_TODAY)).taskRecords).toEqual([]);
  });
});
