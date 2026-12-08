/**
 * A stand-in for Chrome in tests (`page-render.test.ts`, `thumbs.test.ts`): run by Node as
 * `node page-render-stand-in.ts <mode> <log> <png> ...chrome's own arguments`, it speaks just enough of the
 * DevTools pipe (commands on fd 3, replies on fd 4, each JSON ended by a NUL byte) to walk a renderer through
 * one page, and records what it was asked in the log, one JSON line each. Its mode picks the misbehaviour.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { join } from 'node:path';

const [mode = 'ok', logPath = '', pngPath = '', ...chromeArgs] = process.argv.slice(2);
const DOC = 'https://page.invalid/';

function log(entry: Record<string, unknown>): void {
  appendFileSync(logPath, `${JSON.stringify({ ...entry, at: Date.now() })}\n`);
}

const profile =
  chromeArgs.find((a) => a.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length) ?? '';
log({ kind: 'start', pid: process.pid, argv: chromeArgs, cwd: process.cwd(), env: Object.keys(process.env) });
if (mode === 'exit') process.exit(3);

// Chrome writes its profile and starts helpers in its own process group: so does the stand-in.
if (profile) {
  mkdirSync(join(profile, 'Default'), { recursive: true });
  writeFileSync(join(profile, 'Default', 'Preferences'), '{}');
}
const helper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
log({ kind: 'helper', pid: helper.pid });

const input = new Socket({ fd: 3, readable: true, writable: false });
const output = new Socket({ fd: 4, readable: false, writable: true });
output.on('error', () => {});
input.on('error', () => {});

function send(message: Record<string, unknown>): void {
  output.write(`${JSON.stringify(message)}\0`);
}
const PAGE = 'S-PAGE';
function event(method: string, params: Record<string, unknown>, sessionId?: string): void {
  send(sessionId ? { method, params, sessionId } : { method, params });
}

/** Every file under a folder, as text, to show the page's bytes were never written there. */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(readFileSync(p, 'latin1'));
    }
  };
  try {
    walk(dir);
  } catch {}
  return out;
}

function afterDocument(body: string): void {
  log({
    kind: 'disk',
    holdsBody: [profile, process.cwd()].some((d) => filesUnder(d).some((t) => t.includes(body))),
  });
  if (mode === 'crash-after-doc') process.exit(1);
  event('Page.frameNavigated', { frame: { id: 'F', loaderId: 'L', url: DOC } }, PAGE);
  // Requests the page makes, on its own session and (a worker's) at browser level: all must be failed.
  event(
    'Fetch.requestPaused',
    { requestId: 'r-img', request: { url: 'http://127.0.0.1:9/img' }, resourceType: 'Image' },
    PAGE,
  );
  event('Fetch.requestPaused', {
    requestId: 'r-sw',
    request: { url: 'http://127.0.0.1:9/sw' },
    resourceType: 'Other',
  });
  event(
    'Fetch.requestPaused',
    { requestId: 'r-again', request: { url: DOC }, resourceType: 'Document' },
    PAGE,
  );
  if (mode === 'second-nav')
    event('Page.frameNavigated', { frame: { id: 'F', loaderId: 'L2', url: 'about:blank' } }, PAGE);
  if (mode === 'popup')
    event('Target.targetCreated', { targetInfo: { targetId: 'POP', type: 'page', url: '' } });
  if (mode === 'dialog')
    event('Page.javascriptDialogOpening', { url: DOC, message: 'hi', type: 'alert' }, PAGE);
  if (mode === 'download')
    event('Browser.downloadWillBegin', { frameId: 'F', guid: 'g', url: DOC, suggestedFilename: 'x' });
  if (mode === 'helpers') {
    event('Target.targetCreated', {
      targetInfo: { targetId: 'SW', type: 'service_worker', url: 'chrome-extension://x/' },
    });
    event('Target.targetCreated', {
      targetInfo: { targetId: 'UI2', type: 'browser_ui', url: 'chrome://x/' },
    });
    event('Target.targetCreated', { targetInfo: { targetId: 'PAGE', type: 'page', url: DOC } });
    event(
      'Page.frameNavigated',
      { frame: { id: 'C', parentId: 'F', loaderId: 'L3', url: 'about:blank' } },
      PAGE,
    );
  }
  if (mode === 'hang-after-doc') return;
  setTimeout(() => event('Page.loadEventFired', { timestamp: 1 }, PAGE), mode === 'slow' ? 300 : 5);
}

function handle(m: { id: number; method: string; params?: Record<string, unknown>; sessionId?: string }) {
  const params = m.params ?? {};
  if (m.method === 'Fetch.fulfillRequest') {
    const body = Buffer.from(String(params.body ?? ''), 'base64').toString('utf8');
    log({ kind: 'call', method: m.method, sessionId: m.sessionId ?? null, params: { ...params, body } });
  } else {
    log({ kind: 'call', method: m.method, sessionId: m.sessionId ?? null, params });
  }
  if (mode === 'hang') return;
  const reply = (result: Record<string, unknown> = {}) =>
    send({ id: m.id, result, ...(m.sessionId ? { sessionId: m.sessionId } : {}) });
  switch (m.method) {
    case 'Target.getTargets':
      return reply({
        targetInfos: [
          { targetId: 'UI', type: 'browser_ui', url: 'chrome://omnibox-popup.top-chrome/' },
          { targetId: 'PAGE', type: 'page', url: 'about:blank' },
        ],
      });
    case 'Target.setDiscoverTargets':
      reply();
      event('Target.targetCreated', {
        targetInfo: { targetId: 'UI', type: 'browser_ui', url: 'chrome://x/' },
      });
      event('Target.targetCreated', { targetInfo: { targetId: 'PAGE', type: 'page', url: 'about:blank' } });
      return;
    case 'Target.attachToTarget':
      return reply({ sessionId: PAGE });
    case 'Page.navigate':
      if (mode === 'no-doc') return reply({ frameId: 'F', loaderId: 'L' });
      event(
        'Fetch.requestPaused',
        { requestId: 'r-doc', request: { url: DOC }, resourceType: 'Document', frameId: 'F' },
        PAGE,
      );
      return reply({ frameId: 'F', loaderId: 'L' });
    case 'Fetch.fulfillRequest':
      reply();
      if (params.requestId === 'r-doc')
        afterDocument(Buffer.from(String(params.body ?? ''), 'base64').toString('utf8'));
      return;
    case 'Page.captureScreenshot': {
      const data = mode === 'not-png' ? Buffer.from('GIF89a not a png') : readFileSync(pngPath);
      return reply({ data: data.toString('base64') });
    }
    default:
      return reply();
  }
}

let pending = Buffer.alloc(0);
input.on('data', (chunk: Buffer) => {
  pending = Buffer.concat([pending, chunk]);
  let at = pending.indexOf(0);
  while (at !== -1) {
    handle(JSON.parse(pending.subarray(0, at).toString('utf8')));
    pending = pending.subarray(at + 1);
    at = pending.indexOf(0);
  }
});
setInterval(() => {}, 1000);
