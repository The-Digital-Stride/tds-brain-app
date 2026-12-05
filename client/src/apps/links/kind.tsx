import type { LibraryItem } from '../../../../shared/contract.ts';
import { validLink } from '../../../../shared/links.ts';
import { Icon } from '../../shell/Icon.tsx';
import { useCopy } from '../../shell/useCopy.ts';
import { sortDocs } from '../documents/library.ts';
import type { ItemProps, KindSpec } from '../shared/LibraryBrowser.tsx';
import { Tick } from '../shared/Tick.tsx';
import { dateWords, matchesWords, plural } from '../shared/words.ts';
import { isLinkItem, linkMeta, linkTarget, targetDomain } from './words.ts';

/** One link: the row's main action opens the address in a new tab; Edit, Copy link and the bin sit at its edge. */
function Row({ item, current, edge, edit, tick }: ItemProps) {
  const { said, copy } = useCopy();
  const href = linkTarget(item);
  if (!href) return null;
  const link = validLink(item.link);
  const added = dateWords(link?.added ?? item.modified);
  const note = link?.note ?? '';
  return (
    <li className="line lib-row link-row" data-current={current ? 'true' : undefined}>
      {/* First in the row, so the keyboard reaches it where the eye does (Files ticks links like any file). */}
      <Tick tick={tick} name={item.title} />
      <a className="lib-open" href={href} target="_blank" rel="noopener noreferrer" data-open-id={item.id}>
        <span className="doc-glyph">
          <Icon name="link" size={18} />
        </span>
        <span className="line-text">
          <span className="line-title" title={href}>
            {item.title}
          </span>
          <span className="line-meta">{linkMeta(item).join(' · ')}</span>
          {note ? <span className="line-meta link-note">{note}</span> : null}
        </span>
        {added ? (
          <span className="doc-col doc-date">
            <span className="visually-hidden">Added </span>
            {added}
          </span>
        ) : null}
        <span className="visually-hidden"> (opens in a new tab)</span>
      </a>
      {edit}
      <button
        type="button"
        className="icon-btn link-copy"
        aria-label={`Copy link: ${item.title}`}
        data-tip={said ?? 'Copy link'}
        onClick={() => void copy(href)}
      >
        <Icon name={said === 'Copied' ? 'check' : 'copy'} size={16} />
      </button>
      <span className="visually-hidden" role="status">
        {said ?? ''}
      </span>
      {edge}
    </li>
  );
}

const words = (n: number) => plural(n, 'link', 'links');

/** What the project Files tab's Links switch adds to the shared library browser. */
export const LINKS: KindSpec = {
  id: 'links',
  noun: 'link',
  words: {
    searchLabel: 'Search links',
    placeholder: 'Search by name or address',
    heading: 'Links',
    none: 'No links yet.',
    noMatch: 'No links match. Try another search.',
    selected: 'Selected links',
  },
  layouts: false,
  sorts: [
    { value: 'newest', label: 'Newest' },
    { value: 'name', label: 'A to Z' },
  ],
  filter: (items: LibraryItem[], query: string) =>
    items.filter((i) => {
      const link = validLink(i.link);
      return matchesWords(`${i.title} ${targetDomain(i)} ${link?.note ?? ''} ${linkTarget(i) ?? ''}`, query);
    }),
  sort: (items, sort) => sortDocs(items, sort === 'name' ? 'name' : 'newest'),
  summary: (items) => (items.length === 0 ? 'No links' : words(items.length)),
  count: words,
  name: (item) => item.title,
  Item: (p) => <Row {...p} />,
};

export { isLinkItem };
