// v0.8 of the `tdsapp-todo` script (plan docs/plans/2026-12-04-project-picking-r2.md, decision 3 and overseer B1,
// B2, S9; contract docs/plans/2026-12-04-project-picking-r2-contract.ts): the `urgent` action, `add` with
// `urgent: true`, the "urgent" capability, and every other command keeping the line.
// Each case runs the real script against a throwaway brain. This stays in the app repo.
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseFrontmatter } from '../../../server/brain/frontmatter.ts';
import { TODO_URGENT_CAPABILITY } from '../../../shared/contract.ts';
import { parseTodoUpdates } from '../../../shared/todo-updates.ts';
import { type Brain, makeBrain } from './helpers.ts';

const require = createRequire(import.meta.url);
const workbench = require('../test-fixtures/workbench-parser.cjs') as {
  parseFrontmatter(content: string): { frontmatter: Record<string, string>; body: string };
};
const reminders = require('../test-fixtures/reminders-sync-parser.cjs') as {
  parse(content: string): { fm: Record<string, string> };
  titleOf(content: string, file: string): string;
};

const clock = { NODE_ENV: 'test', TDSAPP_TODO_TEST_NOW: '2026-12-04T14:05:00Z' };
const APP = { by: 'sam-example', by_name: 'Sam Example', via: 'TDS Cortex' };
const NOW = '4 Dec 2026, 14:05 UK';

const TASK = [
  '---',
  'assignee: sam-example',
  'title: Send the quote',
  'created: 2026-11-01',
  'source: added with the todo skill',
  '---',
  '',
  'Ring the client.',
  '',
].join('\n');
const URGENT = TASK.replace(
  'source: added with the todo skill\n',
  'source: added with the todo skill\nurgent: true\n',
);

let b: Brain;
beforeEach(() => {
  b = makeBrain();
});
afterEach(() => b.remove());

const run = (command: string, input: Record<string, unknown>) => b.run(command, input, clock);
const mark = (urgent: unknown, extra: Record<string, unknown> = {}) =>
  run('urgent', { file: 'a.md', urgent, ...APP, ...extra });
const entries = (rel = 'todo/a.md') => parseTodoUpdates(b.raw(rel)).entries;
const urgentOf = (rel: string) => {
  const v = parseFrontmatter(b.raw(rel)).data.urgent;
  return typeof v === 'string' && v.trim().toLowerCase() === 'true';
};

describe('v0.8: capabilities', () => {
  it('lists "urgent", version 0.8', () => {
    const r = run('capabilities', {});
    expect(r.json.version).toBe('0.8');
    expect(TODO_URGENT_CAPABILITY).toBe('urgent');
    expect(r.json.features).toEqual(expect.arrayContaining([TODO_URGENT_CAPABILITY, 'updates-v1']));
  });
});

describe('v0.8: urgent', () => {
  beforeEach(() => b.put('todo/a.md', TASK));

  it('sets the line before the closing ---, every other byte kept, and logs "marked it urgent"', () => {
    expect(mark(true)).toEqual({ code: 0, json: { ok: true, file: 'a.md', urgent: true } });
    expect(b.read('todo/a.md')).toBe(URGENT);
    expect(entries()).toEqual([
      expect.objectContaining({
        kind: 'auto',
        by: 'sam-example',
        text: 'marked it urgent',
        via: 'TDS Cortex',
        action: 'urgent',
      }),
    ]);
    expect(b.raw('todo/a.md')).toContain(
      `- ${NOW}: Sam Example (sam-example) marked it urgent (TDS Cortex).`,
    );
  });

  it('removes the line and logs "removed the urgent mark"', () => {
    b.put('todo/a.md', URGENT);
    expect(mark(false)).toEqual({ code: 0, json: { ok: true, file: 'a.md', urgent: false } });
    expect(b.read('todo/a.md')).toBe(TASK);
    expect(entries().map((e) => [e.text, e.action])).toEqual([['removed the urgent mark', 'urgent']]);
  });

  it('writes nothing when nothing changes (already urgent, already not urgent, or another value)', () => {
    b.put('todo/a.md', URGENT);
    let before = b.sha('todo/a.md');
    expect(mark(true).json).toEqual({ ok: true, file: 'a.md', urgent: true });
    expect(b.sha('todo/a.md')).toBe(before);
    b.put('todo/a.md', TASK);
    before = b.sha('todo/a.md');
    expect(mark(false).code).toBe(0);
    expect(b.sha('todo/a.md')).toBe(before);
    // Anything but "true" reads as not urgent, so clearing it changes nothing.
    b.put('todo/a.md', TASK.replace('created: 2026-11-01\n', 'created: 2026-11-01\nurgent: yes\n'));
    before = b.sha('todo/a.md');
    expect(mark(false).code).toBe(0);
    expect(b.sha('todo/a.md')).toBe(before);
  });

  it('takes off hand-written forms the app reads as urgent (space before the colon, value on the next line, block scalar)', () => {
    const forms = [
      TASK.replace(
        'source: added with the todo skill\n',
        'source: added with the todo skill\nurgent : true\n',
      ),
      TASK.replace(
        'source: added with the todo skill\n',
        'source: added with the todo skill\nurgent:\n  true\n',
      ),
      TASK.replace(
        'source: added with the todo skill\n',
        'source: added with the todo skill\nurgent: |\n  true\n',
      ),
    ];
    for (const text of forms) {
      b.put('todo/a.md', text);
      expect(urgentOf('todo/a.md')).toBe(true);
      expect(mark(false).json).toMatchObject({ ok: true, urgent: false });
      expect(urgentOf('todo/a.md')).toBe(false);
      expect(entries().map((e) => e.text)).toEqual(['removed the urgent mark']);
      expect(b.read('todo/a.md')).toBe(TASK);
    }
  });

  it('takes the mark off when a hand-written true follows a plain false (the app reads the last copy)', () => {
    b.put(
      'todo/a.md',
      TASK.replace(
        'source: added with the todo skill\n',
        'source: added with the todo skill\nurgent: false\nurgent : true\n',
      ),
    );
    expect(urgentOf('todo/a.md')).toBe(true);
    mark(false);
    expect(urgentOf('todo/a.md')).toBe(false);
  });

  it('reads "true" in any case and in quotes as urgent', () => {
    for (const value of ['TRUE', '"true"', "'True'"]) {
      b.put('todo/a.md', TASK.replace('created: 2026-11-01\n', `created: 2026-11-01\nurgent: ${value}\n`));
      const before = b.sha('todo/a.md');
      expect(mark(true).code, value).toBe(0);
      expect(b.sha('todo/a.md'), value).toBe(before);
    }
  });

  it('refuses a stale expect (409) and takes the right one, as BCR-01', () => {
    expect(mark(true, { expect: 'f'.repeat(64) })).toEqual({
      code: 2,
      json: { error: 'changed since read', status: 409 },
    });
    expect(b.raw('todo/a.md')).toBe(TASK);
    expect(mark(true, { expect: b.sha('todo/a.md') }).code).toBe(0);
    expect(urgentOf('todo/a.md')).toBe(true);
  });

  it('refuses a value that is not true or false, and a missing to-do', () => {
    for (const value of [undefined, 'true', 1, null, 'yes']) {
      expect(mark(value).json.status, JSON.stringify(value)).toBe(400);
    }
    expect(b.raw('todo/a.md')).toBe(TASK);
    expect(run('urgent', { file: 'nope.md', urgent: true }).json.status).toBe(404);
  });

  it('works in personal/todo/, and the entry names nothing', () => {
    b.put('personal/todo/a.md', TASK);
    expect(mark(true, { scope: 'personal' }).code).toBe(0);
    expect(urgentOf('personal/todo/a.md')).toBe(true);
    expect(entries('personal/todo/a.md').map((e) => e.text)).toEqual(['marked it urgent']);
  });

  it('adds a frontmatter block when there is none, and keeps CRLF and a byte order mark', () => {
    b.put('todo/a.md', '# Plain\n');
    expect(mark(true).code).toBe(0);
    expect(b.read('todo/a.md')).toBe('---\nurgent: true\n---\n\n# Plain\n');
    b.put('todo/a.md', `\u{FEFF}${TASK.replace(/\n/g, '\r\n')}`);
    expect(mark(true).code).toBe(0);
    expect(b.read('todo/a.md')).toBe(`\u{FEFF}${URGENT.replace(/\n/g, '\r\n')}`);
  });
});

describe('v0.8: a union merge that doubled the key reads the last copy, and a write leaves one', () => {
  const doubled = (first: string, last: string) =>
    TASK.replace('created: 2026-11-01\n', `created: 2026-11-01\nurgent: ${first}\nurgent: ${last}\n`);

  it('true then false: not urgent, so marking it writes one line', () => {
    b.put('todo/a.md', doubled('true', 'false'));
    expect(urgentOf('todo/a.md')).toBe(false);
    expect(mark(true).code).toBe(0);
    expect(b.raw('todo/a.md').match(/^urgent:.*$/gm)).toEqual(['urgent: true']);
    expect(entries().map((e) => e.text)).toEqual(['marked it urgent']);
  });

  it('false then true: urgent, so marking it again writes nothing and clearing removes both', () => {
    b.put('todo/a.md', doubled('false', 'true'));
    expect(urgentOf('todo/a.md')).toBe(true);
    const before = b.sha('todo/a.md');
    expect(mark(true).code).toBe(0);
    expect(b.sha('todo/a.md')).toBe(before);
    expect(mark(false).code).toBe(0);
    expect(b.raw('todo/a.md')).not.toMatch(/^urgent:/m);
    expect(entries().map((e) => e.text)).toEqual(['removed the urgent mark']);
  });
});

describe('v0.8: add with urgent', () => {
  it('writes urgent: true after the project lines, and nothing for false or absent', () => {
    b.folder('clients/acme/projects/website');
    const r = run('add', { title: 'Hot one', urgent: true, client: 'acme', project: 'acme/website' });
    expect(r.code).toBe(0);
    const text = b.raw(`todo/${r.json.file}`);
    expect(text).toContain('\nclient: acme\nproject: acme/website\nurgent: true\nsource: ');
    expect(text).not.toContain('## Updates');
    for (const input of [{ title: 'Calm one', urgent: false }, { title: 'Plain one' }]) {
      const plain = run('add', input);
      expect(plain.code).toBe(0);
      expect(b.raw(`todo/${plain.json.file}`)).not.toMatch(/^urgent:/m);
    }
  });

  it('refuses a value that is not true or false', () => {
    for (const urgent of ['true', 1, null]) {
      expect(run('add', { title: 'Bad', urgent }).json.status, JSON.stringify(urgent)).toBe(400);
    }
  });
});

describe('v0.8 (overseer S9): every other command keeps urgent: true', () => {
  beforeEach(() => {
    b.put('clients/acme/files/q.pdf', 'x');
    b.folder('clients/acme/projects/website');
    b.folder('personal/projects/jev');
    b.put('todo/a.md', URGENT);
  });

  it('edit, due, project, attach, link, update and a pass-on', () => {
    const steps: [string, Record<string, unknown>][] = [
      ['edit', { title: 'Send the quote today', body: 'Ring them first.' }],
      ['edit', { title: 'Send the quote today', body: 'Ring them.', keep_files: true }],
      ['due', { due: '2026-12-01' }],
      ['project', { client: 'acme', project: 'acme/website', stage: 'Build' }],
      ['project', { client: null, project: null, stage: null }],
      ['attach', { path: 'clients/acme/files/q.pdf' }],
      ['link', { url: 'https://example.com/a', name: 'Spec' }],
      ['update', { text: 'Rang them.' }],
      ['assignee', { assignee: 'ben-mcadam', note: 'Yours now' }],
    ];
    for (const [command, input] of steps) {
      expect(run(command, { file: 'a.md', ...input, ...APP }).code, command).toBe(0);
      expect(urgentOf('todo/a.md'), command).toBe(true);
      expect(b.raw('todo/a.md').match(/^urgent:.*$/gm), command).toEqual(['urgent: true']);
    }
  });

  it('move both ways (dropProject too) and tick', () => {
    expect(run('move', { file: 'a.md', to: 'personal', ...APP }).code).toBe(0);
    expect(urgentOf('personal/todo/a.md')).toBe(true);
    expect(
      run('project', { file: 'a.md', scope: 'personal', client: null, project: 'personal/jev', stage: null })
        .code,
    ).toBe(0);
    expect(run('move', { file: 'a.md', scope: 'personal', to: 'tds', dropProject: true, ...APP }).code).toBe(
      0,
    );
    expect(urgentOf('todo/a.md')).toBe(true);
    expect(run('tick', { file: 'a.md', ...APP }).code).toBe(0);
    expect(urgentOf('todo/done/a.md')).toBe(true);
  });
});

describe('v0.8: the Workbench and the Reminders sync still read the same', () => {
  it('title, due and assignee, with the urgent line in the frontmatter', () => {
    b.put('todo/a.md', TASK.replace('created: 2026-11-01\n', 'created: 2026-11-01\ndue: 2026-12-01\n'));
    expect(mark(true).code).toBe(0);
    const text = b.raw('todo/a.md');
    expect(workbench.parseFrontmatter(text).frontmatter).toMatchObject({
      title: 'Send the quote',
      due: '2026-12-01',
      assignee: 'sam-example',
    });
    expect(reminders.titleOf(text, 'a.md')).toBe('Send the quote');
    expect(reminders.parse(text).fm).toMatchObject({ due: '2026-12-01', assignee: 'sam-example' });
    expect(workbench.parseFrontmatter(text).body.startsWith('Ring the client.')).toBe(true);
  });
});
