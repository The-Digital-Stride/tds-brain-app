/**
 * Cortex Time reading rules (shared/cortex-time-contract.ts section 2) against the fixtures the Swift app also
 * uses: cortex-time/Tests/fixtures/*.json plus expected.json.
 *
 * Agreed shape of expected.json:
 *   { "now": "<ISO instant>", "cases": { "<name>[.json]": { "state": "idle|running|paused|asking",
 *     "workedSeconds": <number|null> } } }
 * (a bare map of name to case, with "now" beside it, is read too). An entry with no file is the missing-file case.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CortexTimeIconState } from '../../shared/cortex-time-contract.ts';
import { TIMER_VERSION } from '../../shared/time-contract.ts';
import { parseTimer, viewOf, workedMs } from '../time/timer.ts';

const REPO = resolve(import.meta.dirname, '..', '..');
const FIXTURES = join(REPO, 'cortex-time', 'Tests', 'fixtures');
const STATES: CortexTimeIconState[] = ['idle', 'running', 'paused', 'asking'];

interface Case {
  state: CortexTimeIconState;
  workedSeconds: number | null;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The server's own code applied to one read of the file (null = no file). Nothing is re-implemented here: the
 * state is the server's `viewOf(parseTimer(...))` (paused is a running timer with `pausedAt`) and the worked time
 * is its `workedMs`. The app reads a NEWER `version` for the fields it knows (the server only adds fields), which
 * the server's parser would refuse, so a numeric version is set to the server's own before parsing.
 */
export function readTimer(
  text: string | null,
  nowMs: number,
): { state: CortexTimeIconState; workedMs: number | null } {
  if (text === null) return { state: 'idle', workedMs: null };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { state: 'idle', workedMs: null };
  }
  if (isObj(raw) && typeof raw.version === 'number') raw = { ...raw, version: TIMER_VERSION };
  const file = parseTimer(raw);
  const view = viewOf(file);
  if (view.state === 'idle' || view.state === 'asking' || file === null) {
    return { state: view.state, workedMs: null };
  }
  const worked = Math.max(0, workedMs(file, nowMs));
  return { state: file.pausedAt !== null ? 'paused' : 'running', workedMs: worked };
}

function loadExpected(): { nowMs: number; cases: Map<string, Case> } {
  const raw: unknown = JSON.parse(readFileSync(join(FIXTURES, 'expected.json'), 'utf8'));
  if (!isObj(raw)) throw new Error('expected.json is not an object');
  const nowRaw = raw.now;
  const nowMs = typeof nowRaw === 'number' ? nowRaw : Date.parse(String(nowRaw));
  if (Number.isNaN(nowMs)) throw new Error('expected.json has no usable "now"');
  const map = isObj(raw.cases)
    ? raw.cases
    : isObj(raw.fixtures)
      ? raw.fixtures
      : Object.fromEntries(Object.entries(raw).filter(([k]) => k !== 'now'));
  const cases = new Map<string, Case>();
  for (const [name, v] of Object.entries(map)) {
    if (!isObj(v) || !STATES.includes(v.state as CortexTimeIconState)) {
      throw new Error(`expected.json entry #${cases.size + 1} has no valid state`);
    }
    const ws = v.workedSeconds;
    cases.set(name.replace(/\.json$/, ''), {
      state: v.state as CortexTimeIconState,
      workedSeconds: typeof ws === 'number' ? ws : null,
    });
  }
  return { nowMs, cases };
}

const present = existsSync(join(REPO, 'cortex-time'));

describe.skipIf(!present)('cortex-time fixtures agree with the server reading rules', () => {
  it('has fixtures and expected.json', () => {
    expect(existsSync(join(FIXTURES, 'expected.json'))).toBe(true);
  });

  it('covers all four states and a missing-file case', () => {
    const { cases } = loadExpected();
    const states = new Set([...cases.values()].map((c) => c.state));
    expect(STATES.filter((s) => !states.has(s))).toEqual([]);
    const files = new Set(
      readdirSync(FIXTURES)
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.replace(/\.json$/, '')),
    );
    const missing = [...cases.keys()].filter((k) => !files.has(k));
    expect(missing.length).toBeGreaterThan(0);
  });

  it('every fixture file has an expectation, and each one reads as expected', () => {
    const { nowMs, cases } = loadExpected();
    const files = readdirSync(FIXTURES).filter((f) => f.endsWith('.json') && f !== 'expected.json');
    const problems: string[] = [];
    for (const f of files) {
      if (!cases.has(f.replace(/\.json$/, ''))) problems.push(`${f} has no entry in expected.json`);
    }
    expect(problems).toEqual([]);
    cases.forEach((want, name) => {
      const path = join(FIXTURES, `${name}.json`);
      const text = existsSync(path) ? readFileSync(path, 'utf8') : null;
      const got = readTimer(text, nowMs);
      expect(got.state, `${name}: state`).toBe(want.state);
      const gotSec = got.workedMs === null ? null : got.workedMs / 1000;
      if (want.workedSeconds === null || want.workedSeconds === 0) {
        expect(gotSec === null || Math.abs(gotSec) <= 1, `${name}: worked seconds`).toBe(true);
      } else {
        expect(gotSec, `${name}: worked seconds`).not.toBeNull();
        expect(Math.abs((gotSec ?? 0) - want.workedSeconds), `${name}: worked seconds`).toBeLessThanOrEqual(
          1,
        );
      }
    });
  });
});
