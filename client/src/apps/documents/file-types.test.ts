import { describe, expect, it } from 'vitest';
import { doc, item } from '../shared/testing.ts';
import { countByType, defaultLayout, FILE_TYPES, fileTypeOf, filterByType } from './file-types.ts';

const link = (over = {}) =>
  ({
    ...doc({ id: 'l1', title: 'Staging login' }),
    link: {
      url: 'https://staging.example.com/login',
      title: 'Staging',
      note: '',
      added: '2026-11-30',
      type: 'staging',
    },
    ...over,
  }) as ReturnType<typeof doc>;
const card = {
  ...doc({ id: 'c1', title: 'Card' }),
  artifact: { url: 'https://claude.ai/artifact/AbC123', copied: '2026-11-23', kind: 'link', partial: false },
} as ReturnType<typeof doc>;
const copy = {
  ...doc({ id: 'c2', title: 'Copy', format: 'doc' }),
  artifact: { url: 'https://claude.ai/artifact/AbC124', copied: '2026-11-23', kind: 'copy', partial: false },
} as ReturnType<typeof doc>;
const files = [
  item({ id: 'i1' }),
  doc({ id: 'd1', format: 'pdf' }),
  doc({ id: 'd2', format: 'pdf' }),
  doc({ id: 'd3', format: 'sheet' }),
  doc({ id: 'd4', format: 'deck' }),
  doc({ id: 'd5', format: undefined }),
  link(),
  card,
  copy,
];

describe('fileTypeOf', () => {
  it('puts a picture on Images, a saved link or a link card on Links, and the rest by format', () => {
    expect(fileTypeOf(item())).toBe('image');
    expect(fileTypeOf(link())).toBe('link');
    expect(fileTypeOf(card)).toBe('link');
    expect(fileTypeOf(doc({ format: 'sheet' }))).toBe('sheet');
    expect(fileTypeOf(doc({ format: 'deck' }))).toBe('deck');
  });

  it('counts a document with no format as a Doc, and a copied claude.ai page as its format', () => {
    expect(fileTypeOf(doc({ format: undefined }))).toBe('doc');
    expect(fileTypeOf(copy)).toBe('doc');
  });

  it('ignores a link that is not a valid address', () => {
    expect(
      fileTypeOf(
        link({ link: { url: 'javascript:alert(1)', title: 'x', note: '', added: '', type: 'staging' } }),
      ),
    ).not.toBe('link');
  });
});

describe('filterByType and countByType', () => {
  it('keeps every file on All and only the tab otherwise', () => {
    expect(filterByType(files, 'all')).toHaveLength(files.length);
    expect(filterByType(files, 'pdf').map((f) => f.id)).toEqual(['d1', 'd2']);
    expect(filterByType(files, 'link').map((f) => f.id)).toEqual(['l1', 'c1']);
    expect(filterByType(files, 'image').map((f) => f.id)).toEqual(['i1']);
  });

  it('counts each tab, and the tabs add up to All', () => {
    const counts = countByType(files);
    expect(counts).toEqual({ all: 9, image: 1, pdf: 2, doc: 2, sheet: 1, deck: 1, link: 2 });
    const { all, ...tabs } = counts;
    expect(Object.values(tabs).reduce((a, b) => a + b, 0)).toBe(all);
  });

  it('lists the seven tabs in order', () => {
    expect(FILE_TYPES.map((t) => t.label)).toEqual([
      'All',
      'Images',
      'PDFs',
      'Docs',
      'Sheets',
      'Decks',
      'Links',
    ]);
  });
});

describe('defaultLayout', () => {
  it('opens Images as a grid and every other tab as a list', () => {
    expect(defaultLayout('image')).toBe('grid');
    for (const t of ['all', 'pdf', 'doc', 'sheet', 'deck', 'link'] as const)
      expect(defaultLayout(t)).toBe('list');
  });
});
