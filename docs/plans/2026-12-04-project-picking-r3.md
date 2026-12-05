# Project picking R3: Working on kept, meetings and chats follow it, Auto guesses the project

Date: 2026-12-04 · Size: L · Branch: `project-picking-r3` · Follows R1 (v0.107.2), R2 (v0.108.0) and the picker rule (v0.108.1) · No explainer (Ian: no) · Ian: "Merge and finish the release 3" (merge approved).

## Objective (Ian, approved 2026-12-04)
1. Working on is kept after a reload.
2. Home's Meetings card and the Chats drawer follow Working on, with a **Show all**.
3. Auto guesses the project as well as the client.

## Facts (scout, 2026-12-04)
- Working on: `client/src/state/client-choice.ts` (memory only; `publish` :31 is the one write path), `working-on.ts` (notice :108, `useWorkingOn` :160 clears a missing project silently; a stale client is never checked).
- Prefs: `AppPrefs` (`shared/contract.ts:1346`) in `dataDir/prefs.json` (per Mac), `PUT /api/prefs` validated in `validatePrefsPatch` (`server/http/routes.ts:452`; `lastClient` must be a known client), client `api.updatePrefs`, read from `boot.prefs`.
- Meetings: `HomeMeeting` has `client {slug,name}|null` and `project {key,title,ref}|null` (`shared/home-meetings-contract.ts:77`); card `HomeMeetings.tsx` (rows at :201, 3 rows + Show N more).
- Chats: `LiveSession`/`PastSession` carry `client` and `project` (may be absent from older servers); drawer filter is kind only (`chat-filter.ts`, `ChatsDrawer.tsx:235`).
- The "{label} only · Clear" line is `WorkingOnLine` in `apps/shared/parts.tsx:32` (libraries only).
- Auto: `NewChatBox.tsx:158` → `POST /api/client-guess` → names/aliases, then Jev (external). Jev gets the message text and the client list only (`client-guess.ts:127-157`, `jev.ts:133`). Response is `sure|none|ask` with a client only. Local project matching exists: `matchProject` / `matchByRef` in `server/brain/meeting-match.ts:192/247` (title words, project codes, "only open project").

## Decisions
1. **Kept on this Mac, in the app's prefs.** New optional `AppPrefs.workingOn: {client, project}`, saved on every change (debounced 500 ms, last write wins) and restored at start before the first screen. The server keeps it only if the client is known (as `lastClient`); the project must be a key shape, checked against the list in the client.
   Plain: reopen the app and you are still working on the same thing.
2. **A stale Working on clears out loud.** When the project list loads and the saved project is archived, finished, gone or hidden from this person, or the client is no longer known, Working on is cleared and the chip's status line says "Working on {label} was cleared: {reason}" (one of "the project is finished", "the project is no longer listed", "the client is no longer listed"). Never silently.
   Plain: if your project closes, Cortex tells you instead of quietly showing everything.
3. **One shared line.** `WorkingOnLine` moves to `client/src/shell/WorkingOnLine.tsx` with no library logic: "{label} only · Show all" (a quiet small button). Pressing Show all shows everything in that one place until Working on changes, and the line reads "Showing all · {label} only" (button back). Libraries keep their own "Back to" variant.
   Plain: each list says it is narrowed, and one press shows the rest without losing your focus.
4. **Meetings card follows.** With a client alone: that client's meetings. With a project: that project's meetings plus that client's meetings with no project matched. The agency's own and unmatched meetings are hidden while narrowed. Empty narrowed state: "No meetings for {label} coming up." plus the line.
   Plain: Home shows the meetings for what you're working on.
5. **Chats drawer follows, Earlier tab only.** Open chats are running work and always show (like Urgent tasks). Earlier chats are narrowed with the same rule as meetings (a chat with no client/project saved counts as outside). The line sits in the drawer's fixed band under the kind switch; the kind filter still applies.
   Plain: running chats never disappear; older ones narrow to your focus.
6. **Auto guesses the project locally; nothing new leaves the Mac.** After the client is known (named or Jev `sure`), the server matches the message against that client's open projects this person can see: a project code first (`matchByRef`), then title words (`matchProject` rules, but never the "only open project" fallback — a client with one project must still be named). One clear winner files the chat under "Client · Project"; otherwise the client alone. Jev's payload is unchanged. `ClientGuessResponse` `sure` gains optional `project?: ProjectKey`; older clients ignore it.
   Plain: "Draft the boiler quote pack email for Acme" lands in the Boiler quote pack project without sending project names anywhere.
7. **The chat shows where Auto put it.** No new UI: R2 already shows "Client · Project" on the chat after Send. The Settings text about Jev is unchanged (still true).
8. **Narrow chip keeps the project name** (R2 nice-to-have): under the narrow width the chip shows the project title and drops the client, full label as tooltip/accessible name.
9. **Help and tour.** Pages: picking-the-client, home (Meetings), chats-drawer, project-chats; What's new 0.109.0; pictures retaken. No tour change (no new place).

## Overseer pre-review (Fable, applied; binding, replaces anything above it contradicts)
- **B1 (d6) Auto project match is strict.** A project code first (`matchByRef`). Else a title matches only when EVERY distinctive title word (≥3 letters, minus the client's name and COMMON_WORDS) appears in the message, at least two such words, and exactly one project wins. Never the "only open project" fallback. Pool = this client's OPEN projects from the masked list (routes.ts ~1707: restricted hidden), never `client === null` agency fallback, never personal. Runs in the route after the guesser (routes.ts ~3724) so Jev and the demo guesser are untouched. NewChatBox (~197) drops a guessed project not open in its cards (never a start 400). **N1:** a project code alone also names the client: then Jev is skipped (`how: 'ref'`), so less leaves the Mac.
- **B2 (d1, d2) A failed read never wipes the pref.** The server validates on write only and returns the stored value on read. The stale check runs only when the client list is non-empty and the project list loaded without error.
- **B3 (d2) The clear is visible.** A `.notice` info strip in `client/src/shell/SheetNotices.tsx` with Dismiss, shown until dismissed or Working on is set: "Working on was cleared: {label} is finished." / "… is no longer listed." The label is the client's name when the card is gone, never a slug.
- **B4 (d4) Your next call never hides.** A meeting in progress or starting within the hour always shows (like urgent tasks); the line then reads "{label} only, plus what's on soon". Project rule upheld (project's meetings + the client's unmatched ones). Working on a personal project (My projects): Meetings does not narrow.
- **S1 (d1)** Per Mac upheld. `client` is the scope id; `workingOn: null` clears; NO_CLIENT never saved; restoring neither saves back nor announces; saves are quiet (not via `updatePrefs`, which raises an error banner, store.tsx ~1562) and flush on `pagehide`.
- **S2 (d3)** Home has a third copy of the line (Home.tsx ~364). One component, `client/src/shell/WorkingOnLine.tsx`, with an action slot: Clear stays on task cards and libraries; Show all on meetings and chats. Shown-all reads "Showing all · Back to {label}"; accessible name "Show all {noun}". Show-all state is a per-place in-memory module store, reset when Working on changes. design-system.md Words (~310) gains "Show all" for this use.
- **S3 (d5)** Open chats always shown upheld. Empty: "No earlier chats for {label}." Resolve a moved project via `movedKey` (chat-project.ts ~69) before fitting; `placeFit` compares via `clientSlugOf(on.client)`; under My projects only personal-project chats fit.
- **S4 ownership.** Lead landed both `shared/contract.ts` edits (AppPrefs.workingOn, ClientGuessResponse project/projectHow/how 'ref'). `routes.ts`: A edits prefs validation, C the client-guess handler; each re-reads right before editing and touches only its handler and one import line. `placeFit` and the show-all store live in new `client/src/state/place-fit.ts` (B). B stays out of shell.css and owns Home.tsx's line. A owns SheetNotices.tsx.

## Team
- Overseer: Fable (pre-review, sign-off).
- Builder A (Sonnet): decisions 1, 2, 8 — `shared/contract.ts` (AppPrefs only), `server/store/app-store.ts`, `server/http/routes.ts` (prefs validate only), `client/src/state/client-choice.ts`, `client/src/state/working-on.ts`, `client/src/store.tsx` (boot restore only), `client/src/shell/WorkingOnChip.tsx`, `client/src/styles/shell.css`, tests.
- Builder B (Sonnet): decisions 3, 4, 5 — new `client/src/shell/WorkingOnLine.tsx`, `apps/shared/parts.tsx`, `HomeMeetings.tsx`, `ChatsDrawer.tsx`, `state/chat-filter.ts`, styles, tests.
- Builder C (Sonnet, tests first): decision 6 — `server/engine/client-guess.ts`, `server/brain/meeting-match.ts` (export/reuse only), `server/http/routes.ts` (client-guess route only), `shared/contract.ts` (ClientGuessResponse only), `client/src/components/NewChatBox.tsx`, tests.
- Help (Sonnet) after the build. Reviewers: correctness (Opus), UI/a11y (Sonnet), UX/UI gate (Opus). Shared files (`shared/contract.ts`, `routes.ts`) are split by section; builders touch only their named parts.
No Opus builder: nothing on the hard list (no migration, auth or concurrency beyond a debounced pref).

## Tests (owed)
A: pref round trip, server refuses unknown client, restore before first render, each stale reason clears with its notice. B: meetings and earlier-chat narrowing for client/project/none, Show all toggles and resets on Working on change, open chats never hidden. C (first): code wins over words, single title winner, tie → client only, one-project client not guessed, personal/archived/finished/hidden projects never chosen, Jev payload unchanged.

## Review outcomes
- Correctness (Opus): no logic bugs; the store wiring for the kept Working on had no test — added (store.workingOn.test.tsx).
- UI and accessibility (Sonnet): cleared strip needed an always-on status region and Dismiss → chip focus; narrow chip label-in-name; name-known guard — all fixed.
- UX/UI gate (Opus): MUST — strip named the client as "no longer listed"; fixed to "Working on {label} was cleared: {reason}." SHOULD — cut-off Back button (now "Back to {project title}", wraps, ellipsis), Home's Recent chats now narrows too, wording ("calls now or soon", "No earlier chats saved for…"). Pinned chats left as is.
- Fix-round recheck (Opus): Meetings and Earlier chats narrowed before the label was known (fixed: never narrow until known, tested); Show all on Recent chats counted rows the card can't show (fixed); stale clear announced twice (fixed: strip only).
- Overseer sign-off (Fable): SIGN-OFF. Notes applied: "My projects · {project}" keeps only that project (tested); design-system Show all row updated; help lines restored within length; three unrelated picture changes dropped.
- Gates: typecheck, build, lint clean; 9,052 of 9,054 tests pass on the full run — the known tdsapp-ads drift, and help length (fixed after). A Home test fails only in the minutes after midnight (passes at 00:10).
- Browser (demo, Playwright): Working on kept after reload; Chats drawer and Home Recent chats narrow with Show all / Back to; narrow chip shows the project title.
