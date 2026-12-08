/**
 * Contract for plan docs/plans/2026-12-08-html-thumbnails-and-uploads.md. Both builders build against this file;
 * the real declarations land in the files named in each comment. Nothing here is imported by the app.
 */

// ---- Part A: pictures of web pages ------------------------------------------------------------------------------

/** How to run Chrome, as `QuickLook` in server/brain/thumbs.ts (tests run a stand-in script through Node). */
export interface PageRenderer {
  command: string;
  /** Put before Chrome's own arguments. */
  args?: string[];
}

/** As in thumbs.ts: bytes, 'failed' (remembered for this version) or 'unavailable' (tried again later). */
export type DrawResult = Buffer | 'failed' | 'unavailable';

/** server/brain/page-render.ts. The window the page is drawn in (decision 5; the overseer may change it). */
export const PAGE_THUMB_VIEWPORT = { width: 960, height: 1280 } as const;

/** server/brain/page-render.ts. The whole run's wall-clock limit, after which Chrome's process group is killed. */
export const PAGE_RENDER_TIMEOUT_MS = 8000;

/** server/brain/page-render.ts. The address the one document is answered at; nothing is ever sent to it. */
export const PAGE_THUMB_ORIGIN = 'https://page.invalid/';

/**
 * server/brain/page-render.ts. The policy the document goes out under: a sandbox with NO scripts (decision 3), no
 * outside hosts, no popups and no framing. A test proves it has no `allow-scripts` and no `script-src`, and that
 * every other directive is at least as strict as PAGE_PREVIEW_CSP's (server/http/security.ts).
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

export interface PageRenderOptions {
  timeoutMs?: number;
  /** Wait after the load event before the picture is taken. Default 150 (scripts are off, so little moves). */
  settleMs?: number;
  viewport?: { width: number; height: number };
}

/**
 * server/brain/page-render.ts. Chrome's own binary on this Mac, or null. Looked for once at start, in
 * /Applications then ~/Applications ("Google Chrome.app/Contents/MacOS/Google Chrome"). Null off macOS.
 */
export declare function chromeAvailable(home?: string): string | null;

/**
 * server/brain/page-render.ts. A PNG of the page as served (already wrapped by `wrapPage`), or why not.
 * - The bytes go to Chrome over the DevTools pipe as the answer to its one document request; never argv, never a file.
 * - Every other request is failed, by Fetch.enable on the browser session and the page. Downloads are denied.
 * - A second main-frame Page.frameNavigated, a new target of type 'page', a download or a dialog: 'failed'.
 *   Chrome's own targets (browser_ui, service workers of built-in extensions) are not failures.
 * - `--host-resolver-rules=MAP * ~NOTFOUND` is always passed: it is what stops speculation rules and preconnect.
 * - A fresh profile folder (mkdtemp, 0700) that is always removed; empty environment; own process group, killed
 *   whole at the limit. Killed after the document was answered: 'failed'. Chrome that can't be started, or a
 *   time-out before the document was answered: 'unavailable'.
 * - Only bytes that start with the PNG magic are returned.
 */
export declare function renderPagePng(
  chrome: PageRenderer,
  html: Buffer,
  opts?: PageRenderOptions,
): Promise<DrawResult>;

/**
 * server/brain/thumbs.ts ThumbOptions gains this. Null or missing: web pages get no picture.
 * In thumbs.ts: a page's cache key starts 'thumb/page1' (images and documents keep 'thumb/v1'); a PNG that is one
 * flat colour is 'failed'; three 'unavailable' page runs in a row stop page pictures until restart; the shared
 * slot is held only for the WebP step.
 */
export interface ThumbOptionsAddition {
  pageRenderer?: PageRenderer | null;
  pageRenderTimeoutMs?: number;
}

/** server/brain/library.ts LibraryOptions gains this. Must match what the thumbnailer was given. Default false. */
export interface LibraryOptionsAddition {
  pageThumbs?: boolean;
}

/** What this Mac can draw. server/brain/library.ts. */
export interface ThumbAbilities {
  /** Quick Look is there: PDF and Office files. */
  docThumbs?: boolean;
  /** Chrome is there: html and htm, at most PAGE_MAX_BYTES, never a link card or a link file. */
  pageThumbs?: boolean;
}

/**
 * server/brain/library.ts, replacing `canThumb(cls, ext, bytes, docThumbs = false)`.
 * `shortcut` is true for a claude.ai link card (`artifact.kind === 'link'`) or a project link file (`link` set).
 */
export declare function canThumb(
  cls: { kind: 'image' | 'document' },
  ext: string,
  bytes: number,
  can?: ThumbAbilities,
  shortcut?: boolean,
): boolean;

/** server/brain/page-wrap.ts (moved from server/http/routes.ts, which re-exports it). Unchanged behaviour. */
export declare function wrapPage(data: Buffer): Buffer;

/**
 * server/http/security.ts (Builder B). What a successful `GET /api/library/page/<id>` goes out under, replacing
 * PAGE_PREVIEW_CSP there: derived from it as PAGE_WRAPPER_CSP is, with the sandbox directive
 * 'sandbox allow-scripts' (no allow-popups). ROUTES.chatPage keeps PAGE_PREVIEW_CSP. client Viewer.tsx's page
 * frame becomes sandbox="allow-scripts"; PageStage.tsx is unchanged.
 */
export declare const LIBRARY_PAGE_CSP: string;

// ---- Part B: HTML uploads ---------------------------------------------------------------------------------------

/** shared/contract.ts. Web page types an upload may have, only where the brain's script lists the feature. */
export const HTML_UPLOAD_TYPES: readonly string[] = ['html', 'htm'];

/**
 * shared/contract.ts. TODO_UPLOAD_TYPES (and so LIBRARY_UPLOAD_TYPES) gains 'html' and 'htm' at the end. A type in
 * HTML_UPLOAD_TYPES is filed only when the files script lists FILES_ADD_HTML_CAPABILITY.
 */

/** server/brain/files-skill.ts. The script's `capabilities` feature for html in `add` (tdsapp-files v0.7). */
export const FILES_ADD_HTML_CAPABILITY = 'files-add-html-v1';

/** server/brain/files-skill.ts. True when the script is there and lists FILES_ADD_HTML_CAPABILITY. */
export declare function hasAddHtmlCapability(runner: { capabilities(): Promise<string[]> }): Promise<boolean>;

/** The most a web page upload may be: the viewer's PAGE_MAX_BYTES and the script's ARTIFACT_MAX_BYTES (5 MB). */
export const HTML_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;

/**
 * shared/library-upload-contract.ts LIBRARY_UPLOAD_MESSAGES gains these (and `badType` names web pages). Both are
 * 400 `bad-request`, raised before `add` runs; the staged upload is used up as for every other refusal.
 * TODO_FILES_MESSAGES (server/brain/todos.ts) gains the same two, and its `badType` names web pages: tasks take
 * web pages too.
 */
export const NEW_UPLOAD_MESSAGES = {
  badType:
    "That type of file can't be added. Only PNG, JPG, WebP, GIF, PDF, Word, Excel, PowerPoint, CSV, Markdown, text and web page (HTML) files can be added.",
  htmlNotYet: "Web pages can't be added until the Brain on this Mac has its next update. Try again after it syncs.",
  htmlTooLarge: 'That web page is too large to add. Web pages can be up to 5 MB.',
} as const;

/**
 * brain-skills/tdsapp-files/scripts/tdsapp-files.cjs v0.7:
 * - ADD_DOCUMENT_EXTENSIONS gains 'html' and 'htm' (files/ only; images/ still refuses them).
 * - For those two, `add` keeps its own `readSource` (absolute path, matching extension, not a link, outside the
 *   brain, one file handle) and adds two checks on top: at most ARTIFACT_MAX_BYTES ('bad-request') and not UTF-16
 *   ('bad-request'). It does NOT switch to add-artifact's reader. The bytes are saved unchanged.
 * - `capabilities` lists 'files-add-html-v1' after the existing features. SCRIPT_VERSION '0.7'.
 * - SKILL.md: version 0.7, last_updated, the Add paragraph names web pages. `roles:` untouched.
 */
