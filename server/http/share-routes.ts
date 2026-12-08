// Share with client's own routes (plan docs/plans/2026-12-07-share-with-clients.md; paths CORTEX_SHARE_ROUTES in
// shared/share-contract.ts). Every known team member with a real role may use them (U1, decision 9); anyone else,
// or a build with no share service, gets the same 404 as an address that doesn't exist. GETs and JSON POSTs only.
// The routes check the shape of what the browser sent and hand over to the share service; they hold no share logic.
// They sit behind the app's request gate (cookie, same-origin, JSON type) and the 64 KB body cap, like every /api route.
// The browser only ever sends LibraryItem ids, document ids and link ids (decision 18).
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Identity } from '../../shared/contract.ts';
import {
  CORTEX_SHARE_ROUTES,
  type CortexShareSendRequest,
  SHARE_EXPIRY_DAYS,
  SHARE_LIMITS,
  type ShareExpiryDays,
  type ShareRecipientInput,
} from '../../shared/share-contract.ts';
import type {
  CortexShareAddRequest,
  CortexShareDocumentRequest,
  CortexShareLinkRequest,
  CortexShareService,
  CortexShareUpdateRequest,
} from '../share/service.ts';
import { ShareServiceError } from '../share/service.ts';
import { HttpError, readJson, sendJson } from './routes.ts';

const NOT_FOUND = 'There is nothing at that address.';
const MAX_ITEM_LENGTH = 400;
const MAX_SCOPE_LENGTH = 200;
const TOOLBOX_ID = /^[A-Za-z0-9_-]{1,100}$/;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** One address in a strict shape, the same rule the contacts reader uses (server/brain/business-contacts.ts). */
const EMAIL =
  /^[A-Za-z0-9_%+-](?:[A-Za-z0-9._%+-]{0,62}[A-Za-z0-9_%+-])?@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;

const bad = (message: string) => new HttpError(400, 'bad-request', message);
const notAllowed = () => new HttpError(405, 'bad-request', 'That is not something this address does.');

/** What the share routes need from the route context. */
export interface ShareRouteContext {
  share?: CortexShareService;
  brain: { identity(): Promise<Identity> };
  log: (line: string) => void;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function body(raw: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!isObject(raw) || Object.keys(raw).some((k) => !keys.includes(k))) {
    throw bad('That request was not understood.');
  }
  return raw;
}

function itemOf(value: unknown): string {
  if (typeof value !== 'string' || value === '' || value.length > MAX_ITEM_LENGTH) {
    throw bad('That file was not understood.');
  }
  return value;
}

function toolboxIdOf(value: unknown, what: string): string {
  if (typeof value !== 'string' || !TOOLBOX_ID.test(value)) throw bad(`That ${what} was not understood.`);
  return value;
}

function booleanOf(value: unknown): boolean {
  if (typeof value !== 'boolean') throw bad('That request was not understood.');
  return value;
}

function messageOf(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw bad('The message was not understood.');
  if (value.length > SHARE_LIMITS.messageMax) {
    throw bad(`Keep the message to ${SHARE_LIMITS.messageMax} characters or fewer.`);
  }
  return value;
}

/** The title the client sees: absent is allowed; otherwise 1 to titleMax characters once trimmed, on one line. */
function titleOf(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw bad('The title was not understood.');
  const text = value.trim();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters and line breaks are exactly what is refused.
  if (text === '' || /[\x00-\x1f\x7f-\x9f\u{2028}\u{2029}]/u.test(text))
    throw bad('Give the document a title.');
  if (text.length > SHARE_LIMITS.titleMax) {
    throw bad(`Keep the title to ${SHARE_LIMITS.titleMax} characters or fewer.`);
  }
  return text;
}

/** 1 to 5 people (decision 16), each a strict address and an optional plain name; addresses lower-cased, once each. */
function recipientsOf(value: unknown): ShareRecipientInput[] {
  if (!Array.isArray(value) || value.length === 0) throw bad('Add at least one person to send it to.');
  if (value.length > SHARE_LIMITS.recipientsPerSend) {
    throw bad(`Send to ${SHARE_LIMITS.recipientsPerSend} people or fewer at a time.`);
  }
  const out: ShareRecipientInput[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    const r = body(raw, ['email', 'name']);
    const email = typeof r.email === 'string' ? r.email.trim().toLowerCase() : '';
    if (email.length > SHARE_LIMITS.emailMax || !EMAIL.test(email)) {
      throw bad('One of the email addresses was not understood. Check it and try again.');
    }
    let name: string | undefined;
    if (r.name !== undefined && r.name !== null) {
      if (typeof r.name !== 'string' || r.name.length > SHARE_LIMITS.recipientNameMax) {
        throw bad(`Keep each name to ${SHARE_LIMITS.recipientNameMax} characters or fewer.`);
      }
      name = r.name.trim() || undefined;
    }
    if (seen.has(email)) continue;
    seen.add(email);
    out.push(name ? { email, name } : { email });
  }
  return out;
}

function expiryOf(value: unknown): ShareExpiryDays {
  if (!(SHARE_EXPIRY_DAYS as readonly unknown[]).includes(value)) {
    throw bad('Pick how long the link works: 30, 90 or 180 days.');
  }
  return value as ShareExpiryDays;
}

function parseSend(raw: unknown): CortexShareSendRequest {
  const b = body(raw, [
    'item',
    'requestId',
    'recipients',
    'confirmedOffList',
    'message',
    'title',
    'expiryDays',
    'allowResponse',
  ]);
  if (typeof b.requestId !== 'string' || !UUID_V4.test(b.requestId))
    throw bad('That request was not understood.');
  const message = messageOf(b.message);
  const title = titleOf(b.title);
  return {
    item: itemOf(b.item),
    requestId: b.requestId.toLowerCase(),
    recipients: recipientsOf(b.recipients),
    confirmedOffList: booleanOf(b.confirmedOffList),
    ...(message === undefined ? {} : { message }),
    ...(title === undefined ? {} : { title }),
    expiryDays: expiryOf(b.expiryDays),
    allowResponse: booleanOf(b.allowResponse),
  };
}

function parseUpdate(raw: unknown): CortexShareUpdateRequest {
  const b = body(raw, ['item', 'documentId', 'notify']);
  return {
    item: itemOf(b.item),
    documentId: toolboxIdOf(b.documentId, 'share'),
    notify: booleanOf(b.notify),
  };
}

function parseAdd(raw: unknown): CortexShareAddRequest {
  const b = body(raw, ['item', 'documentId', 'recipients', 'confirmedOffList', 'message']);
  const message = messageOf(b.message);
  return {
    item: itemOf(b.item),
    documentId: toolboxIdOf(b.documentId, 'share'),
    recipients: recipientsOf(b.recipients),
    confirmedOffList: booleanOf(b.confirmedOffList),
    ...(message === undefined ? {} : { message }),
  };
}

function parseDocument(raw: unknown): CortexShareDocumentRequest {
  const b = body(raw, ['item', 'documentId']);
  return { item: itemOf(b.item), documentId: toolboxIdOf(b.documentId, 'share') };
}

function parseLink(raw: unknown): CortexShareLinkRequest {
  const b = body(raw, ['item', 'linkId']);
  return { item: itemOf(b.item), linkId: toolboxIdOf(b.linkId, 'link') };
}

/** A ShareServiceError keeps its status, code and message; anything else is a 500 with no detail. */
function failure(err: unknown, ctx: ShareRouteContext, path: string): HttpError {
  if (err instanceof HttpError) return err;
  if (err instanceof ShareServiceError) return new HttpError(err.status, err.code, err.message);
  ctx.log(`A share request failed unexpectedly (${path}).`);
  return new HttpError(
    500,
    'internal',
    'Something went wrong in the app. Try again, and tell a scout if it keeps happening.',
  );
}

const READS = new Set<string>([
  CORTEX_SHARE_ROUTES.state,
  CORTEX_SHARE_ROUTES.forFile,
  CORTEX_SHARE_ROUTES.forScope,
]);
const CHANGES = new Set<string>([
  CORTEX_SHARE_ROUTES.send,
  CORTEX_SHARE_ROUTES.update,
  CORTEX_SHARE_ROUTES.addRecipients,
  CORTEX_SHARE_ROUTES.stop,
  CORTEX_SHARE_ROUTES.linkOff,
  CORTEX_SHARE_ROUTES.resend,
  CORTEX_SHARE_ROUTES.linkUrl,
]);

/**
 * Answers an `/api/share/*` request. Returns false when the path is not under `/api/share/`, so the caller carries
 * on; throws HttpError for the caller's usual error handling.
 */
export async function shareRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: ShareRouteContext,
): Promise<boolean> {
  const path = url.pathname;
  if (!path.startsWith('/api/share/')) return false;
  const method = (req.method ?? 'GET').toUpperCase();
  const share = ctx.share;
  if (!share) throw new HttpError(404, 'not-found', NOT_FOUND);
  // U1 and decision 9: the whole team, not only owners and scouts; never someone roles.json doesn't know.
  const who = await ctx.brain.identity().catch(() => null);
  if (!who?.knownMember || who.role === 'unknown') throw new HttpError(404, 'not-found', NOT_FOUND);
  if (!READS.has(path) && !CHANGES.has(path)) throw new HttpError(404, 'not-found', NOT_FOUND);
  if (READS.has(path) && method !== 'GET') throw notAllowed();
  if (CHANGES.has(path) && method !== 'POST') throw notAllowed();

  const answer = (value: unknown) => sendJson(res, 200, value);
  try {
    switch (path) {
      case CORTEX_SHARE_ROUTES.state:
        answer(await share.state());
        return true;
      case CORTEX_SHARE_ROUTES.forFile:
        answer(await share.forFile(itemOf(url.searchParams.get('item'))));
        return true;
      case CORTEX_SHARE_ROUTES.forScope: {
        const scope = url.searchParams.get('scope');
        if (scope === null || scope === '' || scope.length > MAX_SCOPE_LENGTH) {
          throw bad('Those files were not understood.');
        }
        answer(await share.forScope(scope));
        return true;
      }
      case CORTEX_SHARE_ROUTES.send:
        answer(await share.send(parseSend(await readJson(req))));
        return true;
      case CORTEX_SHARE_ROUTES.update:
        answer(await share.update(parseUpdate(await readJson(req))));
        return true;
      case CORTEX_SHARE_ROUTES.addRecipients:
        answer(await share.addRecipients(parseAdd(await readJson(req))));
        return true;
      case CORTEX_SHARE_ROUTES.stop:
        answer(await share.stop(parseDocument(await readJson(req))));
        return true;
      case CORTEX_SHARE_ROUTES.linkOff:
        answer(await share.linkOff(parseLink(await readJson(req))));
        return true;
      case CORTEX_SHARE_ROUTES.resend:
        answer(await share.resend(parseLink(await readJson(req))));
        return true;
      case CORTEX_SHARE_ROUTES.linkUrl: {
        const b = body(await readJson(req), ['linkId']);
        answer(await share.linkUrl({ linkId: toolboxIdOf(b.linkId, 'link') }));
        return true;
      }
    }
    throw new HttpError(404, 'not-found', NOT_FOUND);
  } catch (err) {
    throw failure(err, ctx, path);
  }
}
