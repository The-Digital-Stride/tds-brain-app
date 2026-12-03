# Edit project links

Date: 2026-12-02 · Size: L (one release) · Branch: `edit-project-links` · Explainer: none (Ian: no)

## Objective

A link saved in a project (a web link from **Add link**, or a claude.ai page link card) can be changed after it is
added: its address, name, type (web links) and note or description. Today the only way is to bin it and add it again.

## User decisions (fixed, Ian 2026-12-02)

- Both kinds are editable: web links (`tds-link-*` files) and claude.ai link cards (`tds-artifact-kind` `link`).
  Copied claude.ai pages (`kind: copy`) are not.
- Anyone who may add a link may edit one (same rule as Add link).
- The brain copy of `tdsapp-files` 0.6 is done after merge, with the brain's copy diffed first.
- No explainer. Land through a PR; base `main`.

## Decisions

1. **Skill action `edit-link` in `tdsapp-files` 0.6**, capability `files-link-edit-v1`. Input
   `{path, expect, url, title, type?, note?, description?, via?, by_name?}`. `expect` is required. The path must pass
   `artifactTargetOf` (project `files/*.html`), exist as a regular file (no symlink, real path inside the brain),
   pass the scope's git rule, and its project must still have `project.md`. The file must be at most 64 KB and be
   one of: (a) a web link page (the exact `linkMetaBlock` at `metaOffset`, its address passing `cleanLinkUrl`), or
   (b) a claude.ai link card (`tds-artifact-source` + `tds-artifact-kind` `link`). Anything else: `not-allowed`.
   The kind can't change: (a) needs a `url` that passes `cleanLinkUrl` and (b) one that passes `cleanArtifactUrl`,
   otherwise `bad-request`. The page is rebuilt from the same template as `add-link` / `add-artifact` (link card),
   keeping the original `added` / `copied` date (today when unreadable). Same path: the file name never changes.
   Written with a temp file + `renameSync` over the old one after re-checking `expect` (`changed` when it differs).
   Client scope logs an `edit` line. Reply `{ok, action:'edit-link', path, url, kind:'web'|'card'}`.
   Plain: the brain skill rewrites the link's small file in place; the app still never writes brain files.
2. **Reading a card's description**: pure `linkCardDescription(html)` in `shared/pages.ts` reads the description
   paragraph from the skill's exact link-card template (`<h1>…</h1>\n<p>DESC</p>\n<p class="muted">This page lives
   on claude.ai`), decoding the five entities; '' when absent or not matching. `library.ts` sets
   `artifact.description` (optional) for `kind: 'link'` only. Older servers never send it.
   Plain: the edit form starts with the card's current description filled in.
3. **Server**: `ProjectLinkService.canEdit(identity)` (files skill roles + `files-link-edit-v1`) and
   `edit(card, req, identity)`. `POST ROUTES.projectLinkEdit = '/api/projects/link-edit'`, body exactly
   `{key, path, expect, url, title, type?, note?}`. The route: project found (404), `artifactRefusal` (403 words
   "Links can't be changed in an archived project." etc.), `canChange` and `canEdit` (403), `path` must equal
   `${card.folder}/files/<name>.html` with no further `/` and pass `isLinkFilePath` (400). URL: `cleanLinkUrl`
   ok → web; refusal `artifact` → `cleanArtifactUrl` → card (note sent as `description`); else 400 with
   `linkRefusalWords`. Duplicate: another link file (different path) with the same address → 409 `exists`.
   `changed` → 409 "This link changed since you opened it. Close the form and try again." Kind mismatch → 400
   "A claude.ai page and a web link can't be swapped. Add the new address as a new link." List flag `canEditLink`
   (set in `withArtifactFlag`). No outbound request.
4. **Files tab**: Links rows get an **Edit** icon button (pencil, `aria-label="Edit link: <name>"`, tip "Edit link")
   before Copy, when `canEditLink`, the project is editable, the item has a `version` and its path is in the
   project's own folder (not linked in from the library). It opens the link form in edit mode where Add link opens.
5. **Form**: `AddLinkForm` gains an optional `editing` prop (`{path, version, url, title, type?, note}`): fields
   pre-filled, Type not re-guessed, heading/aria "Edit link", button **Save changes**, Cancel asks only when changed;
   a card keeps Type hidden. Submit goes to `api.projectLinkEdit`; 409 `changed` shows the message (not under
   Address); on success the page says "<name> saved." and the list reloads.
6. **Backward compatibility**: an older skill has no `files-link-edit-v1`, so no Edit buttons. The rewritten file is
   byte-for-byte what `add-link` / `add-artifact` would write for those values and date, so older apps read it.
   Every 0.5 action is unchanged.
7. **Help and release**: `help/project-links.md` gains "Change a link", a What's new note, picture; `feat(projects)`.

## Pre-review changes (overseer, 2026-12-02). These override the decisions above.

- **B1** `linkCardFields(html)` (shared/pages.ts) returns `{title, description}` for a card; `library.ts` sets both on
  `artifact` for `kind: 'link'`, and a card's row title is `artifact.title` (it was the file name). Plain: a renamed
  card shows its new name.
- **B2** `cleanArtifact` keeps `title`/`description`; a cached `link`-kind entry with no `title` is read again. Edit
  shows on a card only when `artifact.title` is a string. Plain: saving never wipes a description the form didn't see.
- **B3** The skill parses the file's fields, rebuilds it with `webLinkCard` / `linkCard` and requires the rebuild to equal
  the file's bytes; otherwise `not-allowed` ("changed outside the app; bin it and add it again").
- Description pattern anchored on tags (`</h1>\n(<p>…</p>\n)?<p class="muted">`); vectors in
  `shared/link-card-vectors.json`, used by the shared and skill tests.
- Duplicate check only when the address changed, excluding the link's own path (`deps.links` returns paths).
- Route finds the item in `library.projectFiles(card,'document')` by path (404 when not there).
- Form branches on `ApiFailure.code` (`exists` vs `changed`); reloads the list on `changed`.
- Skill refuses while `syncBusy`; `logFileFor` before the write.
- Client: Edit only for `${card.folder}/files/<name>.html`.
- Nice: `type` absent keeps the saved type (an unknown slug survives); the form sends `type` only when changed.
- Rulings: template parsing OK; temp + rename OK (two-Mac clash goes into the open clash test); no rename;
  Edit · Copy · bin order; form in the existing `.tray.lib-tray`, keyed by path, focus to Address, focus back to the
  row's Edit button on close/save, row Edit buttons `aria-disabled` while a tray form is open, heading "Edit link".

## Contract

`docs/plans/2026-12-02-edit-project-links-contract.ts`.

## Team

| Role | Who | Model |
|---|---|---|
| Overseer | overseer | fable high |
| Skill `edit-link` + tests, server service/route/library + tests, shared helpers | lead | opus (data integrity: in-place rewrite) |
| Client: row Edit button, form edit mode, ProjectFiles/ProjectPage wiring, client tests, help | builder | sonnet medium |
| Reviewers | correctness (opus high), security (opus high), UI/a11y (sonnet medium) | |

## Tests

- Skill: edit web link (all fields, keeps added date, same path), edit card (title/description/url), `changed`,
  missing `expect`, kind swap refused, copy refused, non-link html refused, symlink refused, file outside project
  shape refused, ignored-file rule, `capabilities` lists the new feature, 0.5 actions unchanged.
- Shared: `linkCardDescription` vectors (with/without description, escaped text, foreign html).
- Server: route parse (extra keys, bad path, other project's path, `../`), 403/404/409 paths, flag.
- Client: Edit button shown/hidden rules, prefill, Save sends the edit request, 409 message, Cancel ask.

## Gates

`pnpm check`; numstat deletion scan; browser check in demo mode on the worktree port.

## Review outcomes

- Overseer pre-review: 3 blocking (card name source, stale card cache, loose skill check), 6 should, 2 nice: all adopted.
- Security reviewer (opus): no findings.
- UI reviewer (sonnet): help page had dropped two still-true bullets: restored.
- Correctness reviewer (opus): Add link / Add files silently closed an edit form with changes: fixed (page holds both
  buttons while an edit is open; test fails without the fix).
- Lead: help picture lacked Edit (shot seeder had no projects skill): seeder fixed, Edit button got `link-edit`,
  callout 2 moved to Edit.
- Browser check (demo mode, real skill 0.6): web link and card edited in place, dates kept, `edit` log lines, focus
  back to the row, kind swap refused, discard confirm works.
- Overseer sign-off: no blockers. Watch: diff the brain's tdsapp-files before copying 0.6; card template changes must
  update `linkCardFields`, the skill's `CARD_BODY` and the vectors together; add a two-Mac edit to the clash test.
- Known unrelated failure: `tdsapp-ads` drift test against the live brain (fails on main too).
