import { describe, expect, it } from 'vitest';
import {
  CORTEX_TIME_BUILD_TIMEOUT_MS,
  CORTEX_TIME_EXIT_NO_IDENTITY,
  CORTEX_TIME_EXIT_SIGN_FAILED,
  CORTEX_TIME_LAUNCH_AGENT_LABEL,
  type CortexTimeFailure,
} from '../../shared/cortex-time-contract.ts';
import {
  cortexTimePaths,
  FAILURE_TEXT,
  type InstallerDeps,
  mapBuildFailure,
  runInstall,
} from './installer.ts';
import {
  APP,
  type Call,
  DATA,
  fakeExec,
  fakeFs,
  fakeLaunchctl,
  HOME,
  installedApp,
  sourceFiles,
} from './test-helpers.ts';

const p = cortexTimePaths(HOME, DATA, APP);

function setup(over: Partial<InstallerDeps> = {}, version = '0.2.0') {
  const fs = fakeFs(sourceFiles(version));
  const ex = fakeExec(fs, version);
  const launchctl = fakeLaunchctl();
  const deps: InstallerDeps = {
    platform: 'darwin',
    home: HOME,
    dataDir: DATA,
    appRoot: APP,
    port: 3877,
    exec: ex.exec,
    fs,
    launchctl,
    mode: 'press',
    log: () => {},
    ...over,
  };
  return { fs, ex, launchctl, deps };
}

const failure = async (deps: InstallerDeps): Promise<CortexTimeFailure | null> => {
  const r = await runInstall(deps);
  return r.ok ? null : r.failure;
};

describe('runInstall, the good path', () => {
  it('checks the tools, makes the identity, builds with --require-identity, swaps the app in and loads the agent', async () => {
    const { fs, ex, launchctl, deps } = setup();
    const r = await runInstall(deps);
    expect(r).toEqual({ ok: true, version: '0.2.0' });

    const names = ex.calls.map((c) => `${c.file} ${c.args[0] ?? ''}`);
    expect(names.slice(0, 3)).toEqual([
      '/usr/bin/xcode-select -p',
      '/usr/bin/xcrun --find',
      `/bin/zsh ${p.identityScript}`,
    ]);
    const build = ex.calls.find((c) => c.args[0] === p.buildScript) as Call;
    expect(build.args).toEqual([p.buildScript, '--require-identity', p.staging]);

    expect(fs.files.get(p.executable)).toBe('binary');
    expect(fs.files.get(p.infoPlist)).toBe('0.2.0');
    expect(fs.exists(p.staging)).toBe(false);
    expect(fs.files.get(p.plist)).toContain(p.executable);
    expect(launchctl.calls).toEqual(['bootout', 'enable', `bootstrap ${p.plist}`]);
  });

  it('runs every program with a fixed argument array: nothing comes from outside', async () => {
    const { ex, deps } = setup();
    await runInstall(deps);
    const files = new Set(ex.calls.map((c) => c.file));
    expect([...files].sort()).toEqual([
      '/bin/zsh',
      '/usr/bin/ditto',
      '/usr/bin/xcode-select',
      '/usr/bin/xcrun',
    ]);
    // Every program is an absolute path; the only paths in the arguments are the ones the server holds.
    for (const c of ex.calls) {
      expect(c.file.startsWith('/')).toBe(true);
      for (const a of c.args)
        expect(
          a === '-p' || a === '--find' || a === 'swift' || a === '--require-identity' || a.startsWith('/'),
        ).toBe(true);
    }
  });

  it('is idempotent: a second run ends in the same state, and boots the agent out before it boots it in', async () => {
    const { fs, launchctl, deps } = setup();
    expect((await runInstall(deps)).ok).toBe(true);
    const first = new Map(fs.files);
    const firstCalls = [...launchctl.calls];
    expect((await runInstall(deps)).ok).toBe(true);
    expect(new Map(fs.files)).toEqual(first);
    expect(launchctl.loaded).toBe(true);
    expect(launchctl.calls).toEqual([...firstCalls, ...firstCalls]);
    const out = launchctl.calls.indexOf('bootout');
    const inn = launchctl.calls.findIndex((c) => c.startsWith('bootstrap'));
    expect(out).toBeGreaterThanOrEqual(0);
    expect(out).toBeLessThan(inn);
  });

  it('replaces an older app only once the new one is in place, and leaves no hidden leftovers', async () => {
    const { fs, deps } = setup();
    installedApp(fs, '0.1.0');
    await runInstall(deps);
    const rename = fs.ops.filter((o) => o.startsWith('rename'));
    expect(rename[0]).toContain(`${p.bundle} -> `);
    expect(rename[1]).toMatch(/-> .*Cortex Time\.app$/);
    expect(fs.files.get(p.infoPlist)).toBe('0.2.0');
    expect([...fs.files.keys()].filter((k) => k.includes('.Cortex Time.app.'))).toEqual([]);
  });

  it('writes a plist that holds the program and the timer file only, with a data folder that has a space', async () => {
    const { fs, deps } = setup();
    await runInstall(deps);
    const xml = fs.files.get(p.plist) as string;
    expect(DATA).toContain(' ');
    expect(xml).toContain(`<string>${p.timerFile}</string>`);
    expect(xml).toContain(`<string>${CORTEX_TIME_LAUNCH_AGENT_LABEL}</string>`);
    expect(xml).toMatch(/<key>KeepAlive<\/key>\s*<false\/>/);
  });

  it('never asks for Screen Recording and has no capture: the programs, arguments and plist hold nothing else', async () => {
    const { ex, fs, deps } = setup();
    await runInstall(deps);
    const everything = [
      ...ex.calls.flatMap((c) => [c.file, ...c.args]),
      fs.files.get(p.plist) as string,
    ].join('\n');
    expect(everything).not.toMatch(/screen|capture|tccutil|anthropic|api[-_]?key/i);
    expect(ex.calls.every((c) => !c.file.includes('osascript'))).toBe(true);
  });
});

describe('runInstall, each failure', () => {
  it('not a Mac: stops before running anything', async () => {
    const { ex, deps } = setup({ platform: 'linux' });
    expect(await failure(deps)).toBe('not-a-mac');
    expect(ex.calls).toEqual([]);
  });

  it('no command line tools, from xcode-select or from xcrun', async () => {
    const a = setup();
    a.ex.setOverride((c) => (c.file.endsWith('xcode-select') ? { code: 2 } : undefined));
    expect(await failure(a.deps)).toBe('no-tools');
    expect(a.ex.calls).toHaveLength(1);
    const b = setup();
    b.ex.setOverride((c) => (c.file.endsWith('xcrun') ? { code: 1 } : undefined));
    expect(await failure(b.deps)).toBe('no-tools');
  });

  it('an app folder without the Cortex Time sources (an older Cortex) is a failed build, nothing changed', async () => {
    const { fs, deps } = setup();
    fs.files.delete(p.buildScript);
    expect(await failure(deps)).toBe('build-failed');
  });

  it('the identity script failing is signing-failed; waiting out its timeout is signing-cancelled', async () => {
    const a = setup();
    a.ex.setOverride((c) => (c.args[0] === p.identityScript ? { code: 1, stderr: 'boom' } : undefined));
    expect(await failure(a.deps)).toBe('signing-failed');
    const b = setup();
    b.ex.setOverride((c) => (c.args[0] === p.identityScript ? { code: 124, timedOut: true } : undefined));
    expect(await failure(b.deps)).toBe('signing-cancelled');
  });

  it('gives the identity script and the build the 15-minute allowance', async () => {
    const seen: number[] = [];
    const { ex, deps } = setup();
    const inner = ex.exec;
    deps.exec = async (file, args, options) => {
      if (file === '/bin/zsh') seen.push(options.timeoutMs);
      return inner(file, args, options);
    };
    await runInstall(deps);
    expect(CORTEX_TIME_BUILD_TIMEOUT_MS).toBe(15 * 60_000);
    expect(seen).toEqual([CORTEX_TIME_BUILD_TIMEOUT_MS, CORTEX_TIME_BUILD_TIMEOUT_MS]);
  });

  it('--require-identity exit (no identity) is signing-failed, and leaves the old app alone', async () => {
    const { fs, ex, launchctl, deps } = setup();
    installedApp(fs, '0.1.0');
    ex.setOverride((c) =>
      c.args[0] === p.buildScript ? { code: CORTEX_TIME_EXIT_NO_IDENTITY, stderr: 'No identity' } : undefined,
    );
    expect(await failure(deps)).toBe('signing-failed');
    expect(fs.files.get(p.executable)).toBe('old binary');
    expect(fs.exists(p.staging)).toBe(false);
    expect(launchctl.calls).toEqual([]);
  });

  it('a refused keychain prompt (codesign exit) is signing-cancelled; any other codesign failure is signing-failed', async () => {
    const a = setup();
    a.ex.setOverride((c) =>
      c.args[0] === p.buildScript
        ? { code: CORTEX_TIME_EXIT_SIGN_FAILED, stderr: 'User interaction is not allowed.' }
        : undefined,
    );
    expect(await failure(a.deps)).toBe('signing-cancelled');
    const b = setup();
    b.ex.setOverride((c) =>
      c.args[0] === p.buildScript
        ? { code: CORTEX_TIME_EXIT_SIGN_FAILED, stderr: 'bundle format unrecognized' }
        : undefined,
    );
    expect(await failure(b.deps)).toBe('signing-failed');
  });

  it('a build that times out while signing is signing-cancelled (nobody answered); while compiling it is build-failed', async () => {
    const a = setup();
    a.ex.setOverride((c) =>
      c.args[0] === p.buildScript
        ? { code: 124, timedOut: true, stdout: 'Compiling...\nCT-STAGE signing\n' }
        : undefined,
    );
    expect(await failure(a.deps)).toBe('signing-cancelled');
    const b = setup();
    b.ex.setOverride((c) =>
      c.args[0] === p.buildScript ? { code: 124, timedOut: true, stdout: 'Compiling...\n' } : undefined,
    );
    expect(await failure(b.deps)).toBe('build-failed');
  });

  it('a failed swift build is build-failed and the old app and its login item are untouched', async () => {
    const { fs, ex, launchctl, deps } = setup();
    installedApp(fs, '0.1.0');
    ex.setOverride((c) =>
      c.args[0] === p.buildScript ? { code: 1, stderr: 'error: build failed' } : undefined,
    );
    expect(await failure(deps)).toBe('build-failed');
    expect(fs.files.get(p.executable)).toBe('old binary');
    expect(launchctl.calls).toEqual([]);
    expect(fs.files.has(p.plist)).toBe(false);
  });

  it('a build that leaves no app is build-failed', async () => {
    const { ex, deps } = setup();
    ex.setOverride((c) => (c.args[0] === p.buildScript ? {} : undefined));
    expect(await failure(deps)).toBe('build-failed');
  });

  it('a failed copy is copy-failed and leaves no half app', async () => {
    const { fs, ex, deps } = setup();
    installedApp(fs, '0.1.0');
    ex.setOverride((c) => (c.file === '/usr/bin/ditto' ? { code: 1, stderr: 'No space left' } : undefined));
    expect(await failure(deps)).toBe('copy-failed');
    expect(fs.files.get(p.executable)).toBe('old binary');
    expect([...fs.files.keys()].some((k) => k.includes('.Cortex Time.app.incoming'))).toBe(false);
  });

  it('a failed rename puts the old app back', async () => {
    const { fs, deps } = setup();
    installedApp(fs, '0.1.0');
    const rename = fs.rename;
    let n = 0;
    fs.rename = (a, b) => {
      n += 1;
      if (n === 2) throw new Error('rename refused');
      rename(a, b);
    };
    expect(await failure(deps)).toBe('copy-failed');
    expect(fs.files.get(p.executable)).toBe('old binary');
    expect(fs.files.get(p.infoPlist)).toBe('0.1.0');
  });

  it('a plist that cannot be written, or an agent that cannot be loaded, is login-item-failed', async () => {
    const a = setup();
    const write = a.fs.writeFile;
    a.fs.writeFile = (path, text) => {
      if (path.includes('.plist')) throw new Error('read-only');
      write(path, text);
    };
    expect(await failure(a.deps)).toBe('login-item-failed');
    const b = setup();
    b.launchctl.failBootstrap = true;
    expect(await failure(b.deps)).toBe('login-item-failed');
  });
});

describe('runInstall at start-up', () => {
  it("keeps the person's choice: a login item they switched off is not switched back on", async () => {
    const { fs, launchctl, deps } = setup({ mode: 'startup' });
    launchctl.disabled = true;
    expect((await runInstall(deps)).ok).toBe(true);
    expect(fs.files.get(p.infoPlist)).toBe('0.2.0');
    expect(launchctl.calls).toEqual([]);
  });

  it('reloads the agent when it is on', async () => {
    const { launchctl, deps } = setup({ mode: 'startup' });
    await runInstall(deps);
    expect(launchctl.calls).toEqual(['bootout', 'enable', `bootstrap ${p.plist}`]);
  });
});

describe('mapBuildFailure and FAILURE_TEXT', () => {
  it('gives every failure a plain sentence with a next step, in UK English', () => {
    const all: CortexTimeFailure[] = [
      'not-a-mac',
      'no-tools',
      'build-failed',
      'signing-cancelled',
      'signing-failed',
      'copy-failed',
      'login-item-failed',
    ];
    for (const f of all) {
      expect(FAILURE_TEXT[f]).toMatch(/\.$/);
      expect(FAILURE_TEXT[f]).not.toMatch(/\/Users|swift build|exit \d/);
    }
    expect(FAILURE_TEXT['signing-cancelled']).toContain('Press Install');
  });

  it('maps a plain failure to build-failed', () => {
    expect(mapBuildFailure({ code: 2, stdout: '', stderr: 'x', timedOut: false }).failure).toBe(
      'build-failed',
    );
  });
});
