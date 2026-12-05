import { createLibraryStore, type LibraryState, useLibrary } from '../shared/store.ts';
import { defaultLayout, type FileType, fileTypeOf } from './file-types.ts';
import type { Sort } from './library.ts';

/** What the Files app is showing; shared by its sheet and its panel. */
export interface DocsState extends LibraryState {
  query: string;
  /** The type tab (plan 2026-12-05-files-area, O2). */
  format: FileType;
  sort: Sort;
  /** The view on every tab but Images: a list by default, as about half the files are notes with no picture. */
  layout: 'grid' | 'list';
  /** The view on the Images tab, remembered apart: a grid by default. */
  imageLayout: 'grid' | 'list';
}

const initial = (): DocsState => ({
  scope: '',
  query: '',
  format: 'all',
  sort: 'newest',
  layout: defaultLayout('all'),
  imageLayout: defaultLayout('image'),
  current: null,
  ticked: new Set(),
});

export const docsStore = createLibraryStore(initial, fileTypeOf);

export function useDocs(): DocsState {
  return useLibrary(docsStore);
}

/** Shows one type tab of the Files app (the rail's old Images item, Home's "All images"). */
export function showFileType(type: FileType): void {
  docsStore.set({ format: type });
}
