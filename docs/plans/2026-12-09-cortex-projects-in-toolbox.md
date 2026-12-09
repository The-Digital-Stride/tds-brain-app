# Cortex projects in Toolbox

Date: 2026-12-09 · Size: L · Branch: `cortex-projects-in-toolbox` (this repo and Toolbox) · Explainer: after completion

## Objective

A project made in Cortex can be booked to straight away. Today the Work item list in My day and Log time shows
only what Toolbox mirrors from monday, so a Cortex-only project (the report: a project made in Cortex) has nothing to pick, and
a timer run on it saves an entry with no work item and no sign of the project.

## Facts checked (2026-12-09)

- Toolbox work items already carry `cortexKey` (`client/project`), unique when set. None of the 496 listed items has one.
- Toolbox can already create a work item (`POST /api/time/work-items`) and link a key to one
  (`PATCH /api/time/work-items/<id>`), but only for an admin's browser session from Toolbox's own origin, and no
  screen calls either. Cortex's time token cannot.
- Every time-token holder is a Toolbox admin or super-admin today (`canUseTimeTool`).
- Cortex's `assign` (`server/time/links.ts`) already uses a work item whose `cortexKey` is the chat's project.
  The timer start and the Log time form do not: they look only at this Mac's remembered links.
- `addEntry` (`server/time/changes.ts`) always writes `place: null`, so timer and Log time entries forget their
  project. Chat entries keep theirs.
- Remembered links live in `<dataDir>/time/links.json` on one Mac.
- Toolbox's hourly monday sync acts only on items with a monday reference (`isOpenMonday`), so an item made from
  Cortex is left alone.
- A Toolbox item holds one `cortexKey`, so one work item can stand for one Cortex project only.
- My day, Log time and the timer are for owners and scouts (`TIME_ROLES`).

## User decisions (fixed)

- Merge the two lists in Toolbox: Toolbox holds the work item for a Cortex project (Ian, 2026-12-09).
- Only owners and scouts add or link. Restricted and personal projects are never sent to Toolbox.
- The overseer makes the remaining product and design decisions. An explainer follows completion.
- Lands through pull requests; nothing is merged or deployed without Ian.

## Decisions (as ruled at the overseer's pre-review, 2026-12-09)

1. **One new Toolbox route, `POST /api/time/cortex-projects`: token only, create only.** The existing create
   route accepts a monday reference and a client id, which a token must never set, so it is left alone.
   Plain: Cortex gets one narrow door into Toolbox that can only add a project.
2. **Create is safe to repeat.** A key that already has an open item answers that item with `created: false`; a
   closed or merged one is refused (409) with a plain message. Built on Toolbox's own `readWorkItemInput` and
   `createWorkItem`, so a name is checked one way only.
   Plain: pressing Add twice never makes two work items.
3. **Kind is `internal` when the project's client is `INTERNAL_CLIENT`, else `project`.** Cortex's server decides.
   Plain: the agency's own projects aren't billable by default.
4. **The client is matched by name, exactly and uniquely, in code** against Toolbox's active clients (never a
   database pattern built from the name sent). No match: no client, the success message says so, and an admin
   sets it on Toolbox's Work items page.
   Plain: the project lands under its client's heading without anyone picking the client.
5. **The name is the project's title only, read from the brain by Cortex's server.** The browser sends just the
   project key.
   Plain: nobody can add a work item under a made-up name.
6. **Restricted and personal projects are refused by Cortex's server**, failing closed when the card can't be read.
   Plain: a hidden project's name never leaves the Mac.
7. **Only Add is shared. Picking an existing work item stays remembered on this Mac, as now.** A Toolbox item
   holds one key and retainers are per service, so a shared link would send everyone's time on a client's
   project to whichever retainer one person picked first, marked as certain.
   Plain: "it's this monday item" stays your own choice on your Mac; only Add is for everyone.
8. **No unlink.** A wrong Add is undone in Toolbox by an admin, with the existing merge (which moves the time and
   the key) or archive.
   Plain: a wrong add is fixed on Toolbox's Work items pages.
9. **Timer and Log time entries keep their project** (`DraftEntry.place`), so the row names it and the entry panel
   offers "Remember for". Older drafts read as before.
   Plain: your timer entry says which project it was for.
10. **"Remember for" and the fill-in never touch an entry whose certainty is `manual`** (pre-review blocker).
    A Log time or timer entry picked in the form has no edit recorded, so without this, ticking "Remember for"
    on one entry would silently re-point it.
    Plain: time you logged to a work item you chose stays there.
11. **The timer start and the Log time form use a keyed work item** when this Mac remembers nothing for the
    project. This Mac's remembered link still wins.
    Plain: once a project is in Toolbox, everyone's timer on it books to it without picking.
12. **Unassigned entries fill in later**, only when all of these hold: the entry has a project, certainty
    `unassigned`, no work item, no work item edit, not deleted, the day's `revision === 0` (checked inside the
    function, because Refresh also runs on confirmed days), and the match is at project level (this Mac's link
    for the project, or a keyed item), never the client-level suggestion. No change is recorded. None chosen in
    the form means "choose later", so it fills; None set in My day is an edit and stays.
    Plain: untouched entries fill in by themselves; ones you cleared don't.
13. **"Add to Toolbox" is offered in the Log time and Start timer form and in an entry's panel in My day**, with
    a confirm step (the shared `Confirm`). It says the item is shared (everyone's time on this project goes to
    it unless they've picked another), that only a Toolbox admin can remove it, and names the work items Toolbox
    already has for that client. (Wording changed at the UX review: a link remembered on someone's own Mac still
    wins, so "everyone's time will be booked" overclaimed.)
    Plain: you see possible duplicates before adding.
14. **An older Toolbox answers 404**, and Cortex says Toolbox needs an update. An account not allowed gets 403
    and is told so.
    Plain: updating Cortex before Toolbox breaks nothing.
15. **Cortex tasks are not sent to Toolbox.** The entry's description carries the task's name.
    Plain: time is booked to the project; the task shows in the description.
16. **Audit.** Toolbox records who set an item's key (`cortexKeySetBy`, `cortexKeySetAt`; optional, no index).
    Plain: you can see who added a project.
17. **Toolbox's Work items page shows "Cortex: key"** where it says "Not linked" (read-only; `cortexKey` added to
    the `GET work-items/clients` rows).
    Plain: admins can spot Cortex-made items and fix them.
18. **Help says a rename or a later restriction doesn't follow into Toolbox**: an admin renames or archives the
    item there.
    Plain: Toolbox won't follow a rename.

## Contract

`docs/plans/2026-12-09-cortex-projects-in-toolbox-contract.ts`

## Team and file ownership

| Role | Agent and model | Why this model | Owns (files) |
|---|---|---|---|
| Overseer | `overseer`, fable | plan critique, decisions, sign-off | (read-only) |
| Builder T | `builder`, opus | permissions and shared-data integrity (hard list) | Toolbox: `apps/portal/app/api/time/cortex-projects/route.ts`, `apps/portal/lib/time/cortex-projects.ts`, `packages/database/src/models/time-work-item.ts`, `apps/portal/app/api/time/work-items/clients/route.ts` and its lib, `apps/portal/app/admin/time/work-items/page.tsx`, their tests, `docs/architecture/time-tool.md` |
| Builder S | `builder`, opus | the day draft is what gets sent to Toolbox: data integrity (hard list) | `shared/time-contract.ts`, `server/time/*`, `server/http/time-routes.ts`, their tests |
| Builder U | `builder`, sonnet | default (UI, copy, help) | `client/src/api.ts`, `client/src/time/*`, `client/src/apps/my-day/*`, their tests, `help/*`, `scripts/help-shots.ts` |

## Tests

| Test file | Proves | Owner |
|---|---|---|
| Toolbox `__tests__/time-cortex-projects.test.ts` | create repeats safely; a closed keyed item is refused; client matched only when unique; kind kept to project or internal | T |
| Toolbox `__tests__/time-cortex-project-routes.test.ts` | a token works and a session is refused; a restricted admin gets 403; extra keys refused; rate limit applies | T |
| `server/time/toolbox-client.test.ts` | the call's shape; 404 reads as off; a 409 message comes back in band | S |
| `server/time/index.test.ts` | restricted and personal refused before any call; the name comes from the brain; the list is fetched again | S |
| `server/time/timer.test.ts`, `changes.test.ts` | timer and Log time entries keep their place; a keyed item is used at start | S |
| `server/time/links.test.ts` | an unassigned placed entry fills in; a `manual` one, an edited one and a confirmed day are left alone; "Remember for" never re-points a `manual` entry | S |
| `server/http/time-routes.test.ts`, `client/src/api.test.ts` | the new request passes the real request gate | S, U |
| `client/src/time/Time.test.tsx`, `apps/my-day/MyDay.test.tsx` | Add shows only when it should; confirm; success and failure wording | U |

## Gates

- [x] Type-check · [x] Tests · [x] Lint · [x] Build, in both worktrees (Toolbox's build compiles and type-checks; it stops at "Collecting page data" without a database address, which the worktree deliberately doesn't have, so the PR's preview build is the full check)
- [x] No unintended large deletions: `git diff main --numstat | awk '$2 > 40'`
- [x] Domain gates: security (new write route, tokens, names leaving the Mac); UX/UI expert sign-off with screenshots
- [x] Help standard: `help/log-time.md`, `help/my-day.md`, pictures, What's new note
- [x] Browser check: Log time and Start timer on a project with no work item; My day entry panel; demo mode, port 3878

## Review outcomes

Reviewed 2026-12-09. Every finding was checked in code before it was acted on.

| Lens | Found | Outcome |
|---|---|---|
| Cortex correctness (`reviewer`, opus) | After Add in My day's entry panel, Billable stayed unticked while the server filled the entry in as billable, so Save sent `billable: false` (reproduced in the browser) | Fixed: `AddToToolbox` hands the new item to `onAdded`, and the panel sets Billable from its kind at once. Tests added |
| | No test pinned the remembered-link and keyed-item conditions that hide Add | Tests added in `Time.test.tsx` |
| Toolbox correctness (`reviewer`, opus) | A control character in the client name got the "too long" message | Fixed, own message |
| Security (`expert`, opus), both routes | No blockers. Hidden characters allowed in the key and names; a personal card reachable through a moved-project alias; the misleading message above | Fixed: Toolbox holds the key to Cortex's own pattern, refuses `personal/` keys and Unicode format characters in the name and client name; Cortex refuses a key whose card is in the personal space, failing closed (`projectSpace`) |
| | The audit fields record the person, not the token | Left for later (overseer: the person is the accountable unit) |
| Fix-round re-review (`reviewer`, opus) | The client name was sent uncleaned, so a hidden character could fail the whole add; one test waited on nothing | Fixed: the client name is cleaned as the project name is; the wait now proves the form closed |
| UX/UI (`expert`, opus), with browser screenshots | Signed off with fixes: button size; focus lost while adding; confirm copy overclaimed and didn't say it can't be undone; screen-reader gaps | All applied: small button described by the hint; the Confirm stays open and busy while the add runs, and focus returns to the button if it fails; new confirm copy (decision 13); the status line is in the page before its words arrive |
| Lead's browser check | The row said the project's name twice when the work item has the same name; the help picture's callout covered the hint's first letter | Fixed: said once; callout removed |
| Overseer sign-off (`overseer`, fable) | Signed off, no blockers. Ruled: the copy change stands; the one-click **Start timer** on a project page has no form, so on that route Add is reached afterwards in My day's entry panel, acceptable; the Toolbox route's own create call stands | Restored the "past midnight" line in `help/log-time.md` |

Follow-ups, not in this change: record the token on the audit fields; `fillUnassigned` could reuse `canAutoRefresh` so a day in conflict is skipped too.

Landing order: Toolbox first (merge and deploy), then Cortex. Until then Cortex says Toolbox needs an update. After the first real add, check the client on Toolbox's Work items page: the brain's client name may not match Toolbox's.
