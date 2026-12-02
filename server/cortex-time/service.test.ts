import { describe, expect, it } from 'vitest';
import { cortexTimePaths } from './installer.ts';
import { type CortexTimeServiceDeps, createCortexTimeService } from './service.ts';
import { readState, stateFile } from './state.ts';
import {
  APP,
  DATA,
  fakeExec,
  fakeFs,
  fakeLaunchctl,
  HOME,
  installedApp,
  sourceFiles,
} from './test-helpers.ts';

const p = cortexTimePaths(HOME, DATA, APP);
const AT = new Date('2026-12-02T10:00:00.000Z');

function setup(opts: { available?: string; installed?: string; platform?: string } = {}) {
  const fs = fakeFs(sourceFiles(opts.available ?? '0.2.0'));
  if (opts.installed) installedApp(fs, opts.installed);
  const ex = fakeExec(fs, opts.available ?? '0.2.0');
  const launchctl = fakeLaunchctl();
  const logs: string[] = [];
  const deps: CortexTimeServiceDeps = {
    platform: opts.platform ?? 'darwin',
    home: HOME,
    dataDir: DATA,
    appRoot: APP,
    port: 3877,
    exec: ex.exec,
    fs,
    launchctl,
    now: () => AT,
    log: (l) => logs.push(l),
  };
  const service = createCortexTimeService(deps);
  const builds = () => ex.calls.filter((c) => c.args[0] === p.buildScript).length;
  return { fs, ex, launchctl, logs, service, builds };
}

describe('status', () => {
  it('not installed: says so, shows the available version, builds nothing', async () => {
    const { service, builds, launchctl } = setup();
    const s = await service.status();
    expect(s).toMatchObject({
      installed: false,
      version: null,
      available: '0.2.0',
      outOfDate: false,
      building: false,
      lastError: null,
      lastFailure: null,
      loginItem: 'off',
      installedAt: null,
      supported: true,
    });
    expect(builds()).toBe(0);
    expect(launchctl.calls).toEqual([]);
  });

  it('installed at an older version is out of date; the login item reads on, off and disabled', async () => {
    const a = setup({ installed: '0.1.0' });
    expect(await a.service.status()).toMatchObject({
      installed: true,
      version: '0.1.0',
      outOfDate: true,
      loginItem: 'off',
    });
    a.launchctl.loaded = true;
    expect((await a.service.status()).loginItem).toBe('on');
    a.launchctl.disabled = true;
    expect((await a.service.status()).loginItem).toBe('disabled');
  });

  it('installed at the available version is not out of date', async () => {
    const { service } = setup({ installed: '0.2.0' });
    expect((await service.status()).outOfDate).toBe(false);
  });

  it('an older Cortex with no cortex-time folder has no available version and is never out of date', async () => {
    const { service, fs } = setup({ installed: '0.1.0' });
    fs.files.delete(p.versionFile);
    expect(await service.status()).toMatchObject({ available: null, outOfDate: false });
  });

  it('off a Mac it is the empty answer with supported false', async () => {
    const { service, ex } = setup({ platform: 'linux', installed: '0.1.0' });
    expect(service.supported).toBe(false);
    expect(await service.status()).toMatchObject({
      supported: false,
      installed: false,
      version: null,
      loginItem: 'off',
    });
    expect(ex.calls).toEqual([]);
    await expect(service.install()).rejects.toThrow();
  });
});

describe('install', () => {
  it('answers at once with started and building, then finishes and records the good result', async () => {
    const { service, ex, fs } = setup();
    const hold = ex.hold();
    const r = await service.install();
    expect(r.outcome).toBe('started');
    expect(r.status.building).toBe(true);
    hold.release();
    await service.idle();
    const s = await service.status();
    expect(s).toMatchObject({
      installed: true,
      version: '0.2.0',
      building: false,
      installedAt: AT.toISOString(),
      lastError: null,
    });
    expect(readState(fs, DATA).lastTriedVersion).toBe('0.2.0');
  });

  it('a second press while building starts no second build', async () => {
    const { service, ex, builds } = setup();
    const hold = ex.hold();
    const [a, b, c] = await Promise.all([service.install(), service.install(), service.install()]);
    expect([a, b, c].map((r) => r.outcome).sort()).toEqual([
      'already-building',
      'already-building',
      'started',
    ]);
    const later = await service.install();
    expect(later.outcome).toBe('already-building');
    hold.release();
    await service.idle();
    expect(builds()).toBe(1);
  });

  it('is idempotent: installed at this version with the login item on does nothing', async () => {
    const { service, launchctl, builds } = setup();
    await service.install();
    await service.idle();
    expect(builds()).toBe(1);
    expect(launchctl.loaded).toBe(true);
    launchctl.calls.length = 0;
    const again = await service.install();
    // Same version, agent loaded: no build, but the app is started (without -k) in case it was quit.
    expect(again.outcome).toBe('launched');
    expect(again.status.building).toBe(false);
    expect(launchctl.calls).toEqual(['start']);
    await service.idle();
    expect(builds()).toBe(1);
  });

  it('a saved failure is cleared by Try again even when the app is current and loaded', async () => {
    const { service, fs, builds } = setup();
    await service.install();
    await service.idle();
    const saved = readState(fs, DATA);
    fs.files.set(
      stateFile(DATA),
      JSON.stringify({
        ...saved,
        lastFailure: 'login-item-failed',
        lastError: 'The login item could not be loaded.',
      }),
    );
    expect((await service.install()).outcome).toBe('started');
    await service.idle();
    expect(builds()).toBe(2);
    expect(await service.status()).toMatchObject({ lastFailure: null, lastError: null });
  });

  it('a failed start falls back to a full reinstall', async () => {
    const { service, launchctl, builds } = setup();
    await service.install();
    await service.idle();
    launchctl.start = async () => {
      throw new Error('Starting the service failed');
    };
    expect((await service.install()).outcome).toBe('started');
    await service.idle();
    expect(builds()).toBe(2);
  });

  it('a missing app bundle is a full install even when the agent is loaded', async () => {
    const { service, launchctl, builds, fs } = setup();
    await service.install();
    await service.idle();
    fs.files.delete(p.executable);
    launchctl.calls.length = 0;
    expect((await service.install()).outcome).toBe('started');
    await service.idle();
    expect(builds()).toBe(2);
    expect(launchctl.calls).not.toContain('start');
  });

  it('builds again when installed at the same version but the login item is off, or the app is out of date', async () => {
    const a = setup({ installed: '0.2.0' });
    expect((await a.service.install()).outcome).toBe('started');
    await a.service.idle();
    expect(a.builds()).toBe(1);
    const b = setup({ installed: '0.1.0' });
    b.launchctl.loaded = true;
    expect((await b.service.install()).outcome).toBe('started');
    await b.service.idle();
    expect(await b.service.status()).toMatchObject({ version: '0.2.0', outOfDate: false });
  });

  it('a failure stores the plain sentence and the code, and the next press starts again', async () => {
    const { service, ex, fs, logs, builds } = setup();
    ex.setOverride((c) => (c.args[0] === p.buildScript ? { code: 1, stderr: 'error: boom' } : undefined));
    await service.install();
    await service.idle();
    let s = await service.status();
    expect(s.lastFailure).toBe('build-failed');
    expect(s.lastError).toMatch(/could not be built/);
    expect(s.installedAt).toBeNull();
    expect(readState(fs, DATA).finishedAt).toBe(AT.toISOString());
    expect(logs.some((l) => l.includes('build-failed'))).toBe(true);
    ex.setOverride(() => undefined);
    expect((await service.install()).outcome).toBe('started');
    await service.idle();
    s = await service.status();
    expect(s).toMatchObject({ installed: true, lastError: null, lastFailure: null });
    expect(builds()).toBe(2);
  });

  it('survives a state file that cannot be written', async () => {
    const { service, fs, logs } = setup();
    fs.failOn.add('writeFile');
    expect((await service.install()).outcome).toBe('started');
    await service.idle();
    expect(logs.some((l) => l.includes('could not save'))).toBe(true);
  });
});

describe('rebuildIfStale (service start-up)', () => {
  it('rebuilds in the background when installed at another version, recording the version first', async () => {
    const { service, ex, fs, builds } = setup({ installed: '0.1.0' });
    const hold = ex.hold();
    expect(await service.rebuildIfStale()).toBe('started');
    // Recorded before the build runs.
    expect(readState(fs, DATA).lastTriedVersion).toBe('0.2.0');
    expect((await service.status()).building).toBe(true);
    hold.release();
    await service.idle();
    expect(await service.status()).toMatchObject({ version: '0.2.0', outOfDate: false, building: false });
    expect(builds()).toBe(1);
  });

  it('clears finishedAt when a build starts, so a killed build can be told from a finished one', async () => {
    const { service, ex, fs } = setup({ installed: '0.1.0' });
    fs.files.set(
      stateFile(DATA),
      JSON.stringify({ version: 1, lastTriedVersion: '0.1.5', finishedAt: '2026-12-01T00:00:00.000Z' }),
    );
    const hold = ex.hold();
    await service.rebuildIfStale();
    expect(readState(fs, DATA)).toMatchObject({ lastTriedVersion: '0.2.0', finishedAt: null });
    hold.release();
    await service.idle();
    expect(readState(fs, DATA).finishedAt).toBe(AT.toISOString());
  });

  it('an interrupted start-up rebuild is recorded as an error, and not retried', async () => {
    const { service, fs, builds } = setup({ installed: '0.1.0' });
    fs.files.set(
      stateFile(DATA),
      JSON.stringify({ version: 1, lastTriedVersion: '0.2.0', finishedAt: null }),
    );
    expect(await service.rebuildIfStale()).toBe('skipped');
    expect(builds()).toBe(0);
    expect(await service.status()).toMatchObject({
      lastFailure: 'interrupted',
      lastError: 'The last Cortex Time update was interrupted. Press Try again.',
      outOfDate: true,
    });
    // Asked again (another start-up): still one error, still no build.
    expect(await service.rebuildIfStale()).toBe('skipped');
    expect(builds()).toBe(0);
    // Try again runs the install.
    expect((await service.install()).outcome).toBe('started');
    await service.idle();
    expect(await service.status()).toMatchObject({ lastFailure: null, lastError: null, outOfDate: false });
  });

  it('does nothing when the version is the same', async () => {
    const { service, builds } = setup({ installed: '0.2.0' });
    expect(await service.rebuildIfStale()).toBe('skipped');
    expect(builds()).toBe(0);
  });

  it('does nothing when Cortex Time is not installed', async () => {
    const { service, builds, fs } = setup();
    expect(await service.rebuildIfStale()).toBe('skipped');
    expect(builds()).toBe(0);
    expect(fs.files.has(stateFile(DATA))).toBe(false);
  });

  it('does nothing when this Cortex has no cortex-time folder', async () => {
    const { service, builds, fs } = setup({ installed: '0.1.0' });
    fs.files.delete(p.versionFile);
    expect(await service.rebuildIfStale()).toBe('skipped');
    expect(builds()).toBe(0);
  });

  it('never tries the same failed version twice, and tries again when the version moves on', async () => {
    const { service, ex, fs, builds } = setup({ installed: '0.1.0' });
    ex.setOverride((c) => (c.args[0] === p.buildScript ? { code: 1 } : undefined));
    expect(await service.rebuildIfStale()).toBe('started');
    await service.idle();
    expect(await service.status()).toMatchObject({
      lastFailure: 'build-failed',
      version: '0.1.0',
      outOfDate: true,
    });
    expect(await service.rebuildIfStale()).toBe('skipped');
    expect(builds()).toBe(1);
    // The version changes again: one more try.
    fs.files.set(p.versionFile, '0.3.0\n');
    expect(await service.rebuildIfStale()).toBe('started');
    await service.idle();
    expect(builds()).toBe(2);
  });

  it("a new process remembers the version tried, and clears a crashed build's staging folder", async () => {
    const first = setup({ installed: '0.1.0' });
    first.ex.setOverride((c) => (c.args[0] === p.buildScript ? { code: 1 } : undefined));
    await first.service.rebuildIfStale();
    await first.service.idle();
    // "Restart": same files, a fresh service, a leftover staging folder.
    first.fs.files.set(`${p.staging}/Cortex Time.app/leftover`, 'x');
    const ex = fakeExec(first.fs, '0.2.0');
    const second = createCortexTimeService({
      platform: 'darwin',
      home: HOME,
      dataDir: DATA,
      appRoot: APP,
      port: 3877,
      exec: ex.exec,
      fs: first.fs,
      launchctl: fakeLaunchctl(),
      log: () => {},
    });
    expect(await second.rebuildIfStale()).toBe('skipped');
    expect(first.fs.exists(p.staging)).toBe(false);
    expect((await second.status()).building).toBe(false);
  });

  it("keeps the person's choice to switch the login item off", async () => {
    const { service, launchctl } = setup({ installed: '0.1.0' });
    launchctl.disabled = true;
    await service.rebuildIfStale();
    await service.idle();
    expect(launchctl.calls).toEqual([]);
    expect(await service.status()).toMatchObject({ version: '0.2.0', loginItem: 'disabled' });
  });

  it('is skipped while a press is already building, and never throws', async () => {
    const { service, ex, builds } = setup({ installed: '0.1.0' });
    const hold = ex.hold();
    await service.install();
    expect(await service.rebuildIfStale()).toBe('skipped');
    hold.release();
    await service.idle();
    expect(builds()).toBe(1);
    const broken = setup({ installed: '0.1.0' });
    broken.fs.failOn.add('rm');
    expect(await broken.service.rebuildIfStale()).toBe('skipped');
  });

  it('is skipped off a Mac', async () => {
    const { service, builds } = setup({ platform: 'linux', installed: '0.1.0' });
    expect(await service.rebuildIfStale()).toBe('skipped');
    expect(builds()).toBe(0);
  });
});

describe('doctorFacts', () => {
  it('reports installed, the login item and the last error, and builds nothing', async () => {
    const { service, builds, launchctl } = setup({ installed: '0.2.0' });
    launchctl.loaded = true;
    expect(await service.doctorFacts()).toEqual({ installed: true, loginItem: 'on', lastError: null });
    expect(builds()).toBe(0);
  });
});
