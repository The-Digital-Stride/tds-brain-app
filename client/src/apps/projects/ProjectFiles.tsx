import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  LIBRARY_SEARCH_QUERY,
  type LibraryItem,
  type LibraryKind,
  type LibrarySearchHit,
} from '../../../../shared/contract.ts';
import { PROJECT_LINKS_MAX, type ProjectCard } from '../../../../shared/projects-contract.ts';
import { api } from '../../api.ts';
import { Confirm } from '../../shell/Confirm.tsx';
import { Icon } from '../../shell/Icon.tsx';
import { Seg } from '../../shell/Seg.tsx';
import { useShell } from '../../shell/ShellProvider.tsx';
import { StateNote } from '../../shell/StateNote.tsx';
import { useSheetHold } from '../../shell/useSheetHold.ts';
import { useStore } from '../../store.tsx';
import { DOCUMENTS } from '../documents/kind.tsx';
import { IMAGES } from '../images/kind.tsx';
import { LINKS } from '../links/kind.tsx';
import { isLinkItem, type LinkEdit, linkEditSeed } from '../links/words.ts';
import { useLoaded } from '../shared/data.ts';
import { type KindSpec, LibraryBrowser, type View } from '../shared/LibraryBrowser.tsx';
import type { UploadStatus } from '../shared/upload.tsx';
import { AddArtifactForm } from './AddArtifactForm.tsx';
import { AddLinkForm } from './AddLinkForm.tsx';
import { useProjectChange } from './useChange.ts';
import { useKeepFocus } from './useKeepFocus.ts';

/** Why a search hit can't be ticked, or null when it can. */
function blockedWhy(card: ProjectCard, path: string): string | null {
  if (card.links.includes(path)) return 'Already added';
  // The skill refuses this (a shared project would show the team something private), so say so up front.
  if (card.space !== 'personal' && path.startsWith('personal/')) return "Personal: can't be shared";
  return null;
}

function Picker({
  card,
  onClose,
  onLinked,
}: {
  card: ProjectCard;
  onClose: () => void;
  onLinked: (count: number) => void;
}) {
  const change = useProjectChange({ reloadOnChanged: true });
  const [term, setTerm] = useState('');
  const [hits, setHits] = useState<LibrarySearchHit[] | null>(null);
  // Chosen files, by path: they stay chosen across searches, so files from several searches link in one go.
  const [picked, setPicked] = useState<Map<string, LibrarySearchHit>>(() => new Map());
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const id = useId();
  const room = PROJECT_LINKS_MAX - card.links.length;

  const search = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const q = term.trim();
    if (q.length < LIBRARY_SEARCH_QUERY.min) {
      setMessage(`Type at least ${LIBRARY_SEARCH_QUERY.min} letters.`);
      return;
    }
    setMessage('');
    setBusy(true);
    try {
      const [a, b] = await Promise.all([api.librarySearch(q, 'image'), api.librarySearch(q, 'document')]);
      setHits([...a.hits, ...b.hits]);
    } catch {
      setMessage("The search didn't work. Try again.");
    }
    setBusy(false);
  };

  const toggle = (hit: LibrarySearchHit) =>
    setPicked((p) => {
      const next = new Map(p);
      if (next.has(hit.item.path)) next.delete(hit.item.path);
      else if (next.size < room) next.set(hit.item.path, hit);
      return next;
    });

  // The skill links one file per call, so each link waits for the last and builds on the card it wrote.
  const linkChosen = async () => {
    const todo = [...picked.values()].filter((h) => blockedWhy(card, h.item.path) === null);
    if (todo.length === 0) return;
    setBusy(true);
    setMessage('');
    let expect = card.version;
    let done = 0;
    for (const h of todo) {
      setProgress(`Adding ${done + 1} of ${todo.length}`);
      const res = await change({ kind: 'link', key: card.key, path: h.item.path, expect });
      if (!res.ok) {
        // Keep what's still to do chosen, so another press finishes the job.
        const left = new Map(todo.slice(done).map((x) => [x.item.path, x] as const));
        setPicked(left);
        setProgress('');
        setBusy(false);
        setMessage(done > 0 ? `Added ${done} of ${todo.length}. ${res.message}` : res.message);
        return;
      }
      done += 1;
      expect = res.list.projects.find((p) => p.key === card.key)?.version ?? expect;
    }
    setProgress('');
    setBusy(false);
    onLinked(done);
  };

  const chosen = [...picked.values()];
  const count = chosen.length;
  // Chosen files are unsaved work: leaving the page or switching tab asks first (Actions rule 9).
  const leave = useSheetHold(count > 0);
  // Close with files chosen asks too, in the same strip (rule 9: Cancel, Esc, Back and close).
  const [askClose, setAskClose] = useState(false);
  const close = () => (count > 0 ? setAskClose(true) : onClose());
  const keepFocus = useKeepFocus();

  return (
    <section className="card proj-card" aria-label="Add files" onFocus={keepFocus.track}>
      {leave.asking || askClose ? (
        <Confirm
          label="Discard your changes"
          text="Discard your changes?"
          action="Discard changes"
          safe="Keep editing"
          variant="danger"
          busy={false}
          onConfirm={() => {
            if (leave.asking) leave.discard();
            else onClose();
          }}
          onCancel={() => {
            setAskClose(false);
            if (leave.asking) leave.keep();
            keepFocus.restore();
          }}
        />
      ) : null}
      <form className="proj-search" onSubmit={(e) => void search(e)} aria-label="Search files to add">
        <label htmlFor={id} className="visually-hidden">
          Search files to add
        </label>
        <input
          id={id}
          className="field"
          type="search"
          placeholder="Search images and documents"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          // biome-ignore lint/a11y/noAutofocus: the person just pressed Add files.
          autoFocus
        />
        <button type="submit" className="btn" aria-disabled={busy || undefined}>
          Search
        </button>
        <button
          type="button"
          className="btn"
          data-variant="quiet"
          aria-disabled={busy || undefined}
          onClick={busy ? undefined : close}
        >
          Close
        </button>
      </form>
      {message ? (
        <p className="notice" data-level="error" data-shape="box" role="alert">
          {message}
        </p>
      ) : null}
      <p className="visually-hidden" role="status">
        {progress}
      </p>
      {hits && hits.length === 0 ? <StateNote kind="empty">No files found.</StateNote> : null}
      {hits && hits.length > 0 ? (
        <ul className="lib-list proj-pick-list" aria-label="Files found">
          {hits.map((h) => {
            const why = blockedWhy(card, h.item.path);
            const on = picked.has(h.item.path);
            const boxId = `${id}-${h.item.id}`;
            return (
              <li key={h.item.id} className="line lib-row proj-pick">
                <input
                  id={boxId}
                  type="checkbox"
                  className="tick"
                  checked={why === 'Already added' || on}
                  disabled={busy || why !== null || (!on && count >= room)}
                  onChange={() => toggle(h)}
                />
                <label htmlFor={boxId} className="line-text">
                  <span className="line-title">{h.item.title || h.item.name}</span>
                  <span className="line-meta">{h.item.path}</span>
                </label>
                {why ? <span className="line-meta proj-pick-why">{why}</span> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {/* Under the results, so ticking the first file doesn't push the list down under the pointer. */}
      {count > 0 ? (
        <div className="proj-pick-bar">
          <ul className="proj-pick-chosen" aria-label="Chosen files">
            {chosen.map((h) => (
              <li key={h.item.path}>
                <span className="proj-pick-name">{h.item.title || h.item.name}</span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove ${h.item.title || h.item.name} from the chosen files`}
                  aria-disabled={busy || undefined}
                  onClick={() => !busy && toggle(h)}
                >
                  <Icon name="close" size={14} />
                </button>
              </li>
            ))}
          </ul>
          <div className="proj-actions">
            <button
              type="button"
              className="btn"
              data-variant="primary"
              data-size="small"
              aria-disabled={busy || undefined}
              onClick={() => !busy && void linkChosen()}
            >
              {progress || (count > 1 ? `Add ${count} files` : 'Add file')}
            </button>
            <button
              type="button"
              className="btn"
              data-size="small"
              data-variant="quiet"
              aria-disabled={busy || undefined}
              onClick={() => !busy && setPicked(new Map())}
            >
              Clear
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** The Kind switch's choices. "link" is not a library kind: links are document files, split out here. */
type FilesKind = LibraryKind | 'link';
type Kinds = { kind: FilesKind; word: string; spec: KindSpec };
const KINDS: Kinds[] = [
  { kind: 'document', word: 'Documents', spec: DOCUMENTS },
  { kind: 'image', word: 'Images', spec: IMAGES },
  { kind: 'link', word: 'Links', spec: LINKS },
];

/** A number for the card's version text, so one load key can refresh quietly when it changes. */
function stamp(text: string): number {
  let n = 0;
  for (const c of text) n = (n * 31 + c.charCodeAt(0)) | 0;
  return n;
}

/** The project's files: Documents, Images or Links (a Seg), with the Documents and Images apps' own filters and layout. */
function Files({
  card,
  reloads,
  canChange,
  onView,
  onChanged,
  onUnlinked,
  reveal,
  editBlocked = false,
  onEditLink,
}: {
  card: ProjectCard;
  /** Changes when something was added from outside the list, so it reloads. */
  reloads: number;
  /** A new `n` switches the list to that kind (a link was just added, so Links shows it). */
  reveal?: { kind: FilesKind; n: number } | null;
  canChange: boolean;
  onView: (item: LibraryItem) => void;
  onChanged: (message: string) => void;
  onUnlinked: (name: string) => void;
  /** True while a form is open in the tray: the Edit buttons wait (one tray form at a time). */
  editBlocked?: boolean;
  /** Present when links may be edited here: pressing Edit hands over the link's starting values. */
  onEditLink?: (edit: LinkEdit) => void;
}) {
  const { libraryVersion } = useStore();
  const change = useProjectChange({ reloadOnChanged: true });
  const [busy, setBusy] = useState(false);
  // Local state: the project page never touches what the Documents and Images apps remember.
  const [view, setView] = useState<View>({ query: '', layout: 'list', format: 'all', sort: 'newest' });
  const [chosen, setChosen] = useState<FilesKind | null>(null);
  const revealN = reveal?.n ?? 0;
  const revealKind = reveal?.kind ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new reveal moves the switch.
  useEffect(() => {
    if (revealN > 0 && revealKind) {
      setChosen(revealKind);
      // A search left over from another kind would hide what was just added.
      setView((v) => ({ ...v, query: '', format: 'all' }));
    }
  }, [revealN]);

  // One load per kind, so the Seg can show both counts. A change to the card or the library refreshes quietly.
  const refresh = stamp(`${card.version}|${libraryVersion}|${reloads}`);
  const docs = useLoaded(`${card.key}|document`, refresh, () => api.projectFiles(card.key, 'document'));
  const images = useLoaded(`${card.key}|image`, refresh, () => api.projectFiles(card.key, 'image'));
  // Links are document files (a saved web link, or a claude.ai link card), so they come out of the document load:
  // Documents and its count leave them out.
  const split = useMemo(() => {
    const all = docs.data?.items ?? [];
    return { links: all.filter(isLinkItem), documents: all.filter((i) => !isLinkItem(i)) };
  }, [docs.data]);
  const loads = {
    document: { ...docs, data: docs.data ? { ...docs.data, items: split.documents } : docs.data },
    image: images,
    link: { ...docs, data: docs.data ? { ...docs.data, items: split.links, hidden: 0 } : docs.data },
  };

  // Documents first, unless the project has only images, or only links.
  const ready = docs.status === 'ready' && images.status === 'ready';
  const onlyImages = ready && split.documents.length === 0 && (images.data?.items.length ?? 0) > 0;
  const onlyLinks =
    ready && split.documents.length === 0 && (images.data?.items.length ?? 0) === 0 && split.links.length > 0;
  const kind: FilesKind = chosen ?? (onlyImages ? 'image' : onlyLinks ? 'link' : 'document');
  const now = KINDS.find((k) => k.kind === kind) ?? KINDS[0];
  const loaded = loads[kind];
  // The library's folder groups ("Projects", "Reports") say little inside one project, so files are grouped by
  // where they sit in it: the project's own folder, its subfolders, then the files added from the library.
  const inProject = useMemo(
    () =>
      (loaded.data?.items ?? []).map((item) => ({
        ...item,
        // A web address isn't kept in a folder, so links share one heading.
        group: kind === 'link' ? SAVED_LINKS : placeIn(card, item.path),
      })),
    [loaded.data, card, kind],
  );
  // A fixed order, whatever the sort: the project folder, its subfolders A to Z, then the library.
  const order = useMemo(() => {
    const sub = [...new Set(inProject.map((i) => i.group))]
      .filter((g) => g !== IN_FOLDER && g !== FROM_LIBRARY)
      .sort((a, b) => a.localeCompare(b));
    return kind === 'link' ? [SAVED_LINKS] : [IN_FOLDER, ...sub, FROM_LIBRARY];
  }, [inProject, kind]);
  // Actions get the file as the server sent it, never the regrouped copy.
  const original = (item: LibraryItem) => loaded.data?.items.find((i) => i.id === item.id) ?? item;

  if (!now) return null;

  const unlink = async (item: LibraryItem): Promise<boolean> => {
    setBusy(true);
    const res = await change({ kind: 'unlink', key: card.key, path: item.path, expect: card.version });
    setBusy(false);
    onChanged(res.ok ? '' : res.message);
    if (res.ok) onUnlinked(item.title || item.name);
    return res.ok;
  };

  // Its own wrapper: the tools row gives every switch a fixed width, too narrow for "Documents, 12".
  const kindSeg = (
    <div className="proj-kind">
      <Seg
        label="Kind"
        value={kind}
        options={KINDS.map((k) => {
          const l = loads[k.kind];
          return {
            value: k.kind,
            label: l.status === 'ready' && l.data ? `${k.word}, ${l.data.items.length}` : k.word,
          };
        })}
        onChange={(next) => {
          setChosen(next);
          // A type like "PDFs" means nothing for images, and the search starts afresh for the other kind.
          setView((v) => ({ ...v, format: 'all' }));
        }}
      />
    </div>
  );

  return (
    // No key: the Documents/Images switch lives inside, and remounting it would drop keyboard focus.
    <LibraryBrowser
      spec={now.spec}
      // Links have no grid (and no Layout switch), whatever Documents or Images last used.
      view={kind === 'link' ? { ...view, layout: 'list' } : view}
      onView={(patch) => setView((v) => ({ ...v, ...patch }))}
      data={{
        status: loaded.status,
        message: loaded.message,
        retry: loaded.retry,
        items: inProject,
        order,
        truncated: false,
        hiddenLinks: kind === 'link' ? 0 : (loaded.data?.hidden ?? 0),
      }}
      lead={kindSeg}
      nested
      // Only Links rows get the bin (a link file lives in the project's folder, so it can be deleted like any file).
      bin={kind === 'link'}
      empty={`No ${now.word.toLowerCase()} in this project yet.`}
      // A file opens in the viewer drawer, which has "Open in Documents/Images"; no row stays selected.
      onChoose={(item) => onView(original(item))}
      rowEdit={(item) => {
        const seed = kind === 'link' && onEditLink ? linkEditSeed(original(item), card) : null;
        if (!seed || !onEditLink) return null;
        return (
          <button
            type="button"
            className="icon-btn link-copy link-edit"
            aria-label={`Edit link: ${item.title}`}
            aria-disabled={editBlocked || undefined}
            data-tip="Edit link"
            data-edit-path={item.path}
            onClick={() => {
              if (!editBlocked) onEditLink(seed);
            }}
          >
            <Icon name="edit" size={16} />
          </button>
        );
      }}
      takeOut={(item) =>
        canChange && card.links.includes(item.path)
          ? {
              label: `Remove ${item.title || item.name} from this project`,
              tip: 'Remove from this project. The file stays in the library.',
              busy,
              run: () => unlink(original(item)),
            }
          : null
      }
    />
  );
}

/** Back on a link row's Edit button, or on the "Add link" button when the row has gone. */
const focusEditButton = (path: string) =>
  requestAnimationFrame(() => {
    const row = [...document.querySelectorAll<HTMLElement>('[data-edit-path]')].find(
      (el) => el.dataset.editPath === path,
    );
    if (row) row.focus();
    else focusAddArtifact();
  });

/** Back on the page's "Add link" (or "Add a claude.ai page") button once the form has gone from the page. */
const focusAddArtifact = () =>
  requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-focus="addartifact"]')?.focus());

const IN_FOLDER = 'In the project folder';
const SAVED_LINKS = 'Saved links';
const FROM_LIBRARY = 'From the library';

/** Where a file sits in a project, as its group heading. */
export function placeIn(card: Pick<ProjectCard, 'folder' | 'links'>, path: string): string {
  if (card.links.includes(path)) return FROM_LIBRARY;
  const inside = path.startsWith(`${card.folder}/`) ? path.slice(card.folder.length + 1) : '';
  const parts = inside.split('/');
  if (parts.length < 2) return IN_FOLDER;
  // A project's own files/ and images/ folders hold what was added to it: not a heading of their own.
  if (parts.length === 2 && (parts[0] === 'files' || parts[0] === 'images')) return IN_FOLDER;
  const name = (parts[0] ?? '').replace(/[-_]+/g, ' ');
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The project's images and documents (in its folder, or linked), with Add files and Remove. */
export function ProjectFiles({
  card,
  canChange,
  linking,
  onLinking,
  addingArtifact = false,
  onAddingArtifact,
  webLinks = false,
  canEditLink = false,
  onEditingLink,
  upload,
}: {
  card: ProjectCard;
  canChange: boolean;
  /** Whether the picker is open. The page owns it: its Add files button sits in the tabs row. */
  linking: boolean;
  onLinking: (open: boolean) => void;
  /** Whether the "Add a claude.ai page" form is open. The page owns it, like `linking`. */
  addingArtifact?: boolean;
  onAddingArtifact?: (open: boolean) => void;
  /** True when the server can save web links: the same button then opens "Add link", which takes claude.ai pages too. */
  webLinks?: boolean;
  /** True when links here may be edited: the server says so and the project can be changed. */
  canEditLink?: boolean;
  /** Told whether an Edit link form is open, so the page can hold its Add files and Add link buttons meanwhile. */
  onEditingLink?: (open: boolean) => void;
  /** An upload's progress or result (the page owns the Upload button, which sits in its tabs row). */
  upload?: UploadStatus;
}) {
  const { dispatch } = useShell();
  const [message, setMessage] = useState('');
  const [done, setDone] = useState('');
  // Bumped when a page is added, so the lists reload to show it.
  const [reloads, setReloads] = useState(0);
  const [reveal, setReveal] = useState<{ kind: FilesKind; n: number } | null>(null);
  // The link being edited: its form opens in the tray, keyed by its file.
  const [editing, setEditing] = useState<LinkEdit | null>(null);
  const editTray = useRef<HTMLDivElement>(null);
  const editPath = editing?.path ?? null;
  useEffect(() => {
    if (editPath) editTray.current?.scrollIntoView?.({ block: 'nearest' });
  }, [editPath]);
  // Only one tray form at a time. The page holds Add files and Add link while an edit form is open (so its changes
  // are never dropped without asking); this only clears an edit left open if one of them opens anyway.
  useEffect(() => {
    if (linking || addingArtifact) setEditing(null);
  }, [linking, addingArtifact]);
  const editOpen = editing !== null;
  useEffect(() => {
    onEditingLink?.(editOpen);
  }, [editOpen, onEditingLink]);
  useEffect(() => () => onEditingLink?.(false), [onEditingLink]);
  // Opening the picker clears the "Added N files." line.
  useEffect(() => {
    if (linking) setDone('');
  }, [linking]);

  // A new upload word replaces what was said before it, so the newest line is the one on screen.
  const uploadText = upload?.text ?? '';
  useEffect(() => {
    if (!uploadText) return;
    setDone('');
    setMessage('');
  }, [uploadText]);

  // A file opens at once in the viewer drawer over the right of the page, like a to-do's or a chat's
  // files. Its library (the place line and "Open in Documents") is filled in when the lookup answers,
  // and only while that file is still open; if the lookup fails the file just shows without them.
  const view = async (item: LibraryItem) => {
    dispatch({ type: 'open-viewer', viewer: { item } });
    try {
      const found = (await api.libraryItems([item.id])).files[0];
      if (!found) return;
      dispatch({
        type: 'update-viewer',
        viewer: {
          item: found.item,
          place: found.scope.name,
          openIn: { app: found.item.kind === 'image' ? 'images' : 'documents', scope: found.scope.id },
        },
      });
    } catch {
      // Shown without its library's name.
    }
  };

  const status = done || (upload?.level === 'info' ? upload.text : '');

  return (
    <>
      {message ? (
        <p className="notice" data-level="error" data-shape="box" role="alert">
          {message}
        </p>
      ) : null}
      {upload && upload.level !== 'info' && upload.text ? (
        <p className="notice" data-level={upload.level} data-shape="box" role="alert">
          {upload.text}
        </p>
      ) : null}
      {/* `.lib-note`: on the gutter at 12px, as the same line in Documents and Images (Alignment). */}
      <p className={status ? 'lib-note' : 'visually-hidden'} role="status">
        {status}
      </p>
      {linking && canChange ? (
        <div className="tray lib-tray">
          <Picker
            card={card}
            onClose={() => onLinking(false)}
            onLinked={(count) => {
              onLinking(false);
              setDone(count === 1 ? 'Added 1 file.' : `Added ${count} files.`);
            }}
          />
        </div>
      ) : null}
      {editing && canChange && canEditLink ? (
        <div className="tray lib-tray" ref={editTray}>
          <AddLinkForm
            key={editing.path}
            card={card}
            editing={editing}
            onClose={() => {
              setEditing(null);
              focusEditButton(editing.path);
            }}
            onAdded={() => undefined}
            onSaved={(name) => {
              setEditing(null);
              setDone(`Saved “${name}”.`);
              setReloads((n) => n + 1);
              focusEditButton(editing.path);
            }}
            onStale={() => setReloads((n) => n + 1)}
          />
        </div>
      ) : null}
      {addingArtifact && canChange ? (
        <div className="tray lib-tray">
          {webLinks ? (
            <AddLinkForm
              card={card}
              onClose={() => {
                onAddingArtifact?.(false);
                focusAddArtifact();
              }}
              onAdded={(name) => {
                onAddingArtifact?.(false);
                setDone(`Added “${name}” to the project.`);
                setReloads((n) => n + 1);
                setReveal((r) => ({ kind: 'link', n: (r?.n ?? 0) + 1 }));
                focusAddArtifact();
              }}
            />
          ) : (
            <AddArtifactForm
              card={card}
              onClose={() => {
                onAddingArtifact?.(false);
                focusAddArtifact();
              }}
              onAdded={(name) => {
                onAddingArtifact?.(false);
                setDone(`Added “${name}” to the project.`);
                setReloads((n) => n + 1);
                focusAddArtifact();
              }}
            />
          )}
        </div>
      ) : null}
      <Files
        card={card}
        reloads={reloads}
        canChange={canChange}
        onView={(item) => void view(item)}
        onChanged={setMessage}
        onUnlinked={(name) => setDone(`${name} removed from this project.`)}
        reveal={reveal}
        editBlocked={editing !== null || linking || addingArtifact}
        onEditLink={canChange && canEditLink ? setEditing : undefined}
      />
    </>
  );
}
