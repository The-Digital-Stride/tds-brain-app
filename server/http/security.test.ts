import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROUTES, SESSION_COOKIE, sessionCookieName } from '../../shared/contract.ts';
import { AUTH_COOKIE_MAX_AGE_SECONDS, PUBLIC_PATHS } from '../../shared/install-contract.ts';
import { TOOLBOX_CALLBACK_PATH } from '../../shared/time-contract.ts';
import { createBrainReaders } from '../brain/index.ts';
import { copyFixture } from '../brain/test-helpers.ts';
import {
  AUTH_CODE_TTL_MS,
  AUTH_PING_PATH,
  authExchange,
  checkRequest,
  codeProof,
  cookieValueFor,
  createAuthCodes,
  hasValidSession,
  isAllowedHost,
  isAllowedOrigin,
  isJsonContentType,
  isLibraryPagePath,
  LIBRARY_PAGE_CSP,
  MAX_BODY_BYTES,
  MAX_LIVE_CODES,
  PAGE_CSP,
  PAGE_PREVIEW_CSP,
  PAGE_WRAPPER_CSP,
  parseCookies,
  pingProof,
  SECURITY_HEADERS,
  safeEqual,
  sessionSetCookie,
} from './security.ts';
import { type AppServer, createAppServer } from './server.ts';

const PORT = 3877;
const TOKEN = 'launch-token-abc123';
const COOKIE = cookieValueFor(TOKEN);
const ORIGIN = `http://127.0.0.1:${PORT}`;

function req(over: {
  method?: string;
  path?: string;
  headers?: Record<string, string | undefined>;
}): Parameters<typeof checkRequest>[0] {
  return {
    method: over.method ?? 'GET',
    path: over.path ?? '/api/bootstrap',
    headers: {
      host: `127.0.0.1:${PORT}`,
      cookie: `${SESSION_COOKIE}=${COOKIE}`,
      ...over.headers,
    },
  };
}

const ctx = { port: PORT, launchToken: TOKEN };

describe('Host allow-list', () => {
  it('accepts 127.0.0.1 on the app port only', () => {
    expect(isAllowedHost(`127.0.0.1:${PORT}`, PORT)).toBe(true);
  });

  it('refuses localhost, other ports, other names and a missing host', () => {
    expect(isAllowedHost(`localhost:${PORT}`, PORT)).toBe(false);
    expect(isAllowedHost('127.0.0.1:3000', PORT)).toBe(false);
    expect(isAllowedHost('127.0.0.1', PORT)).toBe(false);
    expect(isAllowedHost(`evil.example:${PORT}`, PORT)).toBe(false);
    expect(isAllowedHost(`[::1]:${PORT}`, PORT)).toBe(false);
    expect(isAllowedHost(undefined, PORT)).toBe(false);
  });

  it('rejects a request with the wrong Host before anything else', () => {
    const d = checkRequest(req({ headers: { host: `localhost:${PORT}` } }), ctx);
    expect(d).toMatchObject({ action: 'reject', status: 403, code: 'forbidden' });
  });

  it('rejects a DNS-rebinding style host even with a good cookie', () => {
    const d = checkRequest(req({ headers: { host: `attacker.example:${PORT}` } }), ctx);
    expect(d).toMatchObject({ action: 'reject', status: 403, code: 'forbidden' });
  });
});

describe('session cookie', () => {
  it('is not the launch token itself', () => {
    expect(COOKIE).not.toBe(TOKEN);
    expect(COOKIE).not.toContain(TOKEN);
    expect(cookieValueFor(TOKEN)).toBe(COOKIE);
  });

  it('parses a cookie header', () => {
    expect(parseCookies(`a=1; ${SESSION_COOKIE}=xyz; b=2`)).toEqual({
      a: '1',
      [SESSION_COOKIE]: 'xyz',
      b: '2',
    });
    expect(parseCookies(undefined)).toEqual({});
    expect(parseCookies('junk;;=;x')).toEqual({});
  });

  it('allows an API call with the right cookie', () => {
    expect(checkRequest(req({}), ctx)).toEqual({ action: 'allow' });
  });

  it('refuses an API call with no cookie or a wrong cookie', () => {
    expect(checkRequest(req({ headers: { cookie: undefined } }), ctx)).toMatchObject({
      action: 'reject',
      status: 401,
      code: 'unauthorised',
    });
    expect(checkRequest(req({ headers: { cookie: `${SESSION_COOKIE}=nope` } }), ctx)).toMatchObject({
      action: 'reject',
      status: 401,
      code: 'unauthorised',
    });
    // The raw launch token is not a valid cookie.
    expect(checkRequest(req({ headers: { cookie: `${SESSION_COOKIE}=${TOKEN}` } }), ctx)).toMatchObject({
      action: 'reject',
      status: 401,
    });
  });

  it('shows the launcher page to a page visit without a cookie', () => {
    expect(checkRequest(req({ path: '/', headers: { cookie: undefined } }), ctx)).toEqual({
      action: 'launcher',
    });
    expect(checkRequest(req({ path: '/assets/app.js', headers: { cookie: undefined } }), ctx)).toEqual({
      action: 'launcher',
    });
  });

  it('lets /auth through without a cookie (it is how the cookie is got)', () => {
    expect(checkRequest(req({ path: '/auth', headers: { cookie: undefined } }), ctx)).toEqual({
      action: 'auth',
    });
  });
});

describe('constant-time compare', () => {
  it('compares equal and unequal strings correctly, whatever their lengths', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', '')).toBe(true);
    expect(safeEqual('', 'a')).toBe(false);
  });

  it('compares fixed-length digests with crypto.timingSafeEqual, never ===', () => {
    // ESM namespaces cannot be spied on, so check the implementation directly.
    const src = readFileSync(new URL('./security.ts', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('export function safeEqual'));
    const fn = body.slice(0, body.indexOf('\n}\n'));
    expect(fn).toContain('timingSafeEqual');
    expect(fn).toContain('digest');
    expect(fn).not.toMatch(/[^=!]===?[^=]/);
  });
});

describe('changing requests', () => {
  const post = (headers: Record<string, string | undefined>) =>
    req({
      method: 'POST',
      path: '/api/sessions',
      headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers },
    });

  it('allows a POST with matching Origin and JSON content type', () => {
    expect(checkRequest(post({}), ctx)).toEqual({ action: 'allow' });
    expect(checkRequest(post({ 'content-type': 'application/json; charset=utf-8' }), ctx)).toEqual({
      action: 'allow',
    });
  });

  it('refuses a POST with no Origin', () => {
    expect(checkRequest(post({ origin: undefined }), ctx)).toMatchObject({
      action: 'reject',
      status: 403,
      code: 'forbidden',
    });
  });

  it('refuses a POST from another local port (cookies ignore ports, Origin does not)', () => {
    expect(checkRequest(post({ origin: 'http://127.0.0.1:5173' }), ctx)).toMatchObject({
      action: 'reject',
      status: 403,
      code: 'forbidden',
    });
    expect(checkRequest(post({ origin: `http://localhost:${PORT}` }), ctx)).toMatchObject({
      action: 'reject',
      status: 403,
    });
    expect(checkRequest(post({ origin: 'null' }), ctx)).toMatchObject({ action: 'reject', status: 403 });
  });

  it('refuses a POST or PUT without a JSON content type', () => {
    expect(checkRequest(post({ 'content-type': 'text/plain' }), ctx)).toMatchObject({
      action: 'reject',
      status: 415,
      code: 'bad-request',
    });
    expect(checkRequest(post({ 'content-type': undefined }), ctx)).toMatchObject({
      action: 'reject',
      status: 415,
    });
    expect(
      checkRequest(
        req({
          method: 'PUT',
          path: '/api/prefs',
          headers: { origin: ORIGIN, 'content-type': 'multipart/form-data' },
        }),
        ctx,
      ),
    ).toMatchObject({ action: 'reject', status: 415 });
  });

  it('refuses a GET that carries a foreign Origin', () => {
    expect(checkRequest(req({ headers: { origin: 'http://127.0.0.1:9999' } }), ctx)).toMatchObject({
      action: 'reject',
      status: 403,
    });
  });

  it('refuses an API call the browser marks as cross-site or same-site', () => {
    expect(checkRequest(req({ headers: { 'sec-fetch-site': 'cross-site' } }), ctx)).toMatchObject({
      action: 'reject',
      status: 403,
    });
    expect(checkRequest(req({ headers: { 'sec-fetch-site': 'same-site' } }), ctx)).toMatchObject({
      action: 'reject',
      status: 403,
    });
    expect(checkRequest(req({ headers: { 'sec-fetch-site': 'same-origin' } }), ctx)).toEqual({
      action: 'allow',
    });
  });

  it('checks Origin and content type helpers directly', () => {
    expect(isAllowedOrigin(ORIGIN, PORT)).toBe(true);
    expect(isAllowedOrigin(`${ORIGIN}/`, PORT)).toBe(false);
    expect(isAllowedOrigin(undefined, PORT)).toBe(false);
    expect(isJsonContentType('application/json')).toBe(true);
    expect(isJsonContentType('Application/JSON ; charset=UTF-8')).toBe(true);
    expect(isJsonContentType('application/jsonp')).toBe(false);
    expect(isJsonContentType(undefined)).toBe(false);
  });
});

describe('file uploads (octet-stream on exactly POST /api/uploads)', () => {
  const upload = (
    over: { method?: string; path?: string; headers?: Record<string, string | undefined> } = {},
  ) =>
    req({
      method: over.method ?? 'POST',
      path: over.path ?? ROUTES.uploads,
      headers: { origin: ORIGIN, 'content-type': 'application/octet-stream', ...over.headers },
    });

  it('allows raw bytes on the upload route with the cookie and the app’s own Origin', () => {
    expect(checkRequest(upload(), ctx)).toEqual({ action: 'allow' });
    expect(checkRequest(upload({ headers: { 'sec-fetch-site': 'same-origin' } }), ctx)).toEqual({
      action: 'allow',
    });
  });

  it('refuses octet-stream on every other changing path and method', () => {
    for (const path of [
      '/api/sessions',
      '/api/uploads/',
      '/api/uploads/x',
      ROUTES.uploadDiscard('abc'),
      '/api/uploadsx',
      '/api/prefs',
      '/API/uploads',
    ]) {
      expect(checkRequest(upload({ path }), ctx), path).toMatchObject({ action: 'reject', status: 415 });
    }
    expect(checkRequest(upload({ method: 'PUT' }), ctx)).toMatchObject({ action: 'reject', status: 415 });
  });

  it('still refuses other content types on the upload route', () => {
    for (const type of [
      'text/plain',
      'multipart/form-data; boundary=x',
      'application/x-www-form-urlencoded',
    ]) {
      expect(checkRequest(upload({ headers: { 'content-type': type } }), ctx), type).toMatchObject({
        action: 'reject',
        status: 415,
      });
    }
    expect(checkRequest(upload({ headers: { 'content-type': undefined } }), ctx)).toMatchObject({
      action: 'reject',
      status: 415,
    });
  });

  it('refuses a cross-site, cookie-less or foreign-Origin upload', () => {
    expect(checkRequest(upload({ headers: { 'sec-fetch-site': 'cross-site' } }), ctx)).toMatchObject({
      action: 'reject',
      status: 403,
    });
    expect(checkRequest(upload({ headers: { cookie: undefined } }), ctx)).toMatchObject({
      action: 'reject',
      status: 401,
    });
    expect(checkRequest(upload({ headers: { origin: 'http://evil.example' } }), ctx)).toMatchObject({
      action: 'reject',
      status: 403,
    });
    expect(checkRequest(upload({ headers: { origin: undefined } }), ctx)).toMatchObject({
      action: 'reject',
      status: 403,
    });
  });
});

describe('/auth exchange (A15: single-use, 60-second codes)', () => {
  function codes(start = 1_000_000) {
    let t = start;
    const c = createAuthCodes(TOKEN, () => t);
    return { c, tick: (ms: number) => (t += ms) };
  }

  it('swaps a fresh code for an HttpOnly, SameSite=Strict, 400-day cookie, once only', () => {
    const { c } = codes();
    const code = c.mint();
    expect(code).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    const r = authExchange(code, c, TOKEN, PORT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.setCookie).toContain(`${SESSION_COOKIE}=${COOKIE}`);
    expect(r.setCookie).toContain('HttpOnly');
    expect(r.setCookie).toContain('SameSite=Strict');
    expect(r.setCookie).toContain('Path=/');
    expect(r.setCookie).toContain(`Max-Age=${AUTH_COOKIE_MAX_AGE_SECONDS}`);
    expect(AUTH_COOKIE_MAX_AGE_SECONDS).toBe(400 * 24 * 60 * 60);
    // Built in one place, shared with the bootstrap renewal, so the two can't drift apart.
    expect(r.setCookie).toBe(sessionSetCookie(TOKEN, PORT));
    expect(authExchange(code, c, TOKEN, PORT).ok).toBe(false);
  });

  it('refuses an expired code', () => {
    const { c, tick } = codes();
    const code = c.mint();
    tick(AUTH_CODE_TTL_MS + 1);
    expect(authExchange(code, c, TOKEN, PORT).ok).toBe(false);
  });

  it('refuses a wrong or missing code, and the old long-lived token', () => {
    const { c } = codes();
    c.mint();
    expect(authExchange('wrong', c, TOKEN, PORT).ok).toBe(false);
    expect(authExchange(null, c, TOKEN, PORT).ok).toBe(false);
    expect(authExchange('', c, TOKEN, PORT).ok).toBe(false);
    expect(authExchange(TOKEN, c, TOKEN, PORT).ok).toBe(false);
  });

  it('caps the number of live codes', () => {
    const { c, tick } = codes();
    for (let i = 0; i < MAX_LIVE_CODES; i++) expect(c.mint()).not.toBeNull();
    expect(c.mint()).toBeNull();
    tick(AUTH_CODE_TTL_MS + 1);
    expect(c.mint()).not.toBeNull();
  });
});

describe('/auth/code (launcher asks for a code by proving it knows the secret)', () => {
  const NONCE = 'n0nce-abcdefghijklmnop';

  it('gives a working code for a right proof', () => {
    const c = createAuthCodes(TOKEN, () => 5);
    const r = c.issueForLauncher(NONCE, codeProof(TOKEN, NONCE));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(authExchange(r.code, c, TOKEN, PORT).ok).toBe(true);
  });

  it('refuses a wrong proof, a ping proof, a short nonce and a replayed nonce', () => {
    const c = createAuthCodes(TOKEN, () => 5);
    expect(c.issueForLauncher(NONCE, codeProof('other', NONCE)).ok).toBe(false);
    expect(c.issueForLauncher(NONCE, pingProof(TOKEN, NONCE)).ok).toBe(false);
    expect(c.issueForLauncher('short', codeProof(TOKEN, 'short')).ok).toBe(false);
    const fresh = 'another-nonce-1234567';
    expect(c.issueForLauncher(fresh, codeProof(TOKEN, fresh)).ok).toBe(true);
    expect(c.issueForLauncher(fresh, codeProof(TOKEN, fresh)).ok).toBe(false);
  });

  it('uses a proof different from the ping proof and never the secret', () => {
    expect(codeProof(TOKEN, NONCE)).not.toBe(pingProof(TOKEN, NONCE));
    expect(codeProof(TOKEN, NONCE)).not.toContain(TOKEN);
  });

  it('is reachable without a cookie but refuses anything that looks like a browser', () => {
    const path = ROUTES.authCode;
    expect(checkRequest(req({ path, headers: { cookie: undefined } }), ctx)).toEqual({ action: 'auth-code' });
    expect(
      checkRequest(req({ path, headers: { cookie: `${SESSION_COOKIE}=${COOKIE}` } }), ctx),
    ).toMatchObject({
      action: 'reject',
      status: 403,
    });
    expect(checkRequest(req({ path, headers: { cookie: undefined, origin: ORIGIN } }), ctx)).toMatchObject({
      action: 'reject',
      status: 403,
    });
    expect(
      checkRequest(req({ path, headers: { cookie: undefined, 'sec-fetch-site': 'same-origin' } }), ctx),
    ).toMatchObject({ action: 'reject', status: 403 });
    expect(
      checkRequest(req({ path, headers: { cookie: undefined, host: `localhost:${PORT}` } }), ctx),
    ).toMatchObject({
      action: 'reject',
      status: 403,
    });
  });
});

describe('security headers', () => {
  it('carries the CSP from A2 and the other headers', () => {
    expect(SECURITY_HEADERS['Content-Security-Policy']).toBe(
      "default-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    expect(SECURITY_HEADERS['X-Content-Type-Options']).toBe('nosniff');
    expect(SECURITY_HEADERS['Referrer-Policy']).toBe('no-referrer');
    const names = Object.keys(SECURITY_HEADERS).map((h) => h.toLowerCase());
    expect(names.some((h) => h.startsWith('access-control-'))).toBe(false);
  });

  it('keeps frames to the app itself: the library viewer relies on it to stop a page leaving', () => {
    const csp = SECURITY_HEADERS['Content-Security-Policy'] ?? '';
    const directives = new Map(
      csp.split(';').map((d) => {
        const [name = '', ...values] = d.trim().split(/\s+/);
        return [name.toLowerCase(), values] as const;
      }),
    );
    expect(directives.get('default-src')).toEqual(["'self'"]);
    const frameSrc = directives.get('frame-src') ?? directives.get('child-src');
    if (frameSrc) expect(frameSrc.every((v) => v === "'self'" || v === "'none'")).toBe(true);
  });

  it('gives the library page route its own sandboxed policy', () => {
    expect(PAGE_CSP).toBe(
      "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'self'",
    );
    expect(isLibraryPagePath(ROUTES.libraryPage('client:acme.0123'))).toBe(true);
    expect(isLibraryPagePath('/api/library/page/')).toBe(false);
    expect(isLibraryPagePath('/api/library/text/x')).toBe(false);
    expect(isLibraryPagePath('/api/library/pages/x')).toBe(false);
    // A PDF is shown in a frame too, so its errors are a page as well.
    expect(isLibraryPagePath(ROUTES.libraryPdf('client:acme.0123'))).toBe(true);
    expect(isLibraryPagePath('/api/library/pdf/')).toBe(false);
  });

  it('caps bodies at 64 KB', () => {
    expect(MAX_BODY_BYTES).toBe(64 * 1024);
  });
});

describe('/auth/ping (is the app on this port really TDS Cortex?)', () => {
  it('lets the ping through without a cookie, but still checks Host', () => {
    expect(checkRequest(req({ path: AUTH_PING_PATH, headers: { cookie: undefined } }), ctx)).toEqual({
      action: 'ping',
    });
    expect(
      checkRequest(req({ path: AUTH_PING_PATH, headers: { host: `localhost:${PORT}` } }), ctx),
    ).toMatchObject({
      action: 'reject',
      status: 403,
    });
  });

  it('answers a nonce with a proof only the holder of the launch token can make', () => {
    const proof = pingProof(TOKEN, 'abc123');
    expect(proof).toBe(pingProof(TOKEN, 'abc123'));
    expect(proof).not.toBe(pingProof('other-token', 'abc123'));
    expect(proof).not.toBe(pingProof(TOKEN, 'abc124'));
    expect(proof).not.toContain(TOKEN);
    expect(proof).not.toBe(COOKIE);
  });
});

describe('session cookie header (decision 6a)', () => {
  it('is the same value with HttpOnly, SameSite=Strict, Path=/ and a 400-day Max-Age', () => {
    expect(sessionSetCookie(TOKEN, PORT)).toBe(
      `${SESSION_COOKIE}=${COOKIE}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${400 * 24 * 60 * 60}`,
    );
  });
});

describe('public allow-list (decision 5)', () => {
  const ICONS = ['/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png', '/icons/mark.svg'];
  const signedOut = { cookie: undefined };

  it('lets exactly the listed paths and matching icons through without a session, for GET and HEAD', () => {
    expect(PUBLIC_PATHS).toEqual(['/manifest.webmanifest', '/sw.js', '/offline.html', '/offline.css']);
    for (const path of [...PUBLIC_PATHS, ...ICONS]) {
      for (const method of ['GET', 'HEAD', 'get']) {
        expect(checkRequest(req({ method, path, headers: signedOut }), ctx), `${method} ${path}`).toEqual({
          action: 'public',
        });
      }
    }
  });

  it('serves them the same way with a session', () => {
    expect(checkRequest(req({ path: '/sw.js' }), ctx)).toEqual({ action: 'public' });
  });

  it('refuses any other method with 405', () => {
    for (const path of ['/sw.js', '/icons/icon-192.png']) {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
        expect(
          checkRequest(
            req({
              method,
              path,
              headers: { ...signedOut, origin: ORIGIN, 'content-type': 'application/json' },
            }),
            ctx,
          ),
          `${method} ${path}`,
        ).toMatchObject({ action: 'reject', status: 405 });
      }
    }
  });

  it('still checks Host and a foreign Origin first', () => {
    expect(
      checkRequest(req({ path: '/sw.js', headers: { ...signedOut, host: `localhost:${PORT}` } }), ctx),
    ).toMatchObject({ action: 'reject', status: 403 });
    expect(
      checkRequest(
        req({ path: '/manifest.webmanifest', headers: { ...signedOut, host: `evil.example:${PORT}` } }),
        ctx,
      ),
    ).toMatchObject({ action: 'reject', status: 403 });
    expect(
      checkRequest(req({ path: '/sw.js', headers: { ...signedOut, origin: 'https://evil.example' } }), ctx),
    ).toMatchObject({ action: 'reject', status: 403 });
    expect(
      checkRequest(req({ path: '/icons/icon-192.png', headers: { ...signedOut, origin: 'null' } }), ctx),
    ).toMatchObject({ action: 'reject', status: 403 });
  });

  it('lets no lookalike through: they get the signed-out page or a 401, never a public file', () => {
    const lookalikes = [
      '/sw.js/',
      '/SW.JS',
      '/Sw.js',
      '/sw.js.map',
      '/sw.jsx',
      '//sw.js',
      '/x/sw.js',
      '/offline.html?x',
      '/offline.html/',
      '/offline.htm',
      '/manifest.json',
      '/manifest.webmanifest.bak',
      '/offline.css/',
      '/icons',
      '/icons/',
      '/icons/a/b',
      '/icons/a/b.png',
      '/icons/x',
      '/icons/x.',
      '/icons/x.PNG',
      '/icons/X.png',
      '/icons/x.jpg',
      '/icons/x.png/',
      '/icons/x.png.html',
      '/icons/.png',
      '/icons/x_y.png',
      '/icons/x.y.png',
      '/icons/x.png\n',
      '/icons/../api/x',
      '/icons/%2e%2e/x',
      '/icons/%2e%2e/api/x.png',
      '/icons/..%2fapi%2fx.png',
      '/icons/x%2epng',
      '/ICONS/x.png',
      '/api/sw.js',
      '/sw.js%00',
      '/sw.js;x',
    ];
    for (const path of lookalikes) {
      const d = checkRequest(req({ path, headers: signedOut }), ctx);
      expect(d.action, path).not.toBe('public');
      expect(['launcher', 'reject'], path).toContain(d.action);
    }
  });
});

describe('a planted service worker (Service-Worker: script)', () => {
  const sw = { 'service-worker': 'script' };

  it('gets the self-unregistering worker for any other path, with or without a session', () => {
    for (const path of [
      '/x.js',
      '/',
      '/api/x.js',
      '/assets/app.js',
      '/icons/icon-192.png',
      '/offline.html',
    ]) {
      expect(checkRequest(req({ path, headers: { ...sw, cookie: undefined } }), ctx), path).toEqual({
        action: 'unregister-worker',
      });
      expect(checkRequest(req({ path, headers: sw }), ctx), path).toEqual({ action: 'unregister-worker' });
    }
  });

  it('leaves /sw.js as it is', () => {
    expect(checkRequest(req({ path: '/sw.js', headers: { ...sw, cookie: undefined } }), ctx)).toEqual({
      action: 'public',
    });
  });

  it('without the header, still needs a session', () => {
    expect(checkRequest(req({ path: '/x.js', headers: { cookie: undefined } }), ctx)).toEqual({
      action: 'launcher',
    });
  });

  it('only for GET, and still behind the Host and Origin checks', () => {
    expect(
      checkRequest(req({ path: '/x.js', headers: { ...sw, host: `evil.example:${PORT}` } }), ctx),
    ).toMatchObject({ action: 'reject', status: 403 });
    expect(
      checkRequest(req({ path: '/x.js', headers: { ...sw, origin: 'https://evil.example' } }), ctx),
    ).toMatchObject({ action: 'reject', status: 403 });
    expect(
      checkRequest(req({ method: 'HEAD', path: '/x.js', headers: { ...sw, cookie: undefined } }), ctx),
    ).toEqual({ action: 'launcher' });
    expect(
      checkRequest(req({ path: '/x.js', headers: { 'service-worker': 'other', cookie: undefined } }), ctx),
    ).toEqual({
      action: 'launcher',
    });
  });
});

describe('session cookie name per port (a test copy never signs the live app out)', () => {
  it('keeps the original name on the default port and adds the port everywhere else', () => {
    expect(sessionCookieName(3877)).toBe(SESSION_COOKIE);
    expect(sessionCookieName(3899)).toBe(`${SESSION_COOKIE}_3899`);
    expect(sessionSetCookie(TOKEN, 3899)).toMatch(new RegExp(`^${SESSION_COOKIE}_3899=${COOKIE};`));
  });

  it('accepts only the cookie named for its own port', () => {
    const live = `${SESSION_COOKIE}=${COOKIE}`;
    const test = `${SESSION_COOKIE}_3899=${COOKIE}`;
    expect(hasValidSession(live, TOKEN, 3877)).toBe(true);
    expect(hasValidSession(live, TOKEN, 3899)).toBe(false);
    expect(hasValidSession(test, TOKEN, 3899)).toBe(true);
    expect(hasValidSession(test, TOKEN, 3877)).toBe(false);
    // The browser sends both when both copies have been signed into; each picks its own.
    expect(hasValidSession(`${test}; ${SESSION_COOKIE}=other`, TOKEN, 3899)).toBe(true);
    expect(hasValidSession(`${live}; ${SESSION_COOKIE}_3899=other`, TOKEN, 3877)).toBe(true);
  });

  it("signs in on another port with that port's cookie", () => {
    const c = createAuthCodes(TOKEN, () => 5);
    const r = authExchange(c.mint(), c, TOKEN, 3899);
    expect(r.ok && r.setCookie.startsWith(`${SESSION_COOKIE}_3899=`)).toBe(true);
  });
});

describe('the page preview (plan 2026-11-14-artifacts-in-app, decision 3)', () => {
  const SID = '0b5c3c2e-1111-4a2b-9c3d-123456789abc';
  const directives = new Map(
    PAGE_PREVIEW_CSP.split(';').map((d) => {
      const [name = '', ...values] = d.trim().split(/\s+/);
      return [name.toLowerCase(), values] as const;
    }),
  );

  it('is the policy the plan fixes, word for word', () => {
    expect(PAGE_PREVIEW_CSP).toBe(
      "sandbox allow-scripts allow-popups; default-src 'none'; " +
        "script-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net/npm/ " +
        'https://unpkg.com https://cdn.tailwindcss.com https://code.jquery.com; ' +
        "style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; " +
        "img-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; " +
        "base-uri 'none'; frame-ancestors 'self'",
    );
  });

  it('runs scripts in an opaque origin that can never escape or steer the app', () => {
    const sandbox = directives.get('sandbox') ?? [];
    expect(sandbox).toContain('allow-scripts');
    for (const never of [
      'allow-same-origin',
      'allow-popups-to-escape-sandbox',
      'allow-forms',
      'allow-modals',
    ]) {
      expect(sandbox).not.toContain(never);
    }
    expect(sandbox.some((v) => v.startsWith('allow-top-navigation'))).toBe(false);
    expect(directives.get('connect-src')).toEqual(["'none'"]);
    expect(directives.get('frame-ancestors')).toEqual(["'self'"]);
    expect(directives.get('default-src')).toEqual(["'none'"]);
    // No beacon: pictures only from the page itself.
    expect(directives.get('img-src')).toEqual(['data:', 'blob:']);
    // The library's page policy is unchanged.
    expect(PAGE_CSP).toBe(
      "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'self'",
    );
  });

  it('answers gate errors on the page route as a framable page; the ask route stays JSON', () => {
    expect(isLibraryPagePath(ROUTES.chatPage(SID, 'abc_DEF-1', 3))).toBe(true);
    expect(isLibraryPagePath(`/api/sessions/${SID}/pages/abc/x`)).toBe(true);
    expect(isLibraryPagePath(ROUTES.chatPageAsk(SID, 'abc_DEF-1'))).toBe(false);
    expect(isLibraryPagePath(`/api/sessions/${SID}/pages/abc`)).toBe(false);
    expect(isLibraryPagePath(`/api/sessions/${SID}/pages/abc/1/x`)).toBe(false);
    expect(isLibraryPagePath(`/api/sessions/${SID}/file-changes/abc`)).toBe(false);
    // The branded download's errors are the same small page.
    expect(isLibraryPagePath(ROUTES.chatPageBranded(SID, 'abc_DEF-1', 0))).toBe(true);
    expect(isLibraryPagePath(`/api/sessions/${SID}/pages/abc/1/branded/x`)).toBe(false);
  });

  it('gives the branded copy the preview policy without sandbox and frame-ancestors (O2)', () => {
    expect(PAGE_WRAPPER_CSP).toBe(
      PAGE_PREVIEW_CSP.split('; ')
        .filter((d) => !d.startsWith('sandbox') && !d.startsWith('frame-ancestors'))
        .join('; '),
    );
    expect(PAGE_WRAPPER_CSP.startsWith("default-src 'none'; script-src")).toBe(true);
    expect(PAGE_WRAPPER_CSP).toContain("connect-src 'none'");
    expect(PAGE_WRAPPER_CSP).not.toMatch(/sandbox|frame-ancestors/);
  });

  it('gives a page opened from Files the preview policy with no pop-ups (plan 2026-12-08, decision 12)', () => {
    expect(LIBRARY_PAGE_CSP).toBe(
      PAGE_PREVIEW_CSP.replace('sandbox allow-scripts allow-popups', 'sandbox allow-scripts'),
    );
    expect(LIBRARY_PAGE_CSP.split('; ')[0]).toBe('sandbox allow-scripts');
    expect(LIBRARY_PAGE_CSP).not.toContain('allow-popups');
    // Everything but the sandbox is the preview policy's, so the two can't drift.
    expect(LIBRARY_PAGE_CSP.split('; ').slice(1)).toEqual(PAGE_PREVIEW_CSP.split('; ').slice(1));
    // A chat page keeps its pop-ups.
    expect(PAGE_PREVIEW_CSP).toContain('allow-popups');
  });

  it('lets the app download a branded copy, and nobody else (the gate the client really meets)', () => {
    const path = ROUTES.chatPageBranded(SID, 'abc', 1);
    for (const dest of ['document', 'empty']) {
      const headers = { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': dest };
      expect(checkRequest(req({ path, headers }), ctx), dest).toEqual({ action: 'allow' });
    }
    expect(checkRequest(req({ path, headers: { cookie: undefined } }), ctx)).toMatchObject({
      action: 'reject',
      status: 401,
    });
    expect(checkRequest(req({ path, headers: { 'sec-fetch-site': 'cross-site' } }), ctx)).toMatchObject({
      action: 'reject',
      status: 403,
    });
    expect(checkRequest(req({ path, headers: { origin: 'null' } }), ctx)).toMatchObject({
      action: 'reject',
      status: 403,
    });
  });

  it('lets the viewer frame a page, and refuses a page’s own requests (null or foreign origin)', () => {
    const path = ROUTES.chatPage(SID, 'abc', 1);
    const frame = { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'iframe' };
    expect(checkRequest(req({ path, headers: frame }), ctx)).toEqual({ action: 'allow' });
    expect(checkRequest(req({ path, headers: { ...frame, cookie: undefined } }), ctx)).toMatchObject({
      action: 'reject',
      status: 401,
    });
    expect(checkRequest(req({ path, headers: { origin: 'null' } }), ctx)).toMatchObject({
      action: 'reject',
      status: 403,
    });
    expect(checkRequest(req({ path, headers: { 'sec-fetch-site': 'cross-site' } }), ctx)).toMatchObject({
      action: 'reject',
      status: 403,
    });
  });

  it('takes the ask as JSON from the app only (the gate the client really meets)', () => {
    const path = ROUTES.chatPageAsk(SID, 'abc');
    const good = { origin: ORIGIN, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' };
    expect(checkRequest(req({ method: 'POST', path, headers: good }), ctx)).toEqual({ action: 'allow' });
    expect(
      checkRequest(req({ method: 'POST', path, headers: { ...good, 'content-type': 'text/plain' } }), ctx),
    ).toMatchObject({ action: 'reject', status: 415 });
    expect(
      checkRequest(req({ method: 'POST', path, headers: { ...good, origin: undefined } }), ctx),
    ).toMatchObject({ action: 'reject', status: 403 });
    expect(
      checkRequest(req({ method: 'POST', path, headers: { ...good, origin: 'null' } }), ctx),
    ).toMatchObject({ action: 'reject', status: 403 });
  });
});

describe('the page preview through the real server', () => {
  const SID = 'live-chat-1';
  const KEY = 'pAgEkEy_01';
  let app: AppServer;
  let port: number;
  const clientDir = mkdtempSync(join(tmpdir(), 'tba-sec-client-'));
  const brain = createBrainReaders(copyFixture());

  beforeAll(async () => {
    app = createAppServer({
      port: PORT,
      clientDir,
      launchToken: TOKEN,
      authCodes: createAuthCodes(TOKEN),
      appVersion: '0',
      underService: false,
      brain,
      store: {} as never,
      sessions: {
        onChange: () => () => {},
        pageCopy: async (id: string, key: string, n: number) =>
          id === SID && key === KEY && n === 1 ? Buffer.from('<p>Hi</p>') : null,
        brandedCopy: async (id: string, key: string, n: number) =>
          id === SID && key === KEY && n === 0
            ? {
                name: 'budget-tds-2026-11-14.html',
                html: '<!DOCTYPE html><title>Budget | The Digital Stride</title>',
                selfContained: true,
              }
            : null,
      } as never,
      thumbs: {} as never,
      uploads: {} as never,
      engineHealth: () => ({}) as never,
      appState: { kind: 'ready' },
      setup: {} as never,
    });
    await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
    port = (app.server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    app.stop();
    await new Promise((done) => app.server.close(done));
    rmSync(clientDir, { recursive: true, force: true });
  });

  function get(path: string, headers: Record<string, string> = {}) {
    return new Promise<{ status: number; raw: string[]; body: string }>((resolve, reject) => {
      const r = request(
        { host: '127.0.0.1', port, path, headers: { host: `127.0.0.1:${PORT}`, ...headers } },
        (res) => {
          let body = '';
          res.on('data', (c: Buffer) => {
            body += c.toString();
          });
          res.on('end', () => resolve({ status: res.statusCode ?? 0, raw: res.rawHeaders, body }));
        },
      );
      r.on('error', reject);
      r.end();
    });
  }
  const csps = (raw: string[]) =>
    raw.filter((_, i) => i % 2 === 1 && raw[i - 1]?.toLowerCase() === 'content-security-policy');

  it('sends exactly one policy, the preview one, on a page and on a miss', async () => {
    const cookie = `${SESSION_COOKIE}=${COOKIE}`;
    const ok = await get(ROUTES.chatPage(SID, KEY, 1), { cookie });
    expect(ok.status).toBe(200);
    expect(csps(ok.raw)).toEqual([PAGE_PREVIEW_CSP]);
    expect(ok.body).toContain('<p>Hi</p>');
    const miss = await get(ROUTES.chatPage(SID, KEY, 2), { cookie });
    expect(miss.status).toBe(404);
    expect(csps(miss.raw)).toEqual([PAGE_PREVIEW_CSP]);
  });

  it('sends the branded copy as a download under one policy, the download one', async () => {
    const cookie = `${SESSION_COOKIE}=${COOKIE}`;
    const ok = await get(ROUTES.chatPageBranded(SID, KEY, 0), {
      cookie,
      'sec-fetch-site': 'same-origin',
      'sec-fetch-dest': 'document',
    });
    expect(ok.status).toBe(200);
    expect(csps(ok.raw)).toEqual(["sandbox; default-src 'none'"]);
    const header = (name: string) =>
      ok.raw[ok.raw.findIndex((h, i) => i % 2 === 0 && h.toLowerCase() === name) + 1];
    expect(header('content-disposition')).toBe(
      `attachment; filename="budget-tds-2026-11-14.html"; filename*=UTF-8''budget-tds-2026-11-14.html`,
    );
    expect(header('content-type')).toBe('application/octet-stream');
    expect(header('x-content-type-options')).toBe('nosniff');
    expect(header('cache-control')).toBe('no-store');
    expect(header('x-page-self-contained')).toBe('yes');
    expect(ok.body).toContain('The Digital Stride');
    const miss = await get(ROUTES.chatPageBranded(SID, KEY, 1), { cookie });
    expect(miss.status).toBe(404);
    expect(csps(miss.raw)).toEqual([PAGE_PREVIEW_CSP]);
    const refused = await get(ROUTES.chatPageBranded(SID, KEY, 0));
    expect(refused.status).toBe(401);
    expect(refused.body).toMatch(/^<!doctype html>/);
  });

  it('sends a library HTML file under one policy, the library one (no pop-ups); misses and refusals keep the page one (R7)', async () => {
    const cookie = `${SESSION_COOKIE}=${COOKIE}`;
    const listing = await brain.library('client:acme-heating');
    const id = listing?.items.find((i) => i.name === 'page.html')?.id;
    if (!id) throw new Error('missing page.html');
    const ok = await get(ROUTES.libraryPage(id), { cookie });
    expect(ok.status).toBe(200);
    expect(csps(ok.raw)).toEqual([LIBRARY_PAGE_CSP]);
    const miss = await get(ROUTES.libraryPage('client:acme-heating.000000000000000000000000'), { cookie });
    expect(miss.status).toBe(404);
    expect(csps(miss.raw)).toEqual([PAGE_CSP]);
    const refused = await get(ROUTES.libraryPage(id));
    expect(refused.status).toBe(401);
    expect(csps(refused.raw)).toEqual([PAGE_CSP]);
  });

  it('answers a gate refusal on the page route as a framable page, not JSON', async () => {
    const refused = await get(ROUTES.chatPage(SID, KEY, 1));
    expect(refused.status).toBe(401);
    expect(csps(refused.raw)).toHaveLength(1);
    expect(csps(refused.raw)[0]).toContain("frame-ancestors 'self'");
    expect(refused.body).toMatch(/^<!doctype html>/);
  });
});

describe('the Toolbox callback (plan 2026-11-28-time-my-day, decisions 4 and 23)', () => {
  const noCookie = { cookie: undefined };

  it('a GET needs no cookie and passes cross-site, with a foreign Origin', () => {
    for (const headers of [
      noCookie,
      { ...noCookie, 'sec-fetch-site': 'cross-site' },
      { ...noCookie, 'sec-fetch-site': 'cross-site', origin: 'https://toolbox.example' },
      { ...noCookie, origin: 'null' },
      {},
    ]) {
      expect(checkRequest(req({ path: TOOLBOX_CALLBACK_PATH, headers }), ctx)).toEqual({
        action: 'toolbox-callback',
      });
    }
  });

  it('any other method is 405, even with a session and the app Origin', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      expect(
        checkRequest(
          req({
            method,
            path: TOOLBOX_CALLBACK_PATH,
            headers: { origin: ORIGIN, 'content-type': 'application/json' },
          }),
          ctx,
        ),
      ).toMatchObject({ action: 'reject', status: 405 });
    }
  });

  it('the Host check still comes first', () => {
    for (const host of ['evil.example', `localhost:${PORT}`, `127.0.0.1:${PORT + 1}`, undefined]) {
      expect(
        checkRequest(
          req({ path: TOOLBOX_CALLBACK_PATH, headers: { host, 'sec-fetch-site': 'cross-site' } }),
          ctx,
        ),
      ).toMatchObject({ action: 'reject', status: 403 });
    }
  });

  it('only the exact path: lookalikes get the usual rules', () => {
    for (const path of [
      `${TOOLBOX_CALLBACK_PATH}/`,
      `${TOOLBOX_CALLBACK_PATH}x`,
      '/Toolbox-callback',
      `/api${TOOLBOX_CALLBACK_PATH}`,
    ]) {
      const d = checkRequest(
        req({ path, headers: { cookie: undefined, origin: 'https://toolbox.example' } }),
        ctx,
      );
      expect(d, path).toMatchObject({ action: 'reject', status: 403 });
      expect(checkRequest(req({ path, headers: noCookie }), ctx).action, path).not.toBe('toolbox-callback');
    }
  });
});
