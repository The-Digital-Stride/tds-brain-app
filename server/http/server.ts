/**
 * The one local server (decision 2): the built client and the API on 127.0.0.1 only.
 */
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import {
  APP_HOST,
  type ApprovalsChoice,
  type AppStore,
  type BrainReaders,
  type EngineHealth,
  type Thumbnailer,
  type VersionNotes,
} from '../../shared/contract.ts';
import type { AppState, SetupService } from '../../shared/install-contract.ts';
import type { CallbackOutcome, TimeService } from '../../shared/time-contract.ts';
import type { Updater } from '../../shared/update-contract.ts';
import type { AdsService } from '../brain/ads-skill.ts';
import type { SkillLevelsService } from '../brain/skill-levels.ts';
import type { CortexTimeService } from '../cortex-time/service.ts';
import type { SessionManager } from '../engine/session-manager.ts';
import type { PerformanceService } from '../performance/refresh.ts';
import type { CortexShareService } from '../share/service.ts';
import type { ClientPickTally } from '../store/client-pick-tally.ts';
import type { UploadStaging } from '../uploads/staging.ts';
import type { SavingsService } from '../usage/savings.ts';
import { handleApi, type RouteContext, sendError, sendPageError } from './routes.ts';
import {
  type AuthCodes,
  authExchange,
  checkRequest,
  isLibraryPagePath,
  pingProof,
  SECURITY_HEADERS,
} from './security.ts';
import { type AppEventHub, createAppEventHub } from './stream.ts';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

interface PlainPageOptions {
  /** Reload after this many seconds (a meta refresh: the CSP blocks scripts). */
  refreshSeconds?: number;
  /** Where the reload goes. Default: the same address. */
  refreshUrl?: string;
}

/** A tiny page with no scripts or styles (the CSP forbids inline ones anyway). */
function plainPage(heading: string, paragraphs: readonly string[], options: PlainPageOptions = {}): string {
  const { refreshSeconds, refreshUrl } = options;
  const refresh =
    refreshSeconds === undefined
      ? ''
      : `<meta http-equiv="refresh" content="${refreshSeconds}${refreshUrl ? `; url=${escapeHtml(refreshUrl)}` : ''}">`;
  return `<!doctype html>
<html lang="en-GB">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${refresh}<title>${escapeHtml(heading)}</title><link rel="icon" href="/icons/brain.svg"></head>
<body>
<main>
<h1>${escapeHtml(heading)}</h1>
${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('\n')}
</main>
</body>
</html>
`;
}

function sendHtml(res: ServerResponse, status: number, html: string, method: string): void {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(html),
  });
  res.end(method === 'HEAD' ? undefined : html);
}

/** The signed-out page's wording (decision 6c), kept together for review. */
export const SIGNED_OUT_COPY = {
  heading: 'Sign in to TDS Cortex',
  paragraphs: [
    "Press Command and Space, type TDS Brain Sign-in, then press Return. This page checks every few seconds and opens TDS Cortex once you're signed in.",
    'If Chrome opens with the wrong profile, close that window, switch to the Chrome profile you use for work, then open TDS Brain Sign-in again.',
  ],
} as const;

const SIGNED_OUT_REFRESH_SECONDS = 5;

/** Any page visit without a session. It reloads itself, so it becomes the app once signed in elsewhere. */
export const LAUNCHER_PAGE = plainPage(SIGNED_OUT_COPY.heading, SIGNED_OUT_COPY.paragraphs, {
  refreshSeconds: SIGNED_OUT_REFRESH_SECONDS,
});

/** A used or wrong `/auth` code: the same words, but reloading the home page, since that link never works again. */
const FAILED_CODE_PAGE = plainPage(SIGNED_OUT_COPY.heading, SIGNED_OUT_COPY.paragraphs, {
  refreshSeconds: SIGNED_OUT_REFRESH_SECONDS,
  refreshUrl: '/',
});

const NOT_BUILT_PAGE = plainPage('TDS Cortex is not quite ready', [
  'Its screens have not been set up on this computer yet. Ask whoever looks after the brain to finish setting it up.',
]);

/**
 * The Toolbox callback page's words (plan 2026-11-28-time-my-day, decision 4), kept together for review.
 * One short sentence per failure, then what to do.
 */
export const TOOLBOX_CALLBACK_COPY = {
  success: {
    heading: 'Connected to Toolbox',
    paragraphs: ['You can close this tab and go back to TDS Cortex.'],
  },
  failureHeading: 'Not connected to Toolbox',
  failures: {
    state: 'This link was not started by TDS Cortex on this Mac, or it has already been used.',
    expired: 'More than 10 minutes passed after you pressed Connect to Toolbox, so the link ran out.',
    denied: 'Toolbox did not allow the connection.',
    exchange: 'TDS Cortex could not finish connecting to Toolbox.',
    'too-many':
      'Your Toolbox account already has 5 connections. Remove one you no longer use in Toolbox first.',
    storage: "TDS Cortex could not save the connection in this Mac's Keychain, so it did not connect.",
  } satisfies Record<Extract<CallbackOutcome, { ok: false }>['reason'], string>,
  tryAgain: 'Go back to TDS Cortex and press Connect to Toolbox again.',
} as const;

/** Replaces the app's policy on the callback page: nothing loads, inline styles only. */
export const TOOLBOX_CALLBACK_CSP = "default-src 'none'; style-src 'unsafe-inline'";

function toolboxCallbackPage(outcome: CallbackOutcome): string {
  if (outcome.ok)
    return plainPage(TOOLBOX_CALLBACK_COPY.success.heading, TOOLBOX_CALLBACK_COPY.success.paragraphs);
  return plainPage(TOOLBOX_CALLBACK_COPY.failureHeading, [
    TOOLBOX_CALLBACK_COPY.failures[outcome.reason],
    TOOLBOX_CALLBACK_COPY.tryAgain,
  ]);
}

/** Used when the built client has no `sw-off.js`: unregister, then clear every cache. */
const SW_OFF_FALLBACK = `self.addEventListener('install', () => {
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    self.registration
      .unregister()
      .then(() => caches.keys())
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k)))),
  );
});
`;

/** The self-unregistering worker, for a worker script request that isn't `/sw.js`. Never cached. */
async function sendUnregisterWorker(res: ServerResponse, clientDir: string): Promise<void> {
  let body: string;
  try {
    body = await readFile(resolve(clientDir, 'sw-off.js'), 'utf8');
  } catch {
    body = SW_OFF_FALLBACK;
  }
  res.writeHead(200, {
    'Content-Type': 'text/javascript; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function fileIfExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** Serves the built client with path-traversal protection and an SPA fallback to index.html. */
export async function serveStatic(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  clientDir: string,
): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    sendError(res, 405, 'bad-request', 'That is not something this address does.');
    return;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendHtml(res, 400, plainPage('That address is not valid', []), method);
    return;
  }
  const root = resolve(clientDir);
  const segments = decoded.split('/').filter(Boolean);
  const unsafe = decoded.includes('\0') || decoded.includes('\\') || segments.some((s) => s.startsWith('.'));
  const target = resolve(root, ...segments);
  const inside = target === root || target.startsWith(root + sep);

  let file: string | null = null;
  if (!unsafe && inside && target !== root && (await fileIfExists(target))) {
    file = target;
  } else if (!unsafe && inside && segments[0] === 'assets' && segments.length > 1) {
    // A tab left open across an update still asks for the old build's chunks: they wait in
    // `<clientDir>.prev/assets` until the next update. Same checks as above, against that folder.
    const prevAssets = resolve(`${root}.prev`, 'assets');
    const prevTarget = resolve(prevAssets, ...segments.slice(1));
    if (prevTarget.startsWith(prevAssets + sep) && (await fileIfExists(prevTarget))) file = prevTarget;
    else {
      sendHtml(res, 404, plainPage('Page not found', ['There is nothing at that address.']), method);
      return;
    }
  } else if (unsafe || !inside || extname(decoded) !== '') {
    sendHtml(res, 404, plainPage('Page not found', ['There is nothing at that address.']), method);
    return;
  }
  if (!file) {
    const index = resolve(root, 'index.html');
    if (!(await fileIfExists(index))) {
      sendHtml(res, 503, NOT_BUILT_PAGE, method);
      return;
    }
    file = index;
  }

  const ext = extname(file).toLowerCase();
  const info = await stat(file);
  const immutable =
    file.startsWith(resolve(root, 'assets') + sep) ||
    file.startsWith(resolve(`${root}.prev`, 'assets') + sep);
  res.writeHead(200, {
    'Content-Type': CONTENT_TYPES[ext] ?? 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (method === 'HEAD') {
    res.end();
    return;
  }
  const stream = createReadStream(file);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

export interface ServerDeps {
  port: number;
  clientDir: string;
  launchToken: string;
  /** Single-use sign-in codes (A15). */
  authCodes: AuthCodes;
  appVersion: string;
  /** Overrides how the client is guessed from a first message (demo mode: never calls out). Default: Jev. */
  clientGuess?: RouteContext['clientGuess'];
  /** The app's own version history (Settings, owners and scouts). Default: none. */
  changelog?: () => Promise<VersionNotes[]>;
  /** In-app updates. Default: none (the update routes say this copy can't update itself). */
  updater?: Updater;
  /** True when running as the login service (`TDS_BRAIN_SERVICE=1`). */
  underService: boolean;
  /** `ads`: Ad Manager's bridge (plan 2026-11-16-workbench-ad-manager). Absent in setup mode and older fakes. */
  brain: BrainReaders & { ads?: AdsService };
  store: AppStore;
  sessions: SessionManager;
  /** Team skill levels (plan 2026-11-14-skill-levels-and-helpers). Absent in setup mode. */
  skillLevels?: SkillLevelsService;
  /** Settings → Performance (owners and scouts). Absent in setup mode. */
  performance?: PerformanceService;
  /** The library's small pictures, cached in the app's data folder. */
  thumbs: Thumbnailer;
  /** Chat attachments waiting in the app's data folder. */
  uploads: UploadStaging;
  /** Built per request: the permission mode is read afresh (A18). */
  engineHealth: () => EngineHealth;
  /** Settings → Claude → Approvals was saved. */
  onApprovals?: (choice: ApprovalsChoice | null) => void;
  /** What start-up decided about the brain. In `setup`, every brain dependency above is a stand-in. */
  appState: AppState;
  /** Choosing the brain folder (setup-screen plan, decision 4). */
  setup: SetupService;
  /** Counts how each new chat's client was decided (app data folder). Absent: nothing is counted. */
  clientPickTally?: ClientPickTally;
  /** The token savings ledger (`GET USAGE_SAVINGS_PATH`). Absent: the route answers the empty summary. */
  savings?: Pick<SavingsService, 'summary'>;
  /**
   * My day (plan 2026-11-28-time-my-day): the Toolbox connection and the day engine. Absent: the
   * callback answers 404 and the time routes say they aren't there.
   */
  time?: TimeService;
  /** Cortex Time, the menu bar app (plan 2026-12-01-cortex-time-app). Absent: its routes answer 404. */
  cortexTime?: CortexTimeService;
  /** Share with client (plan 2026-12-07-share-with-clients). Absent: the share routes answer 404. */
  share?: CortexShareService;
  log?: (line: string) => void;
}

export interface AppServer {
  server: Server;
  hub: AppEventHub;
  /** Stops watching the brain and the chats; does not close the socket. */
  stop(): void;
}

export function createAppServer(deps: ServerDeps): AppServer {
  const log = deps.log ?? (() => {});
  const hub = createAppEventHub();
  const serverStartedAt = new Date().toISOString();

  const stopWatch = deps.brain.watch((area) => hub.publish({ type: 'brain-changed', area }));
  // Ads files changed (the watcher, debounced) or an apply's outcome list did: the page reloads Ad Manager.
  const stopAds = deps.brain.ads?.onChange(() => hub.publish({ type: 'ads-changed' })) ?? (() => {});
  // Chats change state many times a turn; tell the page at most every 150 ms.
  let pendingChange: ReturnType<typeof setTimeout> | null = null;
  const stopSessions = deps.sessions.onChange(() => {
    if (pendingChange) return;
    pendingChange = setTimeout(() => {
      pendingChange = null;
      hub.publish({ type: 'sessions-changed' });
    }, 150);
  });

  const routeCtx = {
    brain: deps.brain,
    store: deps.store,
    sessions: deps.sessions,
    skillLevels: deps.skillLevels,
    performance: deps.performance,
    thumbs: deps.thumbs,
    uploads: deps.uploads,
    hub,
    engineHealth: deps.engineHealth,
    onApprovals: deps.onApprovals,
    appState: deps.appState,
    setup: deps.setup,
    appVersion: deps.appVersion,
    changelog: deps.changelog ?? (async () => []),
    clientGuess: deps.clientGuess,
    updater: deps.updater,
    underService: deps.underService,
    serverStartedAt,
    launchToken: deps.launchToken,
    port: deps.port,
    log,
    clientPickTally: deps.clientPickTally,
    savings: deps.savings,
    time: deps.time,
    cortexTime: deps.cortexTime,
    share: deps.share,
  };

  const server = createServer((req, res) => {
    // The library page route answers in HTML under its own policy, errors included.
    let pageRoute = false;
    void (async () => {
      const method = (req.method ?? 'GET').toUpperCase();
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
      let url: URL;
      try {
        url = new URL(req.url ?? '/', `http://${APP_HOST}:${deps.port}`);
      } catch {
        sendError(res, 400, 'bad-request', 'That address is not valid.');
        return;
      }
      const isApi = url.pathname === '/api' || url.pathname.startsWith('/api/');
      pageRoute = isLibraryPagePath(url.pathname);
      const decision = checkRequest(
        { method, path: url.pathname, headers: req.headers },
        { port: deps.port, launchToken: deps.launchToken },
      );
      switch (decision.action) {
        case 'reject':
          if (pageRoute) sendPageError(res, decision.status, decision.message);
          else if (isApi) sendError(res, decision.status, decision.code, decision.message);
          else
            sendHtml(
              res,
              decision.status,
              plainPage('TDS Cortex could not open that', [decision.message]),
              method,
            );
          return;
        case 'launcher':
          sendHtml(res, 401, LAUNCHER_PAGE, method);
          return;
        case 'ping': {
          const nonce = url.searchParams.get('nonce') ?? '';
          if (!/^[A-Za-z0-9_-]{16,128}$/.test(nonce)) {
            sendError(res, 400, 'bad-request', 'That check was not understood.');
            return;
          }
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(pingProof(deps.launchToken, nonce));
          return;
        }
        case 'auth-code': {
          const issued = deps.authCodes.issueForLauncher(
            url.searchParams.get('nonce'),
            url.searchParams.get('proof'),
          );
          if (!issued.ok) {
            sendError(res, issued.status, issued.code, issued.message);
            return;
          }
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(issued.code);
          return;
        }
        case 'auth': {
          // Only a single-use code works here; the old `?token=` is ignored (A15).
          const result = authExchange(
            url.searchParams.get('code'),
            deps.authCodes,
            deps.launchToken,
            deps.port,
          );
          if (!result.ok) {
            sendHtml(res, 403, FAILED_CODE_PAGE, method);
            return;
          }
          res.writeHead(303, { 'Set-Cookie': result.setCookie, Location: '/', 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        case 'toolbox-callback': {
          if (!deps.time) {
            sendHtml(res, 404, plainPage('Page not found', ['There is nothing at that address.']), method);
            return;
          }
          let outcome: CallbackOutcome;
          try {
            outcome = await deps.time.callback(url.searchParams);
          } catch {
            // Only the route: the address carries the code and the state.
            log('The Toolbox callback failed unexpectedly.');
            outcome = { ok: false, reason: 'exchange' };
          }
          res.setHeader('Content-Security-Policy', TOOLBOX_CALLBACK_CSP);
          res.setHeader('Referrer-Policy', 'no-referrer');
          sendHtml(res, outcome.ok ? 200 : 400, toolboxCallbackPage(outcome), method);
          return;
        }
        case 'unregister-worker':
          await sendUnregisterWorker(res, deps.clientDir);
          return;
        case 'public':
          // Missing listed files get serveStatic's 404 (they all have an extension), never index.html.
          await serveStatic(req, res, url.pathname, deps.clientDir);
          return;
        case 'allow':
          if (isApi) await handleApi(req, res, url, routeCtx);
          else await serveStatic(req, res, url.pathname, deps.clientDir);
          return;
      }
    })().catch(() => {
      log('A request failed unexpectedly.');
      if (!res.headersSent && pageRoute) sendPageError(res, 500, 'Something went wrong in the app.');
      else if (!res.headersSent) sendError(res, 500, 'internal', 'Something went wrong in the app.');
      else res.end();
    });
  });

  return {
    server,
    hub,
    stop() {
      stopWatch();
      stopAds();
      stopSessions();
      if (pendingChange) clearTimeout(pendingChange);
    },
  };
}
