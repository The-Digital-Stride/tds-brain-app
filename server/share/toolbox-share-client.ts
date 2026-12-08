/**
 * Calls to TDS Toolbox's share routes (plan docs/plans/2026-12-07-share-with-clients.md, decisions 6, 11, 47 and
 * O11; the wire is PART 1 of shared/share-contract.ts). Server-side only: the token never leaves this process.
 *
 * Same rules as server/time/toolbox-client.ts, whose helpers are private to it, so the few lines are copied:
 * `redirect: 'error'`, a timeout (30 s, or 65 s for the slow calls below), a 2 MB cap on the answer (read from the stream), `Accept: application/json`,
 * no cookies, `Authorization: Bearer` from the `TokenStore`. A 401 marks the connection lost (the same handling as
 * My day); every other failure leaves it alone.
 *
 * Every answer's shape is checked before it is trusted (strings and arrays capped). Never logs bodies or tokens.
 */
import {
  SHARE_KINDS,
  SHARE_LIMITS,
  SHARE_PATHS,
  type ShareAddRecipientsRequest,
  type ShareCreateAnswer,
  type ShareCreateRequest,
  type ShareDecision,
  type ShareDocumentStatus,
  type ShareDocumentWire,
  type ShareEmailState,
  type ShareErrorCode,
  type ShareKind,
  type ShareLinkUrlAnswer,
  type ShareLinkWire,
  type ShareListAnswer,
  type ShareNewVersionRequest,
  type ShareResponseWire,
  type ShareSendAnswer,
  type ShareSendRequest,
  type ShareStatusAnswer,
  type ShareUploadTarget,
  type ShareVersionReadyRequest,
} from '../../shared/share-contract.ts';
import type { TokenStore } from '../../shared/time-contract.ts';

/**
 * How long an ordinary call may take. Ten seconds was too short: a Toolbox function that has only just
 * started spends about ten seconds on set-up before it answers (seen live, 2026-12-08), and Cortex then
 * said "couldn't be reached" for a send Toolbox had in fact finished.
 */
export const SHARE_TIMEOUT_MS = 30_000;
/**
 * For the calls where Toolbox checks the stored file or sends emails before it answers (send, a new
 * version made ready, add someone, send again). Toolbox gives those routes 60 s; this is just past it,
 * so Toolbox's own answer always arrives first.
 */
export const SHARE_SLOW_TIMEOUT_MS = 65_000;
export const SHARE_MAX_ANSWER_BYTES = 2 * 1024 * 1024;

/** The most documents a list answer may hold; more is read as a broken answer. */
export const MAX_DOCUMENTS = 500;
/** A document's links: Toolbox allows 10 recipients (decision 16); switched-off links stay listed, so some slack. */
export const MAX_LINKS = 50;
/** Toolbox's own message is passed on to the person, cut to this. */
export const MESSAGE_MAX = 300;
const ID_MAX = 100;
const NAME_MAX = 200;
const URL_MAX = 4096;
const HEADERS_MAX = 20;

const SHA256 = /^[0-9a-f]{64}$/;
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: refusing them is the point
const CONTROL = /[\x00-\x1f\x7f-\x9f]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point
const CONTROL_ALL = /[\x00-\x1f\x7f-\x9f]+/g;

const ERROR_CODES: ReadonlySet<string> = new Set<ShareErrorCode>([
  'invalid_request',
  'unauthorised',
  'scope_missing',
  'forbidden',
  'not_found',
  'conflict',
  'file_rejected',
  'too_large',
  'rate_limited',
  'email_failed',
  'server_error',
]);
const STATUSES: ReadonlySet<string> = new Set<ShareDocumentStatus>(['pending', 'live', 'stopped', 'expired']);
const EMAIL_STATES: ReadonlySet<string> = new Set<ShareEmailState>(['pending', 'sending', 'sent', 'failed']);
const DECISIONS: ReadonlySet<string> = new Set<ShareDecision>(['approved', 'changes']);
const KINDS: ReadonlySet<string> = new Set<string>(SHARE_KINDS);

/** Why a call did not give its answer. */
export type ShareFailure =
  /** 401, or no token in the Keychain: the connection is marked lost. */
  | { ok: false; kind: 'lost' }
  /** 403 scope_missing: a token made before sharing existed; connect again [6]. */
  | { ok: false; kind: 'reconnect' }
  /** 404: sharing is off in Toolbox, an older Toolbox, or (for one document) not found [5, 47]. */
  | { ok: false; kind: 'off' }
  /** Network, timeout, 5xx, 429, an answer too large or not the shape the contract says. */
  | { ok: false; kind: 'unreachable'; rateLimited: boolean; message: string | null }
  /** 409: wrong state, or this person's live share of the same file (documentId) [O11]. */
  | { ok: false; kind: 'conflict'; documentId: string | null; message: string | null }
  /** Any other refusal; Toolbox's message is passed on. */
  | { ok: false; kind: 'refused'; code: ShareErrorCode; status: number; message: string | null };

export type ShareCall<T> = { ok: true; value: T } | ShareFailure;

export interface ShareClientDeps {
  fetch?: typeof fetch;
  tokens: TokenStore;
  /** The connected Toolbox origin (`Connection.connectedOrigin`), or null when not connected. */
  origin: () => string | null;
  /** Called (and awaited) on a 401, or when the token is missing: the same as My day's client. */
  onUnauthorised?: (cause: 'unauthorised' | 'missing-token') => void | Promise<void>;
  timeoutMs?: number;
  maxBytes?: number;
  log?: (line: string) => void;
}

export interface ShareClient {
  status(): Promise<ShareCall<ShareStatusAnswer>>;
  /** This person's shares for one client (admins: everyone's; the service keeps only `mine`) [17]. */
  list(clientSlug: string): Promise<ShareCall<ShareListAnswer>>;
  document(id: string): Promise<ShareCall<ShareDocumentWire>>;
  create(body: ShareCreateRequest): Promise<ShareCall<ShareCreateAnswer>>;
  send(id: string, body: ShareSendRequest): Promise<ShareCall<ShareSendAnswer>>;
  newVersion(id: string, body: ShareNewVersionRequest): Promise<ShareCall<ShareCreateAnswer>>;
  versionReady(
    id: string,
    version: number,
    body: ShareVersionReadyRequest,
  ): Promise<ShareCall<ShareDocumentWire>>;
  addRecipients(id: string, body: ShareAddRecipientsRequest): Promise<ShareCall<ShareSendAnswer>>;
  stop(id: string): Promise<ShareCall<ShareDocumentWire>>;
  linkOff(id: string): Promise<ShareCall<ShareDocumentWire>>;
  linkResend(id: string): Promise<ShareCall<ShareSendAnswer>>;
  linkUrl(id: string): Promise<ShareCall<ShareLinkUrlAnswer>>;
}

type Answer = { answered: true; status: number; body: unknown } | ShareFailure;

const unreachable = (rateLimited = false, message: string | null = null): ShareFailure => ({
  ok: false,
  kind: 'unreachable',
  rateLimited,
  message,
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.length <= max;
}

function nonEmpty(v: unknown, max: number): v is string {
  return str(v, max) && v !== '';
}

function isIsoInstant(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));
}

function nullableIso(v: unknown): v is string | null {
  return v === null || isIsoInstant(v);
}

function wholeNumber(v: unknown, min: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min;
}

/** Toolbox's own message for a person, with control characters gone and capped; null when it sent none. */
export function toolboxMessage(body: unknown): string | null {
  if (!isRecord(body) || typeof body.message !== 'string') return null;
  const text = body.message.replace(CONTROL_ALL, ' ').trim();
  if (text === '') return null;
  return text.length > MESSAGE_MAX ? `${text.slice(0, MESSAGE_MAX - 1)}…` : text;
}

/** The usual mapping for a status that isn't the success the caller wanted (401 is handled before this). */
export function shareFailure(status: number, body: unknown): ShareFailure {
  const code = isRecord(body) && typeof body.error === 'string' ? body.error : null;
  const message = toolboxMessage(body);
  if (status === 401) return { ok: false, kind: 'lost' };
  if (status === 403 && code === 'scope_missing') return { ok: false, kind: 'reconnect' };
  if (status === 404) return { ok: false, kind: 'off' };
  if (status === 429) return unreachable(true, message);
  if (status >= 500 || status < 400) return unreachable();
  if (status === 409) {
    const documentId = isRecord(body) && nonEmpty(body.documentId, ID_MAX) ? body.documentId : null;
    return { ok: false, kind: 'conflict', documentId, message };
  }
  const known: ShareErrorCode =
    code !== null && ERROR_CODES.has(code) ? (code as ShareErrorCode) : 'invalid_request';
  return { ok: false, kind: 'refused', code: known, status, message };
}

// ─── Shape checks ───────────────────────────────────────────────────────────────────────────────────────

function responseWire(v: unknown): ShareResponseWire | null | undefined {
  if (v === null) return null;
  if (!isRecord(v)) return undefined;
  const { decision, name, comment, version, at } = v;
  if (typeof decision !== 'string' || !DECISIONS.has(decision)) return undefined;
  if (!str(name, SHARE_LIMITS.responderNameMax)) return undefined;
  if (comment !== null && !str(comment, SHARE_LIMITS.commentMax)) return undefined;
  if (!wholeNumber(version, 1) || !isIsoInstant(at)) return undefined;
  return { decision: decision as ShareDecision, name, comment, version, at };
}

function linkWire(v: unknown): ShareLinkWire | null {
  if (!isRecord(v)) return null;
  const { id, recipient, status, emailState, sentAt, firstOpenedAt, lastOpenedAt, openCount } = v;
  if (!nonEmpty(id, ID_MAX) || !isRecord(recipient)) return null;
  if (!nonEmpty(recipient.email, SHARE_LIMITS.emailMax)) return null;
  const rName = recipient.name ?? null;
  if (rName !== null && !str(rName, SHARE_LIMITS.recipientNameMax)) return null;
  if (status !== 'live' && status !== 'off') return null;
  if (typeof emailState !== 'string' || !EMAIL_STATES.has(emailState)) return null;
  if (!nullableIso(sentAt) || !nullableIso(firstOpenedAt) || !nullableIso(lastOpenedAt)) return null;
  if (!wholeNumber(openCount, 0)) return null;
  const response = responseWire(v.response ?? null);
  if (response === undefined) return null;
  return {
    id,
    recipient: { email: recipient.email, name: rName },
    status,
    emailState: emailState as ShareEmailState,
    sentAt,
    firstOpenedAt,
    lastOpenedAt,
    openCount,
    response,
  };
}

export function documentWire(v: unknown): ShareDocumentWire | null {
  if (!isRecord(v)) return null;
  const { id, title, fileName, kind, client, source, version, status, allowResponse, createdAt, expiresAt } =
    v;
  if (!nonEmpty(id, ID_MAX) || !str(title, SHARE_LIMITS.titleMax) || !str(fileName, SHARE_LIMITS.fileNameMax))
    return null;
  if (typeof kind !== 'string' || !KINDS.has(kind)) return null;
  if (!isRecord(client) || !str(client.slug, SHARE_LIMITS.clientSlugMax)) return null;
  if (!str(client.name, SHARE_LIMITS.clientNameMax)) return null;
  if (!isRecord(source) || !str(source.path, SHARE_LIMITS.pathMax)) return null;
  if (typeof source.sha256 !== 'string' || !SHA256.test(source.sha256) || !wholeNumber(source.bytes, 0))
    return null;
  if (!wholeNumber(version, 1) || typeof status !== 'string' || !STATUSES.has(status)) return null;
  if (typeof allowResponse !== 'boolean' || !isIsoInstant(createdAt) || !isIsoInstant(expiresAt)) return null;
  if (!isRecord(v.sharedBy) || !str(v.sharedBy.name, NAME_MAX) || typeof v.mine !== 'boolean') return null;
  if (!Array.isArray(v.links) || v.links.length > MAX_LINKS) return null;
  const links: ShareLinkWire[] = [];
  for (const raw of v.links) {
    const link = linkWire(raw);
    if (!link) return null;
    links.push(link);
  }
  return {
    id,
    title,
    fileName,
    kind: kind as ShareKind,
    client: { slug: client.slug, name: client.name },
    source: { path: source.path, sha256: source.sha256, bytes: source.bytes },
    version,
    status: status as ShareDocumentStatus,
    allowResponse,
    createdAt,
    expiresAt,
    sharedBy: { name: v.sharedBy.name },
    mine: v.mine,
    links,
  };
}

function statusAnswer(v: unknown): ShareStatusAnswer | null {
  if (!isRecord(v) || !wholeNumber(v.apiVersion, 1) || !isRecord(v.person)) return null;
  const { name, email, admin } = v.person;
  if (!str(name, NAME_MAX) || !str(email, SHARE_LIMITS.emailMax) || typeof admin !== 'boolean') return null;
  // Cortex keeps to its own copy of the limits; Toolbox's are never trusted to widen them.
  return { apiVersion: v.apiVersion, person: { name, email, admin }, limits: SHARE_LIMITS };
}

function uploadTarget(v: unknown): ShareUploadTarget | null {
  if (!isRecord(v) || !nonEmpty(v.url, URL_MAX) || v.method !== 'PUT' || !isIsoInstant(v.expiresAt))
    return null;
  if (!isRecord(v.headers)) return null;
  const entries = Object.entries(v.headers);
  if (entries.length > HEADERS_MAX) return null;
  const headers: Record<string, string> = {};
  for (const [name, value] of entries) {
    if (!HEADER_NAME.test(name) || !str(value, URL_MAX) || CONTROL.test(value)) return null;
    headers[name] = value;
  }
  return { url: v.url, method: 'PUT', headers, expiresAt: v.expiresAt };
}

function createAnswer(v: unknown): ShareCreateAnswer | null {
  if (!isRecord(v) || !nonEmpty(v.documentId, ID_MAX) || !wholeNumber(v.version, 1)) return null;
  const upload = uploadTarget(v.upload);
  return upload ? { documentId: v.documentId, version: v.version, upload } : null;
}

function sendAnswer(v: unknown): ShareSendAnswer | null {
  if (!isRecord(v)) return null;
  const document = documentWire(v.document);
  if (!document || !Array.isArray(v.sent) || v.sent.length > MAX_LINKS) return null;
  const sent: ShareSendAnswer['sent'] = [];
  for (const s of v.sent) {
    if (!isRecord(s) || !nonEmpty(s.linkId, ID_MAX) || !nonEmpty(s.email, SHARE_LIMITS.emailMax)) return null;
    if (typeof s.emailState !== 'string' || !EMAIL_STATES.has(s.emailState)) return null;
    sent.push({ linkId: s.linkId, email: s.email, emailState: s.emailState as ShareEmailState });
  }
  return { document, sent };
}

/** Documents that pass the check; a malformed one is left out, never half-read. */
function listAnswer(v: unknown): ShareListAnswer | null {
  if (!isRecord(v) || !Array.isArray(v.documents) || v.documents.length > MAX_DOCUMENTS) return null;
  const documents: ShareDocumentWire[] = [];
  for (const raw of v.documents) {
    const doc = documentWire(raw);
    if (doc) documents.push(doc);
  }
  return { documents };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1']);

/** The secret link: https, or http on this Mac for a local Toolbox; never anything else. */
function linkUrlAnswer(v: unknown): ShareLinkUrlAnswer | null {
  if (!isRecord(v) || !nonEmpty(v.url, 2048) || CONTROL.test(v.url)) return null;
  let url: URL;
  try {
    url = new URL(v.url);
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '') return null;
  if (url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname))) {
    return { url: url.href };
  }
  return null;
}

// ─── Transport (copied from server/time/toolbox-client.ts) ─────────────────────────────────────────────

/** The body as text, or null when it passes `max` bytes. Throws on a network error or timeout. */
async function readCapped(res: Response, max: number): Promise<string | null> {
  const declared = res.headers.get('content-length');
  if (declared !== null && Number(declared) > max) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createShareClient(deps: ShareClientDeps): ShareClient {
  const doFetch = deps.fetch ?? fetch;
  const timeoutFor = (slow: boolean): number =>
    deps.timeoutMs ?? (slow ? SHARE_SLOW_TIMEOUT_MS : SHARE_TIMEOUT_MS);
  const maxBytes = deps.maxBytes ?? SHARE_MAX_ANSWER_BYTES;
  const log = deps.log ?? (() => {});

  async function lostBy(cause: 'unauthorised' | 'missing-token'): Promise<void> {
    try {
      await deps.onUnauthorised?.(cause);
    } catch {
      log('Could not mark the Toolbox connection lost.');
    }
  }

  /** An authenticated call with the stored token; a 401 marks the connection lost. */
  async function authed(
    name: string,
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    slow: boolean,
  ): Promise<Answer> {
    const origin = deps.origin();
    if (origin === null) return { ok: false, kind: 'lost' };
    let token: string | null;
    try {
      token = await deps.tokens.read(origin);
    } catch {
      // The Keychain didn't answer: nothing left this Mac, and the connection stays.
      log(`Toolbox share ${name}: the Keychain could not be read.`);
      return unreachable();
    }
    if (token === null) {
      await lostBy('missing-token');
      return { ok: false, kind: 'lost' };
    }
    const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let status: number;
    let parsed: unknown = null;
    try {
      const res = await doFetch(new URL(path, origin), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        credentials: 'omit',
        signal: AbortSignal.timeout(timeoutFor(slow)),
      });
      status = res.status;
      const text = await readCapped(res, maxBytes);
      if (text === null) {
        log(`Toolbox share ${name}: the answer was too large.`);
        return unreachable();
      }
      try {
        parsed = text === '' ? null : JSON.parse(text);
      } catch {
        parsed = undefined;
      }
    } catch {
      log(`Toolbox share ${name}: could not be reached.`);
      return unreachable();
    }
    if (status === 401) {
      log(`Toolbox share ${name}: the connection was refused.`);
      await lostBy('unauthorised');
      return { ok: false, kind: 'lost' };
    }
    return { answered: true, status, body: parsed };
  }

  /** One call: a 200 or 201 whose body passes `check`, else the mapped failure. */
  async function call<T>(
    name: string,
    method: 'GET' | 'POST',
    path: string,
    check: (v: unknown) => T | null,
    body?: unknown,
    slow = false,
  ): Promise<ShareCall<T>> {
    const answer = await authed(name, method, path, body, slow);
    if (!('answered' in answer)) return answer;
    if (answer.status !== 200 && answer.status !== 201) return shareFailure(answer.status, answer.body);
    const value = check(answer.body);
    if (value === null) {
      log(`Toolbox share ${name}: the answer was not understood.`);
      return unreachable();
    }
    return { ok: true, value };
  }

  return {
    status: () => call('status', 'GET', SHARE_PATHS.status, statusAnswer),
    list: (slug) =>
      call('list', 'GET', `${SHARE_PATHS.documents}?client=${encodeURIComponent(slug)}`, listAnswer),
    document: (id) => call('document', 'GET', SHARE_PATHS.document(id), documentWire),
    create: (body) => call('create', 'POST', SHARE_PATHS.documents, createAnswer, body),
    send: (id, body) => call('send', 'POST', SHARE_PATHS.send(id), sendAnswer, body, true),
    newVersion: (id, body) => call('new-version', 'POST', SHARE_PATHS.versions(id), createAnswer, body),
    versionReady: (id, version, body) =>
      call('version-ready', 'POST', SHARE_PATHS.versionReady(id, version), documentWire, body, true),
    addRecipients: (id, body) =>
      call('add-recipients', 'POST', SHARE_PATHS.recipients(id), sendAnswer, body, true),
    stop: (id) => call('stop', 'POST', SHARE_PATHS.stop(id), documentWire, {}),
    linkOff: (id) => call('link-off', 'POST', SHARE_PATHS.linkOff(id), documentWire, {}),
    linkResend: (id) => call('link-resend', 'POST', SHARE_PATHS.linkResend(id), sendAnswer, {}, true),
    linkUrl: (id) => call('link-url', 'POST', SHARE_PATHS.linkUrl(id), linkUrlAnswer, {}),
  };
}
