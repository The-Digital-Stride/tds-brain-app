import { describe, expect, it } from 'vitest';
import { CORTEX_TIME_STATE_FILE } from '../../shared/cortex-time-contract.ts';
import { EMPTY_STATE, readState, stateFile, writeState } from './state.ts';
import { DATA, fakeFs } from './test-helpers.ts';

describe('the Cortex Time state file', () => {
  it('lives under the data folder and reads as empty when missing or damaged', () => {
    const fs = fakeFs();
    expect(stateFile(DATA)).toBe(`${DATA}/${CORTEX_TIME_STATE_FILE}`);
    expect(readState(fs, DATA)).toEqual(EMPTY_STATE);
    fs.files.set(stateFile(DATA), '{not json');
    expect(readState(fs, DATA)).toEqual(EMPTY_STATE);
    fs.files.set(stateFile(DATA), '[1,2]');
    expect(readState(fs, DATA)).toEqual(EMPTY_STATE);
  });

  it('round-trips, and writes through a temporary file then a rename', () => {
    const fs = fakeFs();
    const state = {
      ...EMPTY_STATE,
      lastTriedVersion: '0.2.0',
      lastError: 'It failed.',
      lastFailure: 'build-failed' as const,
      finishedAt: '2026-12-02T10:00:00.000Z',
    };
    writeState(fs, DATA, state);
    expect(readState(fs, DATA)).toEqual(state);
    expect(fs.ops.some((o) => /^rename .*\.tmp -> /.test(o))).toBe(true);
    expect([...fs.files.keys()].some((k) => k.endsWith('.tmp'))).toBe(false);
  });

  it('drops a failure it does not know and keeps the rest', () => {
    const fs = fakeFs({
      [stateFile(DATA)]: JSON.stringify({ lastFailure: 'nonsense', lastTriedVersion: '0.3.0' }),
    });
    const s = readState(fs, DATA);
    expect(s.lastFailure).toBeNull();
    expect(s.lastTriedVersion).toBe('0.3.0');
  });
});
