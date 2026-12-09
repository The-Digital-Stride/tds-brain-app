import type { LibrarySearchHit } from '../../../shared/contract.ts';

const collator = new Intl.Collator('en-GB', { sensitivity: 'base', numeric: true });

/** What two files share when they read as one title: lower case, no accents, no outer spaces. */
function titleKey(hit: LibrarySearchHit): string {
  return (hit.item.title || hit.item.name)
    .trim()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('en-GB');
}

/**
 * Library search results with namesakes side by side. The search answers best match first, with ties newest
 * first, so nine clients' "Terms" files come back scattered among other titles. This keeps the search's order
 * of the titles (each title sits where its best match was) and puts the files that share a title together, by
 * where they live (the client), then type, then file name. Returns a new list; the one given is untouched.
 */
export function namesakesTogether(hits: readonly LibrarySearchHit[]): LibrarySearchHit[] {
  const groups = new Map<string, LibrarySearchHit[]>();
  for (const hit of hits) {
    const key = titleKey(hit);
    const group = groups.get(key);
    if (group) group.push(hit);
    else groups.set(key, [hit]);
  }
  return [...groups.values()].flatMap((group) =>
    group.sort(
      (a, b) =>
        collator.compare(a.scope.name, b.scope.name) ||
        collator.compare(a.item.ext ?? '', b.item.ext ?? '') ||
        collator.compare(a.item.name, b.item.name) ||
        collator.compare(a.item.path, b.item.path),
    ),
  );
}
