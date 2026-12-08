/**
 * The library index (plan decisions 4 to 6): finds the images and documents in one scope, keeps the
 * listing in memory until the watcher says that scope changed, and maps opaque ids back to files.
 *
 * Read-only towards the brain. Image sizes and Markdown titles are kept in the app's own data folder
 * (`<dataDir>/library-meta.json`), never under the brain root.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, type Dirent, promises as fs } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import sharp from 'sharp';
import type {
  ClientInfo,
  LibraryAllResponse,
  LibraryFile,
  LibraryItem,
  LibraryKind,
  LibraryListing,
  LibraryRecentResponse,
  LibraryScope,
  LibrarySearchHit,
  LibrarySearchResponse,
  LibraryView,
  Role,
} from '../../shared/contract.ts';
import { LIBRARY_ALL_MAX, LIBRARY_RECENT_MAX, LIBRARY_SEARCH_MAX } from '../../shared/contract.ts';
import { PROTECTED_CLIENT_FILES, PROTECTED_NAMES } from '../../shared/files-contract.ts';
import {
  isLinkFilePath,
  LINK_TYPES,
  type LinkSource,
  type LinkType,
  linkSource,
  validLink,
} from '../../shared/links.ts';
import {
  ARTIFACT_HEAD_BYTES,
  type ArtifactSource,
  artifactSource,
  isArtifactUrl,
  linkCardFields,
} from '../../shared/pages.ts';
import {
  LEGACY_PROJECTS_SCOPE,
  type ProjectCard,
  type ProjectFilesResponse,
  type ProjectKey,
} from '../../shared/projects-contract.ts';
import { asString, parseFrontmatter } from './frontmatter.ts';
import {
  classify,
  extOf,
  type FileClass,
  groupFor,
  isHiddenInTemplates,
  isInSharedProjectFolder,
  isNeverListed,
  orderGroups,
  tidyFileName,
} from './library-rules.ts';
import type { MyChanges } from './my-changes.ts';
import { isHiddenKey, isHiddenPath, type ProjectsIndex } from './projects.ts';

export const LIMITS = { depth: 8, listed: 5000, visited: 50_000 } as const;
export const THUMB_MAX_BYTES = 50 * 1024 * 1024;
export const TEXT_MAX_BYTES = 1024 * 1024;
export const PAGE_MAX_BYTES = 5 * 1024 * 1024;
/** Without a live watcher, a listing older than this is walked again. */
export const STALE_AFTER_MS = 30_000;

const TITLE_BYTES = 8 * 1024;
const IMAGE_HEAD_BYTES = 64 * 1024;
/** An SVG over this size gets no picture: drawing one can take a long time. */
export const SVG_MAX_BYTES = 1024 * 1024;
const SVG_HEAD_BYTES = 8 * 1024;
const META_CONCURRENCY = 8;
const MAX_ID_LENGTH = 400;
const HASH_LENGTH = 24;
const META_FILE = 'library-meta.json';

export type WatchFolder = 'clients' | 'personal' | 'templates' | 'projects';

export interface LibraryOptions {
  /** The brain's clients, as `BrainReaders.clients()` gives them. */
  clients: () => Promise<ClientInfo[]>;
  /** The app's data folder. Null or missing: sizes and titles are kept in memory only. */
  dataDir?: string | null;
  now?: () => number;
  /** Tests lower the caps. */
  limits?: Partial<{ depth: number; listed: number; visited: number }>;
  /** Tests count walks. */
  onWalk?: (scope: string) => void;
  /** Tests hold a build after its walk, to change things while it is in flight. */
  afterWalk?: (scope: string) => Promise<void> | void;
  /**
   * True where Quick Look can draw documents (`quickLookAvailable()`), so PDFs and Office files are
   * offered a picture (never web pages: see `DOC_THUMB_EXTS`). Must match what the thumbnailer was given. Default false.
   */
  docThumbs?: boolean;
  /**
   * True where Chrome can draw web pages (`chromeAvailable()`, plan 2026-12-08-html-thumbnails-and-uploads), so
   * html and htm files are offered a picture. Must match what the thumbnailer was given. Default false.
   */
  pageThumbs?: boolean;
  /** Search limits. Tests lower them. */
  search?: Partial<{ budgetMs: number; concurrency: number }>;
  /**
   * Whether this person may delete library files at all (plan 2026-11-15-delete-library-files): the
   * `tdsapp-files` skill reports its capability and its `roles:` allow them. Returns their role, or
   * null for no. Missing: nothing is deletable, so older fakes and brains show no bin.
   */
  deletion?: () => Promise<{ role: Role } | null>;
  /**
   * The paths (from the brain's root) git ignores, out of those asked about, or null when git can't
   * answer. Default: one `git check-ignore --stdin -z` in the brain. Tests inject a fake.
   */
  ignored?: (rels: string[]) => Promise<Set<string> | null>;
  /**
   * The projects index (projects R1, decision 7). Each item served gets `projects` from it, worked out
   * at serve time and never cached with the listing: a card edit changes items cached in another scope.
   * Missing, or failing: items carry no `projects`.
   * Restricted projects (plan 2026-11-27, decision 5): also leaves a hidden project's files out of every
   * answer, at serve time, and its call notes filed outside its folder (`isHiddenCallNote`). Failing: every
   * project folder's files, and every call note naming a project, are left out (decision 4).
   */
  projects?: () => Promise<ProjectsIndex>;
  /** Tests count the call notes whose frontmatter is read to judge them. */
  onNoteRead?: (rel: string) => void;
}

/** Names and paths the script refuses to delete (shared/files-contract.ts), checked case-insensitively. */
export function isProtectedFile(rel: string): boolean {
  const parts = rel.toLowerCase().split('/');
  const name = parts[parts.length - 1] ?? '';
  if ((PROTECTED_NAMES as readonly string[]).includes(name)) return true;
  return (
    parts.length === 3 &&
    parts[0] === 'clients' &&
    (PROTECTED_CLIENT_FILES as readonly string[]).includes(name)
  );
}

const CHECK_IGNORE_TIMEOUT_MS = 10_000;

/** Which of `rels` git ignores, from one `git check-ignore --stdin -z`; null when git can't say. */
export function gitIgnored(root: string, rels: string[]): Promise<Set<string> | null> {
  if (rels.length === 0) return Promise.resolve(new Set());
  return new Promise((resolve) => {
    try {
      const child = execFile(
        'git',
        ['check-ignore', '--stdin', '-z'],
        { cwd: root, timeout: CHECK_IGNORE_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
        (err, stdout) => {
          const code = (err as { code?: unknown } | null)?.code;
          // Exit 0: some are ignored. Exit 1: none are. Anything else (128, a missing git): no answer.
          if (!err) resolve(new Set(String(stdout).split('\0').filter(Boolean)));
          else if (code === 1) resolve(new Set());
          else resolve(null);
        },
      );
      child.stdin?.on('error', () => {});
      child.stdin?.end(`${rels.join('\0')}\0`);
    } catch {
      resolve(null);
    }
  });
}

/** How long a search waits for scopes that have never been listed, and how many it builds at once. */
export const SEARCH_BUDGET_MS = 1500;
export const SEARCH_CONCURRENCY = 3;

/** Lower case, accents stripped: what search compares. */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

const FOLDER_SPLIT = /[/\-_.\s]+/;
const words = (s: string) => s.split(/\s+/).filter(Boolean);

/** 0 title starts with the query, 1 title has every word and a title word starts with one, 2 title has every word, 3 other fields; null: no match. */
function searchTier(item: LibraryItem, scopeName: string, q: string, qWords: string[]): number | null {
  const title = fold(item.title);
  const dir = item.path.split('/').slice(0, -1).join(' ');
  const folderWords = dir.split(FOLDER_SPLIT).join(' ');
  const all = `${title} ${fold(item.name)} ${fold(item.group)} ${fold(folderWords)} ${fold(scopeName)}`;
  if (!qWords.every((w) => all.includes(w))) return null;
  if (title.startsWith(q)) return 0;
  if (qWords.every((w) => title.includes(w))) {
    const titleWords = title.split(FOLDER_SPLIT).filter(Boolean);
    return qWords.some((w) => titleWords.some((t) => t.startsWith(w))) ? 1 : 2;
  }
  return 3;
}

export interface Library {
  /**
   * Items of one kind whose title, name, group, folder words or scope name hold every word of `q`,
   * best first, across every scope. Listing metadata only: file contents are never read.
   */
  search(q: string, kind: LibraryKind): Promise<LibrarySearchResponse>;
  /**
   * The newest files of one kind for Home's Recent cards (see LibraryRecentResponse). Never throws. With `mine`
   * only files this person changed, newest change of theirs first; unreadable history → `partial: true` and none.
   * With `scope` (a library scope id such as "client:acme"), only that library's files, before the cap.
   */
  recent(
    kind: LibraryKind,
    project?: ProjectKey,
    mine?: MyChanges,
    scope?: string,
  ): Promise<LibraryRecentResponse>;
  /**
   * Every client and shared file (never personal), newest first, capped at LIBRARY_ALL_MAX (see LibraryAllResponse).
   * Never throws.
   */
  all(): Promise<LibraryAllResponse>;
  scopes(): Promise<LibraryScope[]>;
  list(scope: string): Promise<LibraryListing | null>;
  file(id: string): Promise<LibraryFile | null>;
  /**
   * The listed scope a path from the brain's root falls in, the key the file has (or would have)
   * there, and the item when it is listed now (chat files). A file made since the scope was listed
   * is found by walking that scope once more. Null outside every scope, for a path the rules never
   * list, or for a file that is there but not listed (a symbolic link, too deep). Never throws.
   */
  itemForPath(rel: string): Promise<{ key: string; scope: LibraryScope; item: LibraryItem | null } | null>;
  /**
   * Every listed file of `kind` in a project's folder (whatever scope the folder falls in) plus each of
   * the card's `links` that resolves to a listed item now. A link that is gone, or that would show a
   * personal file in a shared project, is left out and counted in `hidden`. Never throws.
   */
  projectFiles(card: ProjectCard, kind: LibraryKind): Promise<ProjectFilesResponse>;
  /**
   * The watcher saw a change. `rel` is the changed path from the brain's root (forward slashes), or
   * null when the platform did not say, in which case every scope under `folder` is marked stale.
   */
  changed(rel: string | null, folder?: WatchFolder): void;
  /** Whether a live watcher covers this folder. Without one, listings expire after 30 seconds. */
  setLive(folder: WatchFolder, live: boolean): void;
}

interface ScopeDef extends LibraryScope {
  /** From the brain's root: "personal" or "clients/<slug>". */
  folder: string;
}

interface Entry {
  listing: LibraryListing;
  paths: Map<string, LibraryItem>;
  /** By lower-case path from the brain's root. */
  byPath: Map<string, LibraryItem>;
  gen: number;
  builtAt: number;
}

interface MetaEntry {
  version: string;
  width: number | null;
  height: number | null;
  title: string | null;
  /** html/htm only: the claude.ai artifact the file says it came from (decision 4). Null when it says none. */
  artifact?: ArtifactSource | null;
  /** A project's html link file only (plan 2026-12-01-project-links): the link it says it holds. Null when it says none. */
  link?: LinkSource | null;
  /** A claude.ai link card only (plan 2026-12-02-edit-project-links, B1): its name and description. Null when unreadable. */
  card?: { title: string; description: string } | null;
}

/** An `.html`/`.htm` file small enough to open as a page: its head is read for the artifact tags. */
function readsArtifact(ext: string, bytes: number): boolean {
  return (ext === 'html' || ext === 'htm') && bytes <= PAGE_MAX_BYTES;
}

/** A stored artifact value, checked again on load: the same rules as `artifactSource`, or null. */
function cleanArtifact(raw: unknown): ArtifactSource | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;
  if (typeof a.url !== 'string' || !isArtifactUrl(a.url)) return null;
  const copied = typeof a.copied === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.copied) ? a.copied : null;
  return { url: a.url, copied, kind: a.kind === 'link' ? 'link' : 'copy', partial: a.partial === true };
}

/** A stored card name and description, checked again on load, or null. */
function cleanCard(raw: unknown): { title: string; description: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  if (typeof c.title !== 'string' || c.title.trim() === '' || c.title.length > 200) return null;
  if (typeof c.description !== 'string' || c.description.length > 300) return null;
  return { title: c.title, description: c.description };
}

/** A stored link value, checked again on load: the same rules as `linkSource` (its address through `cleanLinkUrl`), or null. */
function cleanLink(raw: unknown): LinkSource | null {
  if (!raw || typeof raw !== 'object') return null;
  const l = raw as Record<string, unknown>;
  if (typeof l.url !== 'string' || typeof l.title !== 'string' || l.title === '' || l.title.length > 200)
    return null;
  const note = typeof l.note === 'string' && l.note.length <= 300 ? l.note : '';
  const added = typeof l.added === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(l.added) ? l.added : null;
  const type = (LINK_TYPES as readonly string[]).includes(l.type as string) ? (l.type as LinkType) : 'other';
  return validLink({ url: l.url, title: l.title, note, added, type });
}

interface Found {
  rel: string;
  relInScope: string;
  name: string;
  ext: string;
  cls: FileClass;
  bytes: number;
  mtimeMs: number;
}

/** What serving reads from the projects index now (see `serveView`). */
interface ServeView {
  keys: ((rel: string) => ProjectKey[]) | null;
  /** A hidden project's path: in its folder, or a call note of it that `judge` has already read. */
  hidden: (rel: string) => boolean;
  /**
   * Reads the frontmatter of the call notes among `items` (cached by path and version), so `hidden` then
   * answers for them too. Every answer that filters with `hidden` calls this first. Does nothing when
   * nothing is restricted.
   */
  judge: (items: readonly NoteItem[]) => Promise<void>;
}

// ---------------------------------------------------------------------------
// Restricted projects: call notes (plan 2026-11-27, decisions 4 and 5). A client project's meeting notes
// are filed outside its folder, at `clients/<client>/call-notes/`, and name it in a `project:` line, so the
// folder rule alone would show them. They are judged at serve time from that line, never in a listing.
// ---------------------------------------------------------------------------

/** What judging a call note needs from an item: its path and what says the file changed. */
type NoteItem = Pick<LibraryItem, 'path' | 'version' | 'bytes' | 'modified'>;

/** How much of a call note is read for its frontmatter. */
const NOTE_HEAD_BYTES = 16 * 1024;
/** Past this many cached answers the cache starts again: a brain has far fewer call notes. */
const NOTE_CACHE_MAX = 20_000;

/** Which projects hide call notes: the index (resolving the `project:` line), or `'unread'` (any line). */
type NoteRule = ProjectsIndex | 'unread';

/** The client a Markdown file under `clients/<client>/call-notes/` (any depth) is filed for, else null. */
export function callNoteClient(rel: string): string | null {
  const segs = rel.split('/');
  if (segs.length < 4 || segs[0]?.toLowerCase() !== 'clients' || segs[2]?.toLowerCase() !== 'call-notes')
    return null;
  const client = segs[1] ?? '';
  return client !== '' && extOf(segs[segs.length - 1] ?? '') === 'md' ? client : null;
}

/**
 * A call note's `project:` value ('' when it names none), or null when it can't be read, or its
 * frontmatter runs past what was read (the line could be further down).
 */
async function readNoteTag(abs: string): Promise<string | null> {
  const read = await readCapped(abs, NOTE_HEAD_BYTES);
  if (!read) return null;
  const text = read.data.toString('utf8');
  if (read.truncated) {
    const lines = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
    if (lines[0]?.trim() === '---' && !lines.slice(1).some((l) => l.trim() === '---')) return null;
  }
  return asString(parseFrontmatter(text).data.project).trim();
}

/** Whether a call note with this tag is hidden. Unreadable is hidden: something is restricted (decision 4). */
function noteHiddenBy(rule: NoteRule, client: string, tag: string | null): boolean {
  if (tag === null) return true;
  if (tag === '') return false;
  return rule === 'unread' || rule.resolve(tag, client, 'tds').how === 'restricted';
}

/** The rule to judge call notes by, or null when none can be hidden (nothing restricted: no file is read). */
function noteRuleOf(index: ProjectsIndex | 'unread' | null): NoteRule | null {
  if (index === null) return null;
  if (index === 'unread') return 'unread';
  return (index.hiddenCount ?? 0) > 0 ? index : null;
}

/**
 * Restricted projects: whether `rel` (a clean path from the brain's root) is a call note of a project hidden
 * from this person, read now. `index` as the to-do readers hold it: null (none given: nothing hidden), or
 * `'unread'` when it failed (any call note naming a project is hidden). For one-off checks (linking a file
 * to a task); the library's own answers judge through its cache.
 */
export async function isHiddenCallNote(
  root: string,
  index: ProjectsIndex | 'unread' | null,
  rel: string,
): Promise<boolean> {
  const client = callNoteClient(rel);
  const rule = noteRuleOf(index);
  if (client === null || rule === null) return false;
  return noteHiddenBy(rule, client, await readNoteTag(join(root, ...rel.split('/'))));
}

const PERSONAL_NAME = 'My personal files';
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;

/** `<scope id>.<hash of the path from the brain's root>`. */
export function idFor(scopeId: string, rel: string): string {
  return `${scopeId}.${createHash('sha256').update(rel, 'utf8').digest('hex').slice(0, HASH_LENGTH)}`;
}

/** The scope part of a well-formed id, or null. Never trusted on its own: it must match a listed scope. */
export function scopeOfId(id: unknown): string | null {
  if (typeof id !== 'string' || id.length === 0 || id.length > MAX_ID_LENGTH) return null;
  const dot = id.lastIndexOf('.');
  if (dot <= 0) return null;
  if (!new RegExp(`^[0-9a-f]{${HASH_LENGTH}}$`).test(id.slice(dot + 1))) return null;
  return id.slice(0, dot);
}

export function versionOf(bytes: number, mtimeMs: number): string {
  return `${bytes}-${Math.trunc(mtimeMs)}`;
}

function viewFor(cls: FileClass, ext: string, bytes: number): LibraryView | null {
  switch (cls.view) {
    case 'image':
      return canThumb(cls, ext, bytes) ? 'image' : null;
    case 'text':
      // Long text still opens: the text route sends the first TEXT_MAX_BYTES, marked truncated.
      return 'text';
    case 'page':
      return bytes <= PAGE_MAX_BYTES ? 'page' : null;
    case 'pdf':
      // Streamed to the browser's own reader, so any size opens.
      return 'pdf';
    default:
      return null;
  }
}

function isInside(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

/**
 * Reads at most `max` bytes of a regular file without following a symbolic link at the last step.
 * `truncated` is true when the file is longer. Null when it cannot be read or is not a regular file.
 */
export async function readCapped(
  absPath: string,
  max: number,
  expect?: FileIdentity,
): Promise<{ data: Buffer; truncated: boolean } | null> {
  let handle: fs.FileHandle | null = null;
  try {
    handle = await fs.open(absPath, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
    const st = await handle.stat({ bigint: true });
    if (!st.isFile()) return null;
    // A folder swapped between the check and this read would give another file: refuse it.
    if (expect && (st.dev !== expect.dev || st.ino !== expect.ino)) return null;
    const size = Number(st.size);
    const want = Math.min(size, max + 1);
    const buf = Buffer.alloc(want);
    let got = 0;
    while (got < want) {
      const { bytesRead } = await handle.read(buf, got, want - got, got);
      if (bytesRead === 0) break;
      got += bytesRead;
    }
    const truncated = got > max || size > max;
    return { data: buf.subarray(0, Math.min(got, max)), truncated };
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

export interface FileIdentity {
  dev: bigint;
  ino: bigint;
}

/** Server only, never sent anywhere: which file on disk each checked `LibraryFile` is. */
const identities = new WeakMap<LibraryFile, FileIdentity>();

/**
 * Reads a file `libraryFile` returned, refusing it unless it is still the very file that was
 * checked (same device and inode). Null for a `LibraryFile` the library did not make.
 */
export function readChecked(
  file: LibraryFile,
  max: number,
): Promise<{ data: Buffer; truncated: boolean } | null> {
  const id = identities.get(file);
  return id ? readCapped(file.absPath, max, id) : Promise.resolve(null);
}

/**
 * Opens a file `libraryFile` returned, to be streamed whole, refusing it unless it is still the very
 * file that was checked (same device and inode) and a regular file. The caller owns the handle and
 * must close it. Null for a `LibraryFile` the library did not make, or a file that cannot be opened.
 */
export async function openChecked(
  file: LibraryFile,
): Promise<{ handle: fs.FileHandle; size: number } | null> {
  const id = identities.get(file);
  if (!id) return null;
  let handle: fs.FileHandle | null = null;
  try {
    handle = await fs.open(file.absPath, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
    const st = await handle.stat({ bigint: true });
    if (st.isFile() && st.dev === id.dev && st.ino === id.ino) return { handle, size: Number(st.size) };
  } catch {
    // falls through to close and refuse
  }
  await handle?.close().catch(() => {});
  return null;
}

/**
 * An SVG's size from its root tag, read as text (an SVG is never handed to the image library while
 * listing: a tiny one can take it many seconds). Plain or px `width` and `height`, else the viewBox.
 */
export function svgSize(head: string): [number, number] | null {
  const tag = /<svg(?=[\s>/])([^>]*)>/i.exec(head);
  if (!tag) return null;
  const attrs = tag[1] ?? '';
  const attr = (name: string): string | null => {
    const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs);
    return m ? (m[1] ?? m[2] ?? '') : null;
  };
  const len = (v: string | null): number | null => {
    const m = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(?:px)?\s*$/i.exec(v ?? '');
    return m ? Number(m[1]) : null;
  };
  const sized = (w: number | null | undefined, h: number | null | undefined): [number, number] | null =>
    w && h && Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 && w < 1e6 && h < 1e6
      ? [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))]
      : null;
  const direct = sized(len(attr('width')), len(attr('height')));
  if (direct) return direct;
  const box = (attr('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  return box.length === 4 ? sized(box[2], box[3]) : null;
}

/**
 * Documents Quick Look draws well. Not md, txt or csv: it draws them as small grey text or tiny
 * tables, and their icons say more. Never html or htm: Quick Look's web view loads `file://` and
 * relative addresses, so a page in the brain could draw any local file (a token, an `.env`) into its
 * picture. Chrome draws those instead, sealed (`PAGE_THUMB_EXTS`).
 */
export const DOC_THUMB_EXTS: ReadonlySet<string> = new Set(['pdf', 'docx', 'xlsx', 'pptx']);

/** Web pages Chrome draws (`page-render.ts`), up to the size the viewer opens. */
export const PAGE_THUMB_EXTS: ReadonlySet<string> = new Set(['html', 'htm']);

/** What this Mac can draw. Each must match what the thumbnailer was given. */
export interface ThumbAbilities {
  /** Quick Look is there: PDF and Office files. */
  docThumbs?: boolean;
  /** Chrome is there: html and htm, at most PAGE_MAX_BYTES, never a link card or a link file. */
  pageThumbs?: boolean;
}

/**
 * Whether a picture can be made: an image under 50 MB, an SVG under 1 MB, (where Quick Look is there)
 * a PDF or Office file under 50 MB, or (where Chrome is there) a web page under 5 MB. `shortcut` is a
 * claude.ai link card or a project link file: a page that stands for somewhere else keeps its icon.
 */
export function canThumb(
  cls: FileClass,
  ext: string,
  bytes: number,
  can: ThumbAbilities = {},
  shortcut = false,
): boolean {
  if (cls.kind === 'document') {
    if (PAGE_THUMB_EXTS.has(ext)) return (can.pageThumbs ?? false) && !shortcut && bytes <= PAGE_MAX_BYTES;
    return (can.docThumbs ?? false) && DOC_THUMB_EXTS.has(ext) && bytes <= THUMB_MAX_BYTES;
  }
  // Any kind added later gets no picture until someone decides it should.
  if (cls.kind !== 'image') return false;
  return bytes <= (ext === 'svg' ? SVG_MAX_BYTES : THUMB_MAX_BYTES);
}

/** A Markdown title: frontmatter `title:`, else the first heading. Null when neither is there. */
export function markdownTitle(head: string): string | null {
  const { data, body } = parseFrontmatter(head);
  const fromFront = asString(data.title).trim();
  if (fromFront) return fromFront.slice(0, 200);
  const m = /^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/m.exec(body);
  const heading = m?.[1]?.trim();
  return heading ? heading.slice(0, 200) : null;
}

/**
 * False when bytes named as a raster picture are really markup (SVG, XML, HTML) or gzip (a
 * compressed SVG). The image library decides by the bytes, not the name, so such a file would skip
 * the SVG safeguards: it is simply not measured or drawn. Used before every raster read by `sharp`.
 */
export function looksLikeRaster(data: Buffer): boolean {
  if (data.length === 0) return false;
  if (data[0] === 0x1f && data[1] === 0x8b) return false;
  let i = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf ? 3 : 0;
  while (i < data.length && (data[i] === 0x20 || data[i] === 0x09 || data[i] === 0x0a || data[i] === 0x0d))
    i++;
  return i < data.length && data[i] !== 0x3c; // '<'
}

/** A raster picture's size from its bytes. Never given an SVG (see `looksLikeRaster`). */
async function sizeFromBytes(data: Buffer): Promise<[number, number] | null> {
  if (!looksLikeRaster(data)) return null;
  try {
    // From bytes, never a path: an SVG opened by path can pull in neighbouring files.
    const m = await sharp(data).metadata();
    const w = m.autoOrient?.width ?? m.width;
    const h = m.autoOrient?.height ?? m.height;
    return Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 ? [w, h] : null;
  } catch {
    return null;
  }
}

async function imageSize(absPath: string, ext: string, bytes: number): Promise<[number, number] | null> {
  if (ext !== 'svg' && bytes > THUMB_MAX_BYTES) return null;
  if (ext === 'svg') {
    // Read as text, never drawn, and never re-read whole.
    const head = await readCapped(absPath, SVG_HEAD_BYTES);
    return head ? svgSize(head.data.toString('utf8')) : null;
  }
  // The head is enough for most files; big metadata blocks (EXIF, XMP) can push a JPEG's frame
  // header past it, so try once more with the whole file (still under the 50 MB cap).
  const head = await readCapped(absPath, IMAGE_HEAD_BYTES);
  if (!head) return null;
  const size = await sizeFromBytes(head.data);
  if (size || !head.truncated) return size;
  const whole = await readCapped(absPath, THUMB_MAX_BYTES);
  return whole && !whole.truncated ? sizeFromBytes(whole.data) : null;
}

function cleanMeta(raw: unknown): Map<string, MetaEntry> {
  const out = new Map<string, MetaEntry>();
  const entries =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { entries?: unknown }).entries : null;
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return out;
  const num = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);
  for (const [rel, v] of Object.entries(entries)) {
    if (!v || typeof v !== 'object') continue;
    const e = v as Record<string, unknown>;
    if (typeof e.version !== 'string') continue;
    out.set(rel, {
      version: e.version,
      width: num(e.width),
      height: num(e.height),
      title: typeof e.title === 'string' ? e.title.slice(0, 200) : null,
      ...(e.artifact !== undefined ? { artifact: cleanArtifact(e.artifact) } : {}),
      ...(e.link !== undefined ? { link: cleanLink(e.link) } : {}),
      ...(e.card !== undefined ? { card: cleanCard(e.card) } : {}),
    });
  }
  return out;
}

async function pool<T>(items: T[], size: number, job: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await job(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
}

export function createLibrary(root: string, opts: LibraryOptions): Library {
  const now = opts.now ?? Date.now;
  const limits = { ...LIMITS, ...opts.limits };
  const abilities: ThumbAbilities = {
    docThumbs: opts.docThumbs ?? false,
    pageThumbs: opts.pageThumbs ?? false,
  };
  const cache = new Map<string, Entry>();
  const gens = new Map<string, number>();
  /** One build per scope at a time, with the generation it started at. */
  const inflight = new Map<string, { gen: number; promise: Promise<Entry> }>();
  const live: Record<WatchFolder, boolean> = {
    clients: false,
    personal: false,
    templates: false,
    projects: false,
  };

  let meta: Map<string, MetaEntry> | null = null;
  let metaLoad: Promise<Map<string, MetaEntry>> | null = null;
  let saveQueue: Promise<void> = Promise.resolve();

  async function rootReal(): Promise<string | null> {
    try {
      return await fs.realpath(root);
    } catch {
      return null;
    }
  }

  /** The data folder, unless it is missing or would put anything under the brain. */
  async function safeDataDir(): Promise<string | null> {
    if (!opts.dataDir) return null;
    const dir = resolve(opts.dataDir);
    const real = await rootReal();
    let dirReal = dir;
    try {
      dirReal = await fs.realpath(dir);
    } catch {
      // not made yet
    }
    for (const r of [resolve(root), real]) {
      if (r && (isInside(dir, r) || isInside(dirReal, r))) return null;
    }
    return dir;
  }

  function loadMeta(): Promise<Map<string, MetaEntry>> {
    if (meta) return Promise.resolve(meta);
    metaLoad ??= (async () => {
      const dir = await safeDataDir();
      let loaded = new Map<string, MetaEntry>();
      if (dir) {
        try {
          loaded = cleanMeta(JSON.parse(await fs.readFile(join(dir, META_FILE), 'utf8')));
        } catch {
          // missing or broken: start again
        }
      }
      meta = loaded;
      return loaded;
    })();
    return metaLoad;
  }

  function saveMeta(): Promise<void> {
    const job = async () => {
      const dir = await safeDataDir();
      if (!dir || !meta) return;
      const file = join(dir, META_FILE);
      const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
      try {
        await fs.mkdir(dir, { recursive: true, mode: 0o700 });
        const entries = Object.fromEntries(meta);
        await fs.writeFile(tmp, JSON.stringify({ version: 1, entries }), { mode: 0o600 });
        await fs.rename(tmp, file);
      } catch {
        await fs.rm(tmp, { force: true }).catch(() => {});
      }
    };
    saveQueue = saveQueue.then(job, job);
    return saveQueue;
  }

  async function scopeDefs(): Promise<ScopeDef[]> {
    try {
      if (!(await fs.stat(root)).isDirectory()) return [];
    } catch {
      return [];
    }
    const out: ScopeDef[] = [{ id: 'personal', name: PERSONAL_NAME, kind: 'personal', folder: 'personal' }];
    // The shared Templates area stands on its own: it needs `templates/` to be a real folder, not `clients/`.
    if (await isRealFolder('templates')) {
      out.push({ id: 'shared:templates', name: 'Templates', kind: 'shared', folder: 'templates' });
    }
    // The older `projects/` folders: read-only, with their own watch folder (projects R1, decision 27).
    if (await isRealFolder('projects')) {
      out.push({ id: LEGACY_PROJECTS_SCOPE, name: 'Older projects', kind: 'shared', folder: 'projects' });
    }
    // `clients/` itself must be the real folder in the brain: if it is a link elsewhere, no names
    // from there may appear.
    if (!(await isRealFolder('clients'))) return out;
    let clients: ClientInfo[] = [];
    try {
      clients = await opts.clients();
    } catch {
      clients = [];
    }
    for (const c of clients) {
      const folder = `clients/${c.slug}`;
      if (c.slug.includes('/') || c.slug.includes('\\') || isNeverListed(folder)) continue;
      try {
        // A client folder that is a symbolic link is not followed.
        if (!(await fs.lstat(join(root, 'clients', c.slug))).isDirectory()) continue;
      } catch {
        continue;
      }
      out.push({ id: `client:${c.slug}`, name: c.name, kind: 'client', folder });
    }
    return out;
  }

  /** True when `folder` (from the brain's root) resolves to exactly that place inside the real brain. */
  async function isRealFolder(folder: string): Promise<boolean> {
    try {
      const base = await rootReal();
      if (!base) return false;
      const real = await fs.realpath(join(root, ...folder.split('/')));
      return real.toLowerCase() === join(base, ...folder.split('/')).toLowerCase();
    } catch {
      return false;
    }
  }

  async function findScope(id: string): Promise<ScopeDef | null> {
    if (typeof id !== 'string' || id === '') return null;
    return (await scopeDefs()).find((s) => s.id === id) ?? null;
  }

  function folderOf(scope: ScopeDef): WatchFolder {
    if (scope.id === LEGACY_PROJECTS_SCOPE) return 'projects';
    return scope.kind === 'personal' ? 'personal' : scope.kind === 'shared' ? 'templates' : 'clients';
  }

  async function walk(scope: ScopeDef): Promise<{ found: Found[]; truncated: boolean }> {
    const found: Found[] = [];
    const base = join(root, ...scope.folder.split('/'));
    try {
      const st = await fs.lstat(base);
      if (!st.isDirectory()) return { found, truncated: false };
    } catch {
      return { found, truncated: false };
    }
    // The scope folder (and every folder above it) must be where it says, inside the real brain.
    if (!(await isRealFolder(scope.folder))) return { found, truncated: false };
    const stack: { abs: string; rel: string; depth: number }[] = [{ abs: base, rel: '', depth: 0 }];
    let visited = 0;
    let truncated = false;
    outer: while (stack.length > 0) {
      const dir = stack.pop();
      if (!dir) break;
      let entries: Dirent[];
      try {
        entries = await fs.readdir(dir.abs, { withFileTypes: true });
      } catch {
        continue;
      }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      const subdirs: { abs: string; rel: string; depth: number }[] = [];
      for (const d of entries) {
        if (visited >= limits.visited) {
          truncated = true;
          break outer;
        }
        visited++;
        const name = d.name;
        if (name.startsWith('.')) continue;
        const relInScope = dir.rel ? `${dir.rel}/${name}` : name;
        const rel = `${scope.folder}/${relInScope}`;
        if (isNeverListed(rel) || (scope.kind === 'shared' && isHiddenInTemplates(rel))) continue;
        let isDir = d.isDirectory();
        let isFile = d.isFile();
        if (d.isSymbolicLink()) continue;
        if (!isDir && !isFile) {
          // Some file systems do not say: ask, still without following a link.
          try {
            const st = await fs.lstat(join(dir.abs, name));
            isDir = st.isDirectory();
            isFile = st.isFile();
          } catch {
            continue;
          }
        }
        if (isDir) {
          if (dir.depth + 1 <= limits.depth) {
            subdirs.push({ abs: join(dir.abs, name), rel: relInScope, depth: dir.depth + 1 });
          }
          continue;
        }
        if (!isFile) continue;
        const ext = extOf(name);
        const cls = classify(ext);
        if (!cls) continue;
        if (found.length >= limits.listed) {
          truncated = true;
          break outer;
        }
        try {
          // Whole milliseconds from a bigint stat, as `file()` and the tdsapp-files script read it: a
          // plain stat's fractional mtimeMs can round up a millisecond (x.999999999 s), and then the
          // listed `version` never matches the script's and every delete of that file is "changed".
          const st = await fs.lstat(join(dir.abs, name), { bigint: true });
          if (!st.isFile()) continue;
          found.push({
            rel,
            relInScope,
            name,
            ext,
            cls,
            bytes: Number(st.size),
            mtimeMs: Number(st.mtimeMs),
          });
        } catch {
          // gone while walking
        }
      }
      for (let i = subdirs.length - 1; i >= 0; i--) stack.push(subdirs[i] as (typeof subdirs)[number]);
    }
    return { found, truncated };
  }

  async function describe(f: Found, store: Map<string, MetaEntry>): Promise<boolean> {
    const needsMeta = f.cls.kind === 'image' || f.ext === 'md' || readsArtifact(f.ext, f.bytes);
    if (!needsMeta) return false;
    const version = versionOf(f.bytes, f.mtimeMs);
    const known = store.get(f.rel);
    // An html entry with no `artifact` at all was saved by a version that never read the tags (null means
    // "read, none"), so it is read once more (overseer sign-off follow-up).
    // The same for a project link file's `link`, which older versions never read.
    const unread =
      readsArtifact(f.ext, f.bytes) &&
      (known?.artifact === undefined ||
        (isLinkFilePath(f.rel) && known.link === undefined) ||
        // A link card cached before its name and description were read (edit-project-links, B2).
        (known.artifact?.kind === 'link' && known.card === undefined));
    if (known && known.version === version && !unread) return false;
    const abs = join(root, ...f.rel.split('/'));
    const entry: MetaEntry = { version, width: null, height: null, title: null };
    if (f.cls.kind === 'image') {
      const size = await imageSize(abs, f.ext, f.bytes);
      if (size) [entry.width, entry.height] = size;
    } else if (f.ext === 'md') {
      const read = await readCapped(abs, TITLE_BYTES);
      if (read) entry.title = markdownTitle(read.data.toString('utf8'));
    } else {
      // A read error leaves `artifact` null (and so off the item); the file is read again only when its version changes.
      const read = await readCapped(abs, ARTIFACT_HEAD_BYTES);
      const head = read ? read.data.toString('utf8') : null;
      entry.artifact = head === null ? null : artifactSource(head);
      if (isLinkFilePath(f.rel)) entry.link = head === null ? null : linkSource(head);
      if (entry.artifact?.kind === 'link') entry.card = head === null ? null : linkCardFields(head);
    }
    store.set(f.rel, entry);
    return true;
  }

  /** The grouping rules a scope uses: the older projects folder groups by project, as personal files do. */
  const groupKind = (scope: ScopeDef): LibraryScope['kind'] =>
    scope.id === LEGACY_PROJECTS_SCOPE ? 'personal' : scope.kind;

  function itemFor(scope: ScopeDef, f: Found, m: MetaEntry | undefined): LibraryItem {
    const artifact = m?.artifact && readsArtifact(f.ext, f.bytes) ? m.artifact : undefined;
    const link = m?.link && readsArtifact(f.ext, f.bytes) && isLinkFilePath(f.rel) ? m.link : undefined;
    const thumb = canThumb(f.cls, f.ext, f.bytes, abilities, artifact?.kind === 'link' || link !== undefined);
    return {
      id: idFor(scope.id, f.rel),
      kind: f.cls.kind,
      format: f.cls.format,
      ext: f.ext,
      group: groupFor(f.relInScope, groupKind(scope)),
      name: f.name,
      // A link file shows the name the person typed, not the slug its file name was made from.
      title:
        (f.ext === 'md' ? m?.title : null) ||
        (m?.link && readsArtifact(f.ext, f.bytes) && isLinkFilePath(f.rel) ? m.link.title : null) ||
        (m?.artifact?.kind === 'link' && m.card && readsArtifact(f.ext, f.bytes) ? m.card.title : null) ||
        tidyFileName(f.name),
      path: f.rel,
      bytes: f.bytes,
      modified: new Date(f.mtimeMs).toISOString(),
      width: f.cls.kind === 'image' ? (m?.width ?? null) : null,
      height: f.cls.kind === 'image' ? (m?.height ?? null) : null,
      thumb,
      view: viewFor(f.cls, f.ext, f.bytes),
      version: versionOf(f.bytes, f.mtimeMs),
      ...(artifact
        ? { artifact: artifact.kind === 'link' && m?.card ? { ...artifact, ...m.card } : artifact }
        : {}),
      ...(link ? { link } : {}),
    };
  }

  async function build(scope: ScopeDef, gen: number): Promise<Entry> {
    opts.onWalk?.(scope.id);
    const { found, truncated } = await walk(scope);
    await opts.afterWalk?.(scope.id);
    const store = await loadMeta();
    let dirty = false;
    await pool(found, META_CONCURRENCY, async (f) => {
      if (await describe(f, store)) dirty = true;
    });
    if (!truncated) {
      const seen = new Set(found.map((f) => f.rel));
      const prefix = `${scope.folder}/`;
      for (const key of [...store.keys()]) {
        if (key.startsWith(prefix) && !seen.has(key)) {
          store.delete(key);
          dirty = true;
        }
      }
    }
    if (dirty) await saveMeta();

    const items = found.map((f) => itemFor(scope, f, store.get(f.rel)));
    const groups = orderGroups(
      items.map((i) => i.group),
      groupKind(scope),
    );
    const rank = new Map(groups.map((g, i) => [g, i]));
    items.sort(
      (a, b) =>
        (rank.get(a.group) ?? 0) - (rank.get(b.group) ?? 0) ||
        a.path.localeCompare(b.path, 'en', { sensitivity: 'base' }),
    );
    const entry: Entry = {
      listing: { scope: scope.id, groups, items, truncated },
      paths: new Map(items.map((i) => [i.id, i])),
      byPath: new Map(items.map((i) => [i.path.toLowerCase(), i])),
      gen,
      builtAt: now(),
    };
    // A build that started before a change may finish after a newer one: never let it replace that.
    const current = cache.get(scope.id);
    if (!current || current.gen <= gen) cache.set(scope.id, entry);
    return entry;
  }

  function isFresh(scope: ScopeDef, e: Entry): boolean {
    if (e.gen !== (gens.get(scope.id) ?? 0)) return false;
    return live[folderOf(scope)] || now() - e.builtAt < STALE_AFTER_MS;
  }

  async function entryFor(scope: ScopeDef): Promise<Entry> {
    const e = cache.get(scope.id);
    if (e && isFresh(scope, e)) return e;
    const gen = gens.get(scope.id) ?? 0;
    const running = inflight.get(scope.id);
    // Join a build only if nothing changed since it started; else it may have missed the change.
    if (running && running.gen === gen) return running.promise;
    const promise: Promise<Entry> = build(scope, gen).finally(() => {
      if (inflight.get(scope.id)?.promise === promise) inflight.delete(scope.id);
    });
    inflight.set(scope.id, { gen, promise });
    return promise;
  }

  function bump(scopeId: string): void {
    gens.set(scopeId, (gens.get(scopeId) ?? 0) + 1);
  }

  function bumpFolder(folder: WatchFolder): void {
    const ids = new Set([...cache.keys(), ...inflight.keys(), ...gens.keys()]);
    for (const id of ids) {
      const own =
        folder === 'personal'
          ? id === 'personal'
          : folder === 'templates'
            ? id === 'shared:templates'
            : folder === 'projects'
              ? id === LEGACY_PROJECTS_SCOPE
              : id.startsWith('client:');
      if (own) bump(id);
    }
  }

  /**
   * Re-checks the file on disk: a real file, inside the brain and the scope, that the rules allow, and
   * (`hidden`) not a hidden project's where it really is.
   */
  async function check(
    scope: ScopeDef,
    item: LibraryItem,
    hidden: (rel: string) => boolean = () => false,
  ): Promise<LibraryFile | null> {
    const rel = item.path;
    const prefix = `${scope.folder}/`.toLowerCase();
    if (isNeverListed(rel) || !rel.toLowerCase().startsWith(prefix)) return null;
    if (scope.kind === 'shared' && isHiddenInTemplates(rel)) return null;
    const abs = join(root, ...rel.split('/'));
    try {
      const l = await fs.lstat(abs);
      if (!l.isFile()) return null;
      const base = await rootReal();
      if (!base) return null;
      const real = await fs.realpath(abs);
      if (!isInside(real, base) || real === base) return null;
      const relReal = relative(base, real).split(sep).join('/');
      if (isNeverListed(relReal) || !relReal.toLowerCase().startsWith(prefix)) return null;
      if (scope.kind === 'shared' && isHiddenInTemplates(relReal)) return null;
      if (hidden(rel) || hidden(relReal)) return null;
      const ext = extOf(basename(real));
      const cls = classify(ext);
      if (!cls || ext !== item.ext) return null;
      const st = await fs.stat(real, { bigint: true });
      if (!st.isFile()) return null;
      const bytes = Number(st.size);
      const mtimeMs = Number(st.mtimeMs);
      const file: LibraryFile = {
        item: {
          ...item,
          bytes,
          modified: new Date(mtimeMs).toISOString(),
          thumb: canThumb(
            cls,
            ext,
            bytes,
            abilities,
            item.artifact?.kind === 'link' || item.link !== undefined,
          ),
          view: viewFor(cls, ext, bytes),
          version: versionOf(bytes, mtimeMs),
        },
        absPath: real,
        version: versionOf(bytes, mtimeMs),
      };
      identities.set(file, { dev: st.dev, ino: st.ino });
      return file;
    } catch {
      return null;
    }
  }

  /**
   * The listing with `canDelete` on each item (plan 2026-11-15-delete-library-files). True only when
   * deleting is available to this person, the scope is a client's (any role) or Templates (owner or scout), the
   * name isn't protected and git doesn't ignore the file. One batched git call per built listing; if
   * git can't answer, nothing is deletable. The cached listing itself is never changed.
   */
  async function withDeletable(scope: ScopeDef, entry: Entry): Promise<LibraryListing> {
    const listing = entry.listing;
    if (!(await mayDeleteIn(scope))) return listing;
    const ok = await deletableIds(entry);
    if (ok === null) return listing;
    return { ...listing, items: listing.items.map((i) => (ok.has(i.id) ? { ...i, canDelete: true } : i)) };
  }

  /** Whether this person may delete in this scope right now (any known role for a client, an owner or scout for Templates). */
  async function mayDeleteIn(scope: ScopeDef): Promise<boolean> {
    if (!opts.deletion || scope.kind === 'personal' || scope.id === LEGACY_PROJECTS_SCOPE) return false;
    let who: { role: Role } | null = null;
    try {
      who = await opts.deletion();
    } catch {
      who = null;
    }
    // Someone not on the team (`unknown`) gets no bin anywhere: the route and the script refuse them too.
    if (who === null || who.role === 'unknown') return false;
    return scope.kind === 'client' || who.role === 'owner' || who.role === 'scout';
  }

  /**
   * The ids in a built listing that aren't protected names or git-ignored, worked out once per listing
   * (one git call, one Set), so a gallery's many single-file requests don't each redo it. Null when git
   * can't answer: then nothing is deletable.
   */
  const deletableFor = new WeakMap<Entry, Promise<Set<string> | null>>();
  function deletableIds(entry: Entry): Promise<Set<string> | null> {
    let ids = deletableFor.get(entry);
    if (!ids) {
      const candidates = entry.listing.items.filter((i) => !isProtectedFile(i.path));
      const ask = opts.ignored ?? ((rels: string[]) => gitIgnored(root, rels));
      ids = Promise.resolve(ask(candidates.map((i) => i.path)))
        .then((hidden) =>
          hidden === null ? null : new Set(candidates.filter((i) => !hidden.has(i.path)).map((i) => i.id)),
        )
        .catch(() => null);
      deletableFor.set(entry, ids);
    }
    return ids;
  }

  /**
   * One item with the `canDelete` its listing gives it, for the routes that hand out a single file
   * (starred files on Home, a chat's files): without it the file viewer opened from there never shows
   * the bin. Reuses the listing's cached answer, so a file costs a Set lookup, not a git call.
   */
  async function deletableItem(scope: ScopeDef, item: LibraryItem): Promise<LibraryItem> {
    if (!(await mayDeleteIn(scope))) return item;
    const entry = cache.get(scope.id) ?? (await entryFor(scope));
    const ok = await deletableIds(entry);
    return ok?.has(item.id) ? { ...item, canDelete: true } : item;
  }

  /**
   * What serving needs from the projects index now, read once per answer and never cached with a listing:
   * each path's project stamp (`keys`, null without a readable index) and whether a path is a hidden
   * project's (restricted projects, decision 5). No index given: nothing hidden. An index that can't be
   * read: every project folder hidden, since nobody can say which are restricted (decision 4).
   */
  async function serveView(): Promise<ServeView> {
    if (!opts.projects) return { keys: null, hidden: () => false, judge: async () => {} };
    let index: ProjectsIndex | 'unread';
    try {
      index = await opts.projects();
    } catch {
      index = 'unread';
    }
    const inFolder = index === 'unread' ? isInSharedProjectFolder : (rel: string) => isHiddenPath(index, rel);
    const rule = noteRuleOf(index);
    const notes = new Set<string>();
    const judge = async (items: readonly NoteItem[]): Promise<void> => {
      if (rule === null) return;
      const todo = items.filter(
        (i) => callNoteClient(i.path) !== null && !notes.has(i.path) && !inFolder(i.path),
      );
      await pool(todo, META_CONCURRENCY, async (i) => {
        const client = callNoteClient(i.path) ?? '';
        const version = i.version ?? `${i.bytes}-${i.modified}`;
        if (noteHiddenBy(rule, client, await noteTag(i.path, version))) notes.add(i.path);
      });
    };
    const hidden = (rel: string) => inFolder(rel) || notes.has(rel);
    if (index === 'unread') return { keys: null, hidden, judge };
    const read = index;
    return {
      // A hidden project never stamps a file, even one linked from outside its folder.
      keys: (rel) => read.keysForPath(rel).filter((k) => !isHiddenKey(read, k)),
      hidden,
      judge,
    };
  }

  /** Each call note's `project:` value by path, for the version it was read at (null: unreadable, not kept). */
  const noteTags = new Map<string, { version: string; tag: string }>();
  async function noteTag(rel: string, version: string): Promise<string | null> {
    const hit = noteTags.get(rel);
    if (hit && hit.version === version) return hit.tag;
    opts.onNoteRead?.(rel);
    const tag = await readNoteTag(join(root, ...rel.split('/')));
    if (tag === null) return null;
    if (noteTags.size >= NOTE_CACHE_MAX) noteTags.clear();
    noteTags.set(rel, { version, tag });
    return tag;
  }

  /** `item` with the projects it belongs to, as of now. The cached item is never changed. */
  function withProjects(item: LibraryItem, view: ServeView): LibraryItem {
    return view.keys ? { ...item, projects: view.keys(item.path) } : item;
  }

  /** The items to serve: a hidden project's left out, the rest stamped. */
  async function servedItems(items: LibraryItem[], view: ServeView): Promise<LibraryItem[]> {
    await view.judge(items);
    return items.filter((i) => !view.hidden(i.path)).map((i) => withProjects(i, view));
  }

  /** A listing without a hidden project's files, or its groups (a group can be named after its folder). */
  async function withoutHidden(listing: LibraryListing, view: ServeView): Promise<LibraryListing> {
    await view.judge(listing.items);
    const items = listing.items.filter((i) => !view.hidden(i.path));
    if (items.length === listing.items.length) return listing;
    const left = new Set(items.map((i) => i.group));
    return { ...listing, items, groups: listing.groups.filter((g) => left.has(g)) };
  }

  let defsInFlight: Promise<ScopeDef[]> | null = null;
  /** Many paths are looked up at once at a turn's end: they share one read of the scopes. */
  function sharedScopeDefs(): Promise<ScopeDef[]> {
    if (!defsInFlight) {
      const p = scopeDefs().finally(() => {
        if (defsInFlight === p) defsInFlight = null;
      });
      defsInFlight = p;
    }
    return defsInFlight;
  }

  /**
   * Paths found on disk that a listing still left out (a symbolic link, too deep, past the cap), by
   * listing. Asked again while that listing is current, they answer null without another walk.
   */
  const unlistedIn = new WeakMap<Entry, Set<string>>();
  /** One re-list per scope at a time: concurrent lookups share it rather than bumping again. */
  const relisting = new Map<string, Promise<Entry>>();

  function relist(scope: ScopeDef): Promise<Entry> {
    const running = relisting.get(scope.id);
    if (running) return running;
    bump(scope.id);
    const p = entryFor(scope).finally(() => {
      if (relisting.get(scope.id) === p) relisting.delete(scope.id);
    });
    relisting.set(scope.id, p);
    return p;
  }

  /** The listed item at `lower` and its fresh check; `file` is null when the check fails. */
  async function lookup(
    scope: ScopeDef,
    entry: Entry,
    lower: string,
    hidden: (rel: string) => boolean,
  ): Promise<{ item: LibraryItem; file: LibraryFile | null } | null> {
    const item = entry.byPath.get(lower);
    return item ? { item, file: await check(scope, item, hidden) } : null;
  }

  async function itemForPath(
    rel: string,
    hidden: (rel: string) => boolean,
  ): Promise<{ key: string; scope: LibraryScope; item: LibraryItem | null } | null> {
    if (typeof rel !== 'string' || isNeverListed(rel)) return null;
    // A hidden project's path is not found, there or not: nothing confirms the folder.
    if (hidden(rel)) return null;
    const lower = rel.toLowerCase();
    const scope = (await sharedScopeDefs()).find((s) => lower.startsWith(`${s.folder.toLowerCase()}/`));
    if (!scope || !classify(extOf(basename(rel)))) return null;
    const info: LibraryScope = { id: scope.id, name: scope.name, kind: scope.kind };
    const before = cache.get(scope.id);
    const entry = await entryFor(scope);
    const first = await lookup(scope, entry, lower, hidden);
    if (first?.file) return { key: first.item.id, scope: info, item: first.file.item };
    const key = first?.item.id ?? idFor(scope.id, rel);
    try {
      // Not followed: a link is never listed, so it is "there but not listed", not missing.
      await fs.lstat(join(root, ...rel.split('/')));
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      return code === 'ENOENT' || code === 'ENOTDIR' ? { key, scope: info, item: null } : null;
    }
    if (unlistedIn.get(entry)?.has(lower)) return null;
    // There but not in the listing: made since it was walked, so walk that scope once more, unless
    // the listing was walked just now for this lookup.
    const latest = entry === before ? await relist(scope) : entry;
    const second = latest === entry ? first : await lookup(scope, latest, lower, hidden);
    if (second?.file) return { key: second.item.id, scope: info, item: second.file.item };
    const seen = unlistedIn.get(latest) ?? new Set<string>();
    seen.add(lower);
    unlistedIn.set(latest, seen);
    return null;
  }

  const refreshing = new Set<string>();
  const refreshQueue: ScopeDef[] = [];
  let refreshRunning = 0;
  /** Refreshes a stale scope without waiting, a few at a time however many are stale. */
  function refreshBehind(scope: ScopeDef, limit: number): void {
    if (refreshing.has(scope.id)) return;
    refreshing.add(scope.id);
    refreshQueue.push(scope);
    const pump = (): void => {
      while (refreshRunning < limit) {
        const next = refreshQueue.shift();
        if (!next) return;
        refreshRunning++;
        entryFor(next)
          .catch(() => {})
          .finally(() => {
            refreshing.delete(next.id);
            refreshRunning--;
            pump();
          });
      }
    };
    pump();
  }

  /**
   * Every scope's listing, for search and recent: cached listings even when stale (refreshed behind), cold scopes
   * built a few at a time within the budget. `partial` when some weren't ready in time.
   */
  /** `include` leaves scopes out before any listing is built, so a left-out scope never makes the answer partial. */
  async function gatherListings(include: (scope: ScopeDef) => boolean = () => true): Promise<{
    listings: { scope: ScopeDef; items: LibraryItem[] }[];
    partial: boolean;
  }> {
    const budgetMs = opts.search?.budgetMs ?? SEARCH_BUDGET_MS;
    const concurrency = Math.max(1, opts.search?.concurrency ?? SEARCH_CONCURRENCY);
    const defs = (await scopeDefs()).filter(include);
    const listings: { scope: ScopeDef; items: LibraryItem[] }[] = [];
    const cold: ScopeDef[] = [];
    for (const scope of defs) {
      const e = cache.get(scope.id);
      if (!e) {
        cold.push(scope);
        continue;
      }
      listings.push({ scope, items: e.listing.items });
      // Stale is fine to answer from: refresh behind it for the next search.
      if (!isFresh(scope, e)) refreshBehind(scope, concurrency);
    }
    let closed = false;
    let finished = 0;
    const queue = [...cold];
    const worker = async (): Promise<void> => {
      for (let scope = queue.shift(); scope; scope = queue.shift()) {
        try {
          const e = await entryFor(scope);
          if (!closed) listings.push({ scope, items: e.listing.items });
        } catch {
          // left out; a retry builds it again
        }
        finished++;
      }
    };
    if (cold.length > 0) {
      const pool = Promise.all(Array.from({ length: Math.min(concurrency, cold.length) }, worker));
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<void>((done) => {
        timer = setTimeout(done, budgetMs);
      });
      await Promise.race([pool, late]);
      clearTimeout(timer);
    }
    closed = true;
    return { listings, partial: finished < cold.length };
  }

  async function search(q: string, kind: LibraryKind): Promise<LibrarySearchResponse> {
    const query = fold(q).trim().replace(/\s+/g, ' ');
    const qWords = words(query);
    if (qWords.length === 0) return { hits: [], total: 0, partial: false };
    const { listings, partial } = await gatherListings();
    const view = await serveView();

    const matched: { hit: LibrarySearchHit; tier: number; at: number }[] = [];
    for (const { scope, items } of listings) {
      const info: LibraryScope = { id: scope.id, name: scope.name, kind: scope.kind };
      for (const item of items) {
        if (item.kind !== kind) continue;
        const tier = searchTier(item, scope.name, query, qWords);
        if (tier === null) continue;
        matched.push({ hit: { item, scope: info }, tier, at: Date.parse(item.modified) || 0 });
      }
    }
    // Only the matches are judged, so a search reads no call note it wouldn't show.
    await view.judge(matched.map((f) => f.hit.item));
    const found = matched.filter((f) => !view.hidden(f.hit.item.path));
    found.sort(
      (a, b) =>
        a.tier - b.tier ||
        b.at - a.at ||
        a.hit.item.path.localeCompare(b.hit.item.path, 'en', { sensitivity: 'base' }),
    );
    const top = found.slice(0, LIBRARY_SEARCH_MAX).map((f) => f.hit);
    return {
      hits: view.keys ? top.map((h) => ({ ...h, item: withProjects(h.item, view) })) : top,
      total: found.length,
      partial,
    };
  }

  async function recent(
    kind: LibraryKind,
    project?: ProjectKey,
    mine?: MyChanges,
    onlyScope?: string,
  ): Promise<LibraryRecentResponse> {
    if (mine && !mine.readable) return { files: [], partial: true };
    const view = await serveView();
    const keys = view.keys;
    if (project && !keys) return { files: [], partial: false };
    // Personal files are never listed unasked, so their folder is never built for this either.
    const { listings, partial } = await gatherListings(
      (scope) => scope.kind !== 'personal' && (onlyScope === undefined || scope.id === onlyScope),
    );
    const matched: { hit: LibrarySearchHit; at: number }[] = [];
    for (const { scope, items } of listings) {
      const info: LibraryScope = { id: scope.id, name: scope.name, kind: scope.kind };
      for (const item of items) {
        if (item.kind !== kind || view.hidden(item.path)) continue;
        const projects = keys ? keys(item.path) : undefined;
        if (project && !projects?.includes(project)) continue;
        let at = Date.parse(item.modified) || 0;
        if (mine) {
          const changed = mine.paths.get(item.path.toLowerCase());
          if (changed === undefined) continue;
          at = Date.parse(changed) || 0;
        }
        matched.push({ hit: { item: projects ? { ...item, projects } : item, scope: info }, at });
      }
    }
    // Judged after the other filters, so only call notes that could be shown are read.
    await view.judge(matched.map((f) => f.hit.item));
    const found = matched.filter((f) => !view.hidden(f.hit.item.path));
    found.sort(
      (a, b) => b.at - a.at || a.hit.item.path.localeCompare(b.hit.item.path, 'en', { sensitivity: 'base' }),
    );
    return { files: found.slice(0, LIBRARY_RECENT_MAX).map((f) => f.hit), partial };
  }

  async function all(): Promise<LibraryAllResponse> {
    const view = await serveView();
    const keys = view.keys;
    const { listings, partial } = await gatherListings((scope) => scope.kind !== 'personal');
    const matched: { hit: LibrarySearchHit; at: number }[] = [];
    for (const { scope, items } of listings) {
      const info: LibraryScope = { id: scope.id, name: scope.name, kind: scope.kind };
      for (const item of items) {
        if (view.hidden(item.path)) continue;
        const projects = keys ? keys(item.path) : undefined;
        matched.push({
          hit: { item: projects ? { ...item, projects } : item, scope: info },
          at: Date.parse(item.modified) || 0,
        });
      }
    }
    await view.judge(matched.map((f) => f.hit.item));
    const found = matched.filter((f) => !view.hidden(f.hit.item.path));
    found.sort(
      (a, b) =>
        b.at - a.at ||
        a.hit.item.title.localeCompare(b.hit.item.title, 'en', { sensitivity: 'base' }) ||
        a.hit.item.path.localeCompare(b.hit.item.path, 'en', { sensitivity: 'base' }),
    );
    return {
      files: found.slice(0, LIBRARY_ALL_MAX).map((f) => f.hit),
      total: found.length,
      truncated: found.length > LIBRARY_ALL_MAX,
      partial,
    };
  }

  /** `itemForPath` with the delete flag and projects an item is served with. */
  async function servedItemForPath(
    rel: string,
  ): Promise<{ key: string; scope: LibraryScope; item: LibraryItem | null } | null> {
    try {
      const view = await serveView();
      const hit = await itemForPath(rel, view.hidden);
      if (!hit?.item) return hit;
      // A hidden project's call note answers as one that isn't there: the same key, no item.
      await view.judge([hit.item]);
      if (view.hidden(hit.item.path)) return { ...hit, item: null };
      const scope = await findScope(hit.scope.id);
      return scope ? { ...hit, item: withProjects(await deletableItem(scope, hit.item), view) } : hit;
    } catch {
      return null;
    }
  }

  return {
    async search(q, kind) {
      try {
        return await search(q, kind);
      } catch {
        return { hits: [], total: 0, partial: false };
      }
    },

    async recent(kind, project, mine, scope) {
      try {
        return await recent(kind, project, mine, scope);
      } catch {
        return { files: [], partial: !!mine };
      }
    },

    async all() {
      try {
        return await all();
      } catch {
        return { files: [], total: 0, truncated: false, partial: true };
      }
    },

    async scopes() {
      try {
        return (await scopeDefs()).map(({ id, name, kind }) => ({ id, name, kind }));
      } catch {
        return [];
      }
    },

    async list(scopeId) {
      try {
        const scope = await findScope(scopeId);
        if (!scope) return null;
        const entry = await entryFor(scope);
        const view = await serveView();
        const listing = await withoutHidden(await withDeletable(scope, entry), view);
        const keys = view.keys;
        return keys
          ? { ...listing, items: listing.items.map((i) => ({ ...i, projects: keys(i.path) })) }
          : listing;
      } catch {
        return null;
      }
    },

    async file(id) {
      try {
        const scopeId = scopeOfId(id);
        if (!scopeId) return null;
        const scope = await findScope(scopeId);
        if (!scope) return null;
        let item = cache.get(scope.id)?.paths.get(id);
        if (!item) {
          // Not known (after a restart, or a new file): list that one scope, then give up.
          item = (await entryFor(scope)).paths.get(id);
        }
        // A hidden project's file is not found, whoever asks for it by id (a star, a link, a delete).
        const view = await serveView();
        if (!item || view.hidden(item.path)) return null;
        // `canDelete` goes on before `check`, never on a copy after: readChecked/openChecked trust only
        // the very object `check` returned.
        const file = await check(scope, withProjects(await deletableItem(scope, item), view), view.hidden);
        if (!file) return null;
        // A call note is judged as it is on disk now (its fresh version), not as it was listed.
        await view.judge([file.item]);
        return view.hidden(file.item.path) ? null : file;
      } catch {
        return null;
      }
    },

    itemForPath: servedItemForPath,

    async projectFiles(card, kind) {
      const out: ProjectFilesResponse = { items: [], hidden: 0 };
      try {
        const seen = new Set<string>();
        const add = (item: LibraryItem) => {
          if (item.kind !== kind || seen.has(item.id)) return;
          seen.add(item.id);
          out.items.push(item);
        };
        // The folder's own files, from whichever scope the folder falls in.
        const folder = `${card.folder.toLowerCase()}/`;
        const scope = (await scopeDefs()).find((s) => folder.startsWith(`${s.folder.toLowerCase()}/`));
        if (scope && !isNeverListed(card.folder)) {
          const entry = await entryFor(scope);
          const view = await serveView();
          for (const item of await servedItems(
            (await withDeletable(scope, entry)).items.filter((i) => i.path.toLowerCase().startsWith(folder)),
            view,
          ))
            add(item);
        }
        // Each linked file that is listed now. Others are left out and counted.
        for (const link of card.links) {
          if (classify(extOf(basename(link)))?.kind !== kind) continue;
          // A shared project never shows a personal file: it would be this Mac's own, not the linker's.
          const hit =
            card.space !== 'personal' && link.toLowerCase().startsWith('personal/')
              ? null
              : await servedItemForPath(link);
          if (hit?.item) add(hit.item);
          else out.hidden += 1;
        }
      } catch {
        // what was found so far is still right
      }
      return out;
    },

    changed(rel, folder) {
      if (rel === null) {
        if (folder) bumpFolder(folder);
        return;
      }
      const segs = rel.split('/');
      if (segs[0] === 'personal') bump('personal');
      else if (segs[0] === 'templates') bump('shared:templates');
      else if (segs[0] === 'projects') bump(LEGACY_PROJECTS_SCOPE);
      else if (segs[0] === 'clients') {
        if (segs[1]) bump(`client:${segs[1]}`);
        else bumpFolder('clients');
      }
    },

    setLive(folder, on) {
      live[folder] = on;
    },
  };
}
