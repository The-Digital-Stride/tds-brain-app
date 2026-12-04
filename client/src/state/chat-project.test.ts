import { describe, expect, it } from 'vitest';
import {
  AUTO,
  type ChatScopeInput,
  chatPlaceOptions,
  chatPlaceWords,
  chatScope,
  decodePlace,
  encodePlace,
  NO_PROJECT,
  NONE,
  projectChatPlace,
  projectIfClientMatches,
  todoChatProject,
} from './chat-project.ts';
import type { WorkingOn } from './working-on.ts';

const cards = [
  {
    key: 'acme/site',
    space: 'client' as const,
    slug: 'site',
    client: 'acme',
    title: 'Site',
    archived: false,
  },
  { key: 'acme/old', space: 'client' as const, slug: 'old', client: 'acme', title: 'Old', archived: true },
  {
    key: 'personal/diary',
    space: 'personal' as const,
    slug: 'diary',
    client: null,
    title: 'Diary',
    archived: false,
  },
];
const clients = [{ slug: 'acme', name: 'Acme Heating' }];

describe('chat project helpers', () => {
  it("a task's project is its matched key when that is a live card", () => {
    expect(todoChatProject({ projectMatch: { how: 'key', key: 'acme/site' } as never }, cards)).toBe(
      'acme/site',
    );
    expect(todoChatProject({ projectMatch: { how: 'key', key: 'acme/old' } as never }, cards)).toBeNull();
    expect(todoChatProject({ projectMatch: { how: 'none' } }, cards)).toBeNull();
    expect(todoChatProject({}, undefined)).toBeNull();
  });
  it('a project page opens a chat with its key and client; personal has none', () => {
    expect(projectChatPlace(cards[0] as never, clients)).toEqual({ project: 'acme/site', client: 'acme' });
    expect(projectChatPlace(cards[2] as never, clients)).toEqual({ project: 'personal/diary', client: null });
  });
  it('the project goes only while the client still matches', () => {
    expect(projectIfClientMatches('acme/site', cards, clients, 'acme')).toBe('acme/site');
    expect(projectIfClientMatches('acme/site', cards, clients, 'other')).toBeNull();
    expect(projectIfClientMatches('acme/site', cards, clients, null)).toBeNull();
    expect(projectIfClientMatches('personal/diary', cards, clients, null)).toBe('personal/diary');
    expect(projectIfClientMatches('acme/old', cards, clients, 'acme')).toBeNull();
    expect(projectIfClientMatches('acme/site', undefined, clients, 'acme')).toBeNull();
  });
  it('the Chats drawer words', () => {
    expect(chatPlaceWords('acme', 'acme/site', clients, cards)).toBe('Acme Heating · Site');
    expect(chatPlaceWords('acme', null, clients, cards)).toBe('Acme Heating');
    expect(chatPlaceWords(null, 'personal/diary', clients, cards)).toBe('Diary');
    expect(chatPlaceWords(null, null, clients, cards)).toBe('');
    expect(chatPlaceWords('acme', 'acme/gone', clients, cards)).toBe('Acme Heating');
  });

  it('finds a project that moved by its old key, under its client now', () => {
    const moved = [
      { key: 'north/site', slug: 'site', title: 'Site', client: 'north', movedFrom: ['acme/site'] },
    ];
    const both = [...clients, { slug: 'north', name: 'Northwind' }];
    expect(chatPlaceWords('acme', 'acme/site', both, moved)).toBe('Northwind · Site');
  });

  it("keeps my own live project when a teammate's moved card lists the same key", () => {
    const list = [
      { key: 'north/site', slug: 'site', title: 'North site', client: 'north', movedFrom: ['personal/site'] },
      { key: 'personal/site', slug: 'site', title: 'My site', client: null },
    ];
    const both = [...clients, { slug: 'north', name: 'Northwind' }];
    expect(chatPlaceWords(null, 'personal/site', both, list)).toBe('My site');
  });
});

describe('ChatPlaceValue encode and decode', () => {
  const both = [...clients, { slug: 'north', name: 'Northwind' }];
  it('encodes Auto, No client, a client and a project', () => {
    expect(encodePlace({ project: NO_PROJECT, client: AUTO })).toBe('@auto');
    expect(encodePlace({ project: NO_PROJECT, client: NONE })).toBe('@none');
    expect(encodePlace({ project: NO_PROJECT, client: 'acme' })).toBe('client:acme');
    expect(encodePlace({ project: 'acme/site', client: 'acme' })).toBe('project:acme/site');
    expect(encodePlace({ project: 'personal/diary', client: NONE })).toBe('project:personal/diary');
  });
  it('decodes them back, a project bringing its own client (No client when personal)', () => {
    expect(decodePlace('@auto', cards, both)).toEqual({ project: NO_PROJECT, client: AUTO });
    expect(decodePlace('@none', cards, both)).toEqual({ project: NO_PROJECT, client: NONE });
    expect(decodePlace('client:north', cards, both)).toEqual({ project: NO_PROJECT, client: 'north' });
    expect(decodePlace('project:acme/site', cards, both)).toEqual({ project: 'acme/site', client: 'acme' });
    expect(decodePlace('project:personal/diary', cards, both)).toEqual({
      project: 'personal/diary',
      client: NONE,
    });
  });
  it('round-trips every live pair', () => {
    for (const picks of [
      { project: NO_PROJECT, client: AUTO },
      { project: NO_PROJECT, client: NONE },
      { project: NO_PROJECT, client: 'acme' },
      { project: 'acme/site' as const, client: 'acme' },
      { project: 'personal/diary' as const, client: NONE },
    ]) {
      expect(decodePlace(encodePlace(picks), cards, both)).toEqual(picks);
    }
  });
  it('an archived, unknown or malformed value is not a place', () => {
    expect(decodePlace('project:acme/old', cards, both)).toBeNull();
    expect(decodePlace('project:x/y', cards, both)).toBeNull();
    expect(decodePlace('project:acme/site', undefined, both)).toBeNull();
    expect(decodePlace('client:', cards, both)).toBeNull();
    expect(decodePlace('nonsense', cards, both)).toBeNull();
    expect(decodePlace('', cards, both)).toBeNull();
  });
});

describe('chatPlaceOptions', () => {
  const two = [
    { slug: 'acme', name: 'Acme Heating', aliases: ['AH'] },
    { slug: 'north', name: 'Northwind' },
  ];
  const list = [
    ...cards,
    {
      key: 'acme/rebuild',
      space: 'client' as const,
      slug: 'rebuild',
      client: 'acme',
      title: 'Rebuild',
      archived: false,
      visibility: 'restricted' as const,
    },
  ];
  it('Auto, No client, then a heading per client: "No project" first, then its projects by title', () => {
    const o = chatPlaceOptions(list, two);
    expect(o.map((x) => [x.value, x.label, x.group, x.display])).toEqual([
      ['@auto', 'Auto', undefined, undefined],
      ['@none', 'No client', undefined, undefined],
      ['client:acme', 'No project', 'Acme Heating', 'Acme Heating'],
      ['project:acme/site', 'Site', 'Acme Heating', 'Acme Heating · Site'],
      ['project:acme/rebuild', 'Rebuild', 'Acme Heating', 'Acme Heating · Rebuild'],
      ['client:north', 'No project', 'Northwind', 'Northwind'],
      ['project:personal/diary', 'Diary', 'My projects', 'My projects · Diary'],
    ]);
  });
  it('offers open projects only, but keeps the chosen one (finished, not archived)', () => {
    const withDone = [
      ...list,
      {
        key: 'acme/done',
        space: 'client' as const,
        slug: 'done',
        client: 'acme',
        title: 'Done',
        archived: false,
        status: 'done' as const,
      },
    ];
    expect(chatPlaceOptions(withDone, two).some((x) => x.value === 'project:acme/done')).toBe(false);
    expect(chatPlaceOptions(withDone, two, 'acme/done').some((x) => x.value === 'project:acme/done')).toBe(
      true,
    );
    expect(decodePlace('project:acme/done', withDone, two)).toMatchObject({ project: 'acme/done' });
  });
  it('a client name finds its projects and its "No project" row', () => {
    const o = chatPlaceOptions(list, two);
    expect(o.find((x) => x.value === 'client:acme')?.terms).toContain('Acme Heating');
    expect(o.find((x) => x.value === 'project:acme/site')?.terms).toContain('Acme Heating');
  });
  it('the fixed choices have no group; personal projects sit under "My projects"', () => {
    const o = chatPlaceOptions(list, two);
    expect(o[0]?.group).toBeUndefined();
    expect(o[1]?.group).toBeUndefined();
    expect(o.find((x) => x.value === 'project:personal/diary')?.group).toBe('My projects');
    expect(o.find((x) => x.value === 'project:acme/site')?.group).toBe('Acme Heating');
  });
  it('an archived project is not offered; a restricted one carries its badge; aliases find a client', () => {
    const o = chatPlaceOptions(list, two);
    expect(o.some((x) => x.value === 'project:acme/old')).toBe(false);
    expect(o.find((x) => x.value === 'project:acme/rebuild')?.restricted).toBe(true);
    expect(o.find((x) => x.value === 'client:acme')?.terms).toContain('AH');
  });
  it('a project whose client is not in the list is offered as No client, by its own name', () => {
    const orphan = [
      { key: 'zed/site', space: 'client' as const, slug: 'site', client: 'zed', title: 'Z', archived: false },
    ];
    const o = chatPlaceOptions(orphan, two);
    expect(o.find((x) => x.value === 'project:zed/site')).toMatchObject({
      label: 'Z',
      group: 'Other projects',
    });
  });
  it('no projects yet: just Auto, No client and the clients', () => {
    expect(chatPlaceOptions(undefined, two).map((x) => x.value)).toEqual([
      '@auto',
      '@none',
      'client:acme',
      'client:north',
    ]);
  });
});

describe('chatScope', () => {
  const both = [...clients, { slug: 'north' }];
  const off: WorkingOn = { client: '', project: '' };
  const base: ChatScopeInput = {
    presetProject: null,
    presetClient: undefined,
    workingOn: off,
    picks: undefined,
    cards,
    clients: both,
  };
  const scope = (over: Partial<ChatScopeInput>) => chatScope({ ...base, ...over });

  it('nothing set: Auto, no project, from no one', () => {
    const v = scope({});
    expect(v).toMatchObject({ project: NO_PROJECT, client: AUTO, value: '@auto', source: 'default' });
    expect(v.projectFor('acme')).toBeNull();
  });

  // Working on seeds the box.
  it('Working on a client alone starts the chat on that client, with no project', () => {
    const v = scope({ workingOn: { client: 'client:acme', project: '' } });
    expect(v).toMatchObject({
      project: NO_PROJECT,
      client: 'acme',
      value: 'client:acme',
      source: 'working-on',
    });
    expect(v.projectFor('acme')).toBeNull();
  });
  it('Working on a client and a project starts the chat on that pair', () => {
    const v = scope({ workingOn: { client: 'client:acme', project: 'acme/site' } });
    expect(v).toMatchObject({ project: 'acme/site', client: 'acme', value: 'project:acme/site' });
    expect(v.source).toBe('working-on');
    expect(v.projectFor('acme')).toBe('acme/site');
    expect(v.projectFor('north')).toBeNull();
  });
  it('Working on a personal project is No client with the project', () => {
    const v = scope({ workingOn: { client: 'personal', project: 'personal/diary' } });
    expect(v).toMatchObject({ project: 'personal/diary', client: NONE });
    expect(v.projectFor(null)).toBe('personal/diary');
  });
  it('a Working on client or project the lists do not know falls back to what it can', () => {
    expect(scope({ workingOn: { client: 'client:gone', project: '' }, clients })).toMatchObject({
      client: AUTO,
    });
    // An archived project: the client alone.
    expect(scope({ workingOn: { client: 'client:acme', project: 'acme/old' } })).toMatchObject({
      project: NO_PROJECT,
      client: 'acme',
    });
    // The projects list not loaded yet: the client alone, then the pair once it is.
    expect(
      scope({ workingOn: { client: 'client:acme', project: 'acme/site' }, cards: undefined }),
    ).toMatchObject({ project: NO_PROJECT, client: 'acme' });
  });
  it('follows Working on live: the same box, a new Working on, a new place', () => {
    const picks = undefined;
    const a = scope({ picks, workingOn: { client: 'client:acme', project: '' } });
    const b = scope({ picks, workingOn: { client: 'client:north', project: '' } });
    const c = scope({ picks, workingOn: off });
    expect([a.client, b.client, c.client]).toEqual(['acme', 'north', AUTO]);
  });
  it('a hand pick wins over Working on, and is what is sent', () => {
    const v = scope({
      workingOn: { client: 'client:acme', project: 'acme/site' },
      picks: { project: NO_PROJECT, client: 'north' },
    });
    expect(v).toMatchObject({ project: NO_PROJECT, client: 'north', source: 'hand' });
    expect(v.projectFor('north')).toBeNull();
  });
  it('a hand pick of Auto stays Auto while Working on is set', () => {
    const v = scope({
      workingOn: { client: 'client:acme', project: '' },
      picks: { project: NO_PROJECT, client: AUTO },
    });
    expect(v).toMatchObject({ client: AUTO, value: '@auto' });
  });

  // A preset (a project page, a task, a drawer chat) beats Working on.
  it('a preset project fills the pair, and Working on does not touch it', () => {
    const v = scope({ presetProject: 'acme/site', workingOn: { client: 'client:north', project: '' } });
    expect(v).toMatchObject({ project: 'acme/site', client: 'acme', source: 'preset' });
    expect(v.projectFor('acme')).toBe('acme/site');
  });
  it('a preset client alone beats Working on; null is No client', () => {
    const w = { client: 'client:acme', project: '' as const };
    expect(scope({ presetClient: 'north', workingOn: w })).toMatchObject({
      client: 'north',
      source: 'preset',
    });
    expect(scope({ presetClient: null, workingOn: w })).toMatchObject({ client: NONE, source: 'preset' });
  });
  it('a task chat with no client or project is a preset on Auto, so Working on does not seed it', () => {
    const w = { client: 'client:acme', project: '' as const };
    expect(scope({ presetClient: AUTO, workingOn: w })).toMatchObject({
      project: NO_PROJECT,
      client: AUTO,
      source: 'preset',
    });
  });
  it('a personal project is No client and is still sent', () => {
    const v = scope({ presetProject: 'personal/diary', presetClient: null });
    expect(v).toMatchObject({ project: 'personal/diary', client: NONE });
    expect(v.projectFor(null)).toBe('personal/diary');
  });
  it('a client not in the list is No client; the project still shows and goes', () => {
    const orphan = [
      { key: 'zed/site', space: 'client' as const, slug: 'site', client: 'zed', title: 'Z', archived: false },
    ];
    const v = scope({ presetProject: 'zed/site', cards: orphan });
    expect(v).toMatchObject({ project: 'zed/site', client: NONE });
    expect(v.projectFor(null)).toBe('zed/site');
  });
  it('a personal task on a client project starts on its client with no project', () => {
    const v = scope({ presetProject: 'acme/site', presetClient: null });
    expect(v).toMatchObject({ project: NO_PROJECT, client: NONE });
    expect(v.projectFor(null)).toBeNull();
    expect(scope({ presetProject: 'acme/site', presetClient: 'north' })).toMatchObject({
      project: NO_PROJECT,
      client: 'north',
    });
  });
  it("a given client that is the project's own keeps the project", () => {
    expect(scope({ presetProject: 'acme/site', presetClient: 'acme' })).toMatchObject({
      project: 'acme/site',
      client: 'acme',
    });
  });
  it('an archived or unknown preset key is never shown and never sent, and Working on does not fill the gap', () => {
    const w = { client: 'client:north', project: '' as const };
    for (const key of ['acme/old', 'acme/missing']) {
      const v = scope({ presetProject: key, workingOn: w });
      expect(v).toMatchObject({ project: NO_PROJECT, client: AUTO });
      expect(v.projectFor('acme')).toBeNull();
    }
    expect(scope({ presetProject: 'acme/old', presetClient: 'acme' })).toMatchObject({
      project: NO_PROJECT,
      client: 'acme',
    });
    // Not loaded yet: nothing shown, nothing sent.
    expect(scope({ presetProject: 'acme/site', cards: undefined }).project).toBe(NO_PROJECT);
  });
  it('picks replace the preset, and an archived pick is dropped', () => {
    const v = scope({ presetProject: 'acme/site', picks: { project: NO_PROJECT, client: 'north' } });
    expect(v).toMatchObject({ project: NO_PROJECT, client: 'north', source: 'hand' });
    expect(v.projectFor('north')).toBeNull();
    expect(scope({ picks: { project: 'acme/old', client: 'acme' } }).project).toBe(NO_PROJECT);
  });
  it('a carried pair (Open full screen, a kept draft) shows and sends as picked', () => {
    const v = scope({ picks: { project: 'acme/site', client: 'acme' } });
    expect(v).toMatchObject({ project: 'acme/site', client: 'acme', value: 'project:acme/site' });
    expect(v.projectFor('acme')).toBe('acme/site');
  });
  it('what projectFor returns equals what is shown, and the value decodes to the same pair', () => {
    const states: ChatScopeInput['picks'][] = [
      undefined,
      { project: 'acme/site', client: 'acme' },
      { project: NO_PROJECT, client: 'acme' },
      { project: 'personal/diary', client: NONE },
      { project: NO_PROJECT, client: AUTO },
    ];
    const ons: WorkingOn[] = [
      off,
      { client: 'client:acme', project: '' },
      { client: 'client:acme', project: 'acme/site' },
      { client: 'personal', project: 'personal/diary' },
    ];
    for (const picks of states) {
      for (const presetProject of [null, 'acme/site', 'personal/diary'] as const) {
        for (const workingOn of ons) {
          const v = scope({ presetProject, picks, workingOn });
          const final = v.client === NONE ? null : v.client === AUTO ? 'acme' : v.client;
          expect(v.projectFor(final)).toBe(v.project === '' ? null : v.project);
          expect(decodePlace(v.value, cards, both)).toEqual({ project: v.project, client: v.client });
        }
      }
    }
  });
});
