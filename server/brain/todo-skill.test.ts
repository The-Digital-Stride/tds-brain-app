import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  TODO_SCRIPT,
  TODO_SCRIPT_MAX_OUTPUT_BYTES,
  type TodoAction,
  TodoChangeError,
} from '../../shared/contract.ts';
import {
  createTodoSkillRunner,
  findTodoScript,
  findTodoSkill,
  scriptPayload,
  TODO_CHANGE_MESSAGES,
  TODO_PRIVATE_FILE_MESSAGE,
  TODO_PRIVATE_PROJECT_MESSAGE,
  type TodoSpawner,
} from './todo-skill.ts';

const EXPECT = 'a'.repeat(64);
const made: string[] = [];
afterAll(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}

/**
 * A stand-in for the brain's script. It records what it was given in FAKE_TODO_LOG (outside the
 * brain), then answers as FAKE_TODO_REPLY says: `{ exit, out, sleepMs, bytes, hang }`.
 */
const FAKE_SCRIPT = `
const fs = require('node:fs');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => {
  const reply = JSON.parse(process.env.FAKE_TODO_REPLY || '{}');
  const log = process.env.FAKE_TODO_LOG;
  const record = (line) => { if (log) fs.appendFileSync(log, JSON.stringify(line) + '\\n'); };
  record({
    at: 'start',
    pid: process.pid,
    argv: process.argv.slice(1),
    stdin: input,
    cwd: process.cwd(),
    env: {
      BRAIN_ROOT: process.env.BRAIN_ROOT,
      WORKBENCH_AS: process.env.WORKBENCH_AS,
      NODE_OPTIONS: process.env.NODE_OPTIONS,
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
      KEEP_ME: process.env.KEEP_ME,
    },
  });
  if (reply.hang) { setInterval(() => {}, 1000); return; }
  if (reply.sleepMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, reply.sleepMs);
  record({ at: 'end', pid: process.pid });
  if (reply.bytes) process.stdout.write('x'.repeat(reply.bytes));
  else process.stdout.write(reply.out === undefined ? '{"ok":true}\\n' : reply.out);
  process.exitCode = reply.exit || 0;
});
`;

function makeBrain(script: string | null = FAKE_SCRIPT): string {
  const root = tempDir('tba-todo-skill-');
  mkdirSync(join(root, 'todo'), { recursive: true });
  writeFileSync(join(root, 'todo', '20261112-thing.md'), '---\nassignee: sam\n---\n# Thing\n');
  if (script !== null) {
    mkdirSync(join(root, '.claude', 'skills', 'tdsapp-todo', 'scripts'), { recursive: true });
    writeFileSync(join(root, TODO_SCRIPT), script);
  }
  return root;
}

interface Call {
  at: 'start' | 'end';
  pid: number;
  argv: string[];
  stdin: string;
  cwd: string;
  env: Record<string, string | undefined>;
}

function readLog(log: string): Call[] {
  if (!existsSync(log)) return [];
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as Call);
}

function setup(reply: object = {}, extraEnv: NodeJS.ProcessEnv = {}) {
  const root = makeBrain();
  const log = join(tempDir('tba-todo-log-'), 'calls.jsonl');
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    FAKE_TODO_LOG: log,
    FAKE_TODO_REPLY: JSON.stringify(reply),
    ...extraEnv,
  };
  return { root, log, env };
}

async function codeOf(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try {
    await p;
    return null;
  } catch (err) {
    expect(err).toBeInstanceOf(TodoChangeError);
    const e = err as TodoChangeError;
    return { code: e.code, message: e.message };
  }
}

/** Every file in the brain with its size and modified time, to prove the app wrote nothing. */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const s = statSync(p);
        out[p] = `${s.size}:${s.mtimeMs}`;
      }
    }
  };
  walk(root);
  return out;
}

describe('scriptPayload: the Workbench route bodies', () => {
  it('maps each action to the field names the script expects', () => {
    const cases: [TodoAction, object][] = [
      [
        { kind: 'add', title: 'Call Ben', due: '2026-11-20', assignee: 'sam' },
        { title: 'Call Ben', due: '2026-11-20', assignee: 'sam', via: 'TDS Cortex' },
      ],
      [
        { kind: 'add', title: 'Call Ben', due: null, assignee: 'sam' },
        { title: 'Call Ben', due: '', assignee: 'sam', via: 'TDS Cortex' },
      ],
      [
        { kind: 'add', title: 'Call Ben', due: null, assignee: null },
        { title: 'Call Ben', due: '', open: true, via: 'TDS Cortex' },
      ],
      [
        { kind: 'edit', id: 'a.md', title: 'T', details: 'D', expect: EXPECT },
        { file: 'a.md', title: 'T', body: 'D', via: 'TDS Cortex', expect: EXPECT },
      ],
      [
        { kind: 'due', id: 'a.md', due: null, expect: EXPECT },
        { file: 'a.md', due: '', via: 'TDS Cortex', expect: EXPECT },
      ],
      [
        { kind: 'assignee', id: 'a.md', assignee: null, expect: EXPECT },
        { file: 'a.md', assignee: '', via: 'TDS Cortex', expect: EXPECT },
      ],
      [
        { kind: 'delete', id: 'a.md', expect: EXPECT },
        { file: 'a.md', via: 'TDS Cortex', expect: EXPECT },
      ],
      [
        { kind: 'edit', id: 'a.md', title: 'New' },
        { file: 'a.md', title: 'New', via: 'TDS Cortex' },
      ],
      [
        { kind: 'edit', id: 'a.md', title: 'New', details: '' },
        { file: 'a.md', title: 'New', body: '', via: 'TDS Cortex' },
      ],
      [
        { kind: 'due', id: 'a.md', due: '2026-12-01' },
        { file: 'a.md', due: '2026-12-01', via: 'TDS Cortex' },
      ],
      [
        { kind: 'due', id: 'a.md', due: null },
        { file: 'a.md', due: '', via: 'TDS Cortex' },
      ],
      [
        { kind: 'assignee', id: 'a.md', assignee: 'ben-mcadam' },
        { file: 'a.md', assignee: 'ben-mcadam', via: 'TDS Cortex' },
      ],
      [
        { kind: 'assignee', id: 'a.md', assignee: null },
        { file: 'a.md', assignee: '', via: 'TDS Cortex' },
      ],
      [
        { kind: 'delete', id: 'a.md' },
        { file: 'a.md', via: 'TDS Cortex' },
      ],
    ];
    for (const [action, payload] of cases)
      expect(scriptPayload(action), JSON.stringify(action)).toEqual(payload);
  });
});

describe('findTodoScript', () => {
  it("gives the script's real path when it is a file inside the brain", async () => {
    const root = makeBrain();
    expect(await findTodoScript(root)).toBe(realpathSync(join(root, TODO_SCRIPT)));
  });

  it('is null when the script is missing, or is a folder', async () => {
    expect(await findTodoScript(makeBrain(null))).toBeNull();
    const root = makeBrain(null);
    mkdirSync(join(root, TODO_SCRIPT), { recursive: true });
    expect(await findTodoScript(root)).toBeNull();
  });

  it('is null when the script, or a folder above it, leads outside the brain', async () => {
    const outside = tempDir('tba-outside-');
    writeFileSync(join(outside, 'todo.cjs'), FAKE_SCRIPT);
    const viaFile = makeBrain(null);
    mkdirSync(join(viaFile, '.claude', 'skills', 'tdsapp-todo', 'scripts'), { recursive: true });
    symlinkSync(join(outside, 'todo.cjs'), join(viaFile, TODO_SCRIPT));
    expect(await findTodoScript(viaFile)).toBeNull();

    const viaFolder = makeBrain(null);
    mkdirSync(join(outside, 'tdsapp-todo', 'scripts'), { recursive: true });
    writeFileSync(join(outside, 'tdsapp-todo', 'scripts', 'tdsapp-todo.cjs'), FAKE_SCRIPT);
    mkdirSync(join(viaFolder, '.claude', 'skills'), { recursive: true });
    symlinkSync(join(outside, 'tdsapp-todo'), join(viaFolder, '.claude', 'skills', 'tdsapp-todo'));
    expect(await findTodoScript(viaFolder)).toBeNull();
  });

  it('accepts a link that stays inside the brain', async () => {
    const root = makeBrain(null);
    writeFileSync(join(root, 'real.cjs'), FAKE_SCRIPT);
    mkdirSync(join(root, '.claude', 'skills', 'tdsapp-todo', 'scripts'), { recursive: true });
    symlinkSync(join(root, 'real.cjs'), join(root, TODO_SCRIPT));
    expect(await findTodoScript(root)).toBe(realpathSync(join(root, 'real.cjs')));
  });
});

describe('createTodoSkillRunner', () => {
  it('runs node on the real script path with the command, the brain as cwd and no shell', async () => {
    const { root, log, env } = setup();
    const calls: { file: string; args: readonly string[]; shell: unknown; cwd: unknown; stdio: unknown }[] =
      [];
    const spy: TodoSpawner = (file, args, options) => {
      calls.push({ file, args, shell: options.shell, cwd: options.cwd, stdio: options.stdio });
      return spawn(file, args, options);
    };
    await createTodoSkillRunner(root, { env, spawn: spy }).run({ kind: 'delete', id: '20261112-thing.md' });
    const realRoot = realpathSync(root);
    expect(calls).toEqual([
      {
        file: process.execPath,
        args: [join(realRoot, TODO_SCRIPT), 'delete'],
        shell: false,
        cwd: realRoot,
        stdio: ['pipe', 'pipe', 'ignore'],
      },
    ]);
    const [start] = readLog(log);
    expect(start?.argv).toEqual([join(realRoot, TODO_SCRIPT), 'delete']);
    expect(start?.cwd).toBe(realRoot);
  });

  it('sends the payload as JSON on stdin, one command per kind', async () => {
    const { root, log, env } = setup();
    const runner = createTodoSkillRunner(root, { env });
    await runner.run({ kind: 'add', title: 'Call Ben', due: null, assignee: 'sam' });
    await runner.run({ kind: 'edit', id: 'a.md', title: 'T', details: 'D' });
    await runner.run({ kind: 'due', id: 'a.md', due: '2026-12-01' });
    await runner.run({ kind: 'assignee', id: 'a.md', assignee: null });
    await runner.run({ kind: 'delete', id: 'a.md' });
    const starts = readLog(log).filter((c) => c.at === 'start');
    expect(starts.map((c) => c.argv[1])).toEqual(['add', 'edit', 'due', 'assignee', 'delete']);
    expect(starts.map((c) => JSON.parse(c.stdin))).toEqual([
      { title: 'Call Ben', due: '', assignee: 'sam', via: 'TDS Cortex' },
      { file: 'a.md', title: 'T', body: 'D', via: 'TDS Cortex' },
      { file: 'a.md', due: '2026-12-01', via: 'TDS Cortex' },
      { file: 'a.md', assignee: '', via: 'TDS Cortex' },
      { file: 'a.md', via: 'TDS Cortex' },
    ]);
  });

  it('sends who is deleting when the app knows them', () => {
    expect(
      scriptPayload({ kind: 'delete', id: 'a.md' }, { name: "Mary O'Neil", slug: 'mary-oneil' }),
    ).toEqual({
      file: 'a.md',
      via: 'TDS Cortex',
      by: 'mary-oneil',
      by_name: "Mary O'Neil",
    });
  });

  it('passes BRAIN_ROOT and a scrubbed environment, without WORKBENCH_AS or NODE_OPTIONS', async () => {
    const { root, log, env } = setup(
      {},
      {
        WORKBENCH_AS: 'someone-else',
        NODE_OPTIONS: '--no-warnings',
        ANTHROPIC_API_KEY: 'sk-test',
        BRAIN_ROOT: '/somewhere/else',
        KEEP_ME: 'kept',
      },
    );
    await createTodoSkillRunner(root, { env }).run({ kind: 'delete', id: 'a.md' });
    expect(readLog(log)[0]?.env).toEqual({ BRAIN_ROOT: realpathSync(root), KEEP_ME: 'kept' });
  });

  it('writes nothing in the brain itself', async () => {
    const { root, env } = setup();
    const before = snapshot(root);
    await createTodoSkillRunner(root, { env }).run({ kind: 'delete', id: '20261112-thing.md' });
    expect(snapshot(root)).toEqual(before);
  });

  it('maps exit 2 with status 400 and 404 to its own plain messages, never the script text', async () => {
    const bad = setup({ exit: 2, out: '{"error":"title required","status":400}\n' });
    expect(
      await codeOf(createTodoSkillRunner(bad.root, { env: bad.env }).run({ kind: 'delete', id: 'a.md' })),
    ).toEqual({ code: 'bad-request', message: TODO_CHANGE_MESSAGES['bad-request'] });
    const gone = setup({ exit: 2, out: '{"error":"not found","status":404}\n' });
    expect(
      await codeOf(createTodoSkillRunner(gone.root, { env: gone.env }).run({ kind: 'delete', id: 'a.md' })),
    ).toEqual({ code: 'not-found', message: TODO_CHANGE_MESSAGES['not-found'] });
  });

  it('treats a 500, another exit code, a bad reply or a crash as internal', async () => {
    for (const reply of [
      { exit: 2, out: '{"error":"disk","status":500}\n' },
      { exit: 2, out: 'not json' },
      { exit: 2, out: '{"error":"x"}' },
      { exit: 1, out: '{"error":"boom","status":400}' },
      { exit: 0, out: 'not json' },
      { exit: 0, out: '' },
      { exit: 0, out: '[1]' },
    ]) {
      const { root, env } = setup(reply);
      expect(
        await codeOf(createTodoSkillRunner(root, { env }).run({ kind: 'delete', id: 'a.md' })),
        JSON.stringify(reply),
      ).toEqual({ code: 'internal', message: TODO_CHANGE_MESSAGES.internal });
    }
  });

  it('kills a script that runs too long', async () => {
    const { root, log, env } = setup({ hang: true });
    const started = Date.now();
    const result = await codeOf(
      createTodoSkillRunner(root, { env, timeoutMs: 300 }).run({ kind: 'delete', id: 'a.md' }),
    );
    expect(result?.code).toBe('internal');
    expect(Date.now() - started).toBeLessThan(5000);
    const pid = readLog(log)[0]?.pid as number;
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it('refuses a reply larger than the cap', async () => {
    const { root, env } = setup({ bytes: TODO_SCRIPT_MAX_OUTPUT_BYTES + 10 });
    expect(
      (await codeOf(createTodoSkillRunner(root, { env }).run({ kind: 'delete', id: 'a.md' })))?.code,
    ).toBe('internal');
  });

  it('refuses, without running it, a script whose real path is outside the brain', async () => {
    const { root, log, env } = setup();
    const outside = tempDir('tba-outside-');
    writeFileSync(join(outside, 'todo.cjs'), FAKE_SCRIPT);
    rmSync(join(root, TODO_SCRIPT));
    symlinkSync(join(outside, 'todo.cjs'), join(root, TODO_SCRIPT));
    let spawned = false;
    const spy: TodoSpawner = (file, args, options) => {
      spawned = true;
      return spawn(file, args, options);
    };
    expect(
      (await codeOf(createTodoSkillRunner(root, { env, spawn: spy }).run({ kind: 'delete', id: 'a.md' })))
        ?.code,
    ).toBe('internal');
    expect(spawned).toBe(false);
    expect(readLog(log)).toEqual([]);
  });

  it('is internal when the script is missing or node cannot start', async () => {
    const missing = makeBrain(null);
    expect((await codeOf(createTodoSkillRunner(missing).run({ kind: 'delete', id: 'a.md' })))?.code).toBe(
      'internal',
    );
    const { root, env } = setup();
    const broken: TodoSpawner = (_file, args, options) => spawn('/nonexistent/node-binary', args, options);
    expect(
      (await codeOf(createTodoSkillRunner(root, { env, spawn: broken }).run({ kind: 'delete', id: 'a.md' })))
        ?.code,
    ).toBe('internal');
  });

  it('runs one change at a time, in the order asked, and carries on after a failure', async () => {
    const { root, log, env } = setup({ sleepMs: 150 });
    const runner = createTodoSkillRunner(root, { env });
    const results = await Promise.allSettled([
      runner.run({ kind: 'delete', id: 'a.md' }),
      runner.run({ kind: 'delete', id: 'b.md' }),
      runner.run({ kind: 'delete', id: 'c.md' }),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    const lines = readLog(log);
    expect(lines.map((l) => l.at)).toEqual(['start', 'end', 'start', 'end', 'start', 'end']);
    expect(lines.filter((l) => l.at === 'start').map((l) => JSON.parse(l.stdin).file)).toEqual([
      'a.md',
      'b.md',
      'c.md',
    ]);

    const failing = setup({ exit: 2, out: '{"error":"x","status":404}' });
    const r2 = createTodoSkillRunner(failing.root, { env: failing.env });
    const [first, second] = await Promise.allSettled([
      r2.run({ kind: 'delete', id: 'a.md' }),
      r2.run({ kind: 'delete', id: 'b.md' }),
    ]);
    expect(first.status).toBe('rejected');
    expect(second.status).toBe('rejected');
    expect(readLog(failing.log).filter((l) => l.at === 'start')).toHaveLength(2);
  });
});

describe('findTodoSkill', () => {
  function skillDir(root: string, skill: string, script: string | null = FAKE_SCRIPT) {
    mkdirSync(join(root, '.claude', 'skills', skill, 'scripts'), { recursive: true });
    if (script !== null)
      writeFileSync(
        join(root, '.claude', 'skills', skill, 'scripts', skill === 'todo' ? 'todo.cjs' : 'tdsapp-todo.cjs'),
        script,
      );
  }

  it('is null when neither skill folder exists', async () => {
    expect(await findTodoSkill(tempDir('tba-empty-'))).toBeNull();
  });

  it('prefers tdsapp-todo and gives its script', async () => {
    const root = makeBrain(null);
    skillDir(root, 'todo');
    skillDir(root, 'tdsapp-todo');
    const found = await findTodoSkill(root);
    expect(found?.skill).toBe('tdsapp-todo');
    expect(found?.script).toBe(realpathSync(join(root, TODO_SCRIPT)));
  });

  it('uses todo when tdsapp-todo has no folder', async () => {
    const root = makeBrain(null);
    skillDir(root, 'todo');
    const found = await findTodoSkill(root);
    expect(found?.skill).toBe('todo');
    expect(found?.script).toBe(realpathSync(join(root, '.claude/skills/todo/scripts/todo.cjs')));
  });

  it('does not fall back to todo when tdsapp-todo is there without a script', async () => {
    const root = makeBrain(null);
    skillDir(root, 'todo');
    skillDir(root, 'tdsapp-todo', null);
    expect(await findTodoSkill(root)).toEqual({ skill: 'tdsapp-todo', script: null });
  });

  it("maps the script's exit 2 with status 409 to 'changed', with the plain message", async () => {
    const { root, env } = setup({ exit: 2, out: '{"error":"changed since read","status":409}' });
    const result = await codeOf(createTodoSkillRunner(root, { env }).run({ kind: 'delete', id: 'a.md' }));
    expect(result?.code).toBe('changed');
    expect(result?.message).toBe(TODO_CHANGE_MESSAGES.changed);
  });
});

describe('v0.4: scope, move and tick payloads', () => {
  const by = { slug: 'sam', name: 'Sam Example' };

  it('sends scope only when personal, so v0.3 payloads stay identical', () => {
    expect(scriptPayload({ kind: 'edit', id: 'a.md', title: 'T', scope: 'tds' })).toEqual({
      file: 'a.md',
      title: 'T',
      via: 'TDS Cortex',
    });
    expect(
      scriptPayload({ kind: 'edit', id: 'a.md', title: 'T', expect: EXPECT, scope: 'personal' }),
    ).toEqual({
      file: 'a.md',
      title: 'T',
      via: 'TDS Cortex',
      expect: EXPECT,
      scope: 'personal',
    });
    expect(scriptPayload({ kind: 'due', id: 'a.md', due: null, scope: 'personal' })).toEqual({
      file: 'a.md',
      due: '',
      via: 'TDS Cortex',
      scope: 'personal',
    });
    expect(scriptPayload({ kind: 'delete', id: 'a.md', scope: 'personal' }, by)).toEqual({
      file: 'a.md',
      via: 'TDS Cortex',
      by: 'sam',
      by_name: 'Sam Example',
      scope: 'personal',
    });
    expect(scriptPayload({ kind: 'add', title: 'T', due: null, assignee: 'sam', scope: 'personal' })).toEqual(
      { title: 'T', due: '', assignee: 'sam', via: 'TDS Cortex', scope: 'personal' },
    );
  });

  it('maps move and a personal tick', () => {
    expect(
      scriptPayload({ kind: 'move', id: 'a.md', scope: 'personal', to: 'tds', expect: EXPECT }, by),
    ).toEqual({
      file: 'a.md',
      scope: 'personal',
      to: 'tds',
      expect: EXPECT,
      by: 'sam',
      by_name: 'Sam Example',
      via: 'TDS Cortex',
    });
    expect(scriptPayload({ kind: 'tick', id: 'a.md', scope: 'personal', expect: EXPECT }, by)).toEqual({
      file: 'a.md',
      via: 'TDS Cortex',
      by: 'sam',
      by_name: 'Sam Example',
      expect: EXPECT,
      scope: 'personal',
    });
  });

  it("runs the right command and exposes the script's reply file", async () => {
    const { root, log, env } = setup({ out: '{"ok":true,"file":"a-2.md","moved":"todo/a-2.md"}' });
    const runner = createTodoSkillRunner(root, { env });
    const result = await runner.run({ kind: 'move', id: 'a.md', scope: 'personal', to: 'tds' }, by);
    expect(result).toEqual({ file: 'a-2.md' });
    expect(readLog(log)[0]?.argv.slice(1)).toEqual(['move']);
    await runner.run({ kind: 'tick', id: 'a.md', scope: 'personal', expect: EXPECT }, by);
    expect(
      readLog(log)
        .filter((c) => c.at === 'start')
        .map((c) => c.argv[1]),
    ).toEqual(['move', 'tick']);
  });
});

describe('capabilities probe', () => {
  const caps = (features: string[]) => ({ out: JSON.stringify({ version: '0.4', features }) });
  const starts = (log: string) => readLog(log).filter((c) => c.at === 'start');

  it("runs 'capabilities' with {} and returns the features", async () => {
    const { root, log, env } = setup(caps(['handover', 'scope']));
    const features = await createTodoSkillRunner(root, { env }).capabilities();
    expect(features).toEqual(['handover', 'scope']);
    expect(starts(log)).toHaveLength(1);
    expect(starts(log)[0]?.argv.slice(1)).toEqual(['capabilities']);
    expect(starts(log)[0]?.stdin).toBe('{}');
  });

  it('caches per script path and mtime, and asks again when the script changes', async () => {
    const { root, log, env } = setup(caps(['handover']));
    const runner = createTodoSkillRunner(root, { env });
    await runner.capabilities();
    await runner.capabilities();
    expect(starts(log)).toHaveLength(1);
    const script = join(root, TODO_SCRIPT);
    const later = new Date(Date.now() + 5000);
    utimesSync(script, later, later);
    await runner.capabilities();
    expect(starts(log)).toHaveLength(2);
  });

  it('treats unknown command (a v0.3 script) as none, and remembers that', async () => {
    const { root, log, env } = setup({ exit: 2, out: '{"ok":false,"status":400,"error":"unknown command"}' });
    const runner = createTodoSkillRunner(root, { env });
    expect(await runner.capabilities()).toEqual([]);
    expect(await runner.capabilities()).toEqual([]);
    expect(starts(log)).toHaveLength(1);
  });

  it('gives none on a crash or a bad reply, and asks again next time', async () => {
    const { root, log, env } = setup({ exit: 1, out: 'boom' });
    const runner = createTodoSkillRunner(root, { env });
    expect(await runner.capabilities()).toEqual([]);
    expect(await runner.capabilities()).toEqual([]);
    expect(starts(log)).toHaveLength(2);
  });

  it('gives none when there is no script', async () => {
    const root = makeBrain(null);
    expect(await createTodoSkillRunner(root).capabilities()).toEqual([]);
  });
});

describe('release 3: attach, detach, add body and edit keep_files payloads', () => {
  const EXPECT = 'b'.repeat(64);
  const by = { name: 'Sam Example', slug: 'sam-example' };

  it('sends file and path, with who, the app, expect and a personal scope', () => {
    expect(scriptPayload({ kind: 'attach', id: 'a.md', path: 'templates/x.md' }, by)).toEqual({
      file: 'a.md',
      path: 'templates/x.md',
      via: 'TDS Cortex',
      by: 'sam-example',
      by_name: 'Sam Example',
    });
    expect(
      scriptPayload({
        kind: 'detach',
        id: 'a.md',
        path: 'personal/files/x.pdf',
        expect: EXPECT,
        scope: 'personal',
      }),
    ).toEqual({
      file: 'a.md',
      path: 'personal/files/x.pdf',
      via: 'TDS Cortex',
      expect: EXPECT,
      scope: 'personal',
    });
  });

  it('adds keep_files to edit only when asked, and body to add only when there are details', () => {
    expect(
      scriptPayload({ kind: 'edit', id: 'a.md', title: 'T', details: 'D' }, undefined, { keepFiles: true }),
    ).toEqual({ file: 'a.md', title: 'T', body: 'D', keep_files: true, via: 'TDS Cortex' });
    expect(scriptPayload({ kind: 'edit', id: 'a.md', title: 'T' })).toEqual({
      file: 'a.md',
      title: 'T',
      via: 'TDS Cortex',
    });
    expect(scriptPayload({ kind: 'add', title: 'T', due: null, assignee: 'jo', details: 'D' })).toMatchObject(
      {
        body: 'D',
      },
    );
    expect(
      scriptPayload({ kind: 'add', title: 'T', due: null, assignee: 'jo', details: '' }),
    ).not.toHaveProperty('body');
    expect(scriptPayload({ kind: 'add', title: 'T', due: null, assignee: null, details: 'D' })).toMatchObject(
      {
        open: true,
        body: 'D',
      },
    );
  });
});

describe('v0.6: project, add with a project and move with dropProject (projects R1)', () => {
  const EXPECT = 'c'.repeat(64);
  const by = { name: 'Sam Example', slug: 'sam-example' };

  it('sends the project action with all three fields, empty for none', () => {
    expect(
      scriptPayload({
        kind: 'project',
        id: 'a.md',
        client: 'acme',
        project: 'acme/website',
        stage: 'Build',
        expect: EXPECT,
      }),
    ).toEqual({
      file: 'a.md',
      client: 'acme',
      project: 'acme/website',
      stage: 'Build',
      via: 'TDS Cortex',
      expect: EXPECT,
    });
    expect(
      scriptPayload({
        kind: 'project',
        id: 'a.md',
        scope: 'personal',
        client: null,
        project: null,
        stage: null,
      }),
    ).toEqual({ file: 'a.md', client: '', project: '', stage: '', via: 'TDS Cortex', scope: 'personal' });
  });

  it('adds project fields to add only when set, so an add without them is unchanged', () => {
    const plain = scriptPayload({ kind: 'add', title: 'T', due: null, assignee: 'jo' });
    expect(
      scriptPayload({ kind: 'add', title: 'T', due: null, assignee: 'jo', client: null, project: null }),
    ).toEqual(plain);
    expect(
      scriptPayload({
        kind: 'add',
        title: 'T',
        due: null,
        assignee: 'jo',
        client: 'acme',
        project: 'acme/x',
        stage: 'S',
      }),
    ).toEqual({ ...plain, client: 'acme', project: 'acme/x', stage: 'S' });
  });

  it('sends dropProject on a move only when it is true', () => {
    const move = { kind: 'move', id: 'a.md', scope: 'personal', to: 'tds' } as const;
    expect(scriptPayload(move, by)).not.toHaveProperty('dropProject');
    expect(scriptPayload({ ...move, dropProject: true as const }, by)).toMatchObject({ dropProject: true });
  });

  it("runs the 'project' command, and maps the script's 403 to not-allowed with the privacy message", async () => {
    const ok = setup();
    const runner = createTodoSkillRunner(ok.root, { env: ok.env });
    await runner.run({ kind: 'project', id: 'a.md', client: 'acme', project: 'acme/x', stage: null });
    expect(readLog(ok.log)[0]?.argv.slice(1)).toEqual(['project']);
    const refused = setup({
      exit: 2,
      out: '{"error":"a team task can\'t be in a personal project","status":403}\n',
    });
    expect(
      await codeOf(
        createTodoSkillRunner(refused.root, { env: refused.env }).run({
          kind: 'project',
          id: 'a.md',
          client: null,
          project: 'personal/jev',
          stage: null,
        }),
      ),
    ).toEqual({ code: 'not-allowed', message: TODO_PRIVATE_PROJECT_MESSAGE });
  });

  it("maps a 403 about a personal project's file to the file message", async () => {
    const refused = setup({
      exit: 2,
      out: '{"error":"a team task can\'t link a file from a personal project","status":403}\n',
    });
    expect(
      await codeOf(
        createTodoSkillRunner(refused.root, { env: refused.env }).run({
          kind: 'attach',
          id: 'a.md',
          path: 'personal/projects/jev/plan.md',
        } as never),
      ),
    ).toEqual({ code: 'not-allowed', message: TODO_PRIVATE_FILE_MESSAGE });
  });
});

describe('0.7: update, link, unlink, note and back payloads (task updates)', () => {
  const EXPECT = 'd'.repeat(64);
  const by = { name: 'Sam Example', slug: 'sam-example' };

  it('maps update, link and unlink, with who and through which tool', () => {
    expect(scriptPayload({ kind: 'update', id: 'a.md', text: 'Sent it.', expect: EXPECT }, by)).toEqual({
      file: 'a.md',
      text: 'Sent it.',
      via: 'TDS Cortex',
      by: 'sam-example',
      by_name: 'Sam Example',
      expect: EXPECT,
    });
    expect(
      scriptPayload(
        { kind: 'link', id: 'a.md', url: 'https://example.com/a', name: 'Quote', scope: 'personal' },
        by,
      ),
    ).toEqual({
      file: 'a.md',
      url: 'https://example.com/a',
      name: 'Quote',
      via: 'TDS Cortex',
      by: 'sam-example',
      by_name: 'Sam Example',
      scope: 'personal',
    });
    expect(scriptPayload({ kind: 'link', id: 'a.md', url: 'https://example.com/a' })).toEqual({
      file: 'a.md',
      url: 'https://example.com/a',
      via: 'TDS Cortex',
    });
    expect(scriptPayload({ kind: 'unlink', id: 'a.md', url: 'https://example.com/a' }, by)).toEqual({
      file: 'a.md',
      url: 'https://example.com/a',
      via: 'TDS Cortex',
      by: 'sam-example',
      by_name: 'Sam Example',
    });
  });

  it('adds note and back to assignee, and note to tick, only when set', () => {
    expect(scriptPayload({ kind: 'assignee', id: 'a.md', assignee: 'jo-owner' })).toEqual({
      file: 'a.md',
      assignee: 'jo-owner',
      via: 'TDS Cortex',
    });
    expect(
      scriptPayload(
        { kind: 'assignee', id: 'a.md', assignee: 'jo-owner', note: 'Done my part.', back: true },
        by,
      ),
    ).toEqual({
      file: 'a.md',
      assignee: 'jo-owner',
      via: 'TDS Cortex',
      note: 'Done my part.',
      back: true,
      by: 'sam-example',
      by_name: 'Sam Example',
    });
    expect(scriptPayload({ kind: 'tick', id: 'a.md', scope: 'tds', note: 'All done.' }, by)).toEqual({
      file: 'a.md',
      via: 'TDS Cortex',
      note: 'All done.',
      by: 'sam-example',
      by_name: 'Sam Example',
    });
    expect(scriptPayload({ kind: 'tick', id: 'a.md', scope: 'tds' })).toEqual({
      file: 'a.md',
      via: 'TDS Cortex',
    });
  });

  it('sends by, by_name and via on every command that logs a change', () => {
    const actions: TodoAction[] = [
      { kind: 'due', id: 'a.md', due: null },
      { kind: 'edit', id: 'a.md', title: 'T' },
      { kind: 'attach', id: 'a.md', path: 'clients/acme/files/a.pdf' },
      { kind: 'detach', id: 'a.md', path: 'clients/acme/files/a.pdf' },
      { kind: 'project', id: 'a.md', client: null, project: null, stage: null },
    ];
    for (const a of actions)
      expect(scriptPayload(a, by), a.kind).toMatchObject({
        by: 'sam-example',
        by_name: 'Sam Example',
        via: 'TDS Cortex',
      });
  });
});

describe('R2: urgent and add with urgent payloads (project picking R2, decision 3)', () => {
  const EXPECT = 'e'.repeat(64);
  const by = { name: 'Sam Example', slug: 'sam-example' };

  it('sends urgent as a boolean with the log fields, expect and a personal scope', () => {
    expect(scriptPayload({ kind: 'urgent', id: 'a.md', urgent: true, expect: EXPECT }, by)).toEqual({
      file: 'a.md',
      urgent: true,
      via: 'TDS Cortex',
      by: 'sam-example',
      by_name: 'Sam Example',
      expect: EXPECT,
    });
    expect(scriptPayload({ kind: 'urgent', id: 'a.md', urgent: false, scope: 'personal' })).toEqual({
      file: 'a.md',
      urgent: false,
      via: 'TDS Cortex',
      scope: 'personal',
    });
  });

  it('adds urgent to add only when it is true, so an add without it is unchanged', () => {
    const plain = scriptPayload({ kind: 'add', title: 'T', due: null, assignee: 'jo' });
    expect(scriptPayload({ kind: 'add', title: 'T', due: null, assignee: 'jo', urgent: true })).toEqual({
      ...plain,
      urgent: true,
    });
    expect(scriptPayload({ kind: 'add', title: 'T', due: null, assignee: null, urgent: true })).toMatchObject(
      {
        open: true,
        urgent: true,
      },
    );
  });

  it("runs the 'urgent' command", async () => {
    const ok = setup();
    await createTodoSkillRunner(ok.root, { env: ok.env }).run({ kind: 'urgent', id: 'a.md', urgent: true });
    expect(readLog(ok.log)[0]?.argv.slice(1)).toEqual(['urgent']);
  });
});
