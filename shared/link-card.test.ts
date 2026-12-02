import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { linkCardFields } from './pages.ts';

const vectors = JSON.parse(readFileSync(new URL('./link-card-vectors.json', import.meta.url), 'utf8')) as {
  cards: { name: string; html: string; fields: { title: string; description: string } }[];
  refused: { name: string; html: string }[];
};

describe('linkCardFields (plan 2026-12-02-edit-project-links, B1)', () => {
  it('reads the name and description of every card vector', () => {
    for (const v of vectors.cards) expect(linkCardFields(v.html), v.name).toEqual(v.fields);
  });
  it('refuses pages that are not the card template', () => {
    for (const v of vectors.refused) expect(linkCardFields(v.html), v.name).toBeNull();
  });
  it('refuses a name over 200 characters or a non-string', () => {
    const html = vectors.cards[0]?.html ?? '';
    expect(linkCardFields(html.replace('<h1>Brand plan</h1>', `<h1>${'a'.repeat(201)}</h1>`))).toBeNull();
    expect(linkCardFields(undefined as unknown as string)).toBeNull();
  });
});
