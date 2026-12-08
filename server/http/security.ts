/**
 * The app's request gate (decision 12, amendments A2 and A7). Pure functions only, so every rule
 * can be tested without a socket.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { APP_HOST, type ApiErrorCode, ROUTES, sessionCookieName } from '../../shared/contract.ts';
import {
  AUTH_COOKIE_MAX_AGE_SECONDS,
  PUBLIC_ICON_PATTERN,
  PUBLIC_PATHS,
} from '../../shared/install-contract.ts';
import { TOOLBOX_CALLBACK_PATH } from '../../shared/time-contract.ts';

export const MAX_BODY_BYTES = 64 * 1024;
/** Launcher-only: lets `pnpm start` check that the app already on the port is really this one. */
export const AUTH_PING_PATH = '/auth/ping';

/** Sent on every page and API reply. No CORS headers are ever sent. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  // `default-src 'self'` with no wider `frame-src`: the library viewer relies on it to stop a link
  // in a framed HTML page taking the frame to another site.
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

/**
 * `GET /api/library/page/<id>` replaces the app's policy with this one on an error or a gate refusal
 * (a successful HTML file goes out under `LIBRARY_PAGE_CSP`, plan 2026-12-08-html-thumbnails-and-uploads, decision 12):
 * the page is sandboxed (no scripts, an opaque origin), may load nothing from anywhere, and only the
 * app itself may frame it.
 */
export const PAGE_CSP =
  "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'self'";

/**
 * `GET /api/library/pdf/<id>` sends a PDF under this one. No `sandbox`: the browser refuses to show
 * a PDF in a sandboxed document. The reader runs in the browser's own isolated viewer, not in the
 * app's origin, and the route only sends a file that really starts as a PDF, with `nosniff`, so it
 * can never be read as a page. Only the app itself may frame it.
 */
export const PDF_CSP = "default-src 'none'; object-src 'self'; frame-ancestors 'self'";

/**
 * `GET ROUTES.chatPage(…)` (a page Claude wrote in a chat, plan 2026-11-14-artifacts-in-app, decision 3)
 * replaces the app's policy with this one, on success and on error. A page opened from Files goes out
 * under `LIBRARY_PAGE_CSP` instead (the same policy without pop-ups). The page's scripts run in an
 * opaque origin (`sandbox` without `allow-same-origin`): no cookies, no reach into the app or its API.
 * It may load only what claude.ai lets artifacts load (these script, style and font hosts), nothing
 * else: no fetches, no pictures from the web, no forms. Popups it opens stay sandboxed (never
 * `allow-popups-to-escape-sandbox`) and it can never move the app's tab (no `allow-top-navigation*`).
 * Only the app itself may frame it.
 *
 * Not a seal: a page can still send its own contents out by navigating itself (its frame) to another
 * site with them in the address. The viewer notices a second load of the frame and replaces it with a
 * notice (security review 2); what a page holds is what Claude wrote in this chat, which is why it may
 * open pop-ups (still sandboxed) and a page from Files may not.
 */
export const PAGE_PREVIEW_CSP = [
  'sandbox allow-scripts allow-popups',
  "default-src 'none'",
  "script-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net/npm/ https://unpkg.com https://cdn.tailwindcss.com https://code.jquery.com",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com data:',
  'img-src data: blob:',
  'media-src data: blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ');

/**
 * The branded copy's own `<meta>` policy (O2): the preview policy without `sandbox` (the wrapper's
 * frame carries the sandbox as an attribute, and a meta policy can't set it) and `frame-ancestors`
 * (ignored in a meta policy). Derived from the one constant so the two never drift.
 */
export const PAGE_WRAPPER_CSP = PAGE_PREVIEW_CSP.split('; ')
  .filter((d) => !/^(sandbox|frame-ancestors)(\s|$)/.test(d))
  .join('; ');

/**
 * A successful `GET /api/library/page/<id>` goes out under this one (plan 2026-12-08-html-thumbnails-and-uploads,
 * decision 12): `PAGE_PREVIEW_CSP` with the sandbox losing `allow-popups`. A page in Files may now come from outside
 * (an upload, a copy from claude.ai), not only from Claude in a chat, so it can't open windows by script or by
 * middle-click. Its links still open through the app's checked message. Derived from the one constant so the two
 * can't drift.
 */
export const LIBRARY_PAGE_CSP = PAGE_PREVIEW_CSP.split('; ')
  .map((d) => (d.startsWith('sandbox ') ? 'sandbox allow-scripts' : d))
  .join('; ');

const LIBRARY_FRAME_PREFIXES = ['/api/library/page/', '/api/library/pdf/'];
/**
 * `ROUTES.chatPage` (any last segment but `ask`, which is JSON) and `ROUTES.chatPageBranded` (a
 * download, whose errors are the same small page).
 */
const CHAT_PAGE_PATH = /^\/api\/sessions\/[^/]+\/pages\/[^/]+\/(?:(?!ask$)[^/]+|[^/]+\/branded)$/;

/**
 * True for the routes shown in a frame (a library page or PDF, a chat's page), whose errors are HTML
 * under a page policy, never JSON, because the frame shows them.
 */
export function isLibraryPagePath(path: string): boolean {
  return (
    LIBRARY_FRAME_PREFIXES.some((p) => path.startsWith(p) && path.length > p.length) ||
    CHAT_PAGE_PATH.test(path)
  );
}

export type HeaderBag = Record<string, string | string[] | undefined>;

export interface GateRequest {
  method: string;
  /** The path only, without the query string. */
  path: string;
  headers: HeaderBag;
}

export interface GateContext {
  port: number;
  launchToken: string;
}

export type GateDecision =
  | { action: 'allow' }
  /** `/auth`: the handler checks the token itself. */
  | { action: 'auth' }
  /** `/auth/ping?nonce=…`: answer with `pingProof`, so the launcher never sends the token to another app. */
  | { action: 'ping' }
  /** `/auth/code?nonce=…&proof=…`: the launcher asks for a one-time code (A15). */
  | { action: 'auth-code' }
  /** A page visit without a session: show the plain "open it from the launcher" page. */
  | { action: 'launcher' }
  /**
   * `GET TOOLBOX_CALLBACK_PATH` (plan 2026-11-28-time-my-day, decision 4): Toolbox sends the browser back
   * here after Allow. A cross-site top-level navigation, so no session cookie (SameSite=Strict) and a
   * foreign `Sec-Fetch-Site`; the one-time `state` authorises it, checked by the time service.
   */
  | { action: 'toolbox-callback' }
  /** One of the files the installed app needs before sign-in (decision 5): serve it, or 404. */
  | { action: 'public' }
  /**
   * A service worker script fetch for anything but `/sw.js`: answer with the self-unregistering
   * worker, so one planted by another program that held the port while the app was down removes itself.
   */
  | { action: 'unregister-worker' }
  | { action: 'reject'; status: number; code: ApiErrorCode; message: string };

const CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function header(headers: HeaderBag, name: string): string | undefined {
  const v = headers[name];
  return Array.isArray(v) ? v[0] : v;
}

export function isAllowedHost(host: string | undefined, port: number): boolean {
  return host === `${APP_HOST}:${port}`;
}

export function isAllowedOrigin(origin: string | undefined, port: number): boolean {
  return origin === `http://${APP_HOST}:${port}`;
}

function mediaType(contentType: string | undefined): string | null {
  if (!contentType) return null;
  return contentType.split(';')[0]?.trim().toLowerCase() ?? null;
}

export function isJsonContentType(contentType: string | undefined): boolean {
  return mediaType(contentType) === 'application/json';
}

/**
 * Raw file bytes are accepted on exactly `POST /api/uploads` and nowhere else. Like JSON, octet-stream
 * is not a CORS "simple" type, so another page cannot send it without a preflight, which is never
 * answered.
 */
export function isUploadRequest(method: string, path: string, contentType: string | undefined): boolean {
  return (
    method === 'POST' && path === ROUTES.uploads && mediaType(contentType) === 'application/octet-stream'
  );
}

/**
 * The cookie value is derived from the launch token, so the token in the launch URL (which can sit in
 * browser history) is never itself a working cookie.
 */
export function cookieValueFor(launchToken: string): string {
  return createHash('sha256').update(`tds-brain-app/session-cookie/v1:${launchToken}`).digest('base64url');
}

/** Constant-time string compare: both sides are hashed to fixed-length digests first. */
export function safeEqual(a: string, b: string): boolean {
  const da = createHash('sha256').update(a, 'utf8').digest();
  const db = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(da, db);
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (!name || !value) continue;
    out[name] = value;
  }
  return out;
}

export function hasValidSession(
  cookieHeader: string | undefined,
  launchToken: string,
  port: number,
): boolean {
  const got = parseCookies(cookieHeader)[sessionCookieName(port)];
  if (!got) return false;
  return safeEqual(got, cookieValueFor(launchToken));
}

/**
 * The manifest, service worker, offline page and icons (decision 5). Exact and case-sensitive on the
 * path as the gate sees it: no prefixes, no trailing slash, no encoded or nested lookalikes.
 */
export function isPublicPath(path: string): boolean {
  return PUBLIC_PATHS.includes(path) || PUBLIC_ICON_PATTERN.test(path);
}

function reject(status: number, code: ApiErrorCode, message: string): GateDecision {
  return { action: 'reject', status, code, message };
}

/**
 * Decide what to do with a request before any route runs. Order matters: Host first (defeats DNS
 * rebinding), then the Toolbox callback (GET only, authorised by its `state`, so it must come before the
 * foreign-Origin refusal: decision 23), then any foreign Origin, then the sign-in and public paths, then
 * the session cookie, then the rules for changing requests.
 */
export function checkRequest(req: GateRequest, ctx: GateContext): GateDecision {
  const method = req.method.toUpperCase();
  const isApi = req.path === '/api' || req.path.startsWith('/api/');

  if (!isAllowedHost(header(req.headers, 'host'), ctx.port)) {
    return reject(403, 'forbidden', `Open TDS Cortex at http://${APP_HOST}:${ctx.port} from its launcher.`);
  }

  if (req.path === TOOLBOX_CALLBACK_PATH) {
    return method === 'GET'
      ? { action: 'toolbox-callback' }
      : reject(405, 'bad-request', 'That is not something this page does.');
  }

  const origin = header(req.headers, 'origin');
  if (origin !== undefined && !isAllowedOrigin(origin, ctx.port)) {
    return reject(403, 'forbidden', 'That request came from another website or app, so it was refused.');
  }

  const fetchSite = header(req.headers, 'sec-fetch-site');
  if (isApi && fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return reject(403, 'forbidden', 'That request came from another website or app, so it was refused.');
  }

  // Chrome sends `Service-Worker: script` when it fetches a worker to install or update it. Only
  // `/sw.js` is ours; any other worker on this origin was planted, so it gets one that removes itself.
  if (method === 'GET' && req.path !== '/sw.js' && header(req.headers, 'service-worker') === 'script') {
    return { action: 'unregister-worker' };
  }

  if (req.path === AUTH_PING_PATH) {
    return method === 'GET'
      ? { action: 'ping' }
      : reject(405, 'bad-request', 'That is not something this page does.');
  }

  if (req.path === ROUTES.authCode) {
    // Launcher only: a browser always sends one of these, the launcher never does.
    const cookie = header(req.headers, 'cookie');
    if (origin !== undefined || fetchSite !== undefined || cookie !== undefined) {
      return reject(403, 'forbidden', 'That request came from another website or app, so it was refused.');
    }
    return method === 'GET'
      ? { action: 'auth-code' }
      : reject(405, 'bad-request', 'That is not something this page does.');
  }

  if (req.path === ROUTES.auth) {
    return method === 'GET'
      ? { action: 'auth' }
      : reject(405, 'bad-request', 'That is not something this page does.');
  }

  if (isPublicPath(req.path)) {
    return method === 'GET' || method === 'HEAD'
      ? { action: 'public' }
      : reject(405, 'bad-request', 'That is not something this page does.');
  }

  if (!hasValidSession(header(req.headers, 'cookie'), ctx.launchToken, ctx.port)) {
    if (!isApi && (method === 'GET' || method === 'HEAD')) return { action: 'launcher' };
    return reject(401, 'unauthorised', 'Open TDS Cortex from its launcher to sign in to the app.');
  }

  if (CHANGING_METHODS.has(method)) {
    if (!isAllowedOrigin(origin, ctx.port)) {
      return reject(403, 'forbidden', 'That request came from another website or app, so it was refused.');
    }
    const contentType = header(req.headers, 'content-type');
    if (!isJsonContentType(contentType) && !isUploadRequest(method, req.path, contentType)) {
      return reject(
        415,
        'bad-request',
        'The app sent that in the wrong format. Reload the page and try again.',
      );
    }
  }

  return { action: 'allow' };
}

export const AUTH_CODE_TTL_MS = 60_000;
export const MAX_LIVE_CODES = 20;
const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const MAX_SEEN_NONCES = 200;

/** The launcher's proof for `/auth/code`: an HMAC of the secret over the nonce, never the secret itself. */
export function codeProof(secret: string, nonce: string): string {
  return createHmac('sha256', secret).update(`tds-brain-app/auth-code/v1:${nonce}`).digest('base64url');
}

export type IssueResult =
  | { ok: true; code: string }
  | { ok: false; status: number; code: ApiErrorCode; message: string };

/** Single-use sign-in codes, held in memory only (A15). */
export interface AuthCodes {
  /** A new code valid for 60 seconds, or null when too many are already live. */
  mint(): string | null;
  /** True once for a live code; the code is used up either way it matches. */
  redeem(code: string | null | undefined): boolean;
  /** `/auth/code`: a code for a launcher that proves it knows the secret with a fresh nonce. */
  issueForLauncher(nonce: string | null | undefined, proof: string | null | undefined): IssueResult;
}

export function createAuthCodes(secret: string, now: () => number = Date.now): AuthCodes {
  const live = new Map<string, number>();
  const seenNonces = new Map<string, number>();

  function prune(): void {
    const t = now();
    for (const [code, expires] of live) if (expires <= t) live.delete(code);
    for (const [nonce, seen] of seenNonces) if (seen + AUTH_CODE_TTL_MS <= t) seenNonces.delete(nonce);
  }

  function mint(): string | null {
    prune();
    if (live.size >= MAX_LIVE_CODES) return null;
    const code = randomBytes(24).toString('base64url');
    live.set(code, now() + AUTH_CODE_TTL_MS);
    return code;
  }

  return {
    mint,
    redeem(code) {
      if (!code) return false;
      prune();
      // Compare against every live code in constant time; no early exit.
      let match: string | null = null;
      for (const candidate of live.keys()) {
        if (safeEqual(code, candidate)) match = candidate;
      }
      if (match === null) return false;
      live.delete(match);
      return true;
    },
    issueForLauncher(nonce, proof) {
      const refuse = (status: number, code: ApiErrorCode, message: string): IssueResult => ({
        ok: false,
        status,
        code,
        message,
      });
      prune();
      if (!nonce || !proof || !NONCE_PATTERN.test(nonce)) {
        return refuse(400, 'bad-request', 'That sign-in request was not understood.');
      }
      if (!safeEqual(proof, codeProof(secret, nonce))) {
        return refuse(403, 'forbidden', 'That sign-in request was refused.');
      }
      if (seenNonces.has(nonce) || seenNonces.size >= MAX_SEEN_NONCES) {
        return refuse(403, 'forbidden', 'That sign-in request was refused.');
      }
      seenNonces.set(nonce, now());
      const code = mint();
      if (!code) return refuse(429, 'busy', 'Too many sign-in requests. Wait a minute and try again.');
      return { ok: true, code };
    },
  };
}

export type AuthResult = { ok: true; setCookie: string } | { ok: false };

/**
 * The session cookie's `Set-Cookie` header. The one place it is built: `/auth` sets it and every
 * signed-in `GET /api/bootstrap` re-sends it unchanged, so the 400 days restart on each visit (6a).
 */
export function sessionSetCookie(launchToken: string, port: number): string {
  return `${sessionCookieName(port)}=${cookieValueFor(launchToken)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${AUTH_COOKIE_MAX_AGE_SECONDS}`;
}

/** `/auth?code=…`: swap a single-use code for the session cookie. */
export function authExchange(
  code: string | null | undefined,
  codes: AuthCodes,
  secret: string,
  port: number,
): AuthResult {
  if (!codes.redeem(code)) return { ok: false };
  return { ok: true, setCookie: sessionSetCookie(secret, port) };
}

/** Proves knowledge of the launch token for a nonce, without revealing the token or the cookie. */
export function pingProof(launchToken: string, nonce: string): string {
  return createHmac('sha256', launchToken).update(`tds-brain-app/ping/v1:${nonce}`).digest('base64url');
}
