import { validLink } from '../../../../shared/links.ts';
import { FileStar } from '../../shell/FileStar.tsx';
import { Icon } from '../../shell/Icon.tsx';
import { IMAGES } from '../images/kind.tsx';
import { LINKS } from '../links/kind.tsx';
import { linkToWords } from '../links/words.ts';
import { validArtifact } from '../shared/artifact-words.ts';
import type { ItemProps, KindSpec } from '../shared/LibraryBrowser.tsx';
import { ViewButton } from '../shared/parts.tsx';
import { Thumb } from '../shared/Thumb.tsx';
import { TypeBadge, TypeWord } from '../shared/TypeBadge.tsx';
import { dateWords } from '../shared/words.ts';
import { FILE_TYPES, fileTypeOf } from './file-types.ts';
import { FORMAT_ICONS } from './icons.ts';
import {
  countWords,
  fileCountWords,
  fileSummaryWords,
  filterDocs,
  metaWords as sizeOnly,
  sortDocs,
  summaryWords,
} from './library.ts';

/** The checkbox that selects a file (Files: on every tab). Absent when the host has no selection. */
function Tick({ tick, name }: { tick: ItemProps['tick']; name: string }) {
  if (!tick) return null;
  return (
    <label className="tick-hit lib-tick">
      <input
        type="checkbox"
        className="tick"
        checked={tick.ticked}
        aria-label={`Select ${name}`}
        onChange={tick.onToggle}
      />
    </label>
  );
}

function metaWords({ item, note }: ItemProps): string {
  // A link card is a shortcut, not a page worth a size (UX review): say what it is.
  const webLink = validLink(item.link);
  const artifact = validArtifact(item.artifact);
  // A saved web link is a shortcut too: say where it goes, with no size.
  const words = webLink
    ? linkToWords(webLink)
    : !artifact
      ? sizeOnly(item)
      : artifact.kind === 'link'
        ? 'Link to a claude.ai page'
        : `${sizeOnly(item)}, from claude.ai`;
  return note ? `${words} · ${note}` : words;
}

/** A grid tile: the first page where Quick Look drew one, otherwise the type's icon on the page. */
function Tile(p: ItemProps) {
  const { item: doc, current, onChoose, onOpen, edge, tick } = p;
  return (
    <li
      className="img-tile doc-tile"
      data-current={current ? 'true' : undefined}
      data-ticked={tick?.ticked ? 'true' : undefined}
    >
      <Tick tick={tick} name={doc.title} />
      {/* The picture sits outside the open button, so the bin can sit on the picture's own corner. */}
      <div className="lib-tile-pic">
        <Thumb item={doc} width={320} icon={FORMAT_ICONS[doc.format ?? 'doc']} iconSize={22} />
        <TypeBadge ext={doc.ext} />
        {edge}
      </div>
      <button
        type="button"
        className="lib-open"
        data-open-id={doc.id}
        aria-current={current ? 'true' : undefined}
        onClick={onChoose}
      >
        <span className="line-text">
          <span className="line-title" title={doc.name}>
            {doc.title}
          </span>
          <span className="line-meta">
            <TypeWord ext={doc.ext} />
            {metaWords(p)}
          </span>
        </span>
      </button>
      <FileStar item={doc} />
      {onOpen ? <ViewButton title={doc.title} onView={doc.view ? onOpen : null} /> : null}
    </li>
  );
}

function Row(p: ItemProps) {
  const { item: doc, current, onChoose, onOpen, edge, tick } = p;
  return (
    <li
      className="line lib-row"
      data-current={current ? 'true' : undefined}
      data-ticked={tick?.ticked ? 'true' : undefined}
    >
      <Tick tick={tick} name={doc.title} />
      <button
        type="button"
        className="lib-open"
        data-open-id={doc.id}
        aria-current={current ? 'true' : undefined}
        onClick={onChoose}
      >
        <span className="doc-glyph">
          <Icon name={FORMAT_ICONS[doc.format ?? 'doc']} size={18} />
        </span>
        <TypeBadge ext={doc.ext} />
        <span className="line-text">
          <span className="line-title" title={doc.name}>
            {doc.title}
          </span>
          <span className="line-meta">
            <TypeWord ext={doc.ext} />
            {metaWords(p)}
          </span>
        </span>
        <span className="doc-col doc-date">
          <span className="visually-hidden">Changed </span>
          {dateWords(doc.modified)}
        </span>
      </button>
      <FileStar item={doc} />
      {onOpen ? <ViewButton title={doc.title} onView={doc.view ? onOpen : null} /> : null}
      {edge}
    </li>
  );
}

/** What Documents adds to the shared library browser. */
export const DOCUMENTS: KindSpec = {
  id: 'docs',
  words: {
    searchLabel: 'Search documents',
    placeholder: 'Search by name or folder',
    heading: 'Documents',
    none: "Nothing here yet. Documents saved in this library's folders will appear here.",
    noMatch: 'No documents match. Try another search or type.',
    selected: 'Selected documents',
  },
  formats: [
    { value: 'all', label: 'All' },
    { value: 'pdf', label: 'PDFs' },
    { value: 'doc', label: 'Docs' },
    { value: 'sheet', label: 'Sheets' },
    { value: 'deck', label: 'Decks' },
  ],
  sorts: [
    { value: 'newest', label: 'Newest' },
    { value: 'name', label: 'A to Z' },
  ],
  filter: (items, query) => filterDocs(items, { query, format: 'all' }),
  sort: (items, sort) => sortDocs(items, sort === 'name' ? 'name' : 'newest'),
  summary: summaryWords,
  count: countWords,
  name: (item) => item.title,
  Item: (p) => (p.layout === 'grid' ? <Tile {...p} /> : <Row {...p} />),
};

/** A saved link in the Files app: the Links row, with its tick drawn first (the row has none of its own). */
function LinkItem(p: ItemProps) {
  return (
    <LINKS.Item
      {...p}
      edit={
        <>
          {p.edit}
          <Tick tick={p.tick} name={p.item.title} />
        </>
      }
    />
  );
}

/** The Files app: pictures, documents and links in one browser, each drawn by its own kind (plan 2026-12-05, O5). */
export const FILES: KindSpec = {
  id: 'files',
  // A link's bin says "Delete link", as it did on the old Links switch.
  noun: (item) => (fileTypeOf(item) === 'link' ? 'link' : 'file'),
  words: {
    searchLabel: 'Search files',
    placeholder: 'Search by name or folder',
    heading: 'Files',
    none: "Nothing here yet. Files saved in this library's folders will appear here.",
    noMatch: 'No files match. Try another search or tab.',
    selected: 'Selected files',
  },
  formats: [...FILE_TYPES],
  typeOf: fileTypeOf,
  sorts: [
    { value: 'newest', label: 'Newest' },
    { value: 'name', label: 'A to Z' },
  ],
  filter: (items, query) => filterDocs(items, { query, format: 'all' }),
  sort: (items, sort) => sortDocs(items, sort === 'name' ? 'name' : 'newest'),
  summary: fileSummaryWords,
  count: fileCountWords,
  name: (item) => (item.kind === 'image' ? item.name : item.title),
  Item: (p) => {
    const type = fileTypeOf(p.item);
    if (type === 'image') return <IMAGES.Item {...p} />;
    if (type === 'link') return <LinkItem {...p} />;
    return p.layout === 'grid' ? <Tile {...p} /> : <Row {...p} />;
  },
};
