import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, describe, expect, it } from 'vitest';
import { PAGE_PREVIEW_CSP } from '../http/security.ts';
import {
  chromeAvailable,
  PAGE_THUMB_CSP,
  PAGE_THUMB_ORIGIN,
  PAGE_THUMB_VIEWPORT,
  type PageRenderer,
  renderPagePng,
} from './page-render.ts';

const STAND_IN = join(import.meta.dirname, 'page-render-stand-in.ts');
const temps: string[] = [];
afterAll(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'tba-page-test-'));
  temps.push(d);
  return d;
}

type Entry = {
  kind: string;
  at: number;
  pid?: number;
  argv?: string[];
  cwd?: string;
  env?: string[];
  method?: string;
  sessionId?: string | null;
  params?: Record<string, unknown>;
  holdsBody?: boolean;
};

async function standIn(mode: string): Promise<{ chrome: PageRenderer; log: () => Entry[]; png: Buffer }> {
  const dir = tempDir();
  const png = await sharp({ create: { width: 960, height: 1280, channels: 3, background: '#ffffff' } })
    .composite([
      {
        input: await sharp({ create: { width: 200, height: 100, channels: 3, background: '#336699' } })
          .png()
          .toBuffer(),
        left: 40,
        top: 40,
      },
    ])
    .png()
    .toBuffer();
  const pngPath = join(dir, 'shot.png');
  writeFileSync(pngPath, png);
  const logPath = join(dir, 'calls.log');
  const log = (): Entry[] => {
    try {
      return readFileSync(logPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as Entry);
    } catch {
      return [];
    }
  };
  return { chrome: { command: process.execPath, args: [STAND_IN, mode, logPath, pngPath] }, log, png };
}

const calls = (log: Entry[], method: string) => log.filter((e) => e.kind === 'call' && e.method === method);
const PAGE = Buffer.from('<!doctype html><title>t</title><p>MARKER-7f3a9 page text</p>');

function alive(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The profile folder the run was given, from Chrome's arguments; it must be gone afterwards. */
function profileOf(log: Entry[]): string {
  const argv = log.find((e) => e.kind === 'start')?.argv ?? [];
  return argv.find((a) => a.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length) ?? '';
}
function gone(path: string): boolean {
  try {
    statSync(path);
    return false;
  } catch {
    return true;
  }
}

describe('page pictures through Chrome (stand-in)', () => {
  it('gives back the PNG Chrome drew, with the page handed over the pipe and nowhere else', async () => {
    const { chrome, log, png } = await standIn('ok');
    const out = await renderPagePng(chrome, PAGE);
    expect(Buffer.isBuffer(out)).toBe(true);
    expect((out as Buffer).equals(png)).toBe(true);
    const entries = log();
    const start = entries.find((e) => e.kind === 'start');
    // The page's bytes are never in the arguments, and never written to the profile or working folder.
    expect(start?.argv?.join(' ')).not.toContain('MARKER-7f3a9');
    expect(entries.find((e) => e.kind === 'disk')?.holdsBody).toBe(false);
    const [fulfil, ...more] = calls(entries, 'Fetch.fulfillRequest');
    expect(more).toEqual([]);
    expect(fulfil?.params?.requestId).toBe('r-doc');
    expect(fulfil?.params?.body).toBe(PAGE.toString('utf8'));
    expect(fulfil?.sessionId).toBe('S-PAGE');
    const headers = fulfil?.params?.responseHeaders as { name: string; value: string }[];
    expect(headers).toContainEqual({ name: 'Content-Security-Policy', value: PAGE_THUMB_CSP });
    // Sealed: a fresh profile, an empty environment, the resolver switch, never --no-sandbox.
    const argv = start?.argv ?? [];
    expect(argv).toContain('--headless=new');
    expect(argv).toContain('--remote-debugging-pipe');
    expect(argv).toContain('--host-resolver-rules=MAP * ~NOTFOUND');
    expect(argv).toContain(`--window-size=${PAGE_THUMB_VIEWPORT.width},${PAGE_THUMB_VIEWPORT.height}`);
    expect(argv.some((a) => /sandbox/.test(a))).toBe(false);
    const dataDir =
      argv.find((a) => a.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length) ?? '';
    expect(dataDir.startsWith(tmpdir())).toBe(true);
    expect(start?.env?.filter((k) => k !== '__CF_USER_TEXT_ENCODING')).toEqual([]);
    // Downloads denied; Fetch on at browser level and on the page.
    expect(calls(entries, 'Browser.setDownloadBehavior')[0]?.params).toMatchObject({ behavior: 'deny' });
    const fetches = calls(entries, 'Fetch.enable');
    expect(fetches.map((f) => f.sessionId)).toEqual([null, 'S-PAGE']);
    for (const f of fetches) expect(f.params).toEqual({ patterns: [{ urlPattern: '*' }] });
    expect(calls(entries, 'Page.navigate')[0]?.params).toEqual({ url: PAGE_THUMB_ORIGIN });
    // Everything else is failed, on the session it came from, the document's second request too.
    const failed = calls(entries, 'Fetch.failRequest').map((f) => [
      f.params?.requestId,
      f.sessionId,
      f.params?.errorReason,
    ]);
    expect(failed).toEqual(
      expect.arrayContaining([
        ['r-img', 'S-PAGE', 'BlockedByClient'],
        ['r-sw', null, 'BlockedByClient'],
        ['r-again', 'S-PAGE', 'BlockedByClient'],
      ]),
    );
    expect(failed).toHaveLength(3);
    // Nothing is left: the process group is gone and so is the profile folder.
    await new Promise((r) => setTimeout(r, 100));
    expect(alive(start?.pid)).toBe(false);
    expect(alive(entries.find((e) => e.kind === 'helper')?.pid)).toBe(false);
    expect(dataDir).not.toBe('');
    expect(gone(dataDir)).toBe(true);
  });

  it("takes Chrome's own helper targets and a frame inside the page in its stride", async () => {
    const { chrome } = await standIn('helpers');
    expect(Buffer.isBuffer(await renderPagePng(chrome, PAGE))).toBe(true);
  });

  for (const mode of ['second-nav', 'popup', 'dialog', 'download', 'crash-after-doc', 'not-png']) {
    it(`counts ${mode} as a failure`, async () => {
      const { chrome, log } = await standIn(mode);
      expect(await renderPagePng(chrome, PAGE, { timeoutMs: 3000 })).toBe('failed');
      expect(calls(log(), 'Page.captureScreenshot').length).toBe(mode === 'not-png' ? 1 : 0);
      expect(gone(profileOf(log()))).toBe(true);
    });
  }

  it('kills a Chrome that hangs at the limit, group and all, and removes its profile', async () => {
    const { chrome, log } = await standIn('hang-after-doc');
    const started = Date.now();
    expect(await renderPagePng(chrome, PAGE, { timeoutMs: 600 })).toBe('failed');
    expect(Date.now() - started).toBeLessThan(2500);
    await new Promise((r) => setTimeout(r, 100));
    const entries = log();
    expect(alive(entries.find((e) => e.kind === 'start')?.pid)).toBe(false);
    expect(alive(entries.find((e) => e.kind === 'helper')?.pid)).toBe(false);
    expect(gone(profileOf(entries))).toBe(true);
  });

  it("is 'unavailable', not a failure, when the document was never answered", async () => {
    for (const mode of ['hang', 'no-doc']) {
      const { chrome } = await standIn(mode);
      expect(await renderPagePng(chrome, PAGE, { timeoutMs: 500 }), mode).toBe('unavailable');
    }
    const { chrome } = await standIn('exit');
    expect(await renderPagePng(chrome, PAGE, { timeoutMs: 2000 })).toBe('unavailable');
    expect(await renderPagePng({ command: join(tempDir(), 'no-such-chrome') }, PAGE)).toBe('unavailable');
  });

  it('waits after the load event before the picture', async () => {
    const { chrome, log } = await standIn('ok');
    await renderPagePng(chrome, PAGE, { settleMs: 300 });
    const entries = log();
    const fulfilled = calls(entries, 'Fetch.fulfillRequest')[0]?.at ?? 0;
    const shot = calls(entries, 'Page.captureScreenshot')[0]?.at ?? 0;
    expect(shot - fulfilled).toBeGreaterThanOrEqual(290);
  });
});

describe('PAGE_THUMB_CSP', () => {
  const directives = (csp: string) =>
    new Map(
      csp.split('; ').map((d) => {
        const [name = '', ...values] = d.trim().split(/\s+/);
        return [name, values] as const;
      }),
    );
  const thumb = directives(PAGE_THUMB_CSP);
  const preview = directives(PAGE_PREVIEW_CSP);

  it('runs no scripts: a bare sandbox and no script-src', () => {
    expect(thumb.get('sandbox')).toEqual([]);
    expect(PAGE_THUMB_CSP).not.toContain('allow-');
    expect(thumb.has('script-src')).toBe(false);
    expect(thumb.get('default-src')).toEqual(["'none'"]);
  });

  it('is at least as strict as the viewer policy in every directive', () => {
    for (const [name, values] of thumb) {
      if (name === 'sandbox') continue;
      if (name === 'frame-ancestors') {
        expect(values).toEqual(["'none'"]);
        continue;
      }
      const allowed = preview.get(name) ?? preview.get('default-src') ?? [];
      for (const v of values) {
        if (v === "'none'") continue;
        expect(allowed, `${name} ${v}`).toContain(v);
      }
    }
    // Every directive the viewer narrows is narrowed here too (or falls back to default-src 'none').
    for (const name of preview.keys()) {
      if (name === 'script-src') continue;
      expect(thumb.has(name) || thumb.get('default-src')?.[0] === "'none'", name).toBe(true);
    }
  });
});

describe('chromeAvailable', () => {
  it("finds Chrome's binary in an Applications folder, or gives null", () => {
    const found = chromeAvailable(tempDir());
    if (found !== null) expect(found.endsWith('Google Chrome.app/Contents/MacOS/Google Chrome')).toBe(true);
    if (process.platform !== 'darwin') expect(found).toBeNull();
  });
});
