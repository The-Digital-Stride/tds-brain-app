/**
 * Share with client: the service behind Cortex's own `/api/share/*` routes (plan
 * docs/plans/2026-12-07-share-with-clients.md; the routes are CORTEX_SHARE_ROUTES in shared/share-contract.ts).
 *
 * Toolbox owns sharing (decision 1): Cortex keeps no record of its own and writes nothing to the brain or the data
 * folder. Every answer here is read fresh from Toolbox (decision 43), apart from the share state, which is kept for a
 * few seconds so one screen's calls ask Toolbox once.
 *
 * The browser only ever sends LibraryItem ids, document ids and link ids. The file is found through the library's
 * own checked route, so a hidden or restricted file is "not found" (decision 18); its client's slug and name come
 * from the library scope; its bytes are read once through the checked read, hashed, and that same buffer is the one
 * uploaded (decision 61). Nothing from a client's answer is written anywhere (decision 44).
 */
import { createHash, randomUUID } from 'node:crypto';
import type { BrainReaders, LibraryFile, LibraryItem } from '../../shared/contract.ts';
import {
  type CortexShareContact,
  type CortexShareErrorCode,
  type CortexShareForFile,
  type CortexShareForScope,
  type CortexShareSendRequest,
  type CortexShareState,
  SHARE_EXTENSIONS,
  SHARE_LIMITS,
  type ShareDocumentWire,
  type ShareKind,
  type ShareLinkUrlAnswer,
  type ShareRecipientInput,
  type ShareUploadTarget,
} from '../../shared/share-contract.ts';
import type { ConnectionState, TokenStore } from '../../shared/time-contract.ts';
import { readChecked } from '../brain/library.ts';
import { createShareClient, type ShareClient, type ShareFailure } from './toolbox-share-client.ts';
import { putFile } from './upload.ts';

/**
 * The request id Toolbox sees for a send: the browser's id for this press, bound to the bytes read for it.
 * Toolbox answers a repeated id with the first share, declared under the first hash, so a retry after the file
 * changed must be a new request, or the old bytes could be the ones emailed (decision 61). The same press on the
 * same bytes still gives the same id, so a plain retry never emails twice. Shaped as a version 4 UUID, which is
 * what Toolbox accepts.
 */
export function requestIdFor(pressId: string, sha256: string): string {
  const h = createHash('sha256').update(`${pressId.toLowerCase()}:${sha256}`).digest();
  h[6] = ((h[6] ?? 0) & 0x0f) | 0x40;
  h[8] = ((h[8] ?? 0) & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** How long one answer from `GET /api/share/status` is reused (decision 43: fresh on demand, but one screen asks once). */
export const STATE_CACHE_MS = 5_000;
/** Hashes of files as they are now, by path and version, so opening a panel twice does not read a 25 MB PDF twice. */
const HASH_CACHE_MAX = 200;
/** A real PDF has `%PDF-` within its first 1 KB (the same rule as the library's PDF route). */
const PDF_HEAD_BYTES = 1024;

const MSG_NOT_FOUND = 'That file could not be found. It may have been moved or deleted.';
const MSG_SCOPE_NOT_FOUND = 'Those files could not be found. They may have been moved.';
const MSG_SHARE_NOT_FOUND = "That share isn't on this file any more. Refresh and try again.";
const MSG_LINK_NOT_FOUND = "That link isn't on this file's share any more. Refresh and try again.";
const MSG_NOT_SHAREABLE =
  "This file can't be shared with a client. Only web pages (up to 5 MB) and PDFs (up to 25 MB) in a client's files can.";
const MSG_NOT_PDF = "This file isn't a PDF that can be shown to a client.";
const MSG_NOT_HTML = "This web page can't be read as text, so it can't be shared.";
const MSG_STOPPED = "This share has stopped, so it can't be changed. Share the file again instead.";
const MSG_UPLOAD_REFUSED =
  "Toolbox gave an upload address Cortex doesn't send files to, so nothing was sent.";
const MSG_UPLOAD_FAILED = "The file couldn't be uploaded to Toolbox, so nothing was sent. Try again.";
const MSG_CHANGED_SINCE =
  'This file is already shared, and it has changed since. Press Update shared copy first, then add people.';
const MSG_RATE_LIMITED = 'Toolbox is busy. Try again in a few minutes.';
const MSG_REFUSED = 'Toolbox refused that. Refresh and try again, and tell a scout if it keeps happening.';
const MSG_CONFLICT = 'That share has changed in Toolbox. Refresh and try again.';
const MSG_LOST = 'The connection to Toolbox was lost. Connect to Toolbox again to share.';

const NOT_READY: Record<Exclude<CortexShareState['state'], 'ready'>, string> = {
  'no-address': 'Set the Toolbox address in Settings first, then connect to Toolbox to share.',
  'not-connected': 'Connect to Toolbox to share files with clients.',
  reconnect: 'Connect to Toolbox again to share. Your connection was made before sharing existed.',
  off: "Sharing isn't switched on in Toolbox yet.",
  unreachable: "Toolbox couldn't be reached, so nothing was sent. Try again in a few minutes.",
};

export type ShareServiceErrorCode = CortexShareErrorCode | 'not-found' | 'bad-request';

/** A refusal with a status, one of the app's error codes and a message a person can act on (UK English). */
export class ShareServiceError extends Error {
  readonly status: number;
  readonly code: ShareServiceErrorCode;
  constructor(status: number, code: ShareServiceErrorCode, message: string) {
    super(message);
    this.name = 'ShareServiceError';
    this.status = status;
    this.code = code;
  }
}

/** `POST CORTEX_SHARE_ROUTES.update`. */
export interface CortexShareUpdateRequest {
  item: string;
  documentId: string;
  /** Email every live recipient that the copy changed. The sheet ticks it by default [O10]. */
  notify: boolean;
}

/** `POST CORTEX_SHARE_ROUTES.addRecipients`. */
export interface CortexShareAddRequest {
  item: string;
  documentId: string;
  recipients: ShareRecipientInput[];
  confirmedOffList: boolean;
  message?: string;
}

export interface CortexShareDocumentRequest {
  item: string;
  documentId: string;
}

export interface CortexShareLinkRequest {
  item: string;
  linkId: string;
}

/** What the share routes call. The real one talks to Toolbox; demo mode's (demo.ts) keeps it all in memory. */
export interface CortexShareService {
  state(): Promise<CortexShareState>;
  forFile(item: string): Promise<CortexShareForFile>;
  forScope(scope: string): Promise<CortexShareForScope>;
  send(req: CortexShareSendRequest): Promise<CortexShareForFile>;
  update(req: CortexShareUpdateRequest): Promise<CortexShareForFile>;
  addRecipients(req: CortexShareAddRequest): Promise<CortexShareForFile>;
  stop(req: CortexShareDocumentRequest): Promise<CortexShareForFile>;
  linkOff(req: CortexShareLinkRequest): Promise<CortexShareForFile>;
  resend(req: CortexShareLinkRequest): Promise<CortexShareForFile>;
  linkUrl(req: { linkId: string }): Promise<ShareLinkUrlAnswer>;
}

/** The Toolbox connection My day keeps (server/time/index.ts), shared so there is one Connect for both (decision 9). */
export interface ShareToolbox {
  state(): ConnectionState;
  connectedOrigin(): string | null;
  tokens: TokenStore;
  /** A 401 or a missing Keychain item: the same clean-up My day does. */
  markLost(cause: 'unauthorised' | 'missing-token'): Promise<void>;
}

export interface ShareServiceDeps {
  toolbox: ShareToolbox;
  brain: Pick<BrainReaders, 'libraryFile' | 'libraryScopes' | 'library'>;
  /** The client's contacts from business.md and profile.md (contacts.ts), never stored [19]. */
  contacts: (slug: string) => Promise<CortexShareContact[]>;
  /** The project a file sits in, shown to staff in Toolbox only. Absent or failing: none. */
  projectName?: (item: LibraryItem) => Promise<string | null>;
  /** Tests. The checked read (`readChecked`) by default, so only a file the library handed out can be read. */
  read?: (file: LibraryFile, max: number) => Promise<{ data: Buffer; truncated: boolean } | null>;
  fetch?: typeof fetch;
  client?: ShareClient;
  now?: () => Date;
  newId?: () => string;
  log?: (line: string) => void;
  stateCacheMs?: number;
}

/** What Cortex knows about one file before asking Toolbox. */
interface Located {
  file: LibraryFile;
  item: LibraryItem;
  client: { slug: string; name: string } | null;
  kind: ShareKind | null;
  shareable: boolean;
  reason?: string;
}

export function capFor(kind: ShareKind): number {
  return kind === 'pdf' ? SHARE_LIMITS.pdfMaxBytes : SHARE_LIMITS.htmlMaxBytes;
}

const tooBig = (kind: ShareKind): string =>
  kind === 'pdf'
    ? 'Too big to share: PDFs can be up to 25 MB.'
    : 'Too big to share: web pages can be up to 5 MB.';

export function kindOf(ext: string): ShareKind | null {
  const key = ext.toLowerCase();
  return Object.hasOwn(SHARE_EXTENSIONS, key) ? (SHARE_EXTENSIONS[key] ?? null) : null;
}

/** The current answer, or a superseded one: only an answer on the version the client can see now counts [O10]. */
export function markFor(doc: ShareDocumentWire): 'shared' | 'approved' | 'changes' {
  let latest: { decision: 'approved' | 'changes'; version: number; at: number } | null = null;
  for (const link of doc.links) {
    const r = link.response;
    if (!r) continue;
    const at = Date.parse(r.at);
    if (!latest || at > latest.at) latest = { decision: r.decision, version: r.version, at };
  }
  return latest && latest.version === doc.version ? latest.decision : 'shared';
}

const newestFirst = (a: ShareDocumentWire, b: ShareDocumentWire): number =>
  Date.parse(b.createdAt) - Date.parse(a.createdAt);

function stateFor(f: ShareFailure): Exclude<CortexShareState['state'], 'ready'> {
  if (f.kind === 'lost') return 'not-connected';
  if (f.kind === 'reconnect') return 'reconnect';
  if (f.kind === 'off') return 'off';
  return 'unreachable';
}

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** Lower-cased and trimmed addresses (Toolbox does the same); a name only when one was given. */
function cleanRecipients(list: readonly ShareRecipientInput[]): ShareRecipientInput[] {
  return list.map((r) => {
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    return name === ''
      ? { email: r.email.trim().toLowerCase() }
      : { email: r.email.trim().toLowerCase(), name };
  });
}

export function createShareService(deps: ShareServiceDeps): CortexShareService {
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? randomUUID;
  const log = deps.log ?? (() => {});
  const read = deps.read ?? readChecked;
  const cacheMs = deps.stateCacheMs ?? STATE_CACHE_MS;
  const toolbox = deps.toolbox;
  const client =
    deps.client ??
    createShareClient({
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
      tokens: toolbox.tokens,
      origin: () => toolbox.connectedOrigin(),
      onUnauthorised: (cause) => toolbox.markLost(cause),
      log,
    });

  // ─── State (decision 40) ─────────────────────────────────────────────────────────────────────────────

  let cached: { at: number; origin: string; value: CortexShareState } | null = null;
  let asking: { origin: string; answer: Promise<CortexShareState> } | null = null;

  function forget(): void {
    cached = null;
  }

  async function ask(origin: string): Promise<CortexShareState> {
    const answer = await client.status();
    const value: CortexShareState = answer.ok
      ? { state: 'ready', person: { name: answer.value.person.name, email: answer.value.person.email } }
      : { state: stateFor(answer) };
    cached = { at: now().getTime(), origin, value };
    return value;
  }

  async function state(): Promise<CortexShareState> {
    const conn = toolbox.state();
    if (conn.state === 'no-address') return { state: 'no-address' };
    if (conn.state !== 'connected') return { state: 'not-connected' };
    const origin = conn.origin;
    if (cached && cached.origin === origin && now().getTime() - cached.at < cacheMs) return cached.value;
    // One question at a time: a screen opening asks for the state and its files at once.
    if (asking && asking.origin === origin) return asking.answer;
    const answer = ask(origin).finally(() => {
      asking = null;
    });
    asking = { origin, answer };
    const value = await answer;
    // A 401 has just marked the connection lost; the next look reads that from the connection.
    if (value.state === 'not-connected') forget();
    return value;
  }

  async function ensureReady(): Promise<void> {
    const s = await state();
    if (s.state === 'ready') return;
    throw new ShareServiceError(s.state === 'unreachable' ? 503 : 409, 'share-not-ready', NOT_READY[s.state]);
  }

  /** Every failed Toolbox call ends here: a refusal a person can act on. Never returns. */
  async function fail(f: ShareFailure, notFound = MSG_SHARE_NOT_FOUND): Promise<never> {
    switch (f.kind) {
      case 'lost':
        forget();
        throw new ShareServiceError(409, 'share-not-ready', MSG_LOST);
      case 'reconnect':
        forget();
        throw new ShareServiceError(409, 'share-not-ready', NOT_READY.reconnect);
      case 'off': {
        // 404 is also Toolbox's answer for one share that isn't there (or isn't this person's to see).
        forget();
        const s = await state();
        if (s.state === 'ready') throw new ShareServiceError(404, 'not-found', notFound);
        throw new ShareServiceError(409, 'share-not-ready', NOT_READY[s.state]);
      }
      case 'unreachable':
        if (f.rateLimited)
          throw new ShareServiceError(429, 'share-rate-limited', f.message ?? MSG_RATE_LIMITED);
        throw new ShareServiceError(503, 'share-not-ready', NOT_READY.unreachable);
      case 'conflict':
        throw new ShareServiceError(409, 'share-refused', f.message ?? MSG_CONFLICT);
      case 'refused':
        throw new ShareServiceError(
          f.status >= 400 && f.status < 500 ? f.status : 400,
          'share-refused',
          f.message ?? MSG_REFUSED,
        );
    }
  }

  // ─── Files (decisions 4 and 18) ───────────────────────────────────────────────────────────────────────

  async function clientOf(scopeId: string | null): Promise<{ slug: string; name: string } | null> {
    if (!scopeId?.startsWith('client:')) return null;
    const scopes = await deps.brain.libraryScopes().catch(() => []);
    const scope = scopes.find((s) => s.id === scopeId && s.kind === 'client');
    return scope ? { slug: scopeId.slice('client:'.length), name: scope.name } : null;
  }

  async function locate(id: string): Promise<Located> {
    const file = await deps.brain.libraryFile(id).catch(() => null);
    if (!file) throw new ShareServiceError(404, 'not-found', MSG_NOT_FOUND);
    const item = file.item;
    const dot = item.id.lastIndexOf('.');
    const shareClient = await clientOf(dot > 0 ? item.id.slice(0, dot) : null);
    const kind = kindOf(item.ext);
    if (!shareClient || !kind) return { file, item, client: shareClient, kind, shareable: false };
    if (item.bytes > capFor(kind)) {
      return { file, item, client: shareClient, kind, shareable: false, reason: tooBig(kind) };
    }
    return { file, item, client: shareClient, kind, shareable: true };
  }

  function shareableOrThrow(loc: Located): asserts loc is Located & {
    client: { slug: string; name: string };
    kind: ShareKind;
  } {
    if (!loc.shareable || !loc.client || !loc.kind) {
      throw new ShareServiceError(400, 'share-not-shareable', loc.reason ?? MSG_NOT_SHAREABLE);
    }
  }

  /** Decision 61: the file read ONCE through the checked read; those bytes are hashed and those bytes are sent. */
  async function readOnce(loc: Located, kind: ShareKind): Promise<{ data: Buffer; sha256: string }> {
    const got = await read(loc.file, capFor(kind));
    if (!got) throw new ShareServiceError(404, 'not-found', MSG_NOT_FOUND);
    if (got.truncated) throw new ShareServiceError(400, 'share-not-shareable', tooBig(kind));
    const data = got.data;
    // Toolbox checks these too (decision 14); checking first gives a plainer message and sends nothing.
    if (kind === 'pdf' && !data.subarray(0, PDF_HEAD_BYTES).includes('%PDF-', 0, 'latin1')) {
      throw new ShareServiceError(400, 'share-not-shareable', MSG_NOT_PDF);
    }
    if (kind === 'html') {
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(data);
      } catch {
        throw new ShareServiceError(400, 'share-not-shareable', MSG_NOT_HTML);
      }
      if (data.includes(0)) throw new ShareServiceError(400, 'share-not-shareable', MSG_NOT_HTML);
    }
    const digest = sha256(data);
    remember(loc, digest);
    return { data, sha256: digest };
  }

  const hashes = new Map<string, string>();
  const hashKey = (loc: Located) => `${loc.item.path}\n${loc.file.version}`;
  function remember(loc: Located, digest: string): void {
    if (hashes.size >= HASH_CACHE_MAX) hashes.clear();
    hashes.set(hashKey(loc), digest);
  }

  /** The file's sha256 now, or null when it can't be read (then it is not reported as changed). */
  async function hashNow(loc: Located): Promise<string | null> {
    const known = hashes.get(hashKey(loc));
    if (known) return known;
    if (!loc.kind) return null;
    const got = await read(loc.file, capFor(loc.kind)).catch(() => null);
    if (!got) return null;
    // Grown past the cap: it has certainly changed.
    if (got.truncated) return '';
    const digest = sha256(got.data);
    remember(loc, digest);
    return digest;
  }

  async function contactsFor(slug: string): Promise<CortexShareContact[]> {
    try {
      return await deps.contacts(slug);
    } catch {
      return [];
    }
  }

  /** Decision 19, enforced here and not only by the sheet: an address off the client's list needs the tick. */
  async function checkOffList(
    shareClient: { slug: string; name: string },
    recipients: readonly ShareRecipientInput[],
    confirmed: boolean,
  ): Promise<void> {
    if (confirmed) return;
    const known = new Set((await contactsFor(shareClient.slug)).map((c) => c.email.toLowerCase()));
    if (recipients.every((r) => known.has(r.email.toLowerCase()))) return;
    throw new ShareServiceError(
      400,
      'share-off-list',
      `An address isn't in ${shareClient.name}'s contacts. Tick "This is the right person at ${shareClient.name}" to send to it.`,
    );
  }

  /** This person's share of this file, by id; anything else is not found. */
  async function ownDocument(loc: Located, documentId: string): Promise<ShareDocumentWire> {
    if (!loc.client) throw new ShareServiceError(404, 'not-found', MSG_SHARE_NOT_FOUND);
    const answer = await client.document(documentId);
    if (!answer.ok) return fail(answer);
    const d = answer.value;
    if (!d.mine || d.client.slug !== loc.client.slug || d.source.path !== loc.item.path) {
      throw new ShareServiceError(404, 'not-found', MSG_SHARE_NOT_FOUND);
    }
    return d;
  }

  async function upload(target: ShareUploadTarget, data: Buffer): Promise<void> {
    const origin = toolbox.connectedOrigin();
    const put = await putFile({
      target,
      data,
      toolboxOrigin: origin,
      token: async () => (origin === null ? null : toolbox.tokens.read(origin)),
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
      log,
    });
    if (put.ok) return;
    throw new ShareServiceError(
      502,
      'share-upload-failed',
      put.reason === 'refused-address' ? MSG_UPLOAD_REFUSED : MSG_UPLOAD_FAILED,
    );
  }

  async function forLocated(loc: Located): Promise<CortexShareForFile> {
    const contacts = loc.client ? await contactsFor(loc.client.slug) : [];
    const base: CortexShareForFile = {
      shareable: loc.shareable,
      ...(loc.reason ? { reason: loc.reason } : {}),
      client: loc.client,
      contacts,
      shares: [],
      changedSinceShared: false,
      toolbox: 'unreachable',
    };
    const s = await state();
    // A file of a kind that can't be shared can't have shares; one grown past its cap still shows (and stops) them.
    if (s.state !== 'ready' || !loc.client || !loc.kind) return { ...base, toolbox: s.state };
    const listed = await client.list(loc.client.slug);
    if (!listed.ok) {
      if (listed.kind === 'lost' || listed.kind === 'reconnect' || listed.kind === 'off') forget();
      return { ...base, toolbox: stateFor(listed) };
    }
    const slug = loc.client.slug;
    const shares = listed.value.documents
      .filter((d) => d.mine && d.client.slug === slug && d.source.path === loc.item.path)
      .sort(newestFirst);
    const live = shares.find((d) => d.status === 'live');
    const digest = live ? await hashNow(loc) : null;
    return {
      ...base,
      toolbox: 'ready',
      shares,
      changedSinceShared: live !== undefined && digest !== null && digest !== live.source.sha256,
    };
  }

  async function projectOf(item: LibraryItem): Promise<{ name: string } | undefined> {
    const name = await deps.projectName?.(item).catch(() => null);
    return name ? { name: name.slice(0, SHARE_LIMITS.clientNameMax) } : undefined;
  }

  const service: CortexShareService = {
    state,

    forFile: async (id) => forLocated(await locate(id)),

    async forScope(scopeId) {
      const scopes = await deps.brain.libraryScopes().catch(() => []);
      const scope = scopes.find((s) => s.id === scopeId);
      if (!scope) throw new ShareServiceError(404, 'not-found', MSG_SCOPE_NOT_FOUND);
      const s = await state();
      if (scope.kind !== 'client' || s.state !== 'ready') return { toolbox: s.state, marks: [] };
      const slug = scopeId.slice('client:'.length);
      const listed = await client.list(slug);
      if (!listed.ok) return { toolbox: stateFor(listed), marks: [] };
      // Only paths this person can see in the library now: a share of a file in a project that has since become
      // restricted gives no mark (decision 18).
      const listing = await deps.brain.library(scopeId).catch(() => null);
      const visible = new Set((listing?.items ?? []).map((i) => i.path));
      const byPath = new Map<string, ShareDocumentWire>();
      for (const d of listed.value.documents) {
        if (!d.mine || d.status !== 'live' || d.client.slug !== slug || !visible.has(d.source.path)) continue;
        const had = byPath.get(d.source.path);
        if (!had || newestFirst(d, had) < 0) byPath.set(d.source.path, d);
      }
      return {
        toolbox: 'ready',
        marks: [...byPath.values()].map((d) => ({ path: d.source.path, mark: markFor(d) })),
      };
    },

    async send(req) {
      const loc = await locate(req.item);
      shareableOrThrow(loc);
      await ensureReady();
      const recipients = cleanRecipients(req.recipients);
      await checkOffList(loc.client, recipients, req.confirmedOffList);
      const { data, sha256: digest } = await readOnce(loc, loc.kind);
      const message = req.message?.trim() ? req.message : undefined;
      const project = await projectOf(loc.item);
      const title = (req.title?.trim() || loc.item.title || loc.item.name).slice(0, SHARE_LIMITS.titleMax);
      // The title is part of the request: a retry after the sharer changed it is a new request, not the first share.
      const requestId = requestIdFor(req.requestId, `${digest}:${title}`);
      const created = await client.create({
        requestId,
        client: loc.client,
        ...(project ? { project } : {}),
        file: {
          name: loc.item.name.slice(0, SHARE_LIMITS.fileNameMax),
          title,
          kind: loc.kind,
          bytes: data.length,
          sha256: digest,
          path: loc.item.path,
        },
        recipients,
        ...(message ? { message } : {}),
        expiryDays: req.expiryDays,
        allowResponse: req.allowResponse,
      });
      if (!created.ok) {
        if (created.kind === 'conflict' && created.documentId !== null) {
          // O11: one live share per file per person. Add these people to it, unless the file has moved on.
          const live = await ownDocument(loc, created.documentId);
          if (live.source.sha256 !== digest)
            throw new ShareServiceError(409, 'share-file-changed', MSG_CHANGED_SINCE);
          const added = await client.addRecipients(live.id, {
            requestId: requestIdFor(req.requestId, digest),
            recipients,
            ...(message ? { message } : {}),
          });
          if (!added.ok) return fail(added);
          log('Added people to a shared file.');
          return forLocated(loc);
        }
        return fail(created);
      }
      await upload(created.value.upload, data);
      const sent = await client.send(created.value.documentId, { version: created.value.version });
      if (!sent.ok) return fail(sent);
      log('Shared a file with a client.');
      return forLocated(loc);
    },

    async update(req) {
      const loc = await locate(req.item);
      shareableOrThrow(loc);
      await ensureReady();
      const d = await ownDocument(loc, req.documentId);
      if (d.status !== 'live') throw new ShareServiceError(409, 'share-refused', MSG_STOPPED);
      const { data, sha256: digest } = await readOnce(loc, loc.kind);
      if (digest === d.source.sha256) return forLocated(loc);
      const next = await client.newVersion(d.id, {
        // The same bytes over the same shared version are one request, however often Update is pressed.
        requestId: requestIdFor(`${d.id}:v${d.version}`, digest),
        file: { bytes: data.length, sha256: digest },
      });
      if (!next.ok) return fail(next);
      await upload(next.value.upload, data);
      const ready = await client.versionReady(d.id, next.value.version, { notify: req.notify });
      if (!ready.ok) return fail(ready);
      log('Updated a shared copy.');
      return forLocated(loc);
    },

    async addRecipients(req) {
      const loc = await locate(req.item);
      if (!loc.client) throw new ShareServiceError(400, 'share-not-shareable', MSG_NOT_SHAREABLE);
      await ensureReady();
      const d = await ownDocument(loc, req.documentId);
      if (d.status !== 'live') throw new ShareServiceError(409, 'share-refused', MSG_STOPPED);
      const recipients = cleanRecipients(req.recipients);
      await checkOffList(loc.client, recipients, req.confirmedOffList);
      const message = req.message?.trim() ? req.message : undefined;
      const added = await client.addRecipients(d.id, {
        requestId: newId(),
        recipients,
        ...(message ? { message } : {}),
      });
      if (!added.ok) return fail(added);
      log('Added people to a shared file.');
      return forLocated(loc);
    },

    async stop(req) {
      const loc = await locate(req.item);
      await ensureReady();
      const d = await ownDocument(loc, req.documentId);
      const stopped = await client.stop(d.id);
      if (!stopped.ok) return fail(stopped);
      log('Stopped sharing a file.');
      return forLocated(loc);
    },

    async linkOff(req) {
      const loc = await locate(req.item);
      await ensureReady();
      await ownLink(loc, req.linkId);
      const off = await client.linkOff(req.linkId);
      if (!off.ok) return fail(off, MSG_LINK_NOT_FOUND);
      log('Switched off a shared link.');
      return forLocated(loc);
    },

    async resend(req) {
      const loc = await locate(req.item);
      await ensureReady();
      await ownLink(loc, req.linkId);
      const again = await client.linkResend(req.linkId);
      if (!again.ok) return fail(again, MSG_LINK_NOT_FOUND);
      log('Sent a shared link again.');
      return forLocated(loc);
    },

    async linkUrl(req) {
      await ensureReady();
      // Toolbox gives a link only to its creator or an admin, and logs it (decision 21). Never logged here.
      const answer = await client.linkUrl(req.linkId);
      if (!answer.ok) return fail(answer, MSG_LINK_NOT_FOUND);
      return answer.value;
    },
  };

  /** The link is on this person's share of this very file; else not found. */
  async function ownLink(loc: Located, linkId: string): Promise<void> {
    if (!loc.client) throw new ShareServiceError(404, 'not-found', MSG_LINK_NOT_FOUND);
    const listed = await client.list(loc.client.slug);
    if (!listed.ok) return fail(listed, MSG_LINK_NOT_FOUND);
    const slug = loc.client.slug;
    const found = listed.value.documents.some(
      (d) =>
        d.mine &&
        d.client.slug === slug &&
        d.source.path === loc.item.path &&
        d.links.some((l) => l.id === linkId),
    );
    if (!found) throw new ShareServiceError(404, 'not-found', MSG_LINK_NOT_FOUND);
  }

  return service;
}
