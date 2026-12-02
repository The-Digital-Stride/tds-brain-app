// The real runner, on harmless system programs only (echo, env, sleep): never the install or launchctl.
import { describe, expect, it } from 'vitest';
import { createRealExec, FIXED_PATH } from './exec.ts';

describe('createRealExec', () => {
  it.skipIf(process.platform !== 'darwin')(
    'runs a program with a fixed environment and nothing from the caller',
    async () => {
      process.env.SIGN_IDENTITY = 'evil';
      process.env.SWIFT_EXEC = '/tmp/evil';
      try {
        const { exec } = createRealExec('/Users/sam');
        const r = await exec('/usr/bin/env', [], { timeoutMs: 5_000 });
        expect(r.code).toBe(0);
        const lines = r.stdout.split('\n').filter(Boolean).sort();
        expect(lines).toContain('HOME=/Users/sam');
        expect(lines).toContain(`PATH=${FIXED_PATH}`);
        expect(lines.some((l) => l.startsWith('SIGN_IDENTITY') || l.startsWith('SWIFT_EXEC'))).toBe(false);
      } finally {
        delete process.env.SIGN_IDENTITY;
        delete process.env.SWIFT_EXEC;
      }
    },
  );

  it.skipIf(process.platform !== 'darwin')(
    'reports a non-zero exit, a missing program and a timeout without rejecting',
    async () => {
      const { exec } = createRealExec('/Users/sam');
      expect((await exec('/usr/bin/false', [], { timeoutMs: 5_000 })).code).toBe(1);
      expect((await exec('/nonexistent/program', [], { timeoutMs: 5_000 })).code).toBe(127);
      const slow = await exec('/bin/sleep', ['30'], { timeoutMs: 100 });
      expect(slow).toMatchObject({ code: 124, timedOut: true });
    },
  );

  it.skipIf(process.platform !== 'darwin')(
    'a timeout sends SIGTERM first and SIGKILL after the grace to a program that ignores SIGTERM',
    async () => {
      const signals: Array<NodeJS.Signals | 0> = [];
      const { exec } = createRealExec('/Users/sam', {
        graceMs: 200,
        kill: (pid, sig) => {
          signals.push(sig);
          process.kill(pid, sig);
        },
      });
      const started = Date.now();
      const r = await exec('/bin/sh', ['-c', 'trap "" TERM; /bin/sleep 30'], { timeoutMs: 100 });
      expect(r.timedOut).toBe(true);
      expect(Date.now() - started).toBeGreaterThanOrEqual(250);
      expect(signals.filter((s) => s !== 0)).toEqual(['SIGTERM', 'SIGKILL']);
    },
  );

  it.skipIf(process.platform !== 'darwin')('killAll stops a program that is still running', async () => {
    const real = createRealExec('/Users/sam');
    const running = real.exec('/bin/sleep', ['30'], { timeoutMs: 60_000 });
    await new Promise((r) => setTimeout(r, 50));
    real.killAll();
    const r = await running;
    expect(r.code).not.toBe(0);
  });
});
