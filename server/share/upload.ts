/**
 * Putting a shared file's bytes where Toolbox said (plan docs/plans/2026-12-07-share-with-clients.md, decisions 48,
 * 49 and 61). Exactly two places are ever allowed, checked before any request:
 *   - origin `https://vercel.com` with a path starting `/api/blob/` (a presigned put on the private Blob store), or
 *   - the connected Toolbox origin with a path starting `/api/share/uploads/` (its disk driver, never in production).
 * Redirects are refused, the call has its own five-minute timeout (the JSON calls' limit is too short for 25 MB on
 * home broadband), only the target's own headers are sent, and the bearer token goes to the Toolbox origin only,
 * never to vercel.com. Never logs the address (a presigned URL is a secret) or the bytes.
 */
import {
  SHARE_UPLOAD_BLOB_ORIGIN,
  SHARE_UPLOAD_BLOB_PATH_PREFIX,
  SHARE_UPLOAD_TOOLBOX_PATH_PREFIX,
  type ShareUploadTarget,
} from '../../shared/share-contract.ts';

export const UPLOAD_TIMEOUT_MS = 5 * 60_000;
/** How much of a refused PUT's answer is read to tell "already exists" from other refusals. */
const REFUSAL_READ_BYTES = 4096;

/** Headers the target may never set: credentials, and what the transport owns. */
const NEVER_SENT = new Set([
  'authorization',
  'cookie',
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
]);

export type UploadPlace = 'blob' | 'toolbox';

/** The parsed address and which of the two places it is, or null when it is neither (decision 48). */
export function uploadPlace(
  raw: string,
  toolboxOrigin: string | null,
): { url: URL; place: UploadPlace } | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '' || url.hash !== '') return null;
  // `origin` is the scheme, host and port as the URL parser reads them, so a lookalike host, http, or another port
  // never matches; the path is the parser's, with any `..` already resolved.
  if (url.origin === SHARE_UPLOAD_BLOB_ORIGIN && url.pathname.startsWith(SHARE_UPLOAD_BLOB_PATH_PREFIX)) {
    return { url, place: 'blob' };
  }
  if (
    toolboxOrigin !== null &&
    url.origin === toolboxOrigin &&
    url.pathname.startsWith(SHARE_UPLOAD_TOOLBOX_PATH_PREFIX) &&
    url.pathname.length > SHARE_UPLOAD_TOOLBOX_PATH_PREFIX.length
  ) {
    return { url, place: 'toolbox' };
  }
  return null;
}

export type UploadResult =
  /** Stored; or (maybeThere) the store refused a second PUT of the same name, so it may already hold it [49]. */
  { ok: true; maybeThere: boolean } | { ok: false; reason: 'refused-address' | 'failed' };

export interface PutFileInput {
  target: ShareUploadTarget;
  data: Uint8Array;
  /** The connected Toolbox origin, or null. */
  toolboxOrigin: string | null;
  /** The bearer token, read only for the Toolbox origin. */
  token: () => Promise<string | null>;
  fetch?: typeof fetch;
  timeoutMs?: number;
  log?: (line: string) => void;
}

async function readSome(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < REFUSAL_READ_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).toString('utf8').slice(0, REFUSAL_READ_BYTES);
}

export async function putFile(input: PutFileInput): Promise<UploadResult> {
  const log = input.log ?? (() => {});
  const where = uploadPlace(input.target.url, input.toolboxOrigin);
  if (!where || input.target.method !== 'PUT') {
    log('A share upload was refused: Toolbox gave an address Cortex does not send files to.');
    return { ok: false, reason: 'refused-address' };
  }
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(input.target.headers)) {
    if (!NEVER_SENT.has(name.toLowerCase())) headers[name] = value;
  }
  if (where.place === 'toolbox') {
    let token: string | null = null;
    try {
      token = await input.token();
    } catch {
      token = null;
    }
    if (token === null) {
      log('A share upload could not start: the Toolbox key could not be read.');
      return { ok: false, reason: 'failed' };
    }
    headers.Authorization = `Bearer ${token}`;
  }
  const doFetch = input.fetch ?? fetch;
  try {
    const res = await doFetch(where.url, {
      method: 'PUT',
      headers,
      // A Buffer from the checked read; the cast is only for TypeScript's ArrayBufferLike typing of BodyInit.
      body: input.data as Uint8Array<ArrayBuffer>,
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(input.timeoutMs ?? UPLOAD_TIMEOUT_MS),
    });
    if (res.status >= 200 && res.status < 300) {
      await res.body?.cancel().catch(() => {});
      return { ok: true, maybeThere: false };
    }
    const text = await readSome(res);
    // Decision 49: the store refuses a second PUT of one name (allowOverwrite: false). Carry on to send, where
    // Toolbox's hash check decides whether what is stored is this file.
    if (res.status === 409 || res.status === 412 || (res.status < 500 && /already exists/i.test(text))) {
      return { ok: true, maybeThere: true };
    }
    log(`A share upload was refused (${res.status}).`);
    return { ok: false, reason: 'failed' };
  } catch {
    log('A share upload failed: the storage could not be reached, or it tried to redirect.');
    return { ok: false, reason: 'failed' };
  }
}
