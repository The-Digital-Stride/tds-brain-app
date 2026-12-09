import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import {
  HTML_UPLOAD_MAX_BYTES,
  HTML_UPLOAD_TYPES,
  LIBRARY_SEARCH_QUERY,
  type LibrarySearchHit,
  MAX_UPLOAD_BYTES,
  type TeamMember,
  TODO_ATTACHMENTS_MAX,
  TODO_UPLOAD_TYPES,
  type TodoAction,
  type TodoAttachment,
  type TodoList,
  type TodoScope,
} from '../../../shared/contract.ts';
import { isTodoLinkUrl } from '../../../shared/todo-updates.ts';
import {
  TODO_LINK_NAME_MAX,
  TODO_LINK_URL_MAX,
  TODO_LINKS_MAX,
  type TodoLink,
} from '../../../shared/todo-updates-contract.ts';
import { api, discardUpload, uploadFile } from '../api.ts';
import { TypeBadge, TypeWord } from '../apps/shared/TypeBadge.tsx';
import { namesakesTogether } from '../state/library-pick-order.ts';
import {
  hostOf,
  type StagedTodoFiles as StagedFiles,
  stagedCount,
  uploadFilesInOrder,
  versionAfter,
} from '../state/todo-staged-files.ts';
import { useStore } from '../store.tsx';
import { Confirm } from './Confirm.tsx';
import { Icon } from './Icon.tsx';
import { useShell } from './ShellProvider.tsx';

/** Said once, before an upload that will land in the person's own files (they never sync). */
export const PERSONAL_UPLOAD_WARNING =
  'This task has no client in the brain, so the file saves to your personal files. Only you can open it.';
/** Said once, before a personal file is linked to a to-do the team can read. */
export const PERSONAL_PICK_WARNING =
  'Its name will show on this task for the team, but only you can open it.';
/** The one-off question's last words: "Only you can open it." or, when the task goes to someone, their name. */
function cannotOpen(holder: string | undefined, what: 'it' | 'them'): string {
  return holder ? `${holder} won't be able to open ${what}.` : `Only you can open ${what}.`;
}
/** PERSONAL_UPLOAD_WARNING, naming the person who has the task when it is not this person. */
export function personalUploadWarning(holder?: string): string {
  return `This task has no client in the brain, so the file saves to your personal files. ${cannotOpen(holder, 'it')}`;
}
/** PERSONAL_PICK_WARNING, naming the person who has the task when it is not this person. */
export function personalPickWarning(holder?: string): string {
  return `Its name will show on this task for the team, but ${cannotOpen(holder, 'it').replace(/^Only you/, 'only you')}`;
}
const TYPES_SENTENCE =
  'Only PNG, JPG, WebP, GIF, PDF, Word, Excel, PowerPoint, CSV, Markdown, text and web page (HTML) files can be added.';

const ACCEPT = TODO_UPLOAD_TYPES.map((e) => `.${e}`).join(',');
const MAX_MB = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024));
const HTML_MB = Math.round(HTML_UPLOAD_MAX_BYTES / (1024 * 1024));

/** The extension of a file name, lower case, no dot ('' when there is none). */
function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

/**
 * The type of a library file, beside its title: a title leaves the extension out, so two files with one title
 * (a report as Markdown and as a web page) would otherwise look the same. The label is the Files row's badge;
 * screen readers get the hidden word. Nothing for a file with no extension.
 */
function FileType({ ext }: { ext: string | undefined }) {
  if (!ext) return null;
  return (
    <>
      <TypeBadge ext={ext} />
      <TypeWord ext={ext} />
    </>
  );
}
/**
 * " (PDF, Acme Heating)" for a button's name: several files often share one title (every client has a "Terms"),
 * so the type and where the file lives tell them apart. '' when neither is known.
 */
function typeInWords(ext: string | undefined, place?: string): string {
  const parts = [ext?.toUpperCase(), place].filter(Boolean);
  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
}

/**
 * A library file as the picker lists it: its type in the Files row's slot, then the shared `.line` text, the
 * title over where the file lives. Every title and every place starts on one x, however long the title is.
 * `note` is added to the second line ("Acme Heating, already added").
 */
function PickedFile({ hit, note }: { hit: LibrarySearchHit; note?: string }) {
  const ext = hit.item.ext;
  return (
    <>
      {ext ? <TypeBadge ext={ext} /> : null}
      <span className="line-text">
        <span className="line-title">{hit.item.title || hit.item.name}</span>
        <span className="line-meta">
          {ext ? <span className="visually-hidden">{`, ${ext.toUpperCase()}, `}</span> : null}
          {note ? `${hit.scope.name}, ${note}` : hit.scope.name}
        </span>
      </span>
    </>
  );
}

/** Splits chosen files into those that can be added and the sentences about those that can't (type, size). */
function checkFiles(files: File[]): { ok: File[]; problems: string[] } {
  const ok: File[] = [];
  const problems: string[] = [];
  for (const f of files) {
    if (!TODO_UPLOAD_TYPES.includes(extOf(f.name)))
      problems.push(`"${f.name}" wasn't added: that type can't be added.`);
    else if (HTML_UPLOAD_TYPES.includes(extOf(f.name)) && f.size > HTML_UPLOAD_MAX_BYTES)
      problems.push(`"${f.name}" wasn't added: web pages can be up to ${HTML_MB} MB.`);
    else if (f.size > MAX_UPLOAD_BYTES) problems.push(`"${f.name}" wasn't added: it is over ${MAX_MB} MB.`);
    else ok.push(f);
  }
  if (problems.some((p) => p.includes('that type'))) problems.push(TYPES_SENTENCE);
  return { ok, problems };
}

/** "your personal files" or "<Client>'s Files"; else the folder a saved path is in. */
function whereWords(path: string, personal: boolean, clients: { slug: string; name: string }[]): string {
  if (personal) return 'your personal files';
  const m = /^clients\/([^/]+)\/(?:files|images)\//.exec(path);
  if (m) {
    const name = clients.find((c) => c.slug === m[1])?.name ?? (m[1] as string);
    return `${name}'s Files`;
  }
  const i = path.lastIndexOf('/');
  return i > 0 ? path.slice(0, i) : path;
}

/** What a file row says when the file can't be opened (or is only here), or null for a plain, openable file. */
function quietNote(
  a: TodoAttachment,
  me: string,
  team: TeamMember[],
  todoIsPersonal: boolean,
): string | null {
  if (a.personal) {
    if (a.holder !== null && a.holder !== me) {
      const name = team.find((m) => m.slug === a.holder)?.name ?? a.holder;
      return `Only on ${name.split(/\s+/)[0]}'s Mac`;
    }
    if (a.libraryId === null) return "Can't be found";
    // Mine: it opens, and a teammate who gets this to-do won't have it.
    return todoIsPersonal ? null : 'Only on your Mac';
  }
  return a.libraryId === null ? "Can't be found" : null;
}

/** The task files are added to. TodoItem fits as it is; an Asked task is { ...asked, scope: 'tds' }. */
export interface TodoFilesTarget {
  id: string;
  key: string;
  scope: TodoScope;
  version: string;
  client?: string | null;
}

export interface TodoFilesProps {
  /** The files linked to the to-do. */
  attachments: TodoAttachment[];
  /** The task, when files can be added to it (Remove too, unless `addOnly`). Null for a read-only list. */
  todo: TodoFilesTarget | null;
  /** A task the person passed on: they may add, never remove. Hides every Remove and sends no detach or unlink. */
  addOnly?: boolean;
  /** First name of whoever has the task when it is not this person: named in the one-off personal-file question. */
  holderName?: string;
  /** Told when a change starts (true) and ends (false), so a form around the block can hold its Save. */
  onWorking?: (on: boolean) => void;
  /** After any change that wrote something: the version its first step was sent with, the newest list, and the task's key. */
  onChanged?: (sentVersion: string, list: TodoList | undefined, key: string) => void;
  /** The id of a hint that describes the block (aria-describedby). */
  describedBy?: string;
  /** TodoList.canAttach (and `todo` is given): Add and Remove are shown. */
  canAttach: boolean;
  /** TodoList.canUpload: Add offers Upload. */
  canUpload: boolean;
  me: string;
  team: TeamMember[];
  /** Another change is running: Add and Remove wait. */
  busy: boolean;
  /** Other lines under the `## Files` heading (a note), shown as plain text. */
  extras?: string[];
  /** The web links in the `## Files` section. Absent from an older server. */
  links?: TodoLink[];
  /** TodoList.canLink (and `todo` is given): "Add a link" and Remove on a link are shown. */
  canLink?: boolean;
  /** Says a line in the panel's status region. */
  onStatus: (text: string, isError?: boolean) => void;
}

/** What one change tells `run`: its result, whether it wrote anything, the newest list and the version left. */
interface Changed<T> {
  out: T;
  wrote: boolean;
  list?: TodoList;
  version?: string;
}
/** Runs one change on the task with the version to send, keeping the block's working state and reports. */
type RunChange = <T>(fn: (sent: string) => Promise<Changed<T>>) => Promise<T>;

/** What a `changeTodos` batch on the task left: wrote something, and the version it now has. */
function changed(
  todo: TodoFilesTarget,
  r: { done: number; todos?: TodoList; written?: Parameters<typeof versionAfter>[2] },
) {
  return {
    wrote: r.done > 0,
    ...(r.todos ? { list: r.todos } : {}),
    ...(r.done > 0 ? { version: versionAfter(todo, r.todos, r.written) } : {}),
  };
}

/**
 * The Files block under a to-do's details: the files linked in its `## Files` section, each opening in the
 * file viewer, with Remove and "Add a file" when files can be changed. Plan 2026-11-16-todo-attachments.
 * With web links (plan 2026-11-27-task-updates-handback) it is "Files and links": each link opens in a new
 * tab, with Remove and "Add a link" for the person who can change the task.
 */
export function TodoFiles(props: TodoFilesProps) {
  const { attachments, todo, canAttach, me, team, onStatus } = props;
  const extras = props.extras ?? [];
  const links = props.links ?? [];
  const change = canAttach && todo !== null;
  const changeLinks = props.canLink === true && todo !== null;
  const combined = changeLinks || links.length > 0;
  const { changeTodos } = useStore();
  const { dispatch } = useShell();
  const headId = useId();
  const addButton = useRef<HTMLButtonElement>(null);
  const linkButton = useRef<HTMLButtonElement>(null);
  const headRef = useRef<HTMLHeadingElement>(null);
  const [working, setWorking] = useState(false);
  const busy = props.busy || working;
  const canRemove = change && props.addOnly !== true;
  const canUnlink = changeLinks && props.addOnly !== true;
  // The version the last change left, sent until the list's own moves on: a task the person passed on is in
  // no list the store reloads at once, so its prop lags (else a quick second add reads as someone else's change).
  const left = useRef<{ key: string; from: string; version: string } | null>(null);
  const run: RunChange = async (fn) => {
    if (todo === null) throw new Error('No task to change.');
    const from = todo.version;
    const l = left.current;
    const sent = l && l.key === todo.key && l.from === from ? l.version : from;
    setWorking(true);
    props.onWorking?.(true);
    try {
      const c = await fn(sent);
      if (c.version) left.current = { key: todo.key, from, version: c.version };
      else if (c.wrote) left.current = null;
      if (c.wrote) props.onChanged?.(sent, c.list, todo.key);
      return c.out;
    } finally {
      setWorking(false);
      props.onWorking?.(false);
    }
  };

  if (attachments.length === 0 && extras.length === 0 && links.length === 0 && !change && !changeLinks)
    return null;

  const open = async (a: TodoAttachment) => {
    if (a.libraryId === null) return;
    try {
      const { files } = await api.libraryItems([a.libraryId]);
      const f = files[0];
      if (!f) return onStatus("Couldn't open that file. It may have moved.", true);
      dispatch({
        type: 'open-viewer',
        viewer: {
          item: f.item,
          place: f.scope.name,
          openIn: { app: f.item.kind === 'image' ? 'images' : 'documents', scope: f.scope.id },
        },
      });
    } catch {
      onStatus("Couldn't open that file. Please try again.", true);
    }
  };

  const remove = async (a: TodoAttachment) => {
    if (!canRemove || busy || todo === null) return;
    const r = await run(async (sent) => {
      const r = await changeTodos([
        {
          kind: 'detach',
          id: todo.id,
          path: a.path,
          expect: sent,
          ...(todo.scope === 'personal' ? { scope: 'personal' as const } : {}),
        },
      ]);
      return { out: r, ...changed(todo, r) };
    });
    if (r.error) onStatus(r.error.message, true);
    else onStatus(`Removed ${a.name} from this task. The file is still in the library.`);
    // The row is gone: keep the keyboard in the block.
    requestAnimationFrame(() => addButton.current?.focus({ preventScroll: true }));
  };

  const unlink = async (l: TodoLink) => {
    if (!canUnlink || busy || todo === null) return;
    const r = await run(async (sent) => {
      const r = await changeTodos([
        {
          kind: 'unlink',
          id: todo.id,
          url: l.url,
          expect: sent,
          ...(todo.scope === 'personal' ? { scope: 'personal' as const } : {}),
        },
      ]);
      return { out: r, ...changed(todo, r) };
    });
    if (r.error) onStatus(r.error.message, true);
    else onStatus(`Removed ${l.name} from this task.`);
    requestAnimationFrame(() => (linkButton.current ?? headRef.current)?.focus({ preventScroll: true }));
  };

  return (
    <section className="todo-files" aria-labelledby={headId} aria-describedby={props.describedBy}>
      <h3 className="todo-files-head" id={headId} ref={headRef} tabIndex={-1}>
        {combined ? 'Files and links' : 'Files'}
      </h3>
      {attachments.length === 0 ? (
        extras.length === 0 && links.length === 0 ? (
          <p className="todo-empty">{combined ? 'No files or links yet.' : 'No files yet.'}</p>
        ) : null
      ) : (
        <ul className="todo-files-list">
          {attachments.map((a) => {
            const note = quietNote(a, me, team, todo?.scope === 'personal');
            const openable = a.libraryId !== null && !(a.personal && a.holder !== null && a.holder !== me);
            return (
              <li key={a.path} className="todo-file">
                <Icon name={a.kind === 'image' ? 'image' : 'doc'} size={16} />
                {openable ? (
                  <button type="button" className="btn" data-size="small" onClick={() => void open(a)}>
                    {a.name}
                  </button>
                ) : (
                  <span className="todo-file-name">{a.name}</span>
                )}
                {note ? <span className="todo-file-note">{note}</span> : null}
                {canRemove ? (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Remove ${a.name} from this task`}
                    data-tip="Remove from this task. The file stays in the library."
                    aria-disabled={busy ? true : undefined}
                    onClick={() => void remove(a)}
                  >
                    <Icon name="close" size={14} />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {links.length > 0 ? (
        <ul className="todo-files-list" aria-label="Links">
          {links.map((l) => (
            <li key={l.url} className="todo-file">
              <Icon name="link" size={16} />
              <a className="btn" data-size="small" href={l.url} target="_blank" rel="noopener noreferrer">
                {l.name}
                <span className="visually-hidden"> (opens in a new tab)</span>
              </a>
              <span className="todo-file-note">{hostOf(l.url)}</span>
              {canUnlink ? (
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove ${l.name} from this task`}
                  data-tip="Remove from this task"
                  aria-disabled={busy ? true : undefined}
                  onClick={() => void unlink(l)}
                >
                  <Icon name="close" size={14} />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {extras.length > 0 ? (
        <ul className="todo-files-extras">
          {extras.map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: lines can repeat and never reorder.
            <li key={i}>{line}</li>
          ))}
        </ul>
      ) : null}
      {change || changeLinks ? (
        <div className="todo-add-row">
          {change ? (
            <AddFile
              {...props}
              todo={todo}
              busy={busy}
              run={run}
              addButton={addButton}
              headRef={headRef}
              atMax={attachments.length >= TODO_ATTACHMENTS_MAX}
            />
          ) : null}
          {changeLinks && todo !== null ? (
            <AddLink
              busy={busy}
              linkButton={linkButton}
              headRef={headRef}
              atMax={links.length >= TODO_LINKS_MAX}
              send={async (address, label) => {
                const r = await run(async (sent) => {
                  const r = await changeTodos([
                    {
                      kind: 'link',
                      id: todo.id,
                      url: address,
                      ...(label ? { name: label } : {}),
                      expect: sent,
                      ...(todo.scope === 'personal' ? { scope: 'personal' as const } : {}),
                    },
                  ]);
                  return { out: r, ...changed(todo, r) };
                });
                if (r.error) {
                  onStatus(r.error.message, true);
                  return r.error.message;
                }
                onStatus(`Added a link: ${label || hostOf(address)}.`);
                return null;
              }}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** Why a link's address or name can't be added, in plain words; null when both are fine. */
function linkProblem(url: string, name: string): string | null {
  if (url === '') return 'Type the web address of the link.';
  if (url.length > TODO_LINK_URL_MAX || !isTodoLinkUrl(url))
    return "That isn't a web address that can be linked. It needs to start with http:// or https://, and hold no spaces.";
  if (name.length > TODO_LINK_NAME_MAX) return `Keep the name to ${TODO_LINK_NAME_MAX} characters or fewer.`;
  if (/[[\]]/.test(name)) return "The name can't hold square brackets.";
  return null;
}

/** "Add a link": a web address and an optional name. `send` adds it and gives back a problem, or null when it went. */
function AddLink({
  busy,
  linkButton,
  headRef,
  atMax,
  send,
}: {
  busy: boolean;
  linkButton: React.RefObject<HTMLButtonElement | null>;
  headRef: React.RefObject<HTMLHeadingElement | null>;
  atMax: boolean;
  send: (address: string, label: string) => Promise<string | null>;
}) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const urlInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) urlInput.current?.focus();
  }, [open]);

  const close = () => {
    setOpen(false);
    setUrl('');
    setName('');
    setProblem(null);
    requestAnimationFrame(() => (linkButton.current ?? headRef.current)?.focus({ preventScroll: true }));
  };
  const submit = async () => {
    if (busy) return;
    const address = url.trim();
    const label = name.trim();
    const why = linkProblem(address, label);
    if (why) {
      setProblem(why);
      urlInput.current?.focus();
      return;
    }
    setProblem(null);
    const failed = await send(address, label);
    if (failed) return setProblem(failed);
    close();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !open) return;
    // One Esc closes the form, not the panel.
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  // Enter in either field adds the link; it never submits a form around the block (no <form> in here).
  const onEnter = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    e.stopPropagation();
    void submit();
  };

  if (atMax && !open) return <p className="todo-note">This task has the most links it can hold.</p>;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only listens for Esc bubbling from its own buttons and fields.
    <div className="todo-addfile" onKeyDown={onKeyDown}>
      <button
        type="button"
        className="btn"
        data-size="small"
        ref={linkButton}
        aria-expanded={open}
        aria-disabled={busy ? true : undefined}
        onClick={() => {
          if (busy) return;
          if (open) close();
          else setOpen(true);
        }}
      >
        <Icon name="plus" size={14} />
        Add a link
      </button>
      {open ? (
        // biome-ignore lint/a11y/useSemanticElements: a <form> here would sit inside the Add and Edit forms.
        <div className="todo-picker" role="group" aria-label="Add a link" onKeyDown={onEnter}>
          <div className="form-field">
            <label htmlFor={`${uid}-url`}>Web address</label>
            <input
              id={`${uid}-url`}
              ref={urlInput}
              className="field"
              inputMode="url"
              autoComplete="off"
              placeholder="https://"
              value={url}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? `${uid}-problem` : undefined}
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>
          <div className="form-field">
            <label htmlFor={`${uid}-name`}>Name (optional)</label>
            <input
              id={`${uid}-name`}
              className="field"
              autoComplete="off"
              value={name}
              maxLength={TODO_LINK_NAME_MAX}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          {problem ? (
            <p className="error" id={`${uid}-problem`} role="alert">
              {problem}
            </p>
          ) : null}
          <div className="todo-actions">
            <button
              type="button"
              className="btn"
              data-variant="primary"
              data-size="small"
              aria-disabled={busy ? true : undefined}
              onClick={() => void submit()}
            >
              Add link
            </button>
            <button type="button" className="btn" data-variant="quiet" data-size="small" onClick={close}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

type Step = 'closed' | 'choose' | 'library' | 'confirm';

function AddFile({
  todo,
  attachments,
  canUpload,
  holderName,
  busy,
  onStatus,
  addButton,
  headRef,
  run,
  atMax,
}: TodoFilesProps & {
  todo: TodoFilesTarget;
  addButton: React.RefObject<HTMLButtonElement | null>;
  headRef: React.RefObject<HTMLHeadingElement | null>;
  run: RunChange;
  atMax: boolean;
}) {
  const { changeTodos, uploadTodoFile, boot } = useStore();
  const [step, setStep] = useState<Step>('closed');
  const [pending, setPending] = useState<File[]>([]);
  const [pendingPicks, setPendingPicks] = useState<LibrarySearchHit[]>([]);
  const [pendingProblems, setPendingProblems] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  // One ask per panel for each kind: agreeing to link a personal file isn't agreeing to upload to one.
  const warnedUpload = useRef(false);
  const warnedPick = useRef(false);
  const scope = todo.scope === 'personal' ? { scope: 'personal' as const } : {};

  /** Focus goes to Add a file, or to the Files heading when that button isn't shown. */
  const focusAdd = () =>
    requestAnimationFrame(() => {
      // Only when the person hasn't moved on: focus is nowhere, or still in this Files block.
      const at = document.activeElement;
      const block = (addButton.current ?? headRef.current)?.closest('.todo-files');
      if (at && at !== document.body && !(block?.contains(at) ?? false)) return;
      (addButton.current ?? headRef.current)?.focus({ preventScroll: true });
    });
  const close = () => {
    setStep('closed');
    setPending([]);
    setPendingPicks([]);
    setPendingProblems([]);
    focusAdd();
  };

  // A TDS to-do goes to a client's folder only when its trimmed `client` is exactly a client in the brain
  // (the rule `todoChatClient` uses); otherwise the server files it under personal/.
  const clientSlug = (todo.client ?? '').trim();
  const goesPersonal = todo.scope === 'tds' && !(boot?.clients ?? []).some((c) => c.slug === clientSlug);

  /** Links library files one after another. Each step carries the version the one before left. */
  const attach = async (picks: LibrarySearchHit[]) => {
    setStep('closed');
    focusAdd();
    const r = await run(async (sent) => {
      const actions: TodoAction[] = picks.map((h, i) => ({
        kind: 'attach',
        id: todo.id,
        path: h.item.path,
        ...(i === 0 ? { expect: sent } : {}),
        ...scope,
      }));
      const r = await changeTodos(actions);
      return { out: r, ...changed(todo, r) };
    });
    if (!r.error) {
      const first = picks[0]?.item.name ?? 'file';
      onStatus(picks.length === 1 ? `Added ${first}.` : `Added ${picks.length} files.`);
    } else {
      const failed = picks[r.done]?.item.name;
      const named = failed ? ` "${failed}" couldn't be added: ` : ' ';
      onStatus(
        picks.length > 1 && r.done > 0
          ? `${r.done} of ${picks.length} added.${named}${r.error.message}`
          : `${failed ? `"${failed}" couldn't be added: ` : ''}${r.error.message}`,
        true,
      );
    }
    close();
  };

  /** Uploads files one at a time, each linked to the to-do before the next goes up. */
  const upload = async (files: File[], problems: string[] = []) => {
    focusAdd();
    const rejected = problems.length > 0 ? ` ${problems.join(' ')}` : '';
    const { saved, failure } = await run(async (sent) => {
      const r = await uploadFilesInOrder(
        { id: todo.id, scope: todo.scope, version: sent },
        files,
        { uploadTodoFile, uploadFile, discardUpload },
        (i, file) =>
          onStatus(files.length === 1 ? `Adding ${file.name}…` : `Adding ${i + 1} of ${files.length}…`),
      );
      return { out: r, wrote: r.saved.length > 0, list: r.list, version: r.version };
    });
    const last = saved[saved.length - 1];
    const wheres = new Set(saved.map((s) => whereWords(s.path, s.personal, boot?.clients ?? [])));
    const where = last && wheres.size === 1 ? ` Saved in ${[...wheres][0]}.` : '';
    const added =
      saved.length === 1 && last
        ? `Added ${last.path.split('/').pop()}.${where}`
        : `Added ${saved.length} files.${where}`;
    if (failure) {
      const fail = `"${failure.name}" couldn't be added: ${failure.message}`;
      onStatus(
        `${saved.length > 0 ? `${saved.length} of ${files.length} added. ${fail}` : fail}${rejected}`,
        true,
      );
    } else onStatus(`${added}${rejected}`);
    close();
  };

  /** Checks type and size, then asks once about personal files, then uploads. */
  const choose = (list: FileList | null) => {
    const files = [...(list ?? [])];
    if (fileInput.current) fileInput.current.value = '';
    if (files.length === 0) return;
    const { ok, problems } = checkFiles(files);
    if (ok.length === 0) {
      if (problems.length > 0) onStatus(problems.join(' '), true);
      return close();
    }
    if (attachments.length + ok.length > TODO_ATTACHMENTS_MAX) {
      onStatus(`A task can hold up to ${TODO_ATTACHMENTS_MAX} files.`, true);
      return close();
    }
    if (goesPersonal && !warnedUpload.current) {
      setPending(ok);
      setPendingProblems(problems);
      setStep('confirm');
      return;
    }
    setStep('closed');
    void upload(ok, problems);
  };

  /** Library picks: a personal file on a team to-do is asked about once first. */
  const pick = (picks: LibrarySearchHit[]) => {
    if (
      todo.scope === 'tds' &&
      !warnedPick.current &&
      picks.some((h) => h.item.path.startsWith('personal/'))
    ) {
      setPendingPicks(picks);
      setStep('confirm');
      return;
    }
    void attach(picks);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || step === 'closed') return;
    // One Esc closes the picker, not the panel.
    e.preventDefault();
    e.stopPropagation();
    close();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only listens for Esc bubbling from its own buttons and fields.
    <div className="todo-addfile" onKeyDown={onKeyDown}>
      <input
        ref={fileInput}
        type="file"
        multiple
        accept={ACCEPT}
        className="visually-hidden"
        tabIndex={-1}
        aria-label="Choose files to upload"
        onChange={(e) => choose(e.target.files)}
      />
      {step === 'closed' ? (
        atMax ? (
          <p className="todo-note">This task has the most files it can hold.</p>
        ) : (
          <button
            type="button"
            className="btn"
            data-size="small"
            ref={addButton}
            aria-disabled={busy ? true : undefined}
            aria-expanded={false}
            onClick={() => {
              if (!busy) setStep('choose');
            }}
          >
            <Icon name="plus" size={14} />
            Add a file
          </button>
        )
      ) : (
        // The button stays in the page (so focus has somewhere to return to) while its choices show.
        <button
          type="button"
          className="btn"
          data-size="small"
          ref={addButton}
          aria-expanded={true}
          onClick={close}
        >
          <Icon name="plus" size={14} />
          Add a file
        </button>
      )}
      {step === 'choose' ? (
        <div className="todo-addfile-choices">
          <button type="button" className="btn" data-size="small" onClick={() => setStep('library')}>
            From the library
          </button>
          {canUpload ? (
            <button
              type="button"
              className="btn"
              data-size="small"
              onClick={() => fileInput.current?.click()}
            >
              Upload
            </button>
          ) : null}
        </div>
      ) : null}
      {step === 'confirm' ? (
        <Confirm
          label="Add personal files"
          text={pendingPicks.length > 0 ? personalPickWarning(holderName) : personalUploadWarning(holderName)}
          action="Continue"
          variant="primary"
          busy={false}
          onConfirm={() => {
            const files = pending;
            const picks = pendingPicks;
            if (files.length > 0) warnedUpload.current = true;
            if (picks.length > 0) warnedPick.current = true;
            const problems = pendingProblems;
            setPending([]);
            setPendingPicks([]);
            setPendingProblems([]);
            setStep('closed');
            if (picks.length > 0) void attach(picks);
            else void upload(files, problems);
          }}
          onCancel={close}
        />
      ) : null}
      {step === 'library' ? (
        <LibraryPicker
          linked={new Set(attachments.map((a) => a.path))}
          room={TODO_ATTACHMENTS_MAX - attachments.length}
          onAdd={pick}
          onCancel={close}
        />
      ) : null}
    </div>
  );
}

/** A search over the library's images and documents; tick one or several, then add them. */
function LibraryPicker({
  linked,
  room,
  onAdd,
  onCancel,
}: {
  linked: Set<string>;
  room: number;
  onAdd: (picks: LibrarySearchHit[]) => void;
  onCancel: () => void;
}) {
  const uid = useId();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<LibrarySearchHit[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<Map<string, LibrarySearchHit>>(new Map());
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const term = q.trim();
  const ready = term.length >= LIBRARY_SEARCH_QUERY.min;
  // Search as the person types, after a short pause. A newer search makes an older answer stale.
  useEffect(() => {
    setHits(null);
    setFailed(false);
    if (!ready) return;
    let current = true;
    const timer = setTimeout(() => {
      Promise.all([api.librarySearch(term, 'image'), api.librarySearch(term, 'document')]).then(
        ([a, b]) => {
          if (!current) return;
          setFailed(false);
          // Documents, then pictures, as the search ranked them; files that share a title side by side.
          setHits(namesakesTogether([...b.hits, ...a.hits]));
        },
        () => {
          if (!current) return;
          setFailed(true);
          setHits(null);
        },
      );
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [term, ready]);

  const toggle = (hit: LibrarySearchHit) =>
    setPicked((p) => {
      const next = new Map(p);
      if (next.has(hit.item.path)) next.delete(hit.item.path);
      else if (next.size < room) next.set(hit.item.path, hit);
      return next;
    });
  const submit = () => {
    if (picked.size > 0) onAdd([...picked.values()]);
  };
  // Enter in the search field or a tick box adds what is ticked; it never submits a form around the picker.
  const onEnter = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    e.stopPropagation();
    submit();
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a <form> here would sit inside the Add and Edit forms.
    <div className="todo-picker" role="group" aria-label="Add files from the library" onKeyDown={onEnter}>
      <label htmlFor={`${uid}-q`} className="label">
        Search the library
      </label>
      <input
        id={`${uid}-q`}
        ref={input}
        type="search"
        className="field"
        value={q}
        placeholder="Name of an image or document"
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="todo-picker-results" role="status">
        {failed ? (
          <p className="todo-note">Couldn't search the library. Please try again.</p>
        ) : !ready ? (
          <p className="todo-note">Type at least {LIBRARY_SEARCH_QUERY.min} letters.</p>
        ) : hits === null ? (
          <p className="todo-note">Searching…</p>
        ) : hits.length === 0 ? (
          <p className="todo-note">Nothing found.</p>
        ) : (
          <p className="todo-note">{hits.length} found</p>
        )}
      </div>
      {hits && hits.length > 0 ? (
        <ul className="todo-picker-list" aria-label="Files found">
          {hits.map((h) => {
            const already = linked.has(h.item.path);
            const id = `${uid}-${h.item.id}`;
            return (
              <li key={h.item.id} className="line">
                <input
                  id={id}
                  type="checkbox"
                  className="tick"
                  checked={already || picked.has(h.item.path)}
                  disabled={already || (!picked.has(h.item.path) && picked.size >= room)}
                  onChange={() => toggle(h)}
                />
                <label htmlFor={id}>
                  <PickedFile hit={h} {...(already ? { note: 'already added' } : {})} />
                </label>
              </li>
            );
          })}
        </ul>
      ) : null}
      {/* Under the results, so a tick never pushes the list down under the pointer; and stuck to the foot of the
          panel's scroller, so what is chosen and Add stay in view under a long list (as a project's Add files). */}
      <div className="todo-picker-bar">
        {picked.size > 0 ? (
          <div className="todo-picker-chosen">
            <span className="label">Chosen:</span>
            <ul className="todo-picker-list" aria-label="Chosen files">
              {[...picked.values()].map((h) => (
                <li key={h.item.path}>
                  <PickedFile hit={h} />
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Remove ${h.item.title || h.item.name}${typeInWords(h.item.ext, h.scope.name)} from the chosen files`}
                    onClick={() => toggle(h)}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="todo-actions">
          <button
            type="button"
            className="btn"
            data-variant="primary"
            data-size="small"
            disabled={picked.size === 0}
            onClick={submit}
          >
            {picked.size > 1 ? `Add ${picked.size} files` : 'Add file'}
          </button>
          <button type="button" className="btn" data-variant="quiet" data-size="small" onClick={onCancel}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

/** Files and links chosen in the Add form: held until the task exists, then added by `applyStagedFiles`. */
export interface StagedTodoFilesProps {
  value: StagedFiles;
  onChange: (value: StagedFiles) => void;
  canUpload: boolean;
  canLink: boolean;
  /** Where the new task will live: a personal task never shows a file to the team. */
  scope: TodoScope;
  /** The client the chosen project belongs to (its folder name), or null. */
  client: string | null;
  /** First name of the person the task is for, when it is someone else. */
  holderName?: string;
  busy: boolean;
  onStatus?: (text: string, isError?: boolean) => void;
}

const sameFile = (a: File, b: File) =>
  a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

/**
 * The Files block of the Add form: the same heading, rows and two buttons as the live block, but each
 * choice is only held (with a Remove). A line under the list says, as it stands, where uploads will go.
 */
export function StagedTodoFiles({
  value,
  onChange,
  canUpload,
  canLink,
  scope,
  client,
  holderName,
  busy,
  onStatus,
}: StagedTodoFilesProps) {
  const { boot } = useStore();
  const headId = useId();
  const headRef = useRef<HTMLHeadingElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const linkButton = useRef<HTMLButtonElement>(null);
  // The Add form has no status line of its own while typing, so a problem shows here as well.
  const [problem, setProblem] = useState<string | null>(null);
  const say = (text: string) => {
    setProblem(text);
    onStatus?.(text, true);
  };
  const clear = () => setProblem(null);
  // What was just chosen or removed, for a screen reader: nothing else here says it (WCAG 4.1.3). The notes
  // about who can open a file are read out from the same line, as they only appear after a choice.
  const [what, setWhat] = useState('');
  const change = (next: StagedFiles, did: string) => {
    onChange(next);
    const n = stagedCount(next);
    const held =
      n === 0
        ? 'No files or links chosen.'
        : n === 1
          ? '1 file or link chosen.'
          : `${n} files and links chosen.`;
    setWhat(`${did} ${held}`);
  };
  const files = value.picks.length + value.uploads.length;
  const slug = (client ?? '').trim();
  const noClient = !(boot?.clients ?? []).some((c) => c.slug === slug);
  const uploadNote =
    scope === 'tds' && value.uploads.length > 0 && noClient
      ? `This task has no client in the brain, so uploaded files save to your personal files. ${cannotOpen(holderName, 'them')}`
      : null;
  const pickNote =
    scope === 'tds' && value.picks.some((h) => h.item.path.startsWith('personal/'))
      ? `A personal file's name shows on this task for the team, but ${cannotOpen(holderName, 'it').replace(/^Only you/, 'only you')}`
      : null;
  const row = (
    key: string,
    icon: 'image' | 'doc' | 'link',
    name: string,
    note: string | null,
    drop: () => StagedFiles,
    /** A library file: its type, and where it lives as the row's note. */
    lib?: { ext: string | undefined; place: string },
  ) => (
    <li key={key} className="todo-file">
      <Icon name={icon} size={16} />
      <FileType ext={lib?.ext} />
      <span className="todo-file-name">
        {name}
        {/* Under the title, as in the picker: beside it, a long title left the client as a ragged column. */}
        {lib ? <span className="todo-file-note">{lib.place}</span> : null}
      </span>
      {!lib && note ? <span className="todo-file-note">{note}</span> : null}
      <button
        type="button"
        className="icon-btn"
        aria-label={`Remove ${name}${lib ? typeInWords(lib.ext, lib.place) : ''}`}
        data-tip="Remove"
        aria-disabled={busy ? true : undefined}
        onClick={() => {
          if (busy) return;
          change(drop(), `Removed ${name}.`);
          clear();
          requestAnimationFrame(() => (addButton.current ?? headRef.current)?.focus({ preventScroll: true }));
        }}
      >
        <Icon name="close" size={14} />
      </button>
    </li>
  );

  return (
    <section className="todo-files" aria-labelledby={headId}>
      <h3 className="todo-files-head" id={headId} ref={headRef} tabIndex={-1}>
        Files and links
      </h3>
      <p className="visually-hidden" role="status">
        <span>{what}</span> <span>{[uploadNote, pickNote].filter(Boolean).join(' ')}</span>
      </p>
      {files > 0 ? (
        <ul className="todo-files-list">
          {value.picks.map((h) =>
            row(
              h.item.path,
              h.item.kind === 'image' ? 'image' : 'doc',
              h.item.title || h.item.name,
              null,
              () => ({ ...value, picks: value.picks.filter((p) => p !== h) }),
              { ext: h.item.ext, place: h.scope.name },
            ),
          )}
          {value.uploads.map((f) =>
            row(
              `${f.name}:${f.size}:${f.lastModified}`,
              ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(extOf(f.name)) ? 'image' : 'doc',
              f.name,
              null,
              () => ({ ...value, uploads: value.uploads.filter((u) => u !== f) }),
            ),
          )}
        </ul>
      ) : null}
      {value.links.length > 0 ? (
        <ul className="todo-files-list" aria-label="Links">
          {value.links.map((l) =>
            row(l.url, 'link', l.name || hostOf(l.url) || l.url, l.name ? hostOf(l.url) : null, () => ({
              ...value,
              links: value.links.filter((x) => x !== l),
            })),
          )}
        </ul>
      ) : null}
      {uploadNote ? <p className="todo-note">{uploadNote}</p> : null}
      {pickNote ? <p className="todo-note">{pickNote}</p> : null}
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="todo-add-row">
        <StagedAddFile
          value={value}
          onChange={change}
          canUpload={canUpload}
          busy={busy}
          addButton={addButton}
          headRef={headRef}
          say={say}
          clear={clear}
        />
        {canLink ? (
          <AddLink
            busy={busy}
            linkButton={linkButton}
            headRef={headRef}
            atMax={value.links.length >= TODO_LINKS_MAX}
            send={async (address, label) => {
              if (value.links.some((l) => l.url === address)) return 'That link is already added.';
              change(
                { ...value, links: [...value.links, { url: address, name: label }] },
                `Added a link: ${label || hostOf(address)}.`,
              );
              clear();
              return null;
            }}
          />
        ) : null}
      </div>
    </section>
  );
}

/** "Add a file" for the Add form: From the library and Upload both hold what is chosen. */
function StagedAddFile({
  value,
  onChange,
  canUpload,
  busy,
  addButton,
  headRef,
  say,
  clear,
}: {
  value: StagedFiles;
  onChange: (value: StagedFiles, did: string) => void;
  canUpload: boolean;
  busy: boolean;
  addButton: React.RefObject<HTMLButtonElement | null>;
  headRef: React.RefObject<HTMLHeadingElement | null>;
  say: (text: string) => void;
  clear: () => void;
}) {
  const [step, setStep] = useState<'closed' | 'choose' | 'library'>('closed');
  const fileInput = useRef<HTMLInputElement>(null);
  const held = value.picks.length + value.uploads.length;
  const atMax = held >= TODO_ATTACHMENTS_MAX;
  const close = () => {
    setStep('closed');
    requestAnimationFrame(() => (addButton.current ?? headRef.current)?.focus({ preventScroll: true }));
  };

  const choose = (list: FileList | null) => {
    const files = [...(list ?? [])];
    if (fileInput.current) fileInput.current.value = '';
    if (files.length === 0) return;
    const { ok, problems } = checkFiles(files);
    const fresh = ok.filter((f) => !value.uploads.some((u) => sameFile(u, f)));
    for (const f of ok) if (!fresh.includes(f)) problems.push(`"${f.name}" is already added.`);
    if (fresh.length === 0) {
      if (problems.length > 0) say(problems.join(' '));
      return close();
    }
    if (held + fresh.length > TODO_ATTACHMENTS_MAX) {
      say(`A task can hold up to ${TODO_ATTACHMENTS_MAX} files.`);
      return close();
    }
    onChange(
      { ...value, uploads: [...value.uploads, ...fresh] },
      fresh.length === 1 ? `Added ${fresh[0]?.name}.` : `Added ${fresh.length} files.`,
    );
    if (problems.length > 0) say(problems.join(' '));
    else clear();
    close();
  };
  const pick = (hits: LibrarySearchHit[]) => {
    const have = new Set(value.picks.map((h) => h.item.path));
    const fresh = hits.filter((h) => !have.has(h.item.path));
    if (held + fresh.length > TODO_ATTACHMENTS_MAX) {
      say(`A task can hold up to ${TODO_ATTACHMENTS_MAX} files.`);
      return close();
    }
    const one = fresh[0]?.item;
    if (fresh.length > 0)
      onChange(
        { ...value, picks: [...value.picks, ...fresh] },
        fresh.length === 1 && one ? `Added ${one.title || one.name}.` : `Added ${fresh.length} files.`,
      );
    clear();
    close();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || step === 'closed') return;
    // One Esc closes the picker, not the panel.
    e.preventDefault();
    e.stopPropagation();
    close();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only listens for Esc bubbling from its own buttons and fields.
    <div className="todo-addfile" onKeyDown={onKeyDown}>
      <input
        ref={fileInput}
        type="file"
        multiple
        accept={ACCEPT}
        className="visually-hidden"
        tabIndex={-1}
        aria-label="Choose files to upload"
        onChange={(e) => choose(e.target.files)}
      />
      {atMax && step === 'closed' ? (
        <p className="todo-note">This task has the most files it can hold.</p>
      ) : (
        <button
          type="button"
          className="btn"
          data-size="small"
          ref={addButton}
          aria-expanded={step !== 'closed'}
          aria-disabled={busy ? true : undefined}
          onClick={() => {
            if (busy) return;
            if (step === 'closed') setStep('choose');
            else close();
          }}
        >
          <Icon name="plus" size={14} />
          Add a file
        </button>
      )}
      {step === 'choose' ? (
        <div className="todo-addfile-choices">
          <button type="button" className="btn" data-size="small" onClick={() => setStep('library')}>
            From the library
          </button>
          {canUpload ? (
            <button
              type="button"
              className="btn"
              data-size="small"
              onClick={() => fileInput.current?.click()}
            >
              Upload
            </button>
          ) : null}
        </div>
      ) : null}
      {step === 'library' ? (
        <LibraryPicker
          linked={new Set(value.picks.map((h) => h.item.path))}
          room={TODO_ATTACHMENTS_MAX - held}
          onAdd={pick}
          onCancel={close}
        />
      ) : null}
    </div>
  );
}
