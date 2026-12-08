/**
 * Small pictures of images (plan decision 7). Always re-made as WebP by `sharp`, never passed
 * through, and cached in `<dataDir>/thumbs/`, never in the brain.
 *
 * The checked file is read into memory and given to `sharp` as bytes: an SVG opened by path can draw
 * neighbouring files, from bytes it draws none. SVGs are drawn in a child process that is killed at
 * a hard time limit (`svg-render.ts`): a tiny SVG can take many seconds, and `sharp`'s own timeout
 * does not stop it.
 *
 * Web pages are drawn by Chrome, sealed (`page-render.ts`, plan 2026-12-08-html-thumbnails-and-uploads).
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import sharp from 'sharp';
import { type LibraryFile, THUMB_WIDTHS, type Thumbnailer, type ThumbWidth } from '../../shared/contract.ts';
import {
  looksLikeRaster,
  PAGE_MAX_BYTES,
  PAGE_THUMB_EXTS,
  readCapped,
  readChecked,
  SVG_MAX_BYTES,
  THUMB_MAX_BYTES,
} from './library.ts';
import { type DrawResult, type PageRenderer, renderPagePng } from './page-render.ts';
import { wrapPage } from './page-wrap.ts';

/** Fits inside the asked width and this height: a width-only resize of a very long image fails. */
export const THUMB_MAX_HEIGHT = 16_000;
const DEFAULT_MAX_PIXELS = 100_000_000;
const DEFAULT_TIMEOUT_SECONDS = 20;
const DEFAULT_SVG_TIMEOUT_MS = 5000;
const DEFAULT_CONCURRENCY = 2;
const MAX_REMEMBERED_FAILURES = 5000;
const MAX_SVG_OUTPUT = 32 * 1024 * 1024;
const SVG_RENDERER = join(import.meta.dirname, 'svg-render.ts');

/** macOS's Quick Look command; it draws PDFs and Office files as Finder does (web pages are never given it). */
export const QUICK_LOOK_COMMAND = '/usr/bin/qlmanage';
/** Quick Look draws this many pixels on the long side, so an A4 page fills a 320-wide picture. */
const QUICK_LOOK_SIZE = 480;
/** Documents are drawn at this width only: each width would be a separate Quick Look run. */
export const DOC_THUMB_WIDTH = 320;
/** A broken file makes Quick Look hang rather than fail, so this is how most failures end. */
const DEFAULT_QUICK_LOOK_TIMEOUT_MS = 5000;
const MAX_QUICK_LOOK_OUTPUT = 32 * 1024 * 1024;
/** A busy Mac or a broken Chrome: after this many time-outs in a row, page pictures pause for a while. */
const PAGE_UNAVAILABLE_LIMIT = 3;
/** How long the pause lasts. Then one page is tried: if Chrome answers, pictures carry on; if not, they pause again. */
const DEFAULT_PAGE_COOLDOWN_MS = 5 * 60_000;

/** True on a Mac with Quick Look. Checked once at start; elsewhere documents keep their icons. */
export function quickLookAvailable(): boolean {
  return process.platform === 'darwin' && existsSync(QUICK_LOOK_COMMAND);
}

export interface QuickLook {
  command: string;
  /** Put before Quick Look's own arguments (tests run a stand-in script through Node). */
  args?: string[];
}

export interface ThumbOptions {
  /** The brain's root: nothing is ever written under it, even if the data folder is put there. */
  brainRoot?: string;
  /** How to run Quick Look, or null/missing where it is not there (documents then get no picture). */
  quickLook?: QuickLook | null;
  quickLookTimeoutMs?: number;
  /** How to run Chrome (`chromeAvailable()`), or null/missing where it is not there (web pages then get no picture). */
  pageRenderer?: PageRenderer | null;
  pageRenderTimeoutMs?: number;
  /** How long page pictures pause after Chrome fails to answer three times in a row. */
  pageCooldownMs?: number;
  /** Told once when page pictures pause, and once when they work again. */
  log?: (line: string) => void;
  /** The clock (tests move it on). */
  now?: () => number;
  maxConcurrent?: number;
  timeoutSeconds?: number;
  /** Wall-clock limit for one SVG, after which its process is killed. */
  svgTimeoutMs?: number;
  maxPixels?: number;
  /** Tests count generations. */
  onGenerate?: () => void;
  onGenerated?: () => void;
}

function isInside(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

function hash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** At most `n` at once; the rest wait their turn. */
function limiter(n: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return {
    async acquire(): Promise<void> {
      if (running < n) {
        running++;
        return;
      }
      await new Promise<void>((r) => waiting.push(r));
    },
    release(): void {
      const next = waiting.shift();
      if (next) next();
      else running--;
    },
  };
}

/** Draws an SVG's bytes in a child process, killed at the time limit (a timeout is a failure). */
function renderSvg(data: Buffer, width: number, maxPixels: number, timeoutMs: number): Promise<DrawResult> {
  return new Promise((done) => {
    let settled = false;
    const chunks: Buffer[] = [];
    let size = 0;
    const child = spawn(
      process.execPath,
      [SVG_RENDERER, String(width), String(THUMB_MAX_HEIGHT), String(maxPixels)],
      // No inherited options or environment, and nothing in the working folder to read.
      { stdio: ['pipe', 'pipe', 'ignore'], cwd: tmpdir(), env: {}, windowsHide: true },
    );
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish('failed');
    }, timeoutMs);
    function finish(r: DrawResult): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(r);
    }
    child.stdout.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_SVG_OUTPUT) {
        child.kill('SIGKILL');
        finish('failed');
        return;
      }
      chunks.push(c);
    });
    child.on('error', () => finish('unavailable'));
    child.on('close', (code) => finish(code === 0 && size > 0 ? Buffer.concat(chunks) : 'failed'));
    child.stdin.on('error', () => {});
    child.stdin.end(data);
  });
}

/** The first bytes a file of this type must have before Quick Look is given it (it hangs on junk). */
function looksLikeDocument(ext: string, head: Buffer): boolean {
  if (ext === 'pdf') return head.subarray(0, 1024).includes('%PDF-', 0, 'latin1');
  if (ext === 'docx' || ext === 'xlsx' || ext === 'pptx') {
    return head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  }
  // Anything else (a web page above all: it can draw local files) is never given to Quick Look.
  return false;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Has Quick Look draw a document from a private copy: the checked bytes are written as `file.<ext>`
 * in a fresh folder of its own, Quick Look runs there with an empty environment in its own process
 * group, and the whole group is killed at the time limit. Only a PNG it wrote is taken back. The
 * folder is always removed.
 */
async function quickLookPng(
  ql: QuickLook,
  ext: string,
  data: Buffer,
  timeoutMs: number,
): Promise<DrawResult> {
  const dir = await fs.mkdtemp(join(tmpdir(), 'tba-ql-'));
  try {
    const name = `file.${ext}`;
    await fs.writeFile(join(dir, name), data, { mode: 0o600 });
    const ran = await new Promise<'ok' | 'failed' | 'unavailable'>((done) => {
      let settled = false;
      const child = spawn(
        ql.command,
        [...(ql.args ?? []), '-t', '-s', String(QUICK_LOOK_SIZE), '-o', dir, name],
        { cwd: dir, env: {}, stdio: 'ignore', detached: true, windowsHide: true },
      );
      const finish = (r: 'ok' | 'failed' | 'unavailable') => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        done(r);
      };
      const timer = setTimeout(() => {
        try {
          // The negative id is the whole group: anything Quick Look started goes with it.
          if (child.pid) process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
        finish('failed');
      }, timeoutMs);
      child.on('error', () => finish('unavailable'));
      child.on('close', () => finish('ok'));
    });
    if (ran !== 'ok') return ran;
    const out = await readCapped(join(dir, `${name}.png`), MAX_QUICK_LOOK_OUTPUT);
    if (!out || out.truncated || !out.data.subarray(0, 8).equals(PNG_MAGIC)) return 'failed';
    return out.data;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export function createThumbnailer(dataDir: string, opts: ThumbOptions = {}): Thumbnailer {
  const cacheDir = join(resolve(dataDir), 'thumbs');
  const slots = limiter(Math.max(1, opts.maxConcurrent ?? DEFAULT_CONCURRENCY));
  const svgSlot = limiter(1);
  const quickLookSlot = limiter(1);
  const pageSlot = limiter(1);
  const now = opts.now ?? Date.now;
  const pageCooldownMs = opts.pageCooldownMs ?? DEFAULT_PAGE_COOLDOWN_MS;
  /** Page runs in a row that were 'unavailable'; at the limit, page pictures pause (see `pagesPaused`). */
  let pageUnavailable = 0;
  /** When the pause ends. The count is kept through it, so the first run afterwards decides: one more
   *  'unavailable' pauses again at once, and anything else starts the count afresh. */
  let pagesPausedUntil = 0;
  /** Said once for a run of pauses, however many times Chrome is tried and found still not answering. */
  let pauseLogged = false;
  const pagesPaused = () => now() < pagesPausedUntil;
  const maxPixels = opts.maxPixels ?? DEFAULT_MAX_PIXELS;
  const failed = new Map<string, true>();
  const inflight = new Map<string, Promise<string | null>>();
  let allowed: Promise<boolean> | null = null;

  /** False when the data folder sits inside the brain. */
  function writable(): Promise<boolean> {
    allowed ??= (async () => {
      if (!opts.brainRoot) return true;
      const dir = resolve(dataDir);
      const roots = [resolve(opts.brainRoot)];
      try {
        roots.push(await fs.realpath(opts.brainRoot));
      } catch {}
      let dirReal = dir;
      try {
        dirReal = await fs.realpath(dir);
      } catch {}
      return !roots.some((r) => isInside(dir, r) || isInside(dirReal, r));
    })();
    return allowed;
  }

  function remember(failKey: string): void {
    if (failed.size >= MAX_REMEMBERED_FAILURES) {
      const oldest = failed.keys().next().value;
      if (oldest !== undefined) failed.delete(oldest);
    }
    failed.set(failKey, true);
  }

  async function exists(path: string): Promise<boolean> {
    try {
      const st = await fs.lstat(path);
      return st.isFile() && st.size > 0;
    } catch {
      return false;
    }
  }

  /** The WebP bytes, 'failed' (remembered for this version) or 'unavailable' (tried again later). */
  async function draw(file: LibraryFile, width: ThumbWidth): Promise<DrawResult> {
    const { ext, kind } = file.item;
    const svg = ext === 'svg';
    const read = await readChecked(file, svg ? SVG_MAX_BYTES : THUMB_MAX_BYTES);
    if (!read || read.truncated || read.data.length === 0) return 'failed';
    if (svg) return renderSvg(read.data, width, maxPixels, opts.svgTimeoutMs ?? DEFAULT_SVG_TIMEOUT_MS);
    let source = read.data;
    if (kind === 'document') {
      if (!opts.quickLook || !looksLikeDocument(ext, read.data)) return 'failed';
      const png = await quickLookPng(
        opts.quickLook,
        ext,
        read.data,
        opts.quickLookTimeoutMs ?? DEFAULT_QUICK_LOOK_TIMEOUT_MS,
      );
      if (!Buffer.isBuffer(png)) return png;
      source = png;
    } else if (!looksLikeRaster(read.data)) {
      // Markup or gzip under a picture's name would be drawn as SVG in this process: refuse it.
      return 'failed';
    }
    try {
      return await sharp(source, { limitInputPixels: maxPixels, failOn: 'error' })
        .autoOrient()
        .resize({ width, height: THUMB_MAX_HEIGHT, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .timeout({ seconds: opts.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS })
        .toBuffer();
    } catch {
      return 'failed';
    }
  }

  /** One colour all over: a page that draws nothing without its scripts. Its icon says more. */
  async function flat(png: Buffer): Promise<boolean> {
    const { channels } = await sharp(png, { limitInputPixels: maxPixels, failOn: 'error' }).stats();
    return channels.every((c) => c.min === c.max);
  }

  /** The page as the viewer serves it, drawn by Chrome; the shared slot is held only for the WebP step. */
  async function drawPage(file: LibraryFile, width: ThumbWidth, renderer: PageRenderer): Promise<DrawResult> {
    const read = await readChecked(file, PAGE_MAX_BYTES);
    if (!read || read.truncated || read.data.length === 0) return 'failed';
    const png = await renderPagePng(renderer, wrapPage(read.data), { timeoutMs: opts.pageRenderTimeoutMs });
    if (png === 'unavailable') {
      pageUnavailable++;
      if (pageUnavailable >= PAGE_UNAVAILABLE_LIMIT) {
        pagesPausedUntil = now() + pageCooldownMs;
        if (!pauseLogged) {
          pauseLogged = true;
          opts.log?.(
            `Chrome did not answer ${PAGE_UNAVAILABLE_LIMIT} times in a row, so pictures of web pages are paused. They are tried again every ${Math.round(pageCooldownMs / 60_000)} minutes.`,
          );
        }
      }
      return png;
    }
    pageUnavailable = 0;
    if (pauseLogged) {
      pauseLogged = false;
      opts.log?.('Chrome is answering again: pictures of web pages are back.');
    }
    if (png === 'failed') return png;
    await slots.acquire();
    try {
      if (await flat(png)) return 'failed';
      return await sharp(png, { limitInputPixels: maxPixels, failOn: 'error' })
        .resize({ width, height: THUMB_MAX_HEIGHT, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .timeout({ seconds: opts.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS })
        .toBuffer();
    } catch {
      return 'failed';
    } finally {
      slots.release();
    }
  }

  /** Writes a made picture to the cache; a failure is remembered for this version, 'unavailable' is not. */
  async function keep(out: DrawResult, dest: string, failKey: string): Promise<string | null> {
    if (out === 'failed') remember(failKey);
    if (!Buffer.isBuffer(out)) return null;
    const tmp = `${dest}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await fs.mkdir(cacheDir, { recursive: true, mode: 0o700 });
      await fs.writeFile(tmp, out, { mode: 0o600 });
      await fs.rename(tmp, dest);
      return dest;
    } catch {
      // a full disk is not the picture's fault: try again next time
      await fs.rm(tmp, { force: true }).catch(() => {});
      return null;
    }
  }

  /** One Chrome at a time, outside the shared slots, so a slow page never holds up images. */
  async function makePage(file: LibraryFile, width: ThumbWidth, dest: string, failKey: string) {
    const renderer = opts.pageRenderer;
    if (!renderer) return null;
    await pageSlot.acquire();
    try {
      if (await exists(dest)) return dest;
      if (failed.has(failKey) || pagesPaused()) return null;
      opts.onGenerate?.();
      const out = await drawPage(file, width, renderer);
      opts.onGenerated?.();
      return await keep(out, dest, failKey);
    } finally {
      pageSlot.release();
    }
  }

  async function make(file: LibraryFile, width: ThumbWidth, dest: string, failKey: string) {
    if (PAGE_THUMB_EXTS.has(file.item.ext)) return makePage(file, width, dest, failKey);
    const svg = file.item.ext === 'svg';
    const doc = file.item.kind === 'document';
    // One SVG and one Quick Look at a time, each taken before a shared slot, so a slow one never holds
    // up more than one of the shared slots; and never more than the overall limit at once.
    if (svg) await svgSlot.acquire();
    if (doc) await quickLookSlot.acquire();
    await slots.acquire();
    try {
      if (await exists(dest)) return dest;
      if (failed.has(failKey)) return null;
      opts.onGenerate?.();
      const out = await draw(file, width);
      opts.onGenerated?.();
      return await keep(out, dest, failKey);
    } finally {
      slots.release();
      if (doc) quickLookSlot.release();
      if (svg) svgSlot.release();
    }
  }

  return {
    async get(file, width) {
      if (!(THUMB_WIDTHS as readonly number[]).includes(width)) return null;
      const { item } = file;
      const page = PAGE_THUMB_EXTS.has(item.ext);
      const cap = item.ext === 'svg' ? SVG_MAX_BYTES : page ? PAGE_MAX_BYTES : THUMB_MAX_BYTES;
      if (!item.thumb || item.bytes > cap) return null;
      // Pages, like documents, are drawn at one width only.
      if (page) {
        if (!opts.pageRenderer || width !== DOC_THUMB_WIDTH || pagesPaused()) return null;
      } else if (item.kind === 'document' && (!opts.quickLook || width !== DOC_THUMB_WIDTH)) return null;
      if (!(await writable())) return null;
      const failKey = hash(`fail\0${item.path}\0${file.version}`);
      if (failed.has(failKey)) return null;
      // The name comes from a hash of the path, version and width, never from what the browser sent. Pages have
      // their own part, so nothing from the withdrawn Quick Look build can show and a later fix can replace them.
      const key = hash(`${page ? 'thumb/page1' : 'thumb/v1'}\0${item.path}\0${file.version}\0${width}`);
      const dest = join(cacheDir, `${key}.webp`);
      if (await exists(dest)) return dest;
      let p = inflight.get(key);
      if (!p) {
        p = make(file, width, dest, failKey).finally(() => inflight.delete(key));
        inflight.set(key, p);
      }
      return p;
    },
  };
}
