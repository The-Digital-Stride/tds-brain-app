# Project picking: Release 2 (one place, shown everywhere)

Date: 2026-12-04 · Size: L (Release 2 of the XL programme; R1 shipped v0.107.2) · Worktree: `tds-brain-app-working-on-filter-out-of-box` (branch `working-on-filter-out-of-box`, the empty one R2 absorbs) · Explainer: none (Ian: no) · Contract: `docs/plans/2026-12-04-project-picking-r2-contract.ts`

## Objective

Working on becomes the one app-wide setting, always visible, and the only project filter. Every new chat has
one "Client · Project" picker for that chat alone. Tasks marked Urgent always show, whatever the filter.

## User decisions (fixed, Ian 2026-12-04)

- **r2-chip:** Working on is a chip in the top bar of every screen; it holds a client alone, or a client and a project; ✕ clears it.
- **r2-onefilter:** Tasks, Images and Documents use Working on as their only project filter. *"With Tasks, the only tasks
  that can cut through the project filter are those marked as urgent – so it keeps a user on track with important tasks."*
  Urgent is a **new Urgent flag on tasks, saved in the task markdown** (not due dates).
- **r2-chatpicker:** one "Client · Project" picker in every new chat's box; Working on leaves the box and only seeds it.
- **r2-chatlabel:** a chat keeps the same "Client · Project" label before and after Send.
- **r2-workon:** "Work on this project" on project pages; the Projects list marks the current one.
- Not in R2: search (left), persistence across reload, meetings/Chats drawer following (R3), Auto guessing projects (R3).

## Facts (read 2026-12-04)

- Working on state: `client/src/state/client-choice.ts` holds one snapshot `{client, project}` (`clientChoice`, `projectChoice`,
  `setChoice`, `droppedProject`). `clientChoice` is ALSO the Images/Documents library client (shared since R1 of projects).
  Resets on reload (by design until R3).
- Home's message box: `ProjectPicker` ("Working on", `NewChatBox.tsx:35-65`, rendered also in `Home.tsx:619-634`) plus "Chat for".
  Scope logic in `state/chat-project.ts` `chatScope()`: app-bound rows (Home) read Working on; chat-bound rows (from a
  project/task/drawer) already show two pickers, Project + Chat for, kept consistent by `pickProject` / `pickClient`.
- Top bar: `client/src/shell/SheetBar.tsx` is the bar on every app/tool/chat sheet (title, children, search, panel toggle).
  Check whether Home renders a SheetBar; if not, Home needs the chip in its own head.
- Filters: `ProjectFilter` (`apps/shared/parts.tsx:30-104`) locks to Working on with "Set by Working on (Home) · Clear";
  the Tasks drawer has its own project filter with the same lock line (`TodosDrawer.tsx:~1440-1480`).
- Chat label: full-screen chat shows only the client chip (`Chat.tsx:283-310`); `chatPlaceWords(client, project, …)`
  (`chat-project.ts:51`) already makes "Client · Project" and the Chats drawer uses it.
- Tasks markdown is written ONLY by the brain skill `brain-skills/tdsapp-todo/scripts/tdsapp-todo.cjs` (SCRIPT_VERSION 0.7,
  `features` reported to the server). The server reads frontmatter in `server/brain/todos.ts`, runs actions via
  `server/brain/todo-skill.ts`; `shared/contract.ts` has `TodoItem`, `TodoAction`, `TodoList.can*` flags gated by the
  script's features (e.g. `canProject`, `canUpdate`).

## Decisions

1. **Working on holds a client alone or a client + project, and the chip shows it everywhere (r2-chip).**
   New `WorkingOnChip` in `client/src/shell/`, rendered by `SheetBar` (every sheet) and on Home. Off: a quiet
   "Working on: All work" button. On: "Working on: Acme" or "Working on: Acme · Site rebuild" with a ✕ (aria-label
   "Stop working on {label}"). Pressing the chip opens one SearchSelect of "All work", each client, each client's live
   projects (reuse `filterOptions` + client options). Choosing writes `setChoice`.
   **Open for the overseer:** `clientChoice` doubles as the library's client. Browsing Documents for Beta must not quietly
   become "Working on: Beta". Proposal: split the library's own scope from Working on — a library opens on Working on's
   client when set, and changing the library's client while Working on is set changes Working on (with R1's Undo); with
   Working on off, the library keeps a local client that is NOT shown on the chip.
   Plain: you can always see what you're working on, and change or clear it from any screen.
2. **One filter (r2-onefilter).** Remove the app-level project filters from Tasks, Images and Documents (`ProjectFilter`,
   the drawer's project select, the "Set by Working on (Home)" lines). Each shows a short line instead:
   "{label} only · Clear" (R1's Home wording) when Working on is on. Working on client-alone narrows tasks to that
   client's tasks (client field or a project of that client) and the libraries to that client.
   R1's `OutsideProjectNote` / revealed-task note stay.
   Plain: one setting filters everything, so there's never a locked box or a second filter to undo.
3. **Urgent flag (data).** Frontmatter `urgent: true` on the task file; absent or anything else = not urgent.
   tdsapp-todo 0.8 adds action `urgent {id, urgent: boolean, expect, scope}` (sets or removes the line, nothing else
   changes, same BCR-01 expect check), reports feature `urgent`; SKILL.md + fixtures + tests. Server: `TodoItem.urgent`
   (absent from older servers = false), `TodoList.canUrgent` from the script's features, validation for the new action
   (routes + `todo-skill.ts`), Done tasks never urgent-cut-through. The Workbench and older scripts ignore the line.
   Plain: Urgent is written into the task file, so it follows the task everywhere and survives a reload.
4. **Urgent cuts through (r2-onefilter, Ian's note).** In the Tasks drawer and Home's task cards, an open task with
   `urgent` shows even when Working on would hide it, marked with an "Urgent" badge and, when outside Working on,
   described as "Urgent, outside {label}". Urgent tasks sort first. Only tasks the person would see without a filter.
   UI to set it: an "Urgent" toggle in the task panel (and the add form), only when `canUrgent`.
   Plain: an urgent task never hides behind the project filter.
5. **One "Client · Project" picker per new chat (r2-chatpicker).** `ProjectPicker` leaves the message box (Home and
   drawer). The box's scope row has one SearchSelect labelled "Chat for" whose options are: Auto, No client, then for each
   client: the client, then "Client · Project" for each live project (personal projects under No client as
   "My projects · X"). Value encoding in the contract. Starts from: the chat's preset (project/task/drawer) else Working on
   (client alone → that client; client + project → that pair) else Auto. Changing it never changes Working on.
   `chatScope` collapses to one path: every new chat is "chat-bound"; Auto still guesses the client only (R3 adds projects).
   Kept drafts / Open full screen carry the one pick (`kept-drafts.ts`, `store.tsx` picks).
   Plain: what the box shows is exactly what the chat is filed under.
6. **Same label before and after Send (r2-chatlabel).** Full-screen chat bar and the drawer head show
   `chatPlaceWords(client, project)` ("Acme · Site rebuild"), not just the client. Words: the chat's own move control
   keeps its current name unless it says "Save to" for moving — then "Move to another project" (builder checks; "Save to
   project" for saving a summary stays).
   Plain: a chat says the same client and project before and after you send it.
7. **"Work on this project" (r2-workon).** Project page header button "Work on this project" (sets Working on to the
   project; becomes "Working on this project · Stop" when it already is). The Projects list marks the current one with
   a "Working on" tag.
   Plain: you can set your focus straight from a project.
8. **Help and tour.** Help pages: home, todos, images, documents, projects, chats (whichever cover these), pictures
   retaken, `reviewed` bumped; What's new for 0.108.0 (feat); tour step for the chip + TOUR_VERSION bump (rule:
   new Home/rail feature = tour step); `docs/design-system.md` word table and Working on section updated.

## Overseer pre-review (applied)

These override the Decisions above where they differ.

- **B1 Urgent writes an update.** Every real change appends one `## Updates` entry (`tdsapp-todo.cjs:112-114`): `urgent` writes through `writeLogged` like `project` (`:2393-2402`) with "marked it urgent" / "removed the urgent mark"; add `urgent` to `autoAction` (`.cjs:1058`, `shared/todo-updates.ts:189`) and the shared fixtures.
- **B2 Add form sends Urgent.** `add` takes `urgent?: true`, refused without canUrgent (pattern `server/brain/todos.ts:873`); add a `'boolean'` shape to `TODO_SHAPES` (`routes.ts:897-911`). One test goes through the real request gate (checkRequest).
- **B3 Working on vs the library client (decision 1 open point, decided):**
  1. Only Working on controls write Working on: the chip, "Work on this project", the search action, `followMovedProject` and the self-clear. Delete the library writes (`apps/shared/store.ts:68,109` → no `clientChoice.set`).
  2. `apps/shared/store.ts` gets one shared `libraryScope` store (Images and Documents) replacing `clientChoice` there.
  3. `libraryScope` follows Working on whenever Working on's client becomes non-empty (or changes). Clearing Working on leaves the library where it is.
  4. The library client picker stays enabled and local. Project narrowing (`apps/shared/data.ts:107-108`) applies only while the library scope equals Working on's client.
  5. On another client, the library shows that client's whole library and a line "Outside Working on · Back to {client}".
  6. Nothing drops a project implicitly any more: remove `ProjectDroppedNotice` and `droppedProject` (`Home.tsx:642`, `LibraryBrowser.tsx:307`). Clearing from the chip announces "Working on {label} cleared" (status), no Undo.
  Tests: Working on Acme · Rebuild, pick Beta in Documents → chip and Tasks unchanged, Images follows to Beta, Back restores Acme.
- **B4 Ownership:** see the team table (C split into C1/C2; extra files added). `Home.tsx` imports `ProjectPicker`: C1 removes its uses (`Home.tsx:619-634`), D keeps the export, the lead deletes it after.
- **S5 Tour:** `tour/steps.ts:77` anchors `#pick-project`. The chip is `id="working-on"`; the step re-anchors there, TOUR_VERSION → next (B). The chat picker keeps `id="client-select"`.
- **S6 Drafts:** `kept-drafts.ts` keeps storing `{project, client}`; `ChatPlaceValue` is only the select's value, with pure encode/decode.
- **S7 Client alone everywhere:** `Home.tsx:368-369` and `chatScope`'s `workingOn` take the whole `WorkingOn`.
- **S9 Urgent survives:** tests that edit, due, tick, project and move keep `urgent: true`, and a duplicated key reads its last copy (`.cjs:137-139`).
- **N10:** search hint "Filter to this project" (`search-sources.ts:323`) → "Work on this project".
- **Chip place:** in SheetBar only, straight after the title, before the sheet's own buttons (Home already uses SheetBar, `Home.tsx:590`). "Working on:" prefix always shows; label truncates (240px, 160px under 700px) with full text as tooltip; under 560px it wraps with the controls. Off state: "Working on: All work".
- **Client alone:** narrows tasks and Home's narrowed cards to that client; moves libraries to it (no line); seeds chats with that client. "My projects" alone isn't offered.
- **Lines:** "{label} only · Clear" stays on Home cards and replaces the locked selects in Tasks and libraries. Clear = the chip's ✕.
- **Tasks drawer:** its client select hides while Working on is on. A row's project chip opens the project page (the filter it set, `TodosDrawer.tsx:905`, is gone). One "Urgent" group at the top of Mine and Open; a task shows once.
- **Urgent rows:** visible "Urgent" badge; screen-reader "Urgent, outside {label}" when outside. Asked rows get the badge too. The toggle shows wherever the task is editable (panel + add form), only with canUrgent.
- **Chat picker:** follows Working on live until hand-picked or preset; a hand pick never writes back.
- **Watch:** confirm the Workbench parser and Reminders sync keep unknown frontmatter before the brain copy.

## Contract

`docs/plans/2026-12-04-project-picking-r2-contract.ts`.

## Team and file ownership

| Role | Agent and model | Why this model | Owns (files) |
|---|---|---|---|
| Overseer | `overseer`, fable, high | UX + data decisions | read-only |
| Builder A (Urgent data) | `builder`, **opus**, high | hard list: saved file format (data model) shared with the brain skill | `brain-skills/tdsapp-todo/**`, `shared/todo-updates.ts`, `shared/todo-updates-contract.ts`, shared todo fixtures, `shared/contract.ts` (todo parts), `server/brain/todos.ts`, `server/brain/todo-skill.ts`, todo validation in `server/http/routes.ts`, `client/src/api.ts` (todo action), their tests |
| Builder B (chip + Working on state + projects) | `builder`, sonnet, medium | UI | `client/src/state/client-choice.ts`, new `client/src/state/working-on.ts`, new `client/src/shell/WorkingOnChip.tsx`, `client/src/shell/SheetBar.tsx`, `client/src/apps/projects/ProjectPage.tsx`, `ProjectList.tsx`, `client/src/tour/*`, `client/src/shell/search-sources.ts`, `client/src/shell/Palette.tsx`, styles for these, tests |
| Builder C1 (tasks + Home + Urgent UI) | `builder`, sonnet, high | UI, biggest file | `client/src/shell/TodosDrawer.tsx`, `TodoPanel.tsx`, `TodoForms.tsx`, `AskedList.tsx`, `DoneList.tsx`, `client/src/state/todo-filter.ts`, `client/src/shell/contract.ts`, `client/src/shell/Home.tsx`, `styles/home.css`, todo styles, tests |
| Builder C2 (libraries) | `builder`, sonnet, medium | UI | `client/src/apps/shared/*`, `client/src/apps/images/*`, `client/src/apps/documents/*`, library styles, tests |
| Builder D (chat picker + label) | `builder`, sonnet, medium | UI | `client/src/components/NewChatBox.tsx`, `Composer.tsx`, `Chat.tsx`, `client/src/state/chat-project.ts`, `kept-drafts.ts`, `client/src/shell/ChatDrawerHead.tsx`, `NewChatDrawer.tsx`, `client/src/store.tsx` (picks only), `styles/chat.css` (never home.css), tests. Leaves the `ProjectPicker` export in place (lead deletes it last) |
| Lead | me | | plan, contract, help, What's new, design-system doc, Home's ProjectPicker removal lines if C and D need a hand-off |
| UX/UI gate | `expert`, opus, high | domain gate | read-only |
| Reviewers | correctness `reviewer` opus high; UI/a11y `reviewer` sonnet medium; data/skill `reviewer` opus high (Urgent write path) | | read-only |

Order: A and B first in parallel; then C1, C2 and D in parallel (they read B's `working-on.ts` and A's types).

## Tests

| Test | Proves | Owner |
|---|---|---|
| `brain-skills/tdsapp-todo/scripts/tdsapp-todo.test.ts` | `urgent` sets/removes only that line; expect mismatch refused; feature reported; 0.8 | A (tests first) |
| `server/brain/todos*.test.ts` | `urgent: true` parsed, anything else false; canUrgent follows features; action validated | A (tests first) |
| `client/src/state/working-on.test.ts` | client-alone and client+project; passesWorkingOn for task/file incl. urgent cut-through and Done | B (tests first) |
| `WorkingOnChip.test.tsx` | shows on every sheet; pick sets; ✕ clears; labels | B |
| `TodosDrawer*.test.tsx`, `Home.test.tsx` | no project select; urgent outside filter shows with note; toggle only with canUrgent | C |
| `apps/shared/*.test.tsx` | no ProjectFilter; library follows Working on | C |
| `chat-project.test.ts`, `NewChatBox*.test.tsx` | one picker; seeded from Working on; changing it leaves Working on; sent = shown | D (tests first for chat-project) |
| `Chat*.test.tsx` | label "Client · Project" before and after Send | D |

## Gates

- [ ] typecheck · vitest · lint · build · numstat deletions scan
- [ ] Help standard (pages, pictures, What's new 0.108.0, whats-new.test.ts), tour step + TOUR_VERSION
- [ ] UX/UI expert sign-off with screenshots; browser check in demo mode (chip on several screens, chat picker, label after Send, urgent cut-through where demo allows)
- [ ] Brain copy of tdsapp-todo 0.8: diff the brain's copy first (memory: diff-brain-copy-before-overwriting); copying needs Ian's yes

## Review outcomes

- **Overseer pre-review (Fable):** 4 blocking (Urgent must log an update; add form can't send Urgent; libraries wrote Working on; ownership gaps), 5 should, 1 nice — all applied (section above).
- **Correctness (Opus):** 2 confirmed, fixed — a chat from a task with no client/project was seeded from Working on (now Auto); Home Recent files with client-alone Working on were filtered after the server's 20-file cut (server now filters by an optional library scope first).
- **Data / skill (Opus):** 1 confirmed, fixed — `urgent: false` didn't remove hand-written forms the server reads as true; removal now reads like the server (spaces before the colon, next-line and block values, last copy wins) and logs only when it was urgent.
- **UI / accessibility (Sonnet):** focus lost after ✕/Clear/Stop (fixed: focus to the chip or the Work on button); chip's static aria-expanded dropped; Projects-list tag read as part of the name (separator added).
- **Correctness recheck of the fix round (Opus):** 1 confirmed, fixed — a task chat with a project but no client lost the project; 2 edge cases fixed (library scope pattern loosened for folder names with spaces/&/accents; false-then-hand-written-true merge).
- **UX/UI gate (Opus):** no blockers; applied: "Work on this project" in the header on every tab (badge + Clear), chip before Search (away from a chat's own label), one word "Clear", same option order in both pickers, Home line "{label} only, plus urgent tasks · Clear", standard badge, design-system doc, open picker keeps its label, Tasks help picture shows Urgent. Not done (nice): one Home line instead of per-card lines; narrow chip cuts the project name first (R3).
- **Overseer sign-off (Fable):** one blocker — the chip's picker opened blank on a project (value not encoded) — fixed with a test; then SIGN-OFF. Watch: copy tdsapp-todo 0.8 to the brain soon after release (the Urgent box stays hidden until then); check one urgent task in the Workbench after the copy.
- **Lead decisions:** Add a task from a project page no longer narrows the Tasks list (no own filter any more; the form is pre-filled and "Work on this project" sits beside it); R1's library Undo removed (libraries no longer change Working on).
- **Gates:** typecheck, lint, build pass; 8,960 of 8,961 tests (the known `tdsapp-ads` hash drift against the live brain). Browser check in demo mode (Playwright): chip on Home/Documents/Projects/project page and narrow, picker, Chat for seeding, urgent cut-through on Home and Tasks, library on another client, Work on / Clear.
