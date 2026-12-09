import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LibraryItem } from '../../../../shared/contract.ts';
import type { ProjectKey } from '../../../../shared/projects-contract.ts';
import { Icon } from '../../shell/Icon.tsx';
import { Seg } from '../../shell/Seg.tsx';
import { projectChoice } from '../../state/client-choice.ts';
import { setWorkingOn, WORKING_ON_OFF, workOnClient, workOnProject } from '../../state/working-on.ts';
import { useStore } from '../../store.tsx';
import { useCopy } from './copy.ts';
import type { LibraryData } from './data.ts';
import { ALL_SCOPE, groupItems } from './library.ts';
import {
  DeleteButton,
  FolderCard,
  LibraryNotice,
  LibraryTools,
  neighbourId,
  OutsideProjectNote,
  SelectionBar,
  useDeleteFocus,
} from './parts.tsx';
import type { UploadStatus } from './upload.tsx';
import { selectionWords } from './words.ts';

/** What the browser shows and how: held by an app's store or by a plain `useState`. */
export interface View {
  query: string;
  layout: 'grid' | 'list';
  /** The type filter's value ('all' when absent). Only read when the spec has `formats`. */
  format?: string;
  /** The sort's value. Only read when the spec has `sorts`. */
  sort?: string;
  /** The chosen item (details show wherever the host puts them). */
  current?: LibraryItem | null;
  /** Items ticked for a bulk action. Only used with `selection`. */
  ticked?: ReadonlySet<string>;
}

/** What an item component draws: its own button, star and meta; the browser decides what sits at its edge. */
export interface ItemProps {
  item: LibraryItem;
  layout: 'grid' | 'list';
  current: boolean;
  onChoose: () => void;
  /** Absent: draw no Open button and leave no gap. */
  onOpen?: () => void;
  /** Present with `selection`: the checkbox. */
  tick?: { ticked: boolean; onToggle: () => void };
  /** Extra words for the meta line, after the kind's own. */
  note?: string;
  /** The bin, or the take-out button, or nothing. Place it where a bin goes in this layout. */
  edge: ReactNode;
  /** An extra button a kind may draw before its others (Links: Edit). Absent for every other kind. */
  edit?: ReactNode;
}

/** Everything one kind of file (documents, images) adds to the shared browser. */
export interface KindSpec {
  /** Field-id prefix and root class, e.g. "docs". */
  id: string;
  /** What one item is called on its bin ("Delete link"). Absent: "file". A function names each item (Files: links). */
  noun?: string | ((item: LibraryItem) => string);
  words: {
    searchLabel: string;
    placeholder: string;
    /** "Documents": the visually hidden heading reads "Documents in Acme". */
    heading: string;
    /** Shown when the library has none. */
    none: string;
    /** Shown when the search or type hides them all. */
    noMatch: string;
    /** The selection bar's group name, e.g. "Selected images". */
    selected: string;
  };
  /** False: the Layout switch is left out (the kind has one layout, the list). */
  layouts?: false;
  /** A type filter: `value` is matched against `typeOf(item)` (default `item.format`); the browser adds the counts. */
  formats?: { value: string; label: string }[];
  /** Which type tab an item is on. Absent: its `format`. */
  typeOf?(item: LibraryItem): string | undefined;
  sorts?: { value: string; label: string }[];
  /** Items matching the search (not the type filter). */
  filter(items: LibraryItem[], query: string): LibraryItem[];
  sort?(items: LibraryItem[], sort: string): LibraryItem[];
  /** "18 documents, 8.7 MB". */
  summary(items: LibraryItem[]): string;
  /** "1 image", "2 images". */
  count(n: number): string;
  /** The name a person sees on the file (for labels). */
  name(item: LibraryItem): string;
  Item: (props: ItemProps) => ReactNode;
}

export interface TakeOut {
  label: string;
  tip: string;
  busy: boolean;
  /** Resolves true when the item went, so focus can move on. */
  run(): Promise<boolean>;
}

export interface LibraryBrowserProps {
  spec: KindSpec;
  view: View;
  onView(patch: Partial<View>): void;
  data: Omit<LibraryData, 'scopes' | 'project' | 'scope' | 'scopeName'> &
    Partial<Pick<LibraryData, 'scope' | 'scopeName'>>;
  /** Whose library. Left out, the control is not drawn. */
  pickers?: {
    scopes: LibraryData['scopes'];
    scope: string;
    onScope(scope: string): void;
  };
  /** Drawn first among the app's own controls (e.g. a Kind switch). */
  lead?: ReactNode;
  /** Inside another card: no page padding. */
  nested?: boolean;
  /** Show the delete bin (default true); a function decides per item (a link's bin shows on any tab). */
  bin?: boolean | ((item: LibraryItem) => boolean);
  onChoose(item: LibraryItem): void;
  /** The Open button's action. Left out, items have no Open button. */
  onOpen?(item: LibraryItem): void;
  onDeleted?(item: LibraryItem): void;
  /** A remove action in the bin's place (for example "remove from this project"); null for items without one. */
  takeOut?(item: LibraryItem): TakeOut | null;
  note?(item: LibraryItem): string | undefined;
  /** An extra button for an item's row (Links: Edit); the kind decides where it sits. */
  rowEdit?(item: LibraryItem): ReactNode;
  /** Ticks, and the bar for ticked items. */
  selection?: { onAsk(items: LibraryItem[]): void };
  /** Replaces the "nothing here" words. */
  empty?: string;
  /** Drawn last in the tools row, after Layout (the Upload button). */
  actions?: ReactNode;
  /** An upload's progress or result. Given (even quiet), a status line is always mounted above the items. */
  upload?: UploadStatus;
}

const LAYOUTS: { value: 'grid' | 'list'; label: string }[] = [
  { value: 'grid', label: 'Grid' },
  { value: 'list', label: 'List' },
];

const NONE_CLOSED: ReadonlySet<string> = new Set();

/**
 * The body Documents, Images and a project's Files tab share: filters, sort, layout, summary, folder
 * cards, star, delete with Undo and selection. Loading, state and what a press does stay with the host.
 */
export function LibraryBrowser({
  spec,
  view,
  onView,
  data,
  pickers,
  lead,
  nested,
  bin = true,
  onChoose,
  onOpen,
  onDeleted,
  takeOut,
  note,
  rowEdit,
  selection,
  empty,
  actions,
  upload,
}: LibraryBrowserProps) {
  const { deleteFile, hiddenFileIds } = useStore();
  const { said, copy } = useCopy();
  const root = useRef<HTMLDivElement>(null);
  const summary = useRef<HTMLParagraphElement>(null);
  const focusAfter = useDeleteFocus(root, summary, false);
  const format = view.format ?? 'all';
  // The picker works like the Working on chip (plan 2026-12-05-files-area, decision 15): a client or a project
  // is Working on; All work turns it off; your own files and shared places leave it as it is.
  const chooseScope = pickers
    ? (choice: string) => {
        if (choice === ALL_SCOPE) {
          setWorkingOn(WORKING_ON_OFF);
          pickers.onScope(ALL_SCOPE);
        } else if (choice.startsWith('project:')) {
          workOnProject(choice.slice('project:'.length) as ProjectKey);
          pickers.onScope(projectChoice.get().client);
        } else if (choice.startsWith('client:')) {
          workOnClient(choice);
          pickers.onScope(choice);
        } else pickers.onScope(choice);
      }
    : undefined;

  // A file being deleted is out of the list at once, even if a refresh still carries it.
  const items = useMemo(
    () => data.items.filter((i) => !hiddenFileIds.has(i.id)),
    [data.items, hiddenFileIds],
  );
  const found = useMemo(() => spec.filter(items, view.query), [spec, items, view.query]);
  const typeOf = spec.typeOf ?? ((i: LibraryItem) => i.format);
  const shown = format === 'all' ? found : found.filter((i) => typeOf(i) === format);
  const groups = useMemo(
    () => groupItems(spec.sort ? spec.sort(shown, view.sort ?? '') : shown, data.order),
    [spec, shown, view.sort, data.order],
  );
  const ready = data.status === 'ready';
  const ticked = view.ticked;
  const picked = selection && ticked ? items.filter((i) => ticked.has(i.id)) : [];
  const hidden = picked.filter((i) => !shown.includes(i)).length;
  const pickedWords = selectionWords(
    spec.count(picked.length),
    hidden,
    spec.formats ? 'your search or tab' : 'your search',
  );
  const binFor = (i: LibraryItem): boolean => (typeof bin === 'function' ? bin(i) : bin);
  const reserveBin = shown.some((i) => {
    if (takeOut && takeOut(i) !== null) return true;
    return binFor(i) && i.canDelete === true;
  });
  const formats = spec.formats?.map((f) => ({
    value: f.value,
    label: `${f.label}, ${f.value === 'all' ? found.length : found.filter((i) => typeOf(i) === f.value).length}`,
  }));
  const scopeName = data.scopeName ?? '';

  // Which cards the person closed, by library and card name, and the hidden words that say what the
  // Collapse all / Open all button just did (cleared by any other change).
  const [closed, setClosed] = useState<ReadonlySet<string>>(NONE_CLOSED);
  const [foldSaid, setFoldSaid] = useState('');
  const cardKey = (group: string) => `${data.scope ?? ''}/${group}`;
  // "Collapse all" while every card on screen is open, then "Open all".
  const allOpen = groups.every((g) => !closed.has(cardKey(g.group)));
  const setCard = (group: string, open: boolean) => {
    const next = new Set(closed);
    if (open) next.delete(cardKey(group));
    else next.add(cardKey(group));
    setClosed(next);
    setFoldSaid('');
  };
  const setAllCards = (open: boolean) => {
    const next = new Set(closed);
    for (const g of groups) {
      if (open) next.delete(cardKey(g.group));
      else next.add(cardKey(g.group));
    }
    setClosed(next);
    setFoldSaid(open ? 'All sections open.' : 'All sections collapsed.');
  };
  // A file chosen from outside its row (just uploaded, or a search hit) opens the card it sits in, so it is
  // never chosen out of sight. A layout effect: the host scrolls to the row in the next frame.
  const currentId = view.current?.id;
  const currentGroup = currentId
    ? groups.find((g) => g.items.some((i) => i.id === currentId))?.group
    : undefined;
  const currentKey = currentGroup === undefined ? undefined : cardKey(currentGroup);
  // Once per chosen file: closing its card afterwards is the person's choice, and stays so when the file leaves
  // the cards on screen (another tab, a search) and comes back.
  const openedFor = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (currentId === undefined) {
      openedFor.current = undefined;
      return;
    }
    // Not on screen yet (the list is still loading, or another tab is showing): wait until it is.
    if (currentKey === undefined || openedFor.current === currentId) return;
    openedFor.current = currentId;
    setClosed((was) => {
      if (!was.has(currentKey)) return was;
      const next = new Set(was);
      next.delete(currentKey);
      return next;
    });
  }, [currentId, currentKey]);

  const ids = () => groups.flatMap((g) => g.items.map((i) => i.id));

  // Delete with an Undo; focus goes to the next file shown (found by id).
  const remove = (item: LibraryItem) => {
    const next = neighbourId(ids(), item.id);
    // The store's own default is the title; pass a name only when the kind shows another.
    const name = spec.name(item);
    if (name === item.title) deleteFile(item);
    else deleteFile(item, name);
    if (view.current?.id === item.id) onView({ current: null });
    onDeleted?.(item);
    focusAfter(next);
  };

  const edgeFor = (item: LibraryItem, layout: 'grid' | 'list'): ReactNode => {
    const out = takeOut?.(item);
    // An item with no take-out action falls back to the bin, when the host shows one (and the item can be deleted).
    if (takeOut && (out || !binFor(item))) {
      if (!out)
        return layout === 'list' && reserveBin ? (
          <span className="lib-delete-gap" aria-hidden="true" />
        ) : null;
      return (
        <button
          type="button"
          className="icon-btn lib-delete"
          aria-disabled={out.busy || undefined}
          aria-label={out.label}
          data-tip={out.tip}
          onClick={() => {
            if (out.busy) return;
            const next = neighbourId(ids(), item.id);
            void out.run().then((ok) => {
              if (ok) focusAfter(next);
            });
          }}
        >
          <Icon name="close" size={14} />
        </button>
      );
    }
    if (!binFor(item)) return null;
    return (
      <DeleteButton
        item={item}
        name={spec.name(item)}
        onDelete={() => remove(item)}
        className="lib-delete"
        reserve={layout === 'list' && reserveBin}
        {...(spec.noun ? { noun: typeof spec.noun === 'function' ? spec.noun(item) : spec.noun } : {})}
      />
    );
  };

  const toggle = (id: string) => {
    const next = new Set(ticked);
    if (!next.delete(id)) next.add(id);
    onView({ ticked: next });
  };

  const summaryLine = (
    <p className="lib-summary" data-lib-summary role="status" ref={summary} tabIndex={-1}>
      {ready ? spec.summary(shown) : ''}
    </p>
  );

  return (
    <div
      className={`lib ${spec.id}`}
      ref={root}
      data-layout={view.layout}
      data-nested={nested ? 'true' : undefined}
      data-picking={picked.length > 0 ? 'true' : undefined}
    >
      <div className="lib-main">
        <LibraryTools
          id={spec.id}
          scopes={pickers?.scopes}
          scope={pickers?.scope}
          onScope={chooseScope}
          query={view.query}
          onQuery={(query) => {
            // Starting a search opens every card (as a search does in Tasks), so no match waits in a closed one.
            if (query.trim() && !view.query.trim() && closed.size > 0) {
              setClosed(NONE_CLOSED);
              setFoldSaid('');
            }
            onView({ query });
          }}
          searchLabel={spec.words.searchLabel}
          placeholder={spec.words.placeholder}
          lead={lead}
        >
          {spec.sorts ? (
            <Seg
              label="Sort"
              value={view.sort ?? ''}
              options={spec.sorts}
              onChange={(sort) => onView({ sort })}
            />
          ) : null}
          {formats ? null : summaryLine}
          {spec.layouts === false ? null : (
            <Seg
              label="Layout"
              value={view.layout}
              options={LAYOUTS}
              onChange={(layout) => onView({ layout })}
            />
          )}
          {actions}
          {/* Last, so it is the top-right control: the same icon button as the Tasks drawer's. */}
          {ready && groups.length >= 2 ? (
            <button
              type="button"
              className="icon-btn"
              aria-label={allOpen ? 'Collapse all sections' : 'Open all sections'}
              data-tip={allOpen ? 'Collapse all sections' : 'Open all sections'}
              onClick={() => setAllCards(!allOpen)}
            >
              <Icon name={allOpen ? 'fold' : 'unfold'} size={18} />
            </button>
          ) : null}
        </LibraryTools>
        {/* Hidden, so nothing on screen moves under the pointer. */}
        <span className="visually-hidden" role="status">
          {foldSaid}
        </span>
        {pickers && !nested ? <OutsideProjectNote item={view.current ?? null} scope={pickers.scope} /> : null}

        {formats ? (
          <div className="lib-filter">
            <Seg label="Type" value={format} options={formats} onChange={(f) => onView({ format: f })} />
            {summaryLine}
          </div>
        ) : null}

        {upload ? (
          <>
            <p
              className={upload.level === 'info' && upload.text ? 'lib-note' : 'visually-hidden'}
              role="status"
            >
              {upload.level === 'info' ? upload.text : ''}
            </p>
            {upload.level !== 'info' && upload.text ? (
              <p className="notice" data-level={upload.level} data-shape="box" role="alert">
                {upload.text}
              </p>
            ) : null}
          </>
        ) : null}
        {scopeName ? (
          <h2 className="visually-hidden">
            {spec.words.heading} in {scopeName}
          </h2>
        ) : null}
        <LibraryNotice
          status={data.status}
          message={data.message}
          retry={data.retry}
          empty={
            items.length === 0
              ? (empty ?? spec.words.none)
              : shown.length === 0
                ? spec.words.noMatch
                : undefined
          }
        />
        {ready && groups.length > 0 ? (
          <div className="tray lib-tray">
            {groups.map((g) => (
              <FolderCard
                key={`${data.scope ?? ''}/${g.group}`}
                title={g.group}
                items={g.items}
                open={!closed.has(cardKey(g.group))}
                onToggle={(open) => setCard(g.group, open)}
                renderItem={(item) => (
                  <spec.Item
                    key={item.id}
                    item={item}
                    layout={view.layout}
                    current={view.current?.id === item.id}
                    onChoose={() => onChoose(item)}
                    onOpen={onOpen ? () => onOpen(item) : undefined}
                    tick={
                      selection
                        ? { ticked: ticked?.has(item.id) === true, onToggle: () => toggle(item.id) }
                        : undefined
                    }
                    note={note?.(item)}
                    edge={edgeFor(item, view.layout)}
                    edit={rowEdit?.(item)}
                  />
                )}
              />
            ))}
          </div>
        ) : null}
        {ready && data.hiddenLinks > 0 ? (
          <p className="lib-note">
            {data.hiddenLinks === 1
              ? '1 linked file is not shown because you cannot see it.'
              : `${data.hiddenLinks} linked files are not shown because you cannot see them.`}
          </p>
        ) : null}
        {ready && data.truncated ? (
          <p className="lib-note">This library is very large, so some files are not listed.</p>
        ) : null}
        {ready && data.all?.truncated ? (
          <p className="lib-note">
            Showing the newest {data.items.length.toLocaleString('en-GB')} files of{' '}
            {data.all.total.toLocaleString('en-GB')}. Pick a client to see the rest.
          </p>
        ) : null}
        {ready && data.all?.partial ? (
          <p className="lib-note">
            Some places were still loading, so a few files may be missing. Try again shortly.
          </p>
        ) : null}

        {selection ? (
          <>
            <div className="visually-hidden" role="status">
              {picked.length > 0 ? pickedWords : ''}
              {said ? `. ${said}` : ''}
            </div>
            {picked.length > 0 ? (
              <SelectionBar
                label={spec.words.selected}
                words={pickedWords}
                many={picked.length > 1}
                said={said}
                onAsk={() => selection.onAsk(picked)}
                onCopy={() => void copy(picked.map((i) => i.path).join('\n'))}
                onClear={() => {
                  onView({ ticked: new Set() });
                  // The bar goes with the selection, so focus moves to the line above the items.
                  summary.current?.focus();
                }}
              />
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
