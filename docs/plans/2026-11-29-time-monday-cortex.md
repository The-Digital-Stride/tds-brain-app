# Time: projects then tasks in My day, and following merges (Cortex half of the monday mirror)

Date: 2026-11-29 · Size: L · Branch: `time-monday-cortex` · Follows Cortex PR 5 (My day, merged) and Toolbox PR 146 (monday mirror, merged) · No explainer (Ian: no)

Parent plan: Toolbox repo `docs/plans/2026-11-29-time-monday-mirror.md`, decisions 5, 11, 12, 13, 22, 28, overseer decision C and the "Carry into the Cortex half" list. Those are binding here; this plan says how Cortex does them.

## Objective

In My day, a person picks the project and then, if they want, one of its tasks. When an admin merges two projects in Toolbox, Cortex follows: every saved day, unsent change and remembered chat link that named the closed project names the kept one instead, without anyone fixing their days, and nothing is marked as their edit.

## Facts (29 Nov)

- Toolbox `GET /api/time/work-items?tasks=1` (token or session) answers `{ items: [{ id, name, kind, cortexKey, clientId, parentId, month }], merged: [{ from, into }] }`, active items only, chains resolved; over its cap it answers 500, never a cut list. Without `?tasks=1` it sends top-level items only and no `merged`.
- Toolbox maps a merged id in a submission to its keeper and answers ok; a merge bumps each touched day's `revision` and sets a `merge:<id>` marker as `lastSubmissionId`.
- Live test (test database): after merging HVAC: SEO into HVAC: Soc Med & Email, Toolbox's Friday 27 Nov is revision 3 with the entry on the keeper; Cortex still holds revision 2 and the old id, shows "Closed in Toolbox" and "Work item not loaded", and a re-confirm would get a 409.
- Cortex code: `server/time/toolbox-client.ts` (`workItems()` today calls the list without `?tasks=1`), `server/time/index.ts` (`workItemsList`, cache in `<dataDir>/time/work-items.json`), `day-store.ts`, `submit.ts` (`accepted()` copies `confirmed` from the body sent), `day-view.ts` (`adoptStoredDay`, `mergeEntries`, closed rule), `links.ts` (`links.json`, place → work item), `merge-capture.ts`. UI: `client/src/apps/my-day/MyDayPanel.tsx` (a `<select>` of work items), `MyDaySheet.tsx` (totals by work item).
- Toolbox's `PATCH /api/time/work-items/<id>` (link a Cortex project) accepts a signed-in Toolbox session only, not a Cortex token.

## Decisions

1. **One list, always with tasks.** `toolbox-client.workItems()` calls `?tasks=1` and returns `WireWorkItemList` (`shared/time-contract.ts`). Items and the merge list are cached together in `work-items.json`; a file from before this change loads with `merged: []` and `parentId`/`month` null. A failed fetch (500 over the cap, network, anything) keeps the saved list and `WorkItemsAnswer.stale` is true.
   Plain: the list always includes tasks, and a bad fetch never empties it.

2. **One pure re-point function.** New `server/time/repoint.ts`: `buildMergeMap(merged)` (follows chains defensively, ignores a cycle or self-map), `repointId(id, map)`, and functions that re-point a stored day file and `links.json` and report whether anything changed. Pure, tested first.
   Plain: one small, well-tested piece decides "this old project is now that one".

3. **What gets re-pointed, and what never does.** In every stored day: each entry's `values.workItemId`, its `confirmed` copy and `captured.workItemId`; in `links.json`, every remembered work item. **Never `pending.body`**: a send already waiting goes as it was (Toolbox maps it). A re-point is not the person's edit: no "Edited" mark, no change entry, no new pending send, and the day's status doesn't change because of it.
   Plain: Cortex quietly swaps the closed project for the kept one everywhere it remembers it, and it doesn't count as you changing anything.

4. **When it runs.** (a) After every successful list fetch: all stored days in the change window (`MAX_CHANGE_AGE_DAYS`) and `links.json`, written atomically, one day file at a time. (b) Whenever a day is loaded, before `adoptStoredDay`, `mergeEntries` and the closed rule in `day-view.ts`. (c) After every accepted send, because `accepted()` copies `confirmed` from the body sent. (d) On the Toolbox stored day Cortex reads, before comparing it.
   Plain: whichever way you come to a day, it already shows the kept project.

5. **A merge-only conflict sorts itself out once.** When a send gets a 409 conflict, Cortex reads Toolbox's stored day. If, after re-pointing both sides, the only differences are the revision and the merge marker, Cortex adopts the stored revision and sends again **once** with a new `submissionId` and the re-pointed body (a new pending send; the old `pending.body` is not rewritten). A second conflict, or any other difference, is an ordinary conflict as today. (Narrow exception to My day decision 20, as the parent plan's decision 28 says.)
   Plain: a merge in Toolbox doesn't leave your day stuck; anything more than a merge still asks you.

6. **The picker: project first, then task.** The work item field shows top-level items; picking one that has tasks shows a second, optional "Task" field. A retainer shows only tasks whose `month` is the entry's month (`startAt`'s London month) plus tasks with no month; other kinds show all their tasks. Search (type to filter) finds projects and tasks, a task shown as "Project › Task". An entry already on a task shows both fields filled. "Closed in Toolbox" stays for an id that is neither listed nor in the merge map.
   Plain: pick the project, then the task if you want; a retainer only offers this month's tasks.

7. **Totals.** "Totals by work item" groups by project; task time is counted in its project's line, with each task's time listed under it.
   Plain: the day's totals show each project, with its tasks inside it.

8. **Remember.** Remembering a chat place can store a task id (as today, any work item id). Re-pointing follows merges for it (decision 3).

9. **The project card link (parent decision 13) is not in this branch.** Toolbox's link route accepts only a Toolbox session, so Cortex can't call it with its token, and opening that route to tokens is a Toolbox security change. Recorded as a follow-up for both repos. **Overseer to confirm or overrule.**
   Plain: linking a Cortex project card to a monday project comes later; this branch is the picker and merges.

10. **Help and What's new.** `help/my-day.md` gains the project → task picker and "if an admin merges two projects, your days follow". The note goes in `help/whats-new/0.99.0.md` if 0.99.0 is still unreleased when this merges (My day ships in it), else a new note for the next version.

## Overseer pre-review (29 Nov, binding; replaces anything above it contradicts)

11. **A 409 forces a fresh list first.** On a conflict, fetch the list (`?tasks=1`) and re-point before comparing (`server/time/index.ts:213` fetches once per run, so a merge made while Cortex is open would be unknown). If that fetch fails, it is an ordinary conflict.
    Plain: the common case, a merge while Cortex is open, sorts itself out.
12. **"Merge-only" is defined by content** (Cortex can't see Toolbox's marker; `StoredDay` has no submission id). After re-pointing both sides, compare the stored day with Cortex's copies over the same live entry ids and the five logged fields (`startAt`, `minutes`, `workItemId`, `description`, `billable`):
    - stored equals the body that was sent → it already landed: adopt the stored day, send nothing;
    - stored equals the entries' `confirmed` copies and the day's revision is ≥ 1 → adopt the stored revision and re-send once, with a body built fresh (`changes: []`) and a new `submissionId`;
    - anything else, revision 0 included → an ordinary conflict, as today.
    This replaces decision 5's "only differences are the revision and the merge marker".
    Plain: only a pure merge re-sends by itself; any real difference still asks you.
13. **Re-point runs inside the day's queue, never as a separate write.** Days through `days.update` (`server/time/day-store.ts:313`); `links.json` through a new queued method in `server/time/links.ts`. In `accepted()` (`server/time/submit.ts:200-217`) re-point `confirmed` before `deriveStatus`, inside the same save as `applyResult` (`server/time/index.ts:548`).
    Plain: a refresh during a send can't overwrite a day or label it "changed".
14. **One choke point for loading** (decision 4b): re-point in `current()`, `save()` and `edit()` (`server/time/index.ts:384-411`). Ids arriving from a stale picker are re-pointed before `editEntry` and `links.remember` (`server/time/index.ts:504-508`).
    Plain: picking the old project from a screen left open still lands on the kept one.
15. **Month filter uses the day's `workDate`**, not `startAt` (it can be null). The entry's current task is always among the options, whatever its month (`client/src/apps/my-day/MyDayPanel.tsx:117-119`, `:475`).
    Plain: last month's task doesn't vanish from an entry and get swapped on save.
16. **Parser.** `workItem()` (`server/time/toolbox-client.ts:125-132`) checks `parentId` (string or null) and `month` (`YYYY-MM` or null); a task whose parent isn't in the list is dropped.
    Plain: no orphan tasks in the picker.
17. **Decision 9 confirmed: the project card link is out.** It is a permanent write (Toolbox has no unlink), letting a 90-day token make it needs its own security review, and portal admins aren't yet the same people as owners and scouts. "Remember for" covers the need on each Mac. Record the follow-up in both plans so parent decision 13 isn't read as done. Help must not mention it.

Tests added by the pre-review (C1): a 409 with a stale map; the already-landed case; revision 0 is a normal conflict; a re-point during an in-flight send.

## Team

| Role | Agent and model | Why this model |
|---|---|---|
| Overseer | `overseer`, fable, high (same agent as the parent plan) | plan critique, the open point (decision 9), sign-off |
| Builder C1: list, re-point, conflict | `builder`, opus, high | data integrity across stored days, links and the send/conflict path (hard list) |
| Builder C2: picker, totals, help | `builder`, sonnet, medium | UI, copy and help |
| Reviewers | `reviewer`: correctness and data integrity (opus), UI and copy (sonnet) | security folded into correctness: no new routes, one changed outbound call |

## Files

| Owner | Files |
|---|---|
| Lead | this plan, `shared/time-contract.ts` (done: `WireWorkItem.parentId`/`month`, `WireMerge`, `WireWorkItemList`, `WorkItemsAnswer.stale`, `ToolboxClient.workItems`) |
| C1 | new `server/time/repoint.ts` (+ test), `server/time/toolbox-client.ts`, `server/time/index.ts`, `server/time/day-store.ts`, `server/time/submit.ts`, `server/time/day-view.ts`, `server/time/links.ts`, their tests |
| C2 | `client/src/apps/my-day/*` (picker, totals, `stale` notice), `client/src/api.ts` only if a type needs it, `help/my-day.md`, the What's new note, `client/src/help/whats-new.test.ts` if the note changes version |

## Tests (owed, written first for logic)

- C1: `buildMergeMap` chains and cycles; a day file's `values`, `confirmed` and `captured` re-pointed and `pending.body` untouched; re-point leaves status, "Edited" and changes alone; `links.json` re-pointed; an old `work-items.json` loads; a failed fetch keeps the list and sets `stale`; `?tasks=1` is sent and a malformed `merged` row fails the call; after accept, `confirmed` is re-pointed; a merge-only 409 adopts the revision and re-sends once with a new `submissionId`; a second 409, or a real difference, is a normal conflict.
- C2: the task field appears only for a project with tasks; a retainer offers only the entry's month (and month-less) tasks; search finds a task as "Project › Task"; an entry on a task shows both; totals roll task time into its project; the `stale` notice shows.

## Done when

Type-check, tests, lint and build pass in the worktree; in the test Cortex (port 3516 or 3411) against the local Toolbox on `time-test`, Friday 27 Nov shows the 12 minutes on HVAC: Soc Med & Email with no "Edited" mark, and re-confirming it succeeds; a task can be picked and confirmed; reviews and overseer sign-off; PR open, not merged.

## Review outcomes (29 Nov)

- **Correctness (opus):** two windows confirming the same day at once after a merge re-sent twice. Fixed with a `superseded` step inside the day queue (`server/time/index.ts`): the second window returns confirmed if the day landed, else "not sent" with a plain message. Test "two windows confirming at once after a merge re-send only once" fails without it (5 posts, not 4).
- **UI and copy (sonnet), all fixed:** the Matches `<select>` (first option unpickable, arrow keys picked at once) is now a list of buttons; search shows only with more than 8 top-level items, after the fields; the stale-list notice shows in the panel and above Totals; help keeps "Personal chats never count towards a client." and the failed-send line; one label, "Find a project or task"; Totals task rows carry a visually hidden "task of <project>".
- **Fix-round re-check (opus):** search skipped the retainer month filter, so a November day could pick October's task. Fixed: `searchItems` offers a task only when `tasksFor` would (`client/src/apps/my-day/workItems.test.ts`). Remaining notes were test gaps with no bug.
- **Overseer sign-off (fable):** signed off, no blockers. Two harmless edges noted: an edit saved during a merge re-send goes with it (the person's own edit), and a day where someone had already re-picked the kept project by hand keeps "changed" (confirming sends the same content).
- **Live check:** test Cortex on 3516 against the local Toolbox on `time-test`: 306 items (240 tasks); Friday 27 Nov re-pointed to HVAC: Soc Med & Email with no "Edited" mark; re-confirm succeeded.

## Follow-ups

- **Project card link (parent decision 13) is not done.** Toolbox's link route takes a Toolbox session only. Letting a Cortex token make that permanent write needs a Toolbox change and its own security review, and portal admins should first match owners and scouts. "Remember for" covers the need on each Mac meanwhile.
- Before team use: a read-only monday credential (Ian's choice); make `budgetUsage`'s `items` required when the first report uses it.
