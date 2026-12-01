# Project links

Date: 2026-12-01 · Size: L (two releases) · Branch: `project-links` · Explainer: none (Ian: no)

## Objective

People can save web addresses in a project under a name they type (for example "Weightmans: Umbraco staging
login" for `https://app-weightmans-umbraco-prod-slot-staging.azurewebsites.net/umbraco/login`), see them on
the project's Files tab under a new **Links** switch, and open or copy them in one click. R2 then suggests the
links found in a project's chats, for the person to tick.

## User decisions (fixed)

- Storage: one small link file per link, saved by the `tdsapp-files` brain skill, on the claude.ai link card
  template (Ian, 2026-12-01).
- Chats **suggest** links; nothing is added without the person ticking it (Ian, 2026-12-01).
- Client-wide links: R1 or R2, either is fine (Ian). Planned for R2.
- Land through a PR per release; base `main`.

## Decisions (R1)

1. **Skill action `add-link` in `tdsapp-files` 0.5**, capability `files-link-v1`. Input `{url, path, title,
   type?, note?, via?, by_name?}`. Same target rule as `add-artifact` (`clients/<c>/projects/<p>/files/<name>.html`
   or `personal/projects/<p>/files/<name>.html`, project card must exist, never overwrites, logs as `add`). It
   re-checks the address with its own copy of `cleanLinkUrl` (same vectors file as the app) and writes
   `linkCard`: an inline-CSS, script-free page with an "Open link" button. Every 0.4 action is unchanged.
   Plain: links are saved by the same brain skill and in the same folder as other project files.
2. **The link file's tags** (`shared/links.ts`, `linkMetaBlock`): straight after the doctype,
   `<meta name="tds-link-source" content="URL">\n<meta name="tds-link-added" content="YYYY-MM-DD">\n
   <meta name="tds-link-type" content="TYPE">\n`. The URL is attribute-escaped (`&` → `&amp;` etc.); the
   reader decodes those five entities only, then re-runs `cleanLinkUrl` and drops anything that fails.
   Byte-identical block in the skill's `.cjs`.
   Plain: the address lives inside the file, so search, bin and restore work as they do for documents.
3. **Address rules, `cleanLinkUrl`** (pure, shared, vectors in `shared/links-vectors.json` used by both the app
   and the skill tests): trim; at most 2,048 characters; parses with `URL`; `https:` or `http:` only (http gives
   the warning "This link isn't secure (http)." but is allowed); no `user:pass@`; host not `localhost`, `*.localhost`,
   `127.0.0.0/8`, `[::1]`, `0.0.0.0`; no control characters or spaces; refuses query parameters that look like secrets
   (names, case-insensitive: `sig`, `signature`, `token`, `access_token`, `id_token`, `refresh_token`,
   `code`, `key`, `apikey`, `api_key`, `password`, `pwd`, `pass`, `secret`, `client_secret`, `auth`,
   `session`, `sessionid`, `x-amz-signature`, `x-amz-credential`, `x-goog-signature`, `sv` together with `sig`)
   and the same names in the fragment's `a=b` pairs. Returns the WHATWG `href` (fragment kept). claude.ai artifact
   addresses return `{ok:false, reason:'artifact'}`.
   Plain: only ordinary web links are stored; links with a password or key in them are turned away.
4. **Types**: `live | staging | cms | analytics | design | docs | other`, labels "Live site", "Staging",
   "CMS or admin", "Analytics", "Design", "Docs", "Other". `guessLinkType(url)` suggests one (first match wins:
   design hosts → analytics hosts → docs hosts → staging words in the host (`staging`, `stage`, `uat`, `dev`,
   `test`, `preview`, `sandbox`, `slot`) → CMS paths (`/umbraco`, `/wp-admin`, `/wp-login.php`, `/admin`,
   `/ghost`, `/sitecore`, `/user/login`) → `other`). The person can change it. `isLoginLink(url)` (path has
   `login`, `signin`, `sign-in`, `wp-login`, or is one of the CMS paths) adds a "Login page" note in the UI; not stored.
   Plain: the example link comes up as Staging with a "Login page" note, and the person can change it.
5. **Server**: `server/brain/project-link.ts` copies `project-artifact.ts` (same refusals: archived, no card,
   legacy); `POST /api/projects/link` `{key, url, title, type?, note?}` → `{path, url}`; the route builds the target
   path; a list flag `canAddLink` set by `withArtifactFlag` when the skill lists `files-link-v1`. Title 1-200,
   note ≤ 300. Duplicate: if the project already has a link file with the same cleaned URL, 409 `exists` with
   "Already in this project as “<name>”." No outbound request.
   Plain: the app never visits the website; it only saves what was typed.
6. **Library**: `library.ts` reads `linkSource` from html heads exactly where it reads `artifactSource` (same
   size limit, same cache-by-version), and `LibraryItem` gains optional `link?: LinkSource`. Older servers never
   send it.
7. **Files tab**: the Kind switch becomes **Documents · Images · Links** (with counts). Links = document items with
   `link`; Documents leaves them out. A LINKS `KindSpec` shows rows: name, domain, type, "Login page" note, added
   date; each row's main action opens the address in a new tab (`noopener noreferrer`), with **Copy link** and the
   usual bin. Grid layout and format filter are hidden for links. The Documents app shows link files as documents
   with "Link to <domain>" (no size), and the file viewer gets an **Open link** button, as for claude.ai link cards.
8. **Add link form** (`AddLinkForm.tsx`, on `AddArtifactForm`): Address, Name (required), Type (Seg or select,
   pre-filled from `guessLinkType`, re-guessed while the person hasn't changed it), Note (optional). The address is
   checked as it's typed out (on blur and submit) with `cleanLinkUrl`. A claude.ai artifact address in it is sent to
   the existing `projectArtifact` route, so one **Add link** button covers both; the old **Add a claude.ai page**
   button stays only when the skill has `files-artifact-v1` but not `files-link-v1`.
   Plain: one button adds any link, including claude.ai pages.
9. **Copy**: UK English; errors say what to do. Secret refusal: "This link has a password or key in it. Save the
   page address without it." Login note: "Login page. Keep passwords in the password manager, not here."
10. **Backward compatibility**: an older app shows a link file as an HTML document whose page has an Open link button.
    An older skill answers `unknown action`, so the app hides **Add link**. `add-artifact` and every other action are
    unchanged.
11. **Help and release**: `help/project-links.md` (help standard), topic entry, a screenshot, a What's new note,
    and a `feat(projects)` commit (minor bump). Brain copy of `tdsapp-files` 0.5 is done after merge with Ian's yes,
    diffing the brain's copy first.


## Pre-review changes (overseer + security expert, 2026-12-01). These override the decisions above.

**Overseer rulings:** (1) one **Add link** button; a claude.ai address hides Type, shows "claude.ai page" and sends
the note as `description` to the existing `projectArtifact` route; the old button stays only without `files-link-v1`.
(2) claude.ai link cards (`artifact.kind === 'link'`) appear under Links; copies stay in Documents. (3) A Links row's
main action is a real `<a target=_blank rel="noopener noreferrer" data-open-id>` with hidden "(opens in a new tab)",
plus a Copy link icon button and the bin; no viewer from the row. (4) Types: add `ads` ("Ads") and `hosting`
("Hosting or domain"); Type is a `<select>`, shown as a meta word; no grouping. (5) Client-wide links: R2.
(6) Secret links are refused outright. (7) Duplicate → 409 `exists`. (8) `projectFiles` stays `image | document`;
the split is client-side.

- **B1 Name and note stored**: the block gains `tds-link-title` and `tds-link-note` (note line only when non-empty);
  `LinkSource` gains `title` and `note`. Rows, viewer and the 409 message use `link.title`.
- **B2 Bin + layout**: Builder B owns `client/src/apps/shared/LibraryBrowser.tsx`: a KindSpec opt-out for the Layout
  switch and format filter, and when `takeOut` returns null for an item, fall back to the bin (`canDelete`). Links rows
  get the bin when the item can be deleted.
- **B3 Names**: `ProjectWebLinkRequest`, `ProjectWebLinkResponse`, `ROUTES.projectWebLink = '/api/projects/web-link'`,
  `api.projectWebLink`, list flag `canAddWebLink`. Builder A owns `server/brain/index.ts` wiring and the route-list entry.
- **Sec S1 Secret rule**: read params with `URLSearchParams`, names lower-cased and trimmed, also bracket keys
  (`auth[token]` → check `token` part). Refuse names *containing* `token|secret|passw|pwd|signature|credential|apikey|api_key|api-key|session|sessid|auth`
  or *equal to* `sig|key|code|otp|pw|sid|ticket|assertion|samlresponse|jwt|hmac|rlkey|googleaccessid`. Fragment: split
  on `?&;/` and check `a=b` names the same way. `;jsessionid=` in the path is refused. Values: refuse JWT-like
  (`eyJ[\w-]+\.[\w-]+\.`), `AKIA|ASIA[0-9A-Z]{16}`, `ghp_|gho_|github_pat_`, `xox[abpr]-`, `sk_live_`, `AIza[\w-]{35}`.
  Webhook hosts: `hooks.slack.com`, `discord.com/api/webhooks`, `discordapp.com/api/webhooks`, `*.webhook.office.com`
  are refused. Each case is a vector in `shared/links-vectors.json`.
- **Sec S2 / N4 Reader**: `linkSource` accepts only the exact block at `linkScriptOffset(html)` (shared/page-links.ts),
  decodes `&(amp|lt|gt|quot|#39);` in one pass, re-runs `cleanLinkUrl` on the URL, and `library.ts` sets `link` only
  for files whose path matches `*/projects/*/files/*.html` (export `isLinkFilePath(rel)`).
- **Sec S3 Skill output**: `href` and every attribute value escaped with `escapeHtml`; the card body prints the address
  as text too; `type` must be slug-shaped (`^[a-z][a-z0-9-]{0,31}# Project links

Date: 2026-12-01 · Size: L (two releases) · Branch: `project-links` · Explainer: none (Ian: no)

## Objective

People can save web addresses in a project under a name they type (for example "Weightmans: Umbraco staging
login" for `https://app-weightmans-umbraco-prod-slot-staging.azurewebsites.net/umbraco/login`), see them on
the project's Files tab under a new **Links** switch, and open or copy them in one click. R2 then suggests the
links found in a project's chats, for the person to tick.

## User decisions (fixed)

- Storage: one small link file per link, saved by the `tdsapp-files` brain skill, on the claude.ai link card
  template (Ian, 2026-12-01).
- Chats **suggest** links; nothing is added without the person ticking it (Ian, 2026-12-01).
- Client-wide links: R1 or R2, either is fine (Ian). Planned for R2.
- Land through a PR per release; base `main`.

## Decisions (R1)

1. **Skill action `add-link` in `tdsapp-files` 0.5**, capability `files-link-v1`. Input `{url, path, title,
   type?, note?, via?, by_name?}`. Same target rule as `add-artifact` (`clients/<c>/projects/<p>/files/<name>.html`
   or `personal/projects/<p>/files/<name>.html`, project card must exist, never overwrites, logs as `add`). It
   re-checks the address with its own copy of `cleanLinkUrl` (same vectors file as the app) and writes
   `linkCard`: an inline-CSS, script-free page with an "Open link" button. Every 0.4 action is unchanged.
   Plain: links are saved by the same brain skill and in the same folder as other project files.
2. **The link file's tags** (`shared/links.ts`, `linkMetaBlock`): straight after the doctype,
   `<meta name="tds-link-source" content="URL">\n<meta name="tds-link-added" content="YYYY-MM-DD">\n
   <meta name="tds-link-type" content="TYPE">\n`. The URL is attribute-escaped (`&` → `&amp;` etc.); the
   reader decodes those five entities only, then re-runs `cleanLinkUrl` and drops anything that fails.
   Byte-identical block in the skill's `.cjs`.
   Plain: the address lives inside the file, so search, bin and restore work as they do for documents.
3. **Address rules, `cleanLinkUrl`** (pure, shared, vectors in `shared/links-vectors.json` used by both the app
   and the skill tests): trim; at most 2,048 characters; parses with `URL`; `https:` or `http:` only (http gives
   the warning "This link isn't secure (http)." but is allowed); no `user:pass@`; host not `localhost`, `*.localhost`,
   `127.0.0.0/8`, `[::1]`, `0.0.0.0`; no control characters or spaces; refuses query parameters that look like secrets
   (names, case-insensitive: `sig`, `signature`, `token`, `access_token`, `id_token`, `refresh_token`,
   `code`, `key`, `apikey`, `api_key`, `password`, `pwd`, `pass`, `secret`, `client_secret`, `auth`,
   `session`, `sessionid`, `x-amz-signature`, `x-amz-credential`, `x-goog-signature`, `sv` together with `sig`)
   and the same names in the fragment's `a=b` pairs. Returns the WHATWG `href` (fragment kept). claude.ai artifact
   addresses return `{ok:false, reason:'artifact'}`.
   Plain: only ordinary web links are stored; links with a password or key in them are turned away.
4. **Types**: `live | staging | cms | analytics | design | docs | other`, labels "Live site", "Staging",
   "CMS or admin", "Analytics", "Design", "Docs", "Other". `guessLinkType(url)` suggests one (first match wins:
   design hosts → analytics hosts → docs hosts → staging words in the host (`staging`, `stage`, `uat`, `dev`,
   `test`, `preview`, `sandbox`, `slot`) → CMS paths (`/umbraco`, `/wp-admin`, `/wp-login.php`, `/admin`,
   `/ghost`, `/sitecore`, `/user/login`) → `other`). The person can change it. `isLoginLink(url)` (path has
   `login`, `signin`, `sign-in`, `wp-login`, or is one of the CMS paths) adds a "Login page" note in the UI; not stored.
   Plain: the example link comes up as Staging with a "Login page" note, and the person can change it.
5. **Server**: `server/brain/project-link.ts` copies `project-artifact.ts` (same refusals: archived, no card,
   legacy); `POST /api/projects/link` `{key, url, title, type?, note?}` → `{path, url}`; the route builds the target
   path; a list flag `canAddLink` set by `withArtifactFlag` when the skill lists `files-link-v1`. Title 1-200,
   note ≤ 300. Duplicate: if the project already has a link file with the same cleaned URL, 409 `exists` with
   "Already in this project as “<name>”." No outbound request.
   Plain: the app never visits the website; it only saves what was typed.
6. **Library**: `library.ts` reads `linkSource` from html heads exactly where it reads `artifactSource` (same
   size limit, same cache-by-version), and `LibraryItem` gains optional `link?: LinkSource`. Older servers never
   send it.
7. **Files tab**: the Kind switch becomes **Documents · Images · Links** (with counts). Links = document items with
   `link`; Documents leaves them out. A LINKS `KindSpec` shows rows: name, domain, type, "Login page" note, added
   date; each row's main action opens the address in a new tab (`noopener noreferrer`), with **Copy link** and the
   usual bin. Grid layout and format filter are hidden for links. The Documents app shows link files as documents
   with "Link to <domain>" (no size), and the file viewer gets an **Open link** button, as for claude.ai link cards.
8. **Add link form** (`AddLinkForm.tsx`, on `AddArtifactForm`): Address, Name (required), Type (Seg or select,
   pre-filled from `guessLinkType`, re-guessed while the person hasn't changed it), Note (optional). The address is
   checked as it's typed out (on blur and submit) with `cleanLinkUrl`. A claude.ai artifact address in it is sent to
   the existing `projectArtifact` route, so one **Add link** button covers both; the old **Add a claude.ai page**
   button stays only when the skill has `files-artifact-v1` but not `files-link-v1`.
   Plain: one button adds any link, including claude.ai pages.
9. **Copy**: UK English; errors say what to do. Secret refusal: "This link has a password or key in it. Save the
   page address without it." Login note: "Login page. Keep passwords in the password manager, not here."
10. **Backward compatibility**: an older app shows a link file as an HTML document whose page has an Open link button.
    An older skill answers `unknown action`, so the app hides **Add link**. `add-artifact` and every other action are
    unchanged.
11. **Help and release**: `help/project-links.md` (help standard), topic entry, a screenshot, a What's new note,
    and a `feat(projects)` commit (minor bump). Brain copy of `tdsapp-files` 0.5 is done after merge with Ian's yes,
    diffing the brain's copy first.

, stored as given, read as `other` if unknown);
  a test asserts the card's `href` passes `openableLink` (shared/page-links.ts) for every good vector.
- **Sec S4 / Overseer S1 Re-check**: cache load re-runs `cleanLinkUrl` on stored `link` (drop it if it fails);
  re-read when `known?.link === undefined`; client `validLink(link)` before any `href`.
- **Sec N1**: the form shows "Opens <domain>" under Address once valid (`linkDomain` keeps punycode).
- **Sec N2/N3**: local hosts use `isLoopbackHost` (shared/page-links.ts); the 2,048 limit applies to the input and to the
  final `href`.
- **Overseer S3**: `guessLinkType` matches whole host labels split on `.` and `-`.
- **Overseer S4**: Documents count and `onlyImages` leave link items out; Links passes `hiddenLinks: 0`; UI copy never
  calls these "linked" (that word means library files added to a project).
- **Overseer S5**: Builder B also owns `client/src/apps/documents/DocumentsPanel.tsx` (Source line + Open link),
  `help/projects.md`, `help/pages-claude-makes.md` (old button name).
- **Overseer S6**: the Note field always shows the helper "Don't put passwords here."
- **Nice**: slug fallback `link`.

## R2 (next PR, outline only)

- **Chat link suggestions**: when a chat on a project has links (from the person's messages and Claude's replies;
  not tool results or web search), a "Links in this chat (N)" strip offers them, each with `guessLinkType` and a
  suggested name; tick and **Add to project** runs `add-link` (`via: chat`). Save to project's draft gains a ticked
  Links section. Skips: artifacts, localhost, links already saved, anything `cleanLinkUrl` refuses.
- **Client-wide links** under `clients/<client>/files/`, shown on every project of that client.

## Contract

`docs/plans/2026-12-01-project-links-contract.ts`

## Team and file ownership (R1)

| Role | Agent and model | Why this model | Owns (files) |
|---|---|---|---|
| Overseer | `overseer`, fable | plan critique and sign-off | (read-only) |
| Security expert | `expert`, opus | gate: user-typed addresses stored and opened | (read-only) |
| Builder A (brain + server) | `builder`, sonnet | default | `shared/links.ts`, `shared/links.test.ts`, `shared/links-vectors.json`, `brain-skills/tdsapp-files/**`, `server/brain/files-skill.ts`(+test), `server/brain/project-link.ts`(+test), `server/brain/library.ts`(+test), `server/http/routes.ts`, `server/http/project-link-routes.test.ts`, `shared/contract.ts`, `shared/projects-contract.ts`, `server/brain/index.ts` |
| Builder B (client + help) | `builder`, sonnet | default; UI | `client/src/api.ts`, `client/src/apps/projects/ProjectFiles.tsx`, `ProjectPage.tsx`, `AddLinkForm.tsx`(+test), `client/src/apps/links/kind.tsx`, `client/src/apps/documents/kind.tsx`, `client/src/apps/documents/DocumentsPanel.tsx`, `client/src/apps/shared/LibraryBrowser.tsx`, `help/projects.md`, `help/pages-claude-makes.md`, `client/src/shell/FileViewer.tsx`, `client/src/styles/projects.css`, their tests, `help/project-links.md`, `client/src/help/topics.ts`, What's new |
| Reviewers | correctness (opus), security (opus), UI (sonnet) | lenses | (read-only) |

Builder B builds against the contract; it imports `shared/links.ts` only through the signatures there.

## Tests

| Test file | Proves | Owner |
|---|---|---|
| `shared/links.test.ts` | every vector in `links-vectors.json` (good, http warning, user:pass, localhost, secrets in query and fragment, SAS, artifact, javascript:, data:, too long, spaces); `linkSource` round-trips `linkMetaBlock`, decodes `&amp;`, drops a bad URL, unknown type → `other`, bad date → null; `guessLinkType` on the Weightmans example → staging, `isLoginLink` → true | A |
| `brain-skills/tdsapp-files/scripts/tdsapp-files.test.ts` | `add-link` writes the block once, escapes title/note, no `<script>`, refuses what `cleanLinkUrl` refuses (same vectors), target rule, no card → refused, never overwrites, `capabilities` lists `files-link-v1`, `add-artifact` unchanged | A |
| `server/brain/library.test.ts` | a link file gets `link`; runs the real `add-link` and reads it back | A |
| `server/http/project-link-routes.test.ts` | through `checkRequest`: bad address / secret / empty title → 400; archived, no-card, legacy refused; missing capability → 403; duplicate → 409; good input runs `add-link` with the server-built path | A |
| `client/src/apps/projects/AddLinkForm.test.tsx` | type guessed then kept once changed; secret refusal shown; claude.ai address goes to `projectArtifact`; required name | B |
| `ProjectFiles` test | Links switch counts and filters; Documents leaves link files out | B |

## Gates

- [ ] Type-check · [ ] Tests · [ ] Lint · [ ] Build (port 3515)
- [ ] No unintended large deletions: `git diff origin/main --numstat | awk '$2 > 40'`
- [ ] Domain gates: security (Opus expert), UX/UI expert sign-off
- [ ] Browser check (Playwright, demo mode): add the Weightmans example, see it under Links, open, copy, bin

## Review outcomes

- **Security pre-review (Opus expert):** 0 blocking, 4 should (secret list, anchored reader, escaping, re-check on load), 4 nice. All folded into "Pre-review changes" and built.
- **Overseer pre-review (Fable):** 3 blocking (typed name lost, no bin on Files tab, `ProjectLinkRequest` name clash), 6 should. All folded in.
- **Correctness review (Opus):** 2 confirmed, fixed: rows showed the slug title (server `itemFor` now uses `link.title`, test fails without it); Grid layout could stick on Links (layout forced to list). 0 dropped.
- **Security review (Opus):** 1 confirmed, fixed: webhook variants (Discord versioned path and subdomains, trailing-dot hosts) got through; both copies fixed, 6 vectors added (fail without the fix). 0 dropped.
- **UI/copy review (Sonnet):** 2 confirmed, fixed: hint punctuation; a leftover search hid a just-added link. What's new now names the button change.
- **UX/UI gate (Sonnet):** 4 should, fixed: bin said "Delete file" on links ("Delete link" via `KindSpec.noun`); copy button reused the link glyph (new `copy` icon); "In the project folder" heading → "Saved links"; screenshots re-taken. Nice items left: "Address" vs "Link" wording in the old claude.ai form; narrow-width check of the three tab-row buttons.
- **Found in the browser check:** the domain was capitalised by `.line-meta::first-letter` (overridden for link rows).
- **Gates:** tsc clean, biome clean, 8,663 of 8,664 tests pass; the one failure (`tdsapp-ads` brain-hash drift) fails the same on `main`. No large deletions. Playwright on the demo app: the Weightmans example comes up as Staging with the login note, saves under its typed name, opens with `noopener`, copies; a SAS link is refused.
- **Overseer sign-off:** signed off, no blockers.
- **After merge:** copy `tdsapp-files` 0.5 into the brain (diff the brain's copy first, Ian's yes). R2: chat link suggestions, client-wide links.
