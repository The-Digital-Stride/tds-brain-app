import { describe, expect, it } from 'vitest';
import type { LibrarySearchHit } from '../../../shared/contract.ts';
import { namesakesTogether } from './library-pick-order.ts';

const hit = (title: string, client: string, ext = 'csv', name = `${title}.${ext}`): LibrarySearchHit =>
  ({
    item: { id: `${client}.${name}`, kind: 'document', name, title, ext, path: `clients/${client}/${name}` },
    scope: { id: client.toLowerCase(), name: client },
  }) as LibrarySearchHit;
const read = (hits: LibrarySearchHit[]) =>
  hits.map((h) => `${h.item.title} | ${h.scope.name} | ${h.item.ext}`);

describe('namesakesTogether', () => {
  it('pulls files with one title together, in client order, where the best of them was', () => {
    const out = namesakesTogether([
      hit('Terms', 'Whitecap'),
      hit('Template', 'Urban Cooling', 'html'),
      hit('Terms', 'Kinedo'),
      hit('Territory page', 'H2O', 'md'),
      hit('Terms', 'buywise'),
      hit('Template', 'Collexchange', 'html'),
    ]);
    expect(read(out)).toEqual([
      'Terms | buywise | csv',
      'Terms | Kinedo | csv',
      'Terms | Whitecap | csv',
      'Template | Collexchange | html',
      'Template | Urban Cooling | html',
      'Territory page | H2O | md',
    ]);
  });

  it('keeps the search order of the titles themselves: the best match stays first', () => {
    const out = namesakesTogether([
      hit('Report', 'Zed'),
      hit('Annual report', 'Acme'),
      hit('Report', 'Acme'),
    ]);
    expect(read(out)).toEqual(['Report | Acme | csv', 'Report | Zed | csv', 'Annual report | Acme | csv']);
  });

  it('treats titles alike whatever their capitals, accents or outer spaces', () => {
    const out = namesakesTogether([hit('Café menu', 'B'), hit('Other', 'A'), hit(' cafe MENU ', 'A')]);
    expect(read(out)).toEqual([' cafe MENU  | A | csv', 'Café menu | B | csv', 'Other | A | csv']);
  });

  it("orders one client's twins by type, then by file name, so the order never flickers", () => {
    const out = namesakesTogether([
      hit('Postcodes report', 'Acme', 'md'),
      hit('Postcodes report', 'Acme', 'html'),
      hit('Postcodes report', 'Acme', 'html', 'a-older.html'),
    ]);
    expect(out.map((h) => h.item.name)).toEqual([
      'a-older.html',
      'Postcodes report.html',
      'Postcodes report.md',
    ]);
  });

  it('falls back to the file name for a file with no title, and counts client numbers as numbers', () => {
    const untitled = (name: string, client: string) =>
      ({
        item: { id: name + client, kind: 'document', name, title: '', path: name },
        scope: { id: client, name: client },
      }) as LibrarySearchHit;
    const out = namesakesTogether([untitled('notes', 'Shop 10'), untitled('notes', 'Shop 2')]);
    expect(out.map((h) => h.scope.name)).toEqual(['Shop 2', 'Shop 10']);
  });

  it('gives back the same files, and does not change the list it was given', () => {
    const given = [hit('B', 'Z'), hit('A', 'Y'), hit('B', 'A')];
    const copy = [...given];
    const out = namesakesTogether(given);
    expect(given).toEqual(copy);
    expect(out).toHaveLength(3);
    expect(new Set(out)).toEqual(new Set(given));
    expect(namesakesTogether([])).toEqual([]);
  });
});
