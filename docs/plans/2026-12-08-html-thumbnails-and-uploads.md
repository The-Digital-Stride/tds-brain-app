# Web page thumbnails and HTML uploads

Date: 2026-12-08 · Size: L · Branch: `html-thumbnails-uploads` · Explainer: none (Ian said no)

## Objective

Web pages in Files show a small picture of the page instead of an icon, and people can add `.html` files with
Add files. Ian (2026-12-08): "Can you create thumbnails of html files when uploaded?"

## User decisions (fixed)

- Every web page in Files gets a picture, however it got there (saved by Claude, copied from claude.ai, uploaded).
- Add files starts accepting `.html` / `.htm`. Ian chose this knowing uploads refuse HTML today.
- No visual explainer. Base branch `main`; lands through a pull request.

## Facts established

- Web page pictures were built on 2026-11-11 with Quick Look and pulled the same day: its web view loads `file://`
  and relative addresses, so a page could draw a local file into its picture
  (`docs/plans/2026-11-11-document-thumbnails.md`, Review outcomes). `DOC_THUMB_EXTS` and `looksLikeDocument` in
  `server/brain/library.ts` / `thumbs.ts` refuse html since; `thumbs.test.ts:320` proves it.
- Chrome 158 is at `/Applications/Google Chrome.app` (the app opens in Chrome, `server/launcher.ts`).
  `playwright-core` is a devDependency only (help pictures), so it can't be used by the running app.
- Probe (scratchpad, 2026-12-08, four runs): Chrome started with `--headless=new --remote-debugging-pipe` and a
  fresh `--user-data-dir`; DevTools `Fetch.enable {patterns:[{urlPattern:'*'}]}`; the one document request for
  `https://page.invalid/` answered with `Fetch.fulfillRequest` (the page's bytes, base64) and every other paused
  request answered `Fetch.failRequest BlockedByClient`; `Page.captureScreenshot`. About 2.1 s per page, cold.
  The probe page held a `file:///etc/hosts` iframe, a `file://` image, and a stylesheet, image, iframe, `fetch`,
  WebSocket and a scripted `location =` all aimed at a local listener. **No request reached the listener**, with
  the policy header and without it; the `file://` iframe drew blank; inline script ran. The scripted navigation
  was paused and failed, but the tab then showed Chrome's own "blocked" error page, so a page that tries to leave
  must count as a failure, not be photographed.
- HTML in the brain is already shown in the viewer under `PAGE_PREVIEW_CSP` (`server/http/security.ts`): a sandbox
  with scripts, an opaque origin, no fetches. A file with no doctype is wrapped by `wrapPage` (`routes.ts`).
- Uploads: `POST /api/uploads` stages any `UPLOAD_TYPES` file (html is already in that list, for chat
  attachments). Filing goes through the brain's `tdsapp-files` script `add` (v0.6), whose
  `ADD_DOCUMENT_EXTENSIONS` has no html, so today's script refuses it. `add-artifact` already reads an outside
  `.html` with two checks: at most 5 MB (`ARTIFACT_MAX_BYTES`) and not UTF-16.
- `LIBRARY_UPLOAD_TYPES` is `TODO_UPLOAD_TYPES` (one list for Files, a project's Files tab and tasks).
- The library offers a picture through `canThumb` (`library.ts:557`, called at 921 and 1070); documents are drawn
  at width 320 only; `Thumb.tsx` already falls back to the icon tile when a picture fails.

## Decisions

### Part A: pictures of web pages

1. **Engine: the Mac's own Chrome, hidden, over the DevTools pipe.** New `server/brain/page-render.ts` with a
   small pipe client of our own (no new package). Chrome is looked for once at start (`chromeAvailable()`:
   `/Applications` then `~/Applications`); where it is missing, pages keep their icons.
   Plain: the app uses the Chrome already on the Mac to take the picture; nothing new is installed.
2. **Sealed, in layers.** The page's checked bytes (`readChecked`, at most `PAGE_MAX_BYTES`, wrapped by
   `wrapPage` as the viewer does) are handed over in memory, never as a file or a path. Chrome runs with a fresh
   private profile folder (`mkdtemp`, 0700, always removed), an empty environment, its own process group, killed
   whole at a hard limit (8 s). The layers, each of which a test must show working:
   - `--host-resolver-rules=MAP * ~NOTFOUND`. **Load-bearing, not an extra**: the security expert showed (and the
     lead re-ran) that speculation rules and `<link rel=preconnect>` reach a local listener past `Fetch`
     interception and the page policy without it, and nothing does with it (it covers numeric addresses too).
   - `Fetch.enable` on the **browser** session and the page: every request except the one document is failed.
   - `Browser.setDownloadBehavior { behavior: 'deny' }`.
   - The document goes out under `PAGE_THUMB_CSP`: a sandbox with **no scripts**, nothing loaded from anywhere.
   - A second `Page.frameNavigated` on the main frame (a meta refresh to `about:blank` is not paused by `Fetch`),
     a new target of type `page` (Chrome's own `browser_ui` target and helper workers are not pop-ups), a
     download or a dialog ends the run as a failure.
   - Other switches: `--headless=new`, `--remote-debugging-pipe`, `--no-first-run`,
     `--no-default-browser-check`, `--disable-extensions`, `--disable-component-extensions-with-background-pages`,
     `--disable-background-networking`, `--disable-sync`, `--use-mock-keychain`, `--mute-audio`,
     `--hide-scrollbars`. Never `--no-sandbox`.
   Only a PNG that Chrome returned is taken, and `sharp` redraws it as WebP as for every other thumbnail.
   Plain: the page can't reach the internet, other files on the Mac or other apps while its picture is taken.
3. **Scripts off; a blank picture is no picture** (overseer, on the security expert's advice). With scripts on, a
   page could still send WebRTC packets out unless a profile setting was written first, and could take about
   2.5 GB of memory until the 8 s kill; with scripts off the expert's whole battery sent nothing. Of the 861 pages
   in the brain, 646 have no script, about 8 would be blank without it and 5 more reveal content on scroll. A
   picture that comes out one flat colour counts as a failure, so the icon shows. Outside fonts are blocked (625
   pages use Google Fonts), so a picture uses the Mac's own fonts: close to the page, not identical. The picture
   is taken at the load event plus 150 ms. If Claude's pages come to lean on script, revisit with the expert's
   findings 1, 2 and 4 as hard requirements.
   Plain: the picture is taken with the page's scripts (its small built-in programs) switched off, so a page can
   do nothing while photographed; the few pages that need scripts to show anything keep their icon.
4. **Which files.** `html` / `htm`, at most 5 MB (the size the viewer opens), and not a link card (a saved web
   link or a claude.ai link card is a shortcut with its own row). `canThumb` takes
   `{ docThumbs, pageThumbs }`; `LibraryOptions.pageThumbs` is true only where Chrome was found.
   Plain: real pages get a picture; shortcuts keep their icon.
5. **Shape.** The page is drawn in a 960 × 1280 window (3:4, the document tile's box) from the top, then resized
   to 320 wide (overseer: kept; same 3:4 box as PDFs, no CSS change; wide layouts show their tablet form).
   Plain: the picture is the top of the page, in the same upright box as PDFs.
6. **Same cache, same route, one at a time.** `GET /api/library/thumb/<id>?w=320` as for PDFs. A page's cache
   key has its own part (`thumb/page1`; images and documents keep `thumb/v1`), so nothing from the withdrawn
   Quick Look build can show and a later fix can replace old pictures. A failure is remembered per version; a
   time-out **before the document was answered** (a busy Mac, a broken Chrome) is 'unavailable', not remembered,
   and after three of those in a row page pictures stop until the app restarts. One Chrome at a time; the shared
   slot is held only for the WebP step, so a slow page never holds up images.
   Scale: the brain holds 861 pages, the biggest client folders 118 and 107. A run measured about 1.5 s and
   0.9 GB, so a big client's Files fills in over a few minutes the first time on each Mac, then is instant.
   Plain: the first look takes a second or two per page, then pictures are instant.
7. **Dropped: no separate "make it on upload" step** (overseer). The list refresh after an upload asks for the
   picture at once, and `inflight` shares the run.
   Plain: an uploaded page gets its picture as soon as the list shows it.

14. **Drawn pictures load two at a time, and only near the screen** (added 2026-12-08, from the scale gate).
    A browser keeps six connections to the app. A folder of 60 pages with no pictures yet filled all six with
    picture requests, each held while Chrome drew one page at a time, and an ordinary request waited 36 s. So
    `Thumb.tsx` asks for a document's picture (web page, PDF, Office) only when its box is on or within 400px of
    the screen, and `picture-queue.ts` lets two load at once. The tile shows its icon until the picture arrives. A
    picture that fails gives its turn back fully, so its next go queues again. Pictures of images are unchanged.
    Plain: opening a big folder of new web pages no longer makes the rest of the app wait; pictures appear a
    couple at a time, the ones on screen first.

### Part B: HTML uploads

8. **Where.** Add files in Files, a project's Files tab, and a task's files: one list everywhere, as today
   (overseer: tasks too; a task can already attach a page from Files).
   Plain: anywhere you can add a file, you can add a web page.
9. **The brain's script does the saving (`tdsapp-files` v0.7).** `add` takes `html` / `htm` into `files/` with
   two checks added on top of its existing `readSource` (at most 5 MB, not UTF-16; not by swapping in
   `add-artifact`'s reader, security expert), and reports a new feature, `files-add-html-v1`. The page is saved byte for byte. The app never writes the brain itself.
   Plain: the same brain tool that saves every other upload saves web pages too.
10. **Older brain script, newer app.** The app sends a web page to the script only when the script lists
    `files-add-html-v1`; otherwise the upload is refused with its own sentence
    (`LIBRARY_UPLOAD_MESSAGES.htmlNotYet`). The picker always offers `.html` (overseer: message only, no flag). Script
    v0.7 is copied to the brain **before** the release merges, with Ian's yes (new script with old app is safe).
    Plain: until the brain has the updated tool, adding a web page says so clearly instead of failing oddly.
11. **Limits said in plain words.** A web page over 5 MB is refused before the script runs (it could never be
    opened in the app). UTF-16 is refused by the script; the app says "couldn't be saved".
12. **How an uploaded page is kept safe: the library viewer loses pop-ups.** An uploaded page opens only in the
    sandboxed viewer, downloads go out as attachments under `DOWNLOAD_CSP`, and its picture is taken as in
    decision 2. One thing changes (security expert, overseer: in this task): the viewer frame and
    `PAGE_PREVIEW_CSP` allow pop-ups, and the policy's comment rests on "what a page holds is what Claude wrote",
    which is no longer true. So a page opened from Files gets a library-only policy, `LIBRARY_PAGE_CSP`, derived
    from `PAGE_PREVIEW_CSP` as `PAGE_WRAPPER_CSP` is, with `sandbox allow-scripts` (no `allow-popups`), and
    `Viewer.tsx`'s frame drops `allow-popups` too. Chat pages (`PageStage.tsx`, `ROUTES.chatPage`) are unchanged.
    Links keep opening through the app's checked message (`shared/page-links.ts`), Cmd-click included; only
    middle-click and script-opened windows stop (no page in the brain uses `window.open`). Share with client and
    Claude reading the file need no new guard (expert: same as today's pages, Markdown and Word files).
    Plain: a page opened from Files can no longer open windows by itself; its links still open in a new tab
    through the app's safety check.

### Part C: what people read

13. **Help standard.** `help/files.md` and `help/files-on-todos.md` (types list, pictures of pages),
    `help/whats-new/0.121.0.md` (+ `whats-new.test.ts`), a retaken Files picture if it changes,
    `docs/design-system.md` (Thumb), and the `thumb` / upload type comments in `shared/contract.ts`. No tour step
    (no new app, rail item or Home feature).

## Open questions: all decided (2026-12-08)

1. Scripts: **off**, a flat picture is a failure (decision 3). 2. Shape: **960 × 1280** (5). 3. On upload:
**dropped** (7). 4. Tasks: **yes** (8). 5. **Message only** (10). 6. Extra guard: **no pop-ups in the library
viewer** (12).

## Backward compatibility

- Document pictures (PDF and Office too, not only web pages) now load two at a time and when near the screen,
  with the icon shown until then. Nothing stored changes; a browser without `IntersectionObserver` loads them
  as before.
- Old files, new code: nothing stored changes shape. Cached pictures keep their names (`thumb/v1`).
- New app, old brain script (v0.6): web page uploads are refused with a clear sentence; everything else as today.
- Old app, new brain script (v0.7): the old app never sends html; `add` for other types is unchanged.
- Claude following the older SKILL.md: unaffected; `add` only gains types.
- No Chrome on the Mac: `pageThumbs` false, pages keep icons, as today.
- Stricter checks: none on existing upload types. New: an html over 5 MB or in UTF-16 is refused (it was refused
  outright before).
- **Behaviour change, called out:** a page opened from Files can no longer open a window by script or by
  middle-click (decision 12). Ordinary and Cmd-clicked links are unaffected.

## Contract

`docs/plans/2026-12-08-html-thumbnails-and-uploads-contract.ts`. The lead puts the shared parts in place before
the builders start: `shared/contract.ts`, `shared/library-upload-contract.ts`, and `wrapPage` moved to
`server/brain/page-wrap.ts` (re-exported from `routes.ts`).

## Team and file ownership

| Role | Agent and model | Why this model | Owns (files) |
|---|---|---|---|
| Overseer | `overseer`, fable, high | plan critique, open questions, sign-off | (read-only) |
| Security expert | `expert`, opus, high | the sealing in decision 2 and uploads in 12, on the plan and again on the diff | (read-only) |
| Lead | this session | shared contract, small moves, help, browser check | `shared/contract.ts`, `shared/library-upload-contract.ts`, `server/brain/page-wrap.ts`, `client/src/apps/documents/kind.tsx` (comment), `help/**`, `docs/**`, `client/src/help/whats-new.test.ts`, `scripts/help-shots.ts` |
| Builder A | `builder`, opus, high | hard list: an engine with tricky rules that is also a security boundary (process control, request blocking) | `server/brain/page-render.ts` (+ test and any test stand-in script), `server/brain/thumbs.ts` (+ test), `server/brain/library.ts` (+ test), `server/brain/index.ts`, `server/index.ts`, `server/setup-mode.ts` if needed, `server/http/routes.test.ts` (thumb route tests only, if needed) |
| Builder B | `builder`, sonnet, medium | default | `brain-skills/tdsapp-files/**`, `brain-skills/SOURCES.md`, `server/brain/files-skill.ts` (+ test), `server/brain/library-upload.ts` (+ test), `server/brain/todos.ts` (+ its upload tests), `server/http/routes.ts`, `server/http/library-upload-routes.test.ts`, `server/http/security.ts` (+ test), `server/http/pages-e2e.test.ts`, `client/src/apps/shared/upload.tsx`, `client/src/shell/TodoFiles.tsx`, `client/src/apps/shared/Viewer.tsx` (+ their tests) |
| Reviewers | `reviewer` × 3: correctness (opus, high), security (opus, high), UI, accessibility and copy (sonnet, medium) | per lens | (read-only) |
| Design expert | `expert`, opus, high | UI sign-off on screenshots (repo rule) | (read-only) |

## Tests

| Test file | Proves | Owner |
|---|---|---|
| `server/brain/page-render.test.ts` | with a stand-in for Chrome (a Node script speaking the pipe): a PNG comes back; a hang is killed at the limit and its profile folder removed; a non-PNG is refused; the page's bytes never appear in argv or on disk; a second main-frame navigation, a new `page` target or a dialog is a failure, and Chrome's own helper targets are not; every request but the document is failed, at browser level too; a time-out before the document was answered is 'unavailable'; `PAGE_THUMB_CSP` has no `allow-scripts` and every directive is at least as strict as `PAGE_PREVIEW_CSP`'s | A |
| `server/brain/page-render.real.test.ts` (skipped where Chrome is missing) | the real Chrome draws a page while a listener counting **raw TCP connections and UDP packets** on 127.0.0.1 sees none from: a `file://` frame, images, a stylesheet, speculation rules, `<link rel=preconnect>`, a meta refresh, a form, and (never run, but present) script with fetch, WebSocket and WebRTC STUN; a page that refreshes away gives no picture; no Chrome process or profile folder is left. Its own gate: `pnpm vitest run server/brain/page-render.real.test.ts` | A |
| `server/brain/thumbs.test.ts` | a web page gets a 320 picture when a renderer is given and none without; never Quick Look (existing test stays); cached under the page key, re-made on a new version, failure remembered, 'unavailable' not remembered and three in a row stops page pictures; a flat one-colour picture is a failure; the bytes drawn equal `wrapPage` of the file; one Chrome at a time | A |
| `server/brain/library.test.ts` | `thumb` true for html only with `pageThumbs`, false over 5 MB, false for a link card and a link file | A |
| `brain-skills/tdsapp-files/scripts/tdsapp-files.test.ts` | `add` saves html and htm into `files/` byte for byte, refuses them in `images/`, over 5 MB and in UTF-16; `capabilities` lists `files-add-html-v1`; every older `add` test still passes | B |
| `server/brain/library-upload.test.ts`, `server/http/library-upload-routes.test.ts` | html is filed when the script lists the feature; refused with `htmlNotYet` when it doesn't, and with `htmlTooLarge` over 5 MB, both before `add` runs | B |
| `server/brain/todo-attachments.test.ts` | the same two refusals on a task upload; `TODO_FILES_MESSAGES.badType` names web pages | B |
| `server/http/security.test.ts`, `server/http/pages-e2e.test.ts`, `client/src/apps/shared/Viewer.test.tsx` | a library page goes out under `LIBRARY_PAGE_CSP` (no `allow-popups`, otherwise `PAGE_PREVIEW_CSP`), the viewer frame's sandbox is `allow-scripts` only, and a chat page's policy and frame are unchanged | B |
| `client/src/apps/shared/*upload*`, `client/src/shell/TodoFiles.test.tsx` | the picker accepts `.html`; the types sentence names web pages | B |

## Gates

- [x] `pnpm typecheck` · [x] `pnpm test` (436 files, 9,514 tests) · [x] `pnpm lint` · [x] `pnpm build`
- [x] No unintended large deletions: `git diff origin/main --numstat | awk '$2 > 40'` (none)
- [x] Domain gates: security (expert on the plan, reviewer on the diff: no findings); UX/UI (design expert on
      screenshots: signed off with follow-ups, taken)
- [x] Real-Chrome seal test on its own: `pnpm vitest run server/brain/page-render.real.test.ts` (3 passed)
- [x] Scale: 60 pages cold in one folder, all drawn (about 0.7 s each). Mid-fill, an app request took 36 s
      before decision 14 and 35 ms after; a page opened in the viewer mid-fill showed in 0.5 s
- [x] Browser check (Playwright, demo brain on the task's port): Files grid shows a page's picture; an `.html`
      uploaded into a client's Files, into a project and onto a task; the picture appears; an oversized page is
      refused in plain words (Files and a task); a page with a meta refresh shows itself; a page that is blank
      without scripts keeps its icon; in a library page a script cannot open a window, and a `target=_blank` link
      opens a tab on click and Cmd-click. Chat pages: unchanged in the diff (`PageStage.tsx`, `ROUTES.chatPage`),
      not re-checked in the browser
- [x] Help page, picture (`files-pages`) and What's new note in the branch
- [ ] Before the release merges, with Ian's yes: copy `tdsapp-files` v0.7 to the brain (diff the brain's copy first)

## Review outcomes

### Pre-review (2026-12-08)

- **Overseer (Fable).** Blocking, fixed in the plan: "a new target is a failure" would fail every run, because
  Chrome opens its own `browser_ui` target and helper workers; only a new `page` target counts. Should, all
  taken: scale stated with a gate; 'unavailable' for a time-out before the document; a page-only cache key; the
  fonts caveat; ownership of `routes.test.ts` and `kind.tsx`; the real-Chrome test as its own gate.
- **Security expert (Opus), every finding re-run by the lead with the expert's battery.** Blocking: speculation
  rules and preconnect pass `Fetch` interception and the page policy; the resolver switch closes it and is now
  stated as load-bearing. Blocking if scripts stay on: WebRTC STUN packets; closed by switching scripts off
  (decision 3). Should, taken: browser-level `Fetch`, downloads denied, a second main-frame navigation is a
  failure, no pop-ups in the library viewer (decision 12). No findings on the brain script change.

### Final review (2026-12-08)

- **Correctness (Opus).** No bugs in the first pass; one missing test, added: time-outs are counted only in a
  row (`thumbs.test.ts`, fails without `pageUnavailable = 0`). Second pass, on decision 14: one should, fixed
  with a test: a picture that failed skipped the queue on its next go, so after a restart every failed tile on
  screen would ask at once.
- **Security (Opus).** No findings. Re-ran real Chrome against altered copies of the renderer: 0 TCP and 0 UDP
  as built; 2 TCP connections with the resolver switch removed, so the real test guards it.
- **UI and copy (Sonnet).** Two nice, both taken: "most PDFs, Office files and web pages"; a lost blank line.
- **UX/UI expert (Opus), on screenshots.** Signed off with follow-ups. 960 × 1280 stays: text is unreadable at
  tile size at any sensible width, and a narrower window would draw the phone layout. Taken: the icon shows
  while a picture waits (an empty box read as a blank page); `htmlNotYet` reworded; a task's own plain
  wrong-type sentence kept, with "web page" added; What's new says **Grid**; the design-system line corrected.
  Not this change: the pin and bin have no light backing on dark pictures. That is the live style-order fault
  below, and should be looked at again once it is fixed.
- **Lead, in the browser.** The scale gate failed first (36 s for an app request mid-fill) and led to
  decision 14. Found on the way, not from this branch and live in v0.120.1: `share.css` is bundled before
  `tokens.css`, so the `features` layer is declared first and loses to `primitives`; task titles are missing
  from the Tasks drawer rows. To be fixed in its own branch.
- **Overseer (Fable).** Signed off, nothing blocking. Decision 14 accepted as built: the browser's six
  connections are the scarce thing, and only the browser can ration them. Chat pages checked by diff only is
  acceptable (tests pin both sides). Follow-ups, not this merge: the preview panel's picture should jump the
  queue; log once when page pictures stop after three time-outs, and try again after a cool-down; each tab runs
  its own queue.

### Follow-ups (2026-12-08, after v0.121.0)

- **The details picture goes first.** `queuePicture(onTurn, first)`; `FilesPanel` passes `first` to its `Thumb`. It
  never interrupts a picture that is already loading.
  Plain: the picture of the file you just clicked no longer waits behind a folder of tiles.
- **Page pictures recover by themselves.** After three Chrome time-outs in a row they pause for five minutes
  (`pageCooldownMs`), not until restart. Then one page is tried: if Chrome answers, pictures carry on; if not,
  they pause again. The app's log says so once when the pause starts and once when pictures are back.
  Plain: one busy spell no longer leaves web pages on icons until the app is restarted.
- Left as it is: each browser tab runs its own queue. The wait this can add is one drawing.
