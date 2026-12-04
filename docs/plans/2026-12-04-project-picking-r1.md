# Project picking: Release 1 (quick wins)

Date: 2026-12-04 · Size: XL programme, this file is Release 1 (L) · Branch: `project-picking-r1` · Explainer: none (Ian: no)

## Objective

Stop Working on vanishing silently, stop Images and Documents showing one client's files under another's name, and make
the words for client and project the same everywhere. No layout changes: those are Release 2.

## User decisions (fixed)

Ian approved all 15 proposals except search (left) on 2026-12-04 (review page:
https://claude.ai/artifact/Sv9E3XQij1R7o33S9LrpY5). Release 1 = the six below. Later releases, for context only:

- **R2:** Working on chip in the top bar of every screen (client alone or client + project); Tasks, Images and Documents
  use Working on as their only project filter; one "Client · Project" picker in every new chat's box (Working on leaves
  the box); a chat keeps the same label before and after Send; "Work on this project" on project pages. **Tasks
  marked Urgent cut through the project filter**, via a new Urgent flag saved in the task markdown.
- **R3:** Working on persists across reloads; meetings and the Chats drawer follow Working on (with Show all); Auto
  guesses the project as well as the client.
- Not now: search treating clients and projects alike.

Release 1 must not build anything R2 replaces outright (no new filter controls); it fixes behaviour and words in place.

## Decisions

1. **Working on is never cleared as a side effect of opening something (r1-silent).**
   - Task reveal (`client/src/shell/TodosDrawer.tsx:566`, `:604`): stop calling `setChoice({…project: ''})`. The
     revealed task is shown even though the project filter hides it (an exception for the revealed key in the list
     filter), with a line above the list: "Showing a task outside <project> · **Clear Working on**".
   - File open (`client/src/apps/shared/store.ts:92-93`, `openItem`): stop clearing `projectChoice`. The item opens in the
     viewer as now; when it isn't in the project, the library shows "Showing a file outside <project> · **Clear Working
     on**" while it is open.
   - Changing library to another client (`store.ts:66` → `clientChoice.set` clears the project, `client-choice.ts:46`)
     still clears it, because a project can't belong to another client; but it now says so in an undo line:
     "Working on <project> cleared · **Undo**" (reuse `UndoLine`).
   Plain: your project filter only goes away when you clear it, or with a note and Undo when you move to another client.
2. **The libraries' own project filter only lists the current library's projects (r1-libclient).** `ProjectFilter` in
   `client/src/apps/shared/parts.tsx:20-35` filters `filterOptions` by the current scope (client:slug → that client's
   projects; personal → personal ones). If the app's own `s.project` belongs to another client after a library change,
   it is dropped (store). Working on's locked display is unchanged.
   Plain: the Images and Documents project list never offers another client's projects, so the screen can't say Beta
   while showing Acme's files.
3. **Home cards that Working on narrows say so (r1-homecards).** Pinned tasks, Recent tasks, Task updates and Pinned
   files (`client/src/shell/Home.tsx:336-362`) show a small line in the card head: "<project> only · **Clear**"
   (`hint` style; Clear = `projectChoice.set('')`). Empty-state wording stays. Cards it doesn't narrow get nothing in R1
   (meetings/chats follow it in R3).
   Plain: you can see at a glance which Home cards are filtered, and clear the filter from there.
4. **Correct the claim that search is filtered (r1-search).** `docs/design-system.md:662`, the comment at
   `client/src/shell/search-sources.ts:282`, the doc comment at `client/src/components/NewChatBox.tsx:31`, and any
   help page saying search is narrowed.
   Plain: the help tells the truth about what Working on does.
5. **One set of words (r1-words).**
   - Task read panel `client/src/shell/TodoPanel.tsx:467`: "For" becomes two facts, "Client" and "Project" (only those
     present).
   - Personal group heading "Mine" → "My projects" in `client/src/state/projects.ts:138`; library picker personal heading
     `client/src/apps/shared/parts.tsx:121` "Mine" → "My files". "Mine" then only means "assigned to me".
   - Time fields: `client/src/time/LogTime.tsx:376,390,414` and `client/src/apps/my-day/MyDayPanel.tsx:505,576` and
     the "Work item not loaded / no longer listed" texts. **Open for the overseer:** the reviewer proposed "Toolbox job /
     Toolbox stage", but work items may come from monday.com (see `docs/plans/2026-11-29-time-monday-cortex.md`).
     Name them for the system they really come from, keep "Task (optional)" → a word that isn't "Task".
   Plain: Client and Project mean the same thing on every screen, and the time-logging fields no longer reuse the words
   "project" and "task" for something else.
6. **"Add a task" on a project page opens Tasks filtered to that project (r1-addtask).** `ProjectPage.tsx:680-688`
   also sets the drawer's own filter to `card.key` (not Working on), via a new optional `filter` on the
   `open-drawer` action or an existing drawer filter entry point (builder to pick the one that exists).
   Plain: when you add a task from a project, the list beside the form shows that project's tasks.

## Overseer pre-review (applied)

- **B1:** decision 3 covers six cards: also Recent documents and Recent images (`Home.tsx:254-255`, `:1117-1133`, in `recentFilesCard`).
- **B2:** `client/src/state/client-choice.ts` → Builder B. Decision 6 adds **no new action**: `TodosDrawer` sets its own filter from `panel.start.project`, which `open-todo` already carries (`client/src/shell/contract.ts:124-143`). ShellProvider is out of A's list.
- **S3:** the Undo is raised from `clientChoice.set` (every route that drops the project, including opening a file in another client's library, `store.ts:94` → `:66`). Undo restores client and project together.
- **S4 (lead's call, keeping Ian's approved mock-up):** the Tasks and library notes are text only ("Showing a task outside {project}", "Showing a file outside {project}"), because the existing "Set by Working on (Home) · Clear {project}" button sits beside them. Home cards keep a clear button, as Ian approved, worded per the design-system table: "{project} only · **Clear {project}**".
- **S5:** Home's line sits under the card head as a truncating `.hint`, not in the head row.
- **S6:** one helper for the reveal exception feeds the list, the tab counts and Done (the Done path at `TodosDrawer.tsx:599-607` too). `moved()` (`store.ts:55`) drops the app's own `project`; `ProjectFilter` filters by the resolved `data.scope`.
- **N7:** decision 4 is only the three cited lines (no help page claims search is narrowed). The new time labels also update `help/log-time.md`, `help/my-day.md` and their pictures.
- **D5:** keep "Work item" (work items come only from Toolbox, `server/time/toolbox-client.ts`). "Task (optional)" / "Task" → "Sub-item (optional)" / "Sub-item"; "No task (whole project)" → "No sub-item (whole work item)"; "Find a project or task" → "Find a work item"; "Couldn't refresh projects from Toolbox." → "Couldn't refresh work items from Toolbox."; totals "(task of …)" → "(part of {name})". Sweep all of `client/src/apps/my-day/*` and `client/src/time/*`.
  Plain: the time fields say Work item and Sub-item, never project or task.
- **D6:** if Working on holds a different project, it wins: the list stays on it, and the form is still pre-filled.
  Plain: Add a task never switches your project filter off.

## Contract

No new shared types. New UI strings (UK English): "Showing a task outside {project}", "Showing a file outside
{project}", "Clear Working on", "Working on {project} cleared", "Undo", "{project} only", "Clear", "My projects",
"My files", plus the time-field names from decision 5.

## Team and file ownership

| Role | Agent and model | Why this model | Owns (files) |
|---|---|---|---|
| Overseer | `overseer`, fable, high | plan critique and sign-off | (read-only) |
| Builder A (tasks + words) | `builder`, sonnet, medium | default | `client/src/shell/TodosDrawer.tsx`, `client/src/shell/TodoPanel.tsx`, `client/src/apps/projects/ProjectPage.tsx`, `client/src/shell/ShellProvider.tsx` (only if the drawer filter needs the action), `client/src/time/LogTime.tsx`, `client/src/apps/my-day/*`, `client/src/state/projects.ts`, their tests |
| Builder B (libraries + Home) | `builder`, sonnet, medium | default | `client/src/apps/shared/*`, `client/src/apps/images/*`, `client/src/apps/documents/*`, `client/src/shell/Home.tsx`, `client/src/styles/*`, their tests |
| Lead | me | | docs, `help/*`, `help/whats-new/*`, `client/src/help/whats-new.test.ts`, comments in `search-sources.ts` / `NewChatBox.tsx` |
| UX/UI gate | `expert`, opus, high | domain gate | read-only |
| Reviewers | correctness `reviewer` opus high; UI `reviewer` sonnet medium | | read-only |

## Tests

| Test file | Proves | Owner |
|---|---|---|
| `client/src/shell/TodosDrawer.*.test.tsx` | revealing a task outside Working on keeps Working on, shows the task and the note; Clear Working on clears it | A |
| `client/src/shell/TodoPanel.test.tsx` | read panel shows Client and Project, never "For" | A |
| `client/src/apps/projects/*.test.tsx` | Add a task opens Tasks filtered to the project | A |
| `client/src/apps/shared/shared.test.ts` | openItem no longer clears projectChoice; library change to another client clears it and offers Undo that restores it; ProjectFilter only lists the scope's projects | B |
| `client/src/shell/Home.test.tsx` | narrowed cards show "<project> only · Clear"; Clear clears Working on; unfiltered Home shows no line | B |
| existing Time/MyDay tests | updated to the new field labels | A |

## Gates

- [ ] `pnpm typecheck` · [ ] `pnpm vitest run` · [ ] `pnpm lint` · [ ] `pnpm build`
- [ ] No unintended large deletions: `git diff main --numstat | awk '$2 > 40'`
- [ ] Help: edited pages with `reviewed` bumped, What's new note for the next version, `whats-new.test.ts` updated
- [ ] Domain gates: UX/UI expert sign-off with screenshots
- [ ] Browser check (demo mode, worktree port): Tasks reveal from search, file open outside the project, library change + Undo, Home card lines, Add a task from a project page, Log time labels

## Review outcomes

- **Correctness (Opus):** confirmed 2 + test gaps. The Undo clock lived in the screen (ran while the viewer blocked it, could show minutes later) → now expires from a stored drop time, holds while pointed at and while the file viewer is open, and restarts from the full time on release (recheck found the release bug; fixed with a test that fails without it). The revealed-task exception outlived the reveal → clears on drawer/panel close and Working on change. Tests added for the Done reveal, counts, late-mounted Undo, Recent documents/images lines.
- **UI and accessibility (Sonnet):** help/home.md steps merged (fixed); no focus or status after Clear (fixed: focus to the card's All… button, role=status; Undo returns focus to the picker); identical button names (aria-label "Clear {project}"). Home status text is never reset (minor, left).
- **UX/UI gate (Opus):** no blockers. Tasks note moved into the filter row; project named by title only; Home buttons show "Clear" with aria-label "Clear {project}" (word table updated, libraries too); OutsideProjectNote uses .lib-note; no placeholder title.
- **Overseer:** SIGN-OFF. Follow-ups done: Sub-item label the same in both forms, stale "Mine" line in the design system, Undo holds while the viewer is open. Not done: Add a task wasn't seen in a browser (demo mode has task editing off; covered by tests), and ProjectFilter lists every client's projects for a Shared library (unused today).
- **Gates:** typecheck, lint, build pass; 8,840 of 8,841 tests pass. The one failure is `brain-skills/tdsapp-ads` hash drift against the live brain, which this branch does not touch.
