import { describe, expect, it } from 'vitest';
import type { ClientAlias } from './client-guess.ts';
import { type GuessCard, projectForClient, projectFromCode } from './project-guess.ts';

const clients: ClientAlias[] = [
  { slug: 'acme', name: 'Acme Heating', aliases: [] },
  { slug: 'other', name: 'Other Co', aliases: [] },
  { slug: 'the-digital-stride', name: 'The Digital Stride', aliases: [] },
];
const card = (key: string, title: string, extra: Partial<GuessCard> = {}): GuessCard => ({
  key,
  space: 'client',
  client: key.split('/')[0] as string,
  title,
  status: 'active',
  archived: false,
  ref: null,
  ...extra,
});
const boiler = card('acme/boiler', 'Boiler quote pack', { ref: 'ACM4K7' });
const rebuild = card('acme/rebuild', 'Website rebuild', { ref: 'ACM5H3' });

describe('projectFromCode', () => {
  const cards = [boiler, rebuild, card('other/site', 'Other site', { ref: 'OTH3C4' })];
  it('finds the project and its client from a code, in any case', () => {
    expect(projectFromCode('please look at acm4k7 today', cards, clients)).toEqual({
      client: 'acme',
      project: 'acme/boiler',
    });
  });
  it('is null with no code, two codes, or an unknown code', () => {
    expect(projectFromCode('boiler quote pack', cards, clients)).toBeNull();
    expect(projectFromCode('ACM4K7 and ACM5H3', cards, clients)).toBeNull();
    expect(projectFromCode('ACM9K9', cards, clients)).toBeNull();
  });
  it('is null when the message names a different client', () => {
    expect(projectFromCode('Other Co needs ACM4K7', cards, clients)).toBeNull();
  });
  it('never uses personal, archived, finished or restricted projects', () => {
    for (const extra of [
      { space: 'personal' as const, client: null },
      { archived: true },
      { status: 'done' as const },
      { visibility: 'restricted' as const },
    ]) {
      expect(projectFromCode('ACM4K7', [{ ...boiler, ...extra }], clients), JSON.stringify(extra)).toBeNull();
    }
  });
});

describe('projectForClient', () => {
  const cards = [boiler, rebuild];
  it('a code wins over title words', () => {
    expect(projectForClient('boiler quote pack ACM5H3', 'acme', cards, clients)).toEqual({
      project: 'acme/rebuild',
      how: 'ref',
    });
  });
  it('matches when every distinctive title word is present', () => {
    expect(projectForClient('Draft the boiler quote pack email', 'acme', cards, clients)).toEqual({
      project: 'acme/boiler',
      how: 'title',
    });
  });
  it('needs every word, and at least two', () => {
    expect(projectForClient('the boiler quote', 'acme', cards, clients)).toBeNull();
    expect(projectForClient('a website', 'acme', [card('acme/w', 'Website')], clients)).toBeNull();
    expect(projectForClient('website only', 'acme', [card('acme/w', 'Acme website')], clients)).toBeNull();
  });
  it('ignores the client name and common words in the title', () => {
    const c = card('acme/x', 'Acme heating new boiler project');
    expect(projectForClient('about the boiler only', 'acme', [c], clients)).toBeNull();
  });
  it('a tie gives no project', () => {
    const twin = card('acme/twin', 'Boiler quote pack v2');
    expect(projectForClient('boiler quote pack v2', 'acme', [boiler, twin], clients)).toBeNull();
  });
  it('a client with one project is not guessed without its words', () => {
    expect(projectForClient('write an email', 'acme', [boiler], clients)).toBeNull();
  });
  it('only that client, and never personal, archived, finished or restricted projects', () => {
    expect(projectForClient('boiler quote pack', 'other', cards, clients)).toBeNull();
    for (const extra of [
      { space: 'personal' as const, client: null },
      { archived: true },
      { status: 'done' as const },
      { visibility: 'restricted' as const },
    ]) {
      expect(
        projectForClient('boiler quote pack', 'acme', [{ ...boiler, ...extra }], clients),
        JSON.stringify(extra),
      ).toBeNull();
    }
  });
});
