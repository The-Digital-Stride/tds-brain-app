import { describe, expect, it } from 'vitest';
import type { Identity, TeamTodo } from '../../shared/contract.ts';
import type { ProjectCard } from '../../shared/projects-contract.ts';
import { createTaskFacts } from './task-facts.ts';

const ME = {
  name: 'Sam Example',
  slug: 'sam-example',
  email: null,
  role: 'scout',
  knownMember: true,
} as Identity;
const KEY = 'acme-heating/boiler-quote-pack';

const todo = (projectMatch?: TeamTodo['projectMatch']) =>
  ({ id: '20261101-quote.md', title: 'Send the quote', projectMatch }) as unknown as TeamTodo;

const index = (cards: Record<string, { space: string; archived: boolean }>) =>
  ({ byKey: (k: string) => cards[k] ?? null }) as unknown as { byKey(key: string): ProjectCard | null };

function facts(opts: {
  task?: TeamTodo | null | Error;
  cards?: Record<string, { space: string; archived: boolean }>;
  noReader?: boolean;
}) {
  const seen: Array<[string, Identity]> = [];
  const run = createTaskFacts({
    brain: {
      identity: async () => ME,
      ...(opts.noReader
        ? {}
        : {
            teamTodo: async (id, who) => {
              seen.push([id, who]);
              if (opts.task instanceof Error) throw opts.task;
              return opts.task ?? null;
            },
          }),
      projectsIndex: async () => index(opts.cards ?? {}),
    },
  });
  return { run, seen };
}

const LIVE = { [KEY]: { space: 'client', archived: false } };

describe('createTaskFacts', () => {
  it('gives the title and the project for a key match, reading as the caller', async () => {
    const { run, seen } = facts({ task: todo({ how: 'key', key: KEY }), cards: LIVE });
    expect(await run('20261101-quote.md')).toEqual({ title: 'Send the quote', project: KEY });
    expect(seen).toEqual([['20261101-quote.md', ME]]);
  });

  it('gives the project for a legacy match', async () => {
    const { run } = facts({ task: todo({ how: 'legacy', key: KEY }), cards: LIVE });
    expect((await run('x.md'))?.project).toBe(KEY);
  });

  it('has no project for a loose label, no match, a personal or archived card, or a missing card', async () => {
    const cases: Array<[TeamTodo, Record<string, { space: string; archived: boolean }>]> = [
      [todo({ how: 'loose', label: 'Something' }), LIVE],
      [todo(undefined), LIVE],
      [todo({ how: 'key', key: KEY }), { [KEY]: { space: 'personal', archived: false } }],
      [todo({ how: 'key', key: KEY }), { [KEY]: { space: 'client', archived: true } }],
      [todo({ how: 'key', key: KEY }), {}],
    ];
    for (const [task, cards] of cases) {
      expect(await facts({ task, cards }).run('x.md')).toEqual({ title: 'Send the quote', project: null });
    }
  });

  it('is null for a task the reader hides, a missing reader, and a throw', async () => {
    expect(await facts({ task: null, cards: LIVE }).run('x.md')).toBeNull();
    expect(await facts({ noReader: true, cards: LIVE }).run('x.md')).toBeNull();
    expect(await facts({ task: new Error('boom'), cards: LIVE }).run('x.md')).toBeNull();
  });
});
