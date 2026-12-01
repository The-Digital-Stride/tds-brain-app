/**
 * Cortex Time guards (plan 2026-12-01-cortex-time-app.md, overseer items 8 and 10). Failure text is built by hand
 * from a file, a line and a pattern number: it never carries the matched text, a client name or the old name.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSettings, resolveBrainPath, resolveDataDir } from '../settings.ts';

const REPO = resolve(import.meta.dirname, '..', '..');
const APP_DIR = 'cortex-time';
const MAX_BYTES = 2_000_000;

// The previous app's name, built from char codes so no file in the repo spells it.
const OLD = String.fromCharCode(116, 105, 109, 101, 108, 101, 110, 115);
// The previous app's bundle id prefix.
const OLD_ID_PREFIX = 'com.ianhancock.';

// Files that already named it before Cortex Time, each pinned to the number of lines that do. A new mention in
// any file, allowed or not, changes a count and fails.
const OLD_NAME_PINNED = new Map<string, number>([
  ['brain-skills/tdsapp-kits/scripts/tdsapp-kits.cjs', 1],
  ['docs/plans/2026-11-28-time-my-day.md', 1],
  ['server/engine/kits.fixture.json', 6],
  ['shared/kits-contract.ts', 1],
]);

function git(args: string[]): string[] {
  const out = execFileSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\n').filter((l) => l !== '');
}

function readText(rel: string): string | null {
  const full = join(REPO, rel);
  try {
    const st = statSync(full);
    if (!st.isFile() || st.size > MAX_BYTES) return null;
    const buf = readFileSync(full);
    if (buf.includes(0)) return null; // binary
    return buf.toString('utf8');
  } catch {
    return null;
  }
}

const tracked = git(['ls-files']);
const untrackedApp = git(['ls-files', '--others', '--exclude-standard', '--', APP_DIR]);
const appFiles = [...new Set([...tracked, ...untrackedApp])].filter((f) => f.startsWith(`${APP_DIR}/`));
const allFiles = [...new Set([...tracked, ...untrackedApp])];

/** The 1-based lines of `text` that `test` accepts. */
function hitLines(text: string, test: (line: string) => boolean): number[] {
  const hits: number[] = [];
  text.split('\n').forEach((line, i) => {
    if (test(line)) hits.push(i + 1);
  });
  return hits;
}

function report(kind: string, hits: Array<{ file: string; line: number; id?: number }>): string[] {
  return hits.map(
    (h) => `${h.file}:${h.line} contains ${kind}${h.id === undefined ? '' : ` (pattern #${h.id})`}`,
  );
}

function scan(files: string[], kind: string, tests: Array<(line: string) => boolean>): string[] {
  const out: string[] = [];
  for (const file of files) {
    const text = readText(file);
    if (text === null) continue;
    tests.forEach((t, i) => {
      for (const line of hitLines(text, t)) out.push(...report(kind, [{ file, line, id: i + 1 }]));
    });
  }
  return out;
}

// ─── Secrets (always runs, CI included) ───────────────────────────────────────────────────────────────

const looksLikeToken = (s: string): boolean => /[A-Za-z]/.test(s) && /\d/.test(s);

const SECRET_TESTS: Array<(line: string) => boolean> = [
  (l) => l.includes('sk-ant-'),
  (l) => l.includes('-----BEGIN'),
  (l) => /api[_-]?key\s*[=:]\s*["'][^"'\s]{8,}["']/i.test(l) || /api[_-]?key=[A-Za-z0-9_-]{8,}/i.test(l),
  (l) => {
    const re = /(?:key|token|secret)\W{0,6}([A-Za-z0-9+/_-]{32,})/gi;
    for (const m of l.matchAll(re)) if (looksLikeToken(m[1] ?? '')) return true;
    return false;
  },
];

describe('cortex-time: no secrets', () => {
  it('has no secret-looking strings', () => {
    expect(scan(appFiles, 'a secret-looking string', SECRET_TESTS)).toEqual([]);
  });
});

// ─── The old app's name and id ───────────────────────────────────────────────────────────────────────

describe('previous app leftovers', () => {
  it('no tracked or new file carries the previous app name, and the pinned files keep their counts', () => {
    const lower = OLD.toLowerCase();
    const isHit = (l: string): boolean => l.toLowerCase().includes(lower);
    const problems: string[] = [];
    for (const file of allFiles) {
      const text = readText(file);
      if (text === null) continue;
      const lines = hitLines(text, isHit);
      const pinned = OLD_NAME_PINNED.get(file) ?? 0;
      if (lines.length !== pinned) {
        problems.push(
          `${file} has ${lines.length} line(s) with the previous app name, expected ${pinned} (first at line ${lines[0] ?? 0})`,
        );
      }
    }
    expect(problems).toEqual([]);
  });

  it('cortex-time has no previous bundle id prefix', () => {
    expect(
      scan(appFiles, 'the previous bundle id', [(l) => l.toLowerCase().includes(OLD_ID_PREFIX)]),
    ).toEqual([]);
  });
});

// ─── Client names ────────────────────────────────────────────────────────────────────────────────────

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function brainClients(): string[] | null {
  try {
    const env = process.env;
    const home = homedir();
    const { path } = resolveBrainPath(env, readSettings(resolveDataDir(env, home)), home);
    const dir = join(path, 'clients');
    if (!existsSync(dir)) return null;
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .filter((n) => n !== 'the-digital-stride' && !n.startsWith('_') && !n.startsWith('.'))
      .sort();
  } catch {
    return null;
  }
}

const clients = brainClients();

function clientPatterns(slugs: string[]): RegExp[] {
  const out: RegExp[] = [];
  for (const slug of slugs) {
    const words = slug.split(/[-_\s]+/).filter(Boolean);
    const forms = new Set([slug, words.join(' ')]);
    const alt = [...forms].map(escapeRe).join('|');
    out.push(new RegExp(`(?<![A-Za-z0-9])(?:${alt})(?![A-Za-z0-9])`, 'i'));
  }
  return out;
}

describe('cortex-time: no client names', () => {
  const run = clients !== null && clients.length > 0;
  it.skipIf(!run)(
    run ? 'has no client names' : 'has no client names (skipped: no brain clients folder on this machine)',
    () => {
      const patterns = clientPatterns(clients ?? []);
      const found = scan(
        appFiles,
        'a client name',
        patterns.map((re) => (l: string) => re.test(l)),
      );
      expect(found).toEqual([]);
    },
  );
});
