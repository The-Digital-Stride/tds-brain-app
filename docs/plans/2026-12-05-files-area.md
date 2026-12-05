# Files: one area for images, documents and links, with one picker

Date: 2026-12-05 · Owner: Ian · Lead: Claude (Opus 5.5) · Size XL (two phases, one PR)

## Objective
Merge the Images and Documents apps into one **Files** area with type tabs, and give it the app-wide **Working on**
picker with an **All clients** view. Simpler interface, one place for every client file, one picker that works the
same everywhere. Ian approved the UX review's recommendations on 2026-12-05 ("go ahead with all").

## Decisions
1. **Name: Files** in every UI word. Code ids stay: the app id `documents`, `docsStore`, routes, `LibraryKind`.
   Plain: people see "Files"; nothing saved or stored is renamed.
2. **Images becomes an alias.** No Images rail item. `app:images` (old shortcuts, links, search hits, tour covers)
   opens Files on the Images tab. HOME_SHORTCUT_PLACES keeps 'images' so old saved shortcuts parse; the "add a
   shortcut" list stops offering it. No new 'files' id (an older app version would drop it).
   Plain: old shortcuts and links keep working.
3. **Type tabs:** All · Images · PDFs · Docs · Sheets · Decks · Links, each with its count ("Images, 4").
   Links = items with a valid `link` or a claude.ai artifact of kind 'link' (as `apps/links` and ProjectFiles split
   them today); they leave Docs. Model in `client/src/apps/documents/file-types.ts` (the contract).
   Plain: every file fits one tab.
4. **View per tab:** Images opens in Grid, every other tab in List; one remembered choice for Images and one for the
   rest. Rows and tiles render by `item.kind` (image tile/row from `apps/images/kind.tsx`, else the document ones).
   Plain: pictures show big, papers show as rows.
5. **Details panel by kind:** the Images panel content for a picture (dimensions), the Documents one otherwise.
6. **Ticks for all files:** selection bar (Ask Claude about it/them, Copy file path(s), Clear selection) on every tab;
   chat draft says "file"/"files" ("Help me with these 3 files:").
7. **Sort for all:** Newest / A to Z on every tab.
8. **One Upload:** server already routes pictures to `images/` and the rest to `files/`. The done message names one
   place: "{client}'s Files" (server/brain/library-upload.ts).
9. **Open in Files:** every "Open in Images/Documents" (file viewer, chat files, Home cards, task files, project pages)
   says "Open in Files" and lands on the matching tab with the file chosen.
10. **Search:** keep the two result groups (server search is per kind), both open Files. The Files app is found by
    "files", "images", "pictures", "documents".
11. **Home cards** keep ids `recent-images` / `recent-documents` and their saved flags; "All images" opens Files on
    the Images tab, "All documents" on All.
12. **Tour:** the library step says Files, covers `app:documents`; TOUR_VERSION bump.
13. **Help:** one page `help/files.md`; `help:images` and `help:documents` lead to it; What's new note; pictures.
14. **Project page Files tab:** the Documents / Images / Links switch becomes the same type tabs as the Files app.
    Plain: a project's Files tab and the Files app look the same.
15. (Phase 2) **One picker:** the library's own client box is replaced by the Working on picker's choices: **All
    clients**, each client and its projects (Client · Project), then **My personal files** and **Shared** places.
    Picking a client or project sets Working on; All clients turns Working on off; personal/shared leave Working on.
    Plain: one picker that works like the top-bar chip.
16. (Phase 2) **No extra lines:** "{project} only · Clear" and "Outside Working on · Back to" go; the picker says it.
17. (Phase 2) **All clients view:** every client and shared place (not personal), newest first, grouped by client in
    cards with Show more; Upload hidden there. New server listing `GET /api/library/all` (contract in phase 2).
18. (Phase 2) **One top row:** picker · search · Newest/A to Z · Grid/List · Upload, then type tabs with the count on
    the right; a narrow-width rule so Upload never wraps alone.

## Overseer decisions (pre-review, 2026-12-05) — these override the Team table above
O1 Alias at `openView`: `APP_ALIASES` in shell/apps.ts; store.tsx rewrites `app:images` → `app:documents` and calls
   `showFileType('image')`. (Unknown app ids fall back to Home today: App.tsx:115, ShellProvider.tsx:155, Rail.tsx:209.)
O2 Tab lives in `docsStore.format`, widened to FileType. `documents/store.ts` exports `showFileType(type: FileType)`.
   `openItem` sets the tab to `fileTypeOf(item)` instead of clearing to All (shared/store.ts:123).
O3 Delete imagesStore, ImagesSheet, images/ui.ts. images/search.ts keeps source id 'images' but uses docsStore.
O4 Files sheet + panel in apps/documents: FilesSheet.tsx, FilesPanel.tsx, spec FILES (id 'files'), panelLabel
   "File details"; the panel switches on current.kind; ImagesPanel becomes props-only ImageDetails.
O5 FILES.Item dispatches by fileTypeOf: IMAGES.Item, LINKS.Item (links/kind.tsx), else the document tile/row; the
   document tile gets its own class for its portrait ratio (library-shared.css:122 `.docs .img-tile` 3/4) so pictures
   stay landscape; the tab Seg must fit seven counted tabs (library-shared.css:46 max-width 560px).
O6 `layout` + `imageLayout` in docsStore; the sheet passes the one for the current tab.
O7 A saved 'images' Home shortcut still resolves (useHomeShortcuts.ts:12, home-layout.ts:53) labelled "Images",
   opening Files on Images; not offered (home-layout.ts:84). 'documents' reads "Files".
O8 Home "All images" → showFileType('image'); "All documents" → showFileType('all'); then openView.
O9 Help: alias map in client/src/help/library.ts byId: images, documents → files; rewrite related: lists; old What's
   new notes untouched; help/shots.json + scripts/help-demo updated.
O10 Order: B1 first; then B2 and B3 in parallel.
O11 (Phase 2) All clients is a scope constant in docsStore.scope that pickScope accepts (shared/library.ts:13);
   clearing Working on from the top bar moves Files to All clients unless on personal/shared (reverses store.ts:40).
SHOULD adopted: KindSpec gets `typeOf?(item)` defaulting to item.format, FILES passes fileTypeOf; fileTypeOf uses
`isLinkItem` (apps/links/words.ts:25); with a Working on project, data.ts loads both kinds (two calls, hidden summed);
selectionWords says "hidden by your search or tab"; GoTo.terms for images/pictures/documents; port ImagesApp selection
tests into Files tests; wording guard against "Open in Images/Documents".

### Final ownership
- **B1 (first):** all of client/src/apps/images/*, client/src/apps/documents/*, client/src/apps/shared/* (incl.
  upload.tsx, library.css, tests), client/src/apps/links/words.ts if needed, client/src/styles/library-shared.css.
- **B2 (after B1):** shell/apps.ts, store.tsx (openView alias), shell/useHomeShortcuts.ts, state/home-layout.ts,
  shell/contract.ts, FileViewer, ChatFiles, Home, TodoFiles, PageStage, Palette, search-sources, CustomiseHome,
  Rail tests, apps/projects/{ProjectActivity,ProjectMeetings,ProjectBusiness}.tsx, tour/*, client/src/help/*,
  help/*.md + help/shots.json + help/whats-new, scripts/help-demo*, scripts/help-shots.ts, scripts/wording.test.ts,
  docs/design-system.md + styles/design-system.test.ts, server/brain/library-upload.ts message, and all their tests.
- **B3 (after B1, beside B2):** apps/projects/ProjectFiles.tsx and the projects tests that cover it (ProjectFiles*,
  ProjectsFixes.test.tsx).

## Compatibility
Old shortcuts, help links, tour covers and `openLibraryItem('images', …)` keep working through the alias. No brain
files change. Backward compatibility first (memory).

## Team
| Role | Model | Owns |
|---|---|---|
| Overseer (UX + PM) | fable high | plan review, decisions, sign-off |
| B1 Files core | sonnet medium | apps/documents/*, apps/images/kind.tsx + ImagesPanel exports, apps/shared/{LibraryBrowser,data,store,library,words}.ts(x) |
| B2 Wiring + help | sonnet medium | shell/apps.ts, apps/shared/search.ts, apps/images/{ImagesSheet,search,store,ui}, FileViewer, ChatFiles, Home, TodoFiles, ProjectActivity/Meetings/Business, Palette, search-sources, shared/contract.ts shortcut offer list, help/context.ts, help/topics.ts, tour, help/*.md, design-system, server/brain/library-upload.ts message |
| B3 Project Files tab | sonnet medium | apps/projects/ProjectFiles.tsx (+ its tests) |
| Phase 2 B4 server | sonnet medium | server listing + shared contract + api.ts + tests |
| Phase 2 B5 picker | sonnet medium | apps/shared/parts.tsx, LibraryBrowser/data for All, library.css |
| Reviewers | opus high (correctness), sonnet medium (UI/a11y) | — |
No Opus builder: nothing on the hard list.

## Tests
B1: file-types.test.ts (typeOf/filter/count incl. links), Files app tabs + per-tab layout + selection + panel by kind.
B2: alias opens Files on Images tab; old 'images' shortcut parses and opens; search hits open Files; tour test.
B3: project Files tabs. B4: listing route (scopes, no personal, newest first, cap). B5: picker sets/clears Working on.

## Review outcomes (2026-12-05)
- Overseer pre-review: 8 blocking (alias at openView, legacy shortcut resolution, help aliases, ownership overlaps,
  image tile ratio, unowned files, tour covers) — all folded into O1–O11 before building.
- Correctness (Opus): no blockers. Fixed: restricted-project test for Library.all(); reload with Working on off opens
  All clients; link rows keep Delete on a project's All tab. Fix-round recheck: kept All clients choice dropped when
  only personal files exist (fixed, tested).
- UI/a11y (Sonnet): fixed toolbar wrap at 920px (search shrinks; hint "Search by name"), picture rows' date column,
  seven tabs scroll under 640px. Help length finding dropped (help test passes).
- Overseer sign-off: signed off, no blockers. Its three follow-ups, done the same day at Ian's request: the link
  row's tick is now first in the row (no CSS order), so keyboard order matches the screen; the personal-project edge
  did not reproduce (Files goes to your own files on switch and on load; pinned by tests); the picker's "All clients"
  is now "All work", the chip's word for the same state.
