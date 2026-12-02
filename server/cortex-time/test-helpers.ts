/** Fakes for the Cortex Time tests: no process, no real file and no launchctl is ever touched. */
import { join } from 'node:path';
import type { Launchctl } from '../install/launchctl.ts';
import type { Exec, ExecResult } from './exec.ts';
import type { CortexTimeFs } from './fs.ts';
import { cortexTimePaths } from './installer.ts';

export const HOME = '/Users/sam';
export const DATA = '/Users/sam/Library/Application Support/TDS Brain/data';
export const APP = '/Users/sam/Library/Application Support/TDS Brain/app';

export interface FakeFs extends CortexTimeFs {
  files: Map<string, string>;
  /** Make the next operation of this kind throw. */
  failOn: Set<'rename' | 'mkdir' | 'writeFile' | 'rm'>;
  ops: string[];
}

/** Folders are implied by the paths of the files inside them; `rename` and `rm` move or remove a whole prefix. */
export function fakeFs(initial: Record<string, string> = {}): FakeFs {
  const files = new Map(Object.entries(initial));
  const dirs = new Set<string>();
  const failOn = new Set<'rename' | 'mkdir' | 'writeFile' | 'rm'>();
  const ops: string[] = [];
  const under = (path: string): string[] =>
    [...files.keys()].filter((k) => k === path || k.startsWith(`${path}/`));
  const check = (op: 'rename' | 'mkdir' | 'writeFile' | 'rm') => {
    if (failOn.has(op)) throw new Error(`${op} refused`);
  };
  return {
    files,
    failOn,
    ops,
    exists: (p) => files.has(p) || dirs.has(p) || under(p).length > 0,
    mkdir: (p) => {
      check('mkdir');
      dirs.add(p);
    },
    rm: (p) => {
      check('rm');
      ops.push(`rm ${p}`);
      for (const k of under(p)) files.delete(k);
      dirs.delete(p);
    },
    rename: (a, b) => {
      check('rename');
      ops.push(`rename ${a} -> ${b}`);
      const moved = under(a);
      if (moved.length === 0 && !dirs.has(a)) throw new Error('ENOENT');
      for (const k of moved) {
        const text = files.get(k) ?? '';
        files.delete(k);
        files.set(b + k.slice(a.length), text);
      }
      dirs.delete(a);
    },
    readFile: (p) => {
      const v = files.get(p);
      if (v === undefined) throw new Error('ENOENT');
      return v;
    },
    writeFile: (p, text) => {
      check('writeFile');
      files.set(p, text);
    },
  };
}

export interface Call {
  file: string;
  args: readonly string[];
}

export interface FakeExec {
  exec: Exec;
  calls: Call[];
  /** Per-call overrides: return a result to replace the default for that call, or undefined to keep it. */
  setOverride(fn: (call: Call) => Partial<ExecResult> | undefined): void;
  /** Resolve the build only when this is called (to hold a build open). */
  hold(): { release(): void };
}

const ok = (over: Partial<ExecResult> = {}): ExecResult => ({
  code: 0,
  stdout: '',
  stderr: '',
  timedOut: false,
  ...over,
});

/** A fake for every program the install runs; `build.sh` leaves a staged app in the fake file system. */
export function fakeExec(fs: FakeFs, version = '0.1.0'): FakeExec {
  const calls: Call[] = [];
  let override: (call: Call) => Partial<ExecResult> | undefined = () => undefined;
  let gate: Promise<void> | null = null;
  const p = cortexTimePaths(HOME, DATA, APP);
  const exec: Exec = async (file, args) => {
    const call = { file, args };
    calls.push(call);
    const forced = override(call);
    if (forced) return ok(forced);
    if (file === '/bin/zsh' && args[0] === p.buildScript) {
      if (gate) await gate;
      const stage = args[args.length - 1] as string;
      fs.files.set(join(stage, 'Cortex Time.app', 'Contents', 'MacOS', 'cortex-time'), 'binary');
      fs.files.set(join(stage, 'Cortex Time.app', 'Contents', 'Info.plist'), version);
      return ok({ stdout: 'CT-STAGE signing\nSigned.\n' });
    }
    if (file === '/usr/bin/ditto') {
      const [from, to] = args as [string, string];
      for (const [k, v] of [...fs.files])
        if (k.startsWith(`${from}/`)) fs.files.set(to + k.slice(from.length), v);
      return ok();
    }
    if (file === '/usr/bin/plutil') {
      const v = fs.files.get(args[args.length - 1] as string);
      return v === undefined ? ok({ code: 1, stderr: 'no such file' }) : ok({ stdout: `${v}\n` });
    }
    return ok();
  };
  return {
    exec,
    calls,
    setOverride(fn) {
      override = fn;
    },
    hold() {
      let release = () => {};
      gate = new Promise<void>((r) => {
        release = () => {
          gate = null;
          r();
        };
      });
      return { release };
    },
  };
}

export interface FakeLaunchctl extends Launchctl {
  calls: string[];
  loaded: boolean;
  disabled: boolean;
  failBootstrap: boolean;
}

export function fakeLaunchctl(): FakeLaunchctl {
  const l: FakeLaunchctl = {
    calls: [],
    loaded: false,
    disabled: false,
    failBootstrap: false,
    async bootout() {
      l.calls.push('bootout');
      l.loaded = false;
    },
    async enable() {
      l.calls.push('enable');
    },
    async bootstrap(plist) {
      l.calls.push(`bootstrap ${plist}`);
      if (l.failBootstrap) throw new Error('Loading the service failed: Input/output error');
      l.loaded = true;
    },
    async kickstart() {
      l.calls.push('kickstart');
    },
    async start() {
      l.calls.push('start');
    },
    async isLoaded() {
      return l.loaded;
    },
    async isDisabled() {
      return l.disabled;
    },
  };
  return l;
}

/** The fake file system of an app folder with the Cortex Time sources in it, at `version`. */
export function sourceFiles(version = '0.2.0'): Record<string, string> {
  const p = cortexTimePaths(HOME, DATA, APP);
  return { [p.buildScript]: '#', [p.identityScript]: '#', [p.versionFile]: `${version}\n` };
}

/** Puts an installed app in the fake file system at `version`. */
export function installedApp(fs: FakeFs, version: string): void {
  const p = cortexTimePaths(HOME, DATA, APP);
  fs.files.set(p.executable, 'old binary');
  fs.files.set(p.infoPlist, version);
}
