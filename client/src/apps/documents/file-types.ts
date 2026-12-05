import type { LibraryItem } from '../../../../shared/contract.ts';
import { isLinkItem } from '../links/words.ts';

/**
 * The Files area's type tabs (plan 2026-12-05-files-area, decision 3). 'image' is a picture (LibraryItem.kind), 'link'
 * a saved web link or a claude.ai link card (a document file, split out as ProjectFiles and apps/links do), the rest
 * a document's DocFormat.
 */
export type FileType = 'all' | 'image' | 'pdf' | 'doc' | 'sheet' | 'deck' | 'link';

export const FILE_TYPES: readonly { value: FileType; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'image', label: 'Images' },
  { value: 'pdf', label: 'PDFs' },
  { value: 'doc', label: 'Docs' },
  { value: 'sheet', label: 'Sheets' },
  { value: 'deck', label: 'Decks' },
  { value: 'link', label: 'Links' },
];

/** Which tab a file belongs to (never 'all'). A document with no format counts as a Doc. */
export function fileTypeOf(item: LibraryItem): Exclude<FileType, 'all'> {
  if (item.kind === 'image') return 'image';
  if (isLinkItem(item)) return 'link';
  return item.format ?? 'doc';
}

/** The files on one tab. */
export function filterByType(items: readonly LibraryItem[], type: FileType): LibraryItem[] {
  return type === 'all' ? [...items] : items.filter((i) => fileTypeOf(i) === type);
}

/** How many files each tab holds. */
export function countByType(items: readonly LibraryItem[]): Record<FileType, number> {
  const out: Record<FileType, number> = {
    all: items.length,
    image: 0,
    pdf: 0,
    doc: 0,
    sheet: 0,
    deck: 0,
    link: 0,
  };
  for (const i of items) out[fileTypeOf(i)] += 1;
  return out;
}

/** Images open as a grid; every other tab as a list (decision 4). */
export function defaultLayout(type: FileType): 'grid' | 'list' {
  return type === 'image' ? 'grid' : 'list';
}
