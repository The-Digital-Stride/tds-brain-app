// How `cortex-time/` reaches the installed copy, and what its two scripts promise (plan 2026-12-01-cortex-time-app,
// C2, decision C2-1). The installed copy of Cortex is a git clone that updates itself by merging origin/main
// (`server/update/updater.ts`), so the folder reaches it by being tracked and not ignored: there is no copy list
// to forget it from. These tests keep it that way, and keep the build from dirtying that clone, which would stop
// Cortex updating ("local changes").
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CORTEX_TIME_EXIT_NO_IDENTITY,
  CORTEX_TIME_EXIT_SIGN_FAILED,
  CORTEX_TIME_STAGE_SIGNING,
} from '../../shared/cortex-time-contract.ts';

const REPO = join(import.meta.dirname, '..', '..');
const read = (rel: string): string => readFileSync(join(REPO, rel), 'utf8');
const git = (...args: string[]) => spawnSync('git', args, { cwd: REPO, encoding: 'utf8' });
const inGit = git('rev-parse', '--git-dir').status === 0;

/** The script without its comment lines, so a comment can explain what the script no longer does. */
const code = (rel: string): string =>
  read(rel)
    .split('\n')
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n');

const NEEDED = [
  'cortex-time/VERSION',
  'cortex-time/Package.swift',
  'cortex-time/build.sh',
  'cortex-time/make-signing-identity.sh',
  'cortex-time/Resources/Info.plist',
  'cortex-time/Resources/AppIcon.icns',
  'cortex-time/Tools/make-icon.swift',
];

describe('how cortex-time/ reaches the installed copy', () => {
  it.skipIf(!inGit)('every file the build needs is tracked by git, so the update merge brings it', () => {
    const tracked = git('ls-files', '--', 'cortex-time').stdout.split('\n');
    for (const f of NEEDED) expect(tracked, f).toContain(f);
    expect(tracked.some((f) => f.startsWith('cortex-time/Sources/CortexTime/'))).toBe(true);
    expect(tracked.some((f) => f.startsWith('cortex-time/Sources/CortexTimeCore/'))).toBe(true);
  });

  it.skipIf(!inGit)('none of them is git-ignored, and the scripts keep their executable bit', () => {
    for (const f of NEEDED) expect(git('check-ignore', '-q', f).status, f).toBe(1);
    const modes = git(
      'ls-files',
      '-s',
      '--',
      'cortex-time/build.sh',
      'cortex-time/make-signing-identity.sh',
    ).stdout;
    expect(
      modes
        .split('\n')
        .filter(Boolean)
        .every((l) => l.startsWith('100755')),
    ).toBe(true);
  });

  it('build output is ignored, so building inside the clone leaves it clean', () => {
    const ignore = read('cortex-time/.gitignore');
    expect(ignore).toMatch(/^\.build\/$/m);
    expect(ignore).toMatch(/^dist\/$/m);
    // The icon is never rendered into the repo.
    expect(code('cortex-time/build.sh')).not.toMatch(/(-o|>)\s*"?Resources\//);
    expect(code('cortex-time/build.sh')).not.toMatch(/iconutil -c icns -o Resources/);
  });

  it('the app updates by merging, not by copying a file list', () => {
    const updater = read('server/update/updater.ts');
    expect(updater).toContain("'merge'");
    expect(read('server/install/install.ts')).not.toMatch(/cortex-time/);
  });
});

describe('make-signing-identity.sh', () => {
  const script = code('cortex-time/make-signing-identity.sh');

  it('does not trust the certificate: the trust step cost a second password prompt for nothing', () => {
    expect(script).not.toMatch(/add-trusted-cert/);
  });

  it('imports the key for codesign only', () => {
    expect(script).toMatch(/security import .* -T \/usr\/bin\/codesign/);
    expect(script).not.toMatch(/-T \/usr\/bin\/security|-A\b/);
  });

  it('finds the identity without -v, which hides an untrusted one', () => {
    for (const line of script.split('\n').filter((l) => l.includes('find-identity'))) {
      expect(line).toContain('-p codesigning');
      expect(line).not.toMatch(/\s-v\b/);
    }
    expect(script).toMatch(/find-identity -p codesigning \| grep -q/);
  });

  it('keeps the clean-environment re-exec and a throw-away temporary folder', () => {
    expect(script).toContain('env -i');
    expect(script).toContain('trap \'rm -rf "$TMP"\' EXIT');
  });
});

describe('build.sh', () => {
  const script = code('cortex-time/build.sh');

  it('finds the identity without -v and signs by its SHA-1 hash', () => {
    const line = script.split('\n').find((l) => l.includes('find-identity')) ?? '';
    expect(line).toContain('-p codesigning');
    expect(line).not.toMatch(/\s-v\b/);
    expect(line).toContain('print $2');
    expect(script).toMatch(/codesign --force --sign "\$IDENTITY"/);
  });

  it('keeps the clean-environment re-exec and ignores SIGN_IDENTITY', () => {
    expect(script).toContain('env -i');
    expect(script).toContain('unset SIGN_IDENTITY');
  });

  it('has a --require-identity flag that exits with a distinct code instead of signing ad hoc', () => {
    expect(script).toContain('--require-identity) REQUIRE_IDENTITY=1');
    expect(script).toMatch(
      new RegExp(`REQUIRE_IDENTITY" = 1 \\]; then[\\s\\S]*?exit ${CORTEX_TIME_EXIT_NO_IDENTITY}`),
    );
    expect(script).toMatch(new RegExp(`exit ${CORTEX_TIME_EXIT_SIGN_FAILED}`));
    // The ad-hoc signature is reachable only in the branch after the flag's.
    expect(script.indexOf('--sign -')).toBeGreaterThan(script.indexOf('REQUIRE_IDENTITY" = 1'));
  });

  it('prints the stage marker the installer reads, just before codesign', () => {
    const lines = script.split('\n');
    const marker = lines.findIndex((l) => l.includes(`echo "${CORTEX_TIME_STAGE_SIGNING}"`));
    const sign = lines.findIndex((l) => l.includes('codesign --force --sign "$IDENTITY"'));
    expect(marker).toBeGreaterThan(-1);
    expect(sign).toBe(marker + 1);
  });
});
