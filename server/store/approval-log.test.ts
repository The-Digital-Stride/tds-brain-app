import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  APPROVAL_LOG_FILE,
  APPROVAL_LOG_KEEP,
  type ApprovalEntry,
  createApprovalLog,
} from './approval-log.ts';

const entry: Omit<ApprovalEntry, 'at'> = {
  tool: 'Bash',
  what: 'node x.js',
  where: null,
  by: 'chat',
  mode: 'default',
  card: 'approval',
  choice: 'allowed',
};

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'approval-log-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('approval log', () => {
  it('keeps each card with the time it was answered, oldest first', async () => {
    let t = Date.parse('2026-12-07T10:00:00Z');
    const log = createApprovalLog(dir, () => new Date(t));
    log.record(entry);
    t += 60_000;
    log.record({
      ...entry,
      tool: 'Edit',
      what: '.claude/settings.json',
      where: 'brain-settings',
      choice: 'denied',
    });
    const read = await log.read();
    expect(read.entries).toEqual([
      { ...entry, at: '2026-12-07T10:00:00.000Z' },
      {
        ...entry,
        tool: 'Edit',
        what: '.claude/settings.json',
        where: 'brain-settings',
        choice: 'denied',
        at: '2026-12-07T10:01:00.000Z',
      },
    ]);
    const onDisk = JSON.parse(readFileSync(join(dir, APPROVAL_LOG_FILE), 'utf8'));
    expect(onDisk).toEqual(read);
    // Only this person may read it.
    expect(statSync(join(dir, APPROVAL_LOG_FILE)).mode & 0o077).toBe(0);
  });

  it('carries on from what an earlier run saved', async () => {
    const first = createApprovalLog(dir);
    first.record(entry);
    await first.read();
    const second = createApprovalLog(dir);
    second.record({ ...entry, choice: 'allowed-for-chat' });
    expect((await second.read()).entries.map((e) => e.choice)).toEqual(['allowed', 'allowed-for-chat']);
  });

  it('keeps only the newest entries', async () => {
    const log = createApprovalLog(dir);
    for (let i = 0; i < APPROVAL_LOG_KEEP + 3; i++) log.record({ ...entry, what: `n${i}` });
    const { entries } = await log.read();
    expect(entries).toHaveLength(APPROVAL_LOG_KEEP);
    expect(entries[0]?.what).toBe('n3');
    expect(entries.at(-1)?.what).toBe(`n${APPROVAL_LOG_KEEP + 2}`);
  });

  it('starts again from a broken file, and drops entries it does not understand', async () => {
    writeFileSync(join(dir, APPROVAL_LOG_FILE), '{ not json');
    const log = createApprovalLog(dir);
    log.record(entry);
    expect((await log.read()).entries).toHaveLength(1);

    writeFileSync(
      join(dir, APPROVAL_LOG_FILE),
      JSON.stringify({
        version: 1,
        entries: [{ nonsense: true }, { ...entry, at: '2026-12-01T00:00:00.000Z' }, { ...entry, at: 'x' }],
      }),
    );
    expect((await createApprovalLog(dir).read()).entries).toHaveLength(1);
  });

  it('cuts an over-long tool or subject, and refuses a made-up choice', async () => {
    const log = createApprovalLog(dir);
    log.record({ ...entry, tool: 't'.repeat(500), what: 'w'.repeat(500) });
    log.record({ ...entry, choice: 'whatever' as ApprovalEntry['choice'] });
    const { entries } = await log.read();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.tool).toHaveLength(120);
    expect(entries[0]?.what).toHaveLength(240);
  });

  it('works in memory without a data folder, and never throws when the folder cannot be written', async () => {
    const memory = createApprovalLog(null);
    memory.record(entry);
    expect((await memory.read()).entries).toHaveLength(1);

    const blocked = join(dir, 'a-file');
    writeFileSync(blocked, 'x');
    const log = createApprovalLog(join(blocked, 'nope'));
    expect(() => log.record(entry)).not.toThrow();
    await expect(log.read()).resolves.toBeDefined();
  });
});
