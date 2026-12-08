/**
 * Pictures of web pages (plan 2026-12-08-html-thumbnails-and-uploads, decisions 1 to 3): the Mac's own Chrome,
 * hidden, draws one page over the DevTools pipe and hands back a PNG. No package: the pipe is a few lines.
 *
 * Sealed in layers, each shown working by a test (`page-render.test.ts` with a stand-in, `page-render.real.test.ts`
 * on the real Chrome): the page's bytes go over the pipe as the answer to its one document request, never as a
 * file or an argument; every other request is failed (browser and page); the resolver maps every name to nothing
 * (speculation rules and preconnect get past `Fetch` without it); downloads are denied; the page goes out under a
 * policy with no scripts; and leaving the page, a pop-up, a download or a dialog ends the run as a failure.
 * Chrome runs from a fresh private profile with an empty environment in its own process group, killed whole at a
 * hard limit, and the profile is always removed. Never `--no-sandbox`, never the person's own profile.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { accessSync, constants, promises as fs } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';

/** How to run Chrome, as `QuickLook` in thumbs.ts (tests run a stand-in script through Node). */
export interface PageRenderer {
  command: string;
  /** Put before Chrome's own arguments. */
  args?: string[];
}

/** Bytes, 'failed' (remembered for this version) or 'unavailable' (tried again later). */
export type DrawResult = Buffer | 'failed' | 'unavailable';

export interface PageRenderOptions {
  timeoutMs?: number;
  /** Wait after the load event before the picture is taken. Scripts are off, so little moves. */
  settleMs?: number;
  viewport?: { width: number; height: number };
}

/** The window the page is drawn in: the document tile's 3:4 box, so wide layouts show their tablet form. */
export const PAGE_THUMB_VIEWPORT = { width: 960, height: 1280 } as const;
/** The whole run's wall-clock limit, after which Chrome's process group is killed. */
export const PAGE_RENDER_TIMEOUT_MS = 8000;
export const PAGE_THUMB_SETTLE_MS = 150;
/** The address the one document is answered at; nothing is ever sent to it (`.invalid` never resolves). */
export const PAGE_THUMB_ORIGIN = 'https://page.invalid/';

/**
 * The policy the document goes out under: a sandbox with no scripts (decision 3), nothing from any host, no
 * forms, pop-ups or framing. Each directive is at least as strict as `PAGE_PREVIEW_CSP`'s (a test checks).
 */
export const PAGE_THUMB_CSP = [
  'sandbox',
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  'font-src data:',
  'img-src data: blob:',
  'media-src data: blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * Chrome's switches, apart from the profile folder and window size. The resolver rule is load-bearing: without
 * it speculation rules and `<link rel=preconnect>` reach a local listener past `Fetch` and the page policy.
 */
export const PAGE_RENDER_SWITCHES: readonly string[] = [
  '--headless=new',
  '--remote-debugging-pipe',
  '--host-resolver-rules=MAP * ~NOTFOUND',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-component-extensions-with-background-pages',
  '--disable-background-networking',
  '--disable-sync',
  '--use-mock-keychain',
  '--mute-audio',
  '--hide-scrollbars',
];

const CHROME_IN_APPLICATIONS = 'Google Chrome.app/Contents/MacOS/Google Chrome';
/** A picture at 960 × 1280 is a few MB as base64; anything far bigger is not one. */
const MAX_MESSAGE_BYTES = 64 * 1024 * 1024;
/** After the kill, how long to wait for Chrome to be gone before its profile is removed regardless. */
const EXIT_WAIT_MS = 2000;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Chrome's own binary on this Mac, or null: /Applications, then ~/Applications. Checked once at start;
 * where it is missing (or off macOS), pages keep their icons.
 */
export function chromeAvailable(home: string = homedir()): string | null {
  if (process.platform !== 'darwin') return null;
  for (const dir of ['/Applications', join(home, 'Applications')]) {
    const path = join(dir, CHROME_IN_APPLICATIONS);
    try {
      accessSync(path, constants.X_OK);
      return path;
    } catch {
      // not here
    }
  }
  return null;
}

/**
 * A PNG of the page as served (already wrapped by `wrapPage`), or why not. Killed after the document was
 * answered: 'failed'. Chrome that can't be started, or a time-out before the document was answered (a busy Mac,
 * a broken Chrome): 'unavailable'. Only bytes that start as a PNG are returned.
 */
export async function renderPagePng(
  chrome: PageRenderer,
  html: Buffer,
  opts: PageRenderOptions = {},
): Promise<DrawResult> {
  let profile: string;
  try {
    profile = await fs.mkdtemp(join(tmpdir(), 'tba-page-'));
    await fs.chmod(profile, 0o700);
  } catch {
    return 'unavailable';
  }
  try {
    return await drive(chrome, profile, html, {
      timeoutMs: opts.timeoutMs ?? PAGE_RENDER_TIMEOUT_MS,
      settleMs: opts.settleMs ?? PAGE_THUMB_SETTLE_MS,
      viewport: opts.viewport ?? PAGE_THUMB_VIEWPORT,
    });
  } finally {
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
  }
}

interface Message {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: unknown;
  sessionId?: string;
}

interface TargetInfo {
  targetId?: string;
  type?: string;
}

function drive(
  chrome: PageRenderer,
  profile: string,
  html: Buffer,
  o: Required<PageRenderOptions>,
): Promise<DrawResult> {
  return new Promise((done) => {
    let settled = false;
    /** The one document request was answered: from here a stop is the page's fault, so 'failed'. */
    let answered = false;
    let navigating = false;
    /** The main frame has arrived at the document; any later main-frame navigation is the page leaving. */
    let onDocument = false;
    let loaded = false;
    let pageSession: string | null = null;
    const knownPages = new Set<string>();
    const replies = new Map<
      number,
      { resolve: (r: Record<string, unknown>) => void; reject: (e: Error) => void }
    >();
    let nextId = 0;
    let exited = false;

    let child: ChildProcess;
    try {
      child = spawn(
        chrome.command,
        [
          ...(chrome.args ?? []),
          ...PAGE_RENDER_SWITCHES,
          `--user-data-dir=${profile}`,
          `--window-size=${o.viewport.width},${o.viewport.height}`,
          'about:blank',
        ],
        // fd 3 carries commands to Chrome and fd 4 its replies; nothing inherited, its own process group.
        {
          cwd: profile,
          env: {},
          stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
          detached: true,
          windowsHide: true,
        },
      );
    } catch {
      done('unavailable');
      return;
    }
    const toChrome = child.stdio[3] as Writable | null;
    const fromChrome = child.stdio[4] as Readable | null;
    toChrome?.on('error', () => {});
    fromChrome?.on('error', () => {});

    const timer = setTimeout(() => finish(answered ? 'failed' : 'unavailable'), o.timeoutMs);

    function finish(result: DrawResult): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const r of replies.values()) r.reject(new Error('closed'));
      replies.clear();
      try {
        // The negative id is the whole group: every helper Chrome started goes with it.
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
      toChrome?.destroy();
      fromChrome?.destroy();
      if (exited || !child.pid) {
        done(result);
        return;
      }
      // The profile is removed once Chrome is gone, so nothing writes into it after.
      const wait = setTimeout(() => done(result), EXIT_WAIT_MS);
      child.once('exit', () => {
        clearTimeout(wait);
        done(result);
      });
    }

    child.on('error', () => finish('unavailable'));
    child.on('exit', () => {
      exited = true;
      finish(answered ? 'failed' : 'unavailable');
    });

    function send(method: string, params: Record<string, unknown> = {}, sessionId?: string) {
      return new Promise<Record<string, unknown>>((resolve, reject) => {
        if (settled || !toChrome) {
          reject(new Error('closed'));
          return;
        }
        const id = ++nextId;
        replies.set(id, { resolve, reject });
        toChrome.write(
          `${JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params })}\0`,
        );
      });
    }

    /** Answers a paused request without waiting: a refusal from Chrome here changes nothing. */
    function answer(method: string, params: Record<string, unknown>, sessionId?: string): void {
      send(method, params, sessionId).catch(() => {});
    }

    function onEvent(m: Message): void {
      const p = m.params ?? {};
      switch (m.method) {
        case 'Fetch.requestPaused': {
          const requestId = p.requestId;
          const url = (p.request as { url?: unknown } | undefined)?.url;
          const isDocument =
            !answered &&
            navigating &&
            pageSession !== null &&
            m.sessionId === pageSession &&
            p.resourceType === 'Document' &&
            url === PAGE_THUMB_ORIGIN;
          if (isDocument) {
            answered = true;
            answer(
              'Fetch.fulfillRequest',
              {
                requestId,
                responseCode: 200,
                responseHeaders: [
                  { name: 'Content-Type', value: 'text/html; charset=utf-8' },
                  { name: 'Content-Security-Policy', value: PAGE_THUMB_CSP },
                ],
                body: html.toString('base64'),
              },
              m.sessionId,
            );
          } else {
            answer('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, m.sessionId);
          }
          return;
        }
        case 'Page.frameNavigated': {
          if (m.sessionId !== pageSession) return;
          const frame = (p.frame ?? {}) as { parentId?: unknown; url?: unknown };
          if (frame.parentId !== undefined || !answered) return;
          if (!onDocument && frame.url === PAGE_THUMB_ORIGIN) onDocument = true;
          // A meta refresh to about:blank is never paused by Fetch: a second arrival is the signal.
          else finish('failed');
          return;
        }
        case 'Page.loadEventFired':
          if (m.sessionId !== pageSession || !onDocument || loaded) return;
          loaded = true;
          setTimeout(() => void capture(), o.settleMs);
          return;
        case 'Target.targetCreated': {
          const info = (p.targetInfo ?? {}) as TargetInfo;
          // Chrome's own targets (browser_ui, helper workers) come and go; only a new page is a pop-up.
          if (info.type === 'page' && !knownPages.has(String(info.targetId))) finish('failed');
          return;
        }
        case 'Page.javascriptDialogOpening':
        case 'Page.windowOpen':
        case 'Page.downloadWillBegin':
        case 'Browser.downloadWillBegin':
          finish('failed');
          return;
        case 'Target.targetCrashed':
        case 'Inspector.targetCrashed':
          finish(answered ? 'failed' : 'unavailable');
          return;
        default:
          return;
      }
    }

    function onMessage(m: Message): void {
      if (typeof m.id === 'number') {
        const r = replies.get(m.id);
        if (!r) return;
        replies.delete(m.id);
        if (m.error !== undefined || !m.result) r.reject(new Error(JSON.stringify(m.error ?? 'no result')));
        else r.resolve(m.result);
        return;
      }
      onEvent(m);
    }

    // Messages end with a NUL byte; a message bigger than any picture is refused.
    let pending: Buffer[] = [];
    let pendingBytes = 0;
    fromChrome?.on('data', (chunk: Buffer) => {
      let start = 0;
      let at = chunk.indexOf(0, start);
      while (at !== -1) {
        pending.push(chunk.subarray(start, at));
        const text = Buffer.concat(pending).toString('utf8');
        pending = [];
        pendingBytes = 0;
        let m: Message;
        try {
          m = JSON.parse(text) as Message;
        } catch {
          finish(answered ? 'failed' : 'unavailable');
          return;
        }
        onMessage(m);
        if (settled) return;
        start = at + 1;
        at = chunk.indexOf(0, start);
      }
      pending.push(chunk.subarray(start));
      pendingBytes += chunk.length - start;
      if (pendingBytes > MAX_MESSAGE_BYTES) finish(answered ? 'failed' : 'unavailable');
    });

    async function capture(): Promise<void> {
      if (settled || pageSession === null) return;
      try {
        const shot = await send('Page.captureScreenshot', { format: 'png' }, pageSession);
        const png = typeof shot.data === 'string' ? Buffer.from(shot.data, 'base64') : Buffer.alloc(0);
        finish(png.subarray(0, 8).equals(PNG_MAGIC) ? png : 'failed');
      } catch {
        finish('failed');
      }
    }

    async function start(): Promise<void> {
      await send('Browser.setDownloadBehavior', { behavior: 'deny', eventsEnabled: true });
      const { targetInfos } = (await send('Target.getTargets')) as { targetInfos?: TargetInfo[] };
      const pages = (targetInfos ?? []).filter((t) => t.type === 'page');
      const page = pages[0];
      if (pages.length !== 1 || !page?.targetId) throw new Error('expected one page');
      knownPages.add(page.targetId);
      await send('Target.setDiscoverTargets', { discover: true });
      // At browser level too: a worker or anything Chrome starts outside the page is failed the same way.
      await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
      const { sessionId } = (await send('Target.attachToTarget', {
        targetId: page.targetId,
        flatten: true,
      })) as {
        sessionId?: string;
      };
      if (typeof sessionId !== 'string') throw new Error('no session');
      pageSession = sessionId;
      await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId);
      await send('Page.enable', {}, sessionId);
      await send(
        'Emulation.setDeviceMetricsOverride',
        { width: o.viewport.width, height: o.viewport.height, deviceScaleFactor: 1, mobile: false },
        sessionId,
      );
      // The document request can arrive before navigate's reply, so it is accepted from here on.
      navigating = true;
      const nav = await send('Page.navigate', { url: PAGE_THUMB_ORIGIN }, sessionId);
      if (typeof nav.errorText === 'string' && nav.errorText) throw new Error(nav.errorText);
    }

    start().catch(() => finish(answered ? 'failed' : 'unavailable'));
  });
}
