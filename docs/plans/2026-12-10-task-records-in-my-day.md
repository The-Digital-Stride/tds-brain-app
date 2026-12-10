# Task records in My day

Date: 2026-12-10 · Size: L · Branch: `task-records-in-my-day` · Explainer: none (Ian, 2026-12-10)

## Objective

When an owner or scout opens or adds a task that belongs to a project, My day shows a record of it for that day,
with a way to add time to it. The day is then built from what the person worked on as well as from their chats,
so less time is forgotten when the day is confirmed. Asked for by Ian on 2026-12-10, the day before his ten-day
confirm-your-own-day trial starts.

## Facts checked (2026-12-10)

- A My day entry must have 1 to 1,440 whole minutes. Toolbox's contract says so (`EntryInput.minutes`) and
  `checkValues` (`server/time/changes.ts`), the routes and both forms enforce it. So a record with no time
  cannot be an entry.
- Log time and Start timer on a task card already send `taskId` (`client/src/shell/TodoTimeActions.tsx`), but
  the server only uses it to set the entry's source to `cortex-task` (`server/time/index.ts` `logTime`,
  `server/time/timer.ts`). The entry does not keep which task it was.
- `toInput` (`server/time/submit.ts`) builds what goes to Toolbox field by field, so a new local field on
  `DraftEntry` is never sent. `isEntry` (`server/time/day-store.ts`) ignores fields it doesn't know.
- Every `/api/time/*` route but the connection ones answers 404 to anyone who isn't an owner or scout
  (`server/http/time-routes.ts`). `useTimeAllowed` is the client's matching check.
- All task opens end in `TodoPanel` (`client/src/shell/TodoPanel.tsx`), whichever screen dispatched
  `open-todo`. It shows the person's own task (`todo`), one they passed on (`asked`), a finished one (`done`)
  or a teammate's (`teamTodo`).
- Every add from the app goes through `POST ROUTES.changeTodo` (`server/http/routes.ts`), which answers
  `written` (the new task's id and scope). The person's own new task then opens in the panel; one for someone
  else does not.
- A TDS task's `key` is its file name (`id`). An asked task's key is `asked:todo/<id>`, a teammate's
  `team:todo/<id>`, a personal one `personal/<id>`.
- My day already draws quiet "Nothing recorded" gap lines between entries (`timeline` in `MyDaySheet.tsx`), and
  already hosts `LogTimeForm` (`hold="sheet"`) behind Start timer.
- `LogTimeForm` already takes a project and task (`TimeSpot`), fills in the project's remembered work item,
  offers Add to Toolbox, and saves through `POST /api/time/log` with a date. Its date always starts at today.
- The Cortex Cloud time plan (cortex-cloud `docs/plans/2026-12-10-time-collection-and-reporting.md`, decision 1)
  lists four sources for a day: chats, the timer and Log time, calendar meetings, and entries the person adds.
  Task opens are not one of them. This plan keeps that true: a record is a prompt, and only the time the person
  adds through Log time or the timer becomes an entry.
- Another session's branch (`home-week-panel`) also changes `server/http/routes.ts` and `server/index.ts`.
  Whichever lands second syncs; the hook here is a few lines.

## User decisions (fixed)

- Project tasks only, opened anywhere in the app (Home, the Tasks drawer, search, a project page). A task with
  no project makes no record (Ian, 2026-12-10).
- No visual explainer.
- Lands through a pull request; merged only on Ian's word.

## Decisions (as ruled at the overseer's pre-review, 2026-12-10)

1. **A record is not an entry.** It is a line kept beside the day with no minutes. It is never sent to Toolbox,
   never counted in a total and never stops Confirm day.
   Plain: opening a task can never put time on your day by itself; only you add time.
2. **Records live in their own file per day**, `<dataDir>/time/tasks/<date>.json` (0600, written whole and
   swapped in, one queue per day, like the day drafts). The day draft's file is not reshaped. An unreadable file
   is set aside (`.bad-<time>`) and the day's records start again. A records read that fails gives
   `taskRecords: []`, never a failed day. Records files older than the 62 days My day offers are deleted when a
   task is noted.
   Plain: the new list can't damage or hide a day you have built, and old lists don't pile up.
3. **The record goes on today's day, London time, at the moment it is noted.** Noting the same task again that
   day refreshes the title, project and `lastAt` and nothing else. `created` wins over `opened`, in either order.
   Plain: one line per task per day, however many times you look at it.
4. **Which tasks count (Q2, Q6).** An open TDS task the person may see: their own, one open to anyone, one they
   passed on that is still waiting, or a teammate's. A task added for someone else counts for the person who added
   it. It must match a project that is not personal and not finished (archived). No record for: a personal task, a finished
   task, or a task whose project line matches no project.
   Plain: any open project task you look at or add counts; time on other people's tasks is what gets forgotten.
5. **Only the task's file name comes from the browser.** The server reads the title and project from the brain
   through `brain.teamTodo(id, identity)`, the reader the app already uses for one task, which applies the task
   rule for hidden projects. That lives in `server/time/task-facts.ts` with its own tests. Only file names Log
   time would accept (at most `TASK_RECORD_ID_MAX`) are noted.
   Plain: a web page can't plant a made-up task, and a hidden project's task can't leak into a day.
6. **Opening is noted by the task panel after 3 seconds on show (Q3); adding is noted by the server.**
   `TodoPanel` posts `NoteTaskRequest { how: 'opened' }` once an open TDS task has been shown to an owner or scout
   for `TASK_OPEN_DWELL_MS` (read or edit mode; not the add form, not a finished or personal task).
   `POST ROUTES.changeTodo` calls `time.noteTask({ how: 'created' })` after a successful `add` in TDS scope by an
   owner or scout; the role is checked there, and the call is not awaited. Both are best effort: a failure is
   logged and never reaches the person or fails the add.
   Plain: stepping past a task leaves no line, and a hiccup in My day can never slow or stop adding a task.
7. **A time entry now keeps its task (Q7).** `DraftEntry.taskId` (optional, local only) is set by `logTime` and
   the timer's stop when the request carries a task. Known and accepted: when a day is restored from Toolbox's
   copy (`mergeEntries` in `server/time/submit.ts`), entries rebuilt from Toolbox have no `taskId`, so a task's
   line may come back; Remove clears it. A test states this.
   Plain: the time itself remembers its task.
8. **A record shows until the task has time on that day.** `DayView.taskRecords` leaves out a record that is
   removed, or whose task has a live entry on the day. Adding time from the task card, the timer or My day all
   count. Deleting that entry brings the record back.
   Plain: the line gives way to a normal entry the moment you add time, so nothing is shown twice.
9. **Where it shows (Q1).** Its own card in My day, **Tasks with no time yet**, under Entries, shown only when
   there is at least one record. Each row: the task's title, the project's name, "Opened 10:42" or "Added 10:42",
   an **Add time** button and a **Remove** button. The Entries list and its count are unchanged.
   Plain: opened tasks get their own short list under your entries, so they never swamp them.
10. **Add time opens the existing Log time form** under the row, with the task's title, project, task and the day
    on show filled in (`TimeSpot` gains optional `date`; "changed" is measured from it). The start time is left
    empty (Q5): a clock time would cut minutes from an overlapping chat entry, and the opened moment is a guess.
    Saving is the existing `POST /api/time/log`. The button shows only while Toolbox is connected, as Log time
    does everywhere; the row and Remove always show.
    Plain: it is the same small form as on a task card, and the line shows the time you opened it to copy.
11. **Remove takes the record off that day** (`POST day/:date/task-records/remove`, JSON body). Opening or adding
    the task again that day brings it back at the new time (Q4).
    Plain: Remove means "not now", not "never today".
12. **Limits.** At most `MAX_TASK_RECORDS_PER_DAY` (100) records a day; titles cut to 200 characters.
    Plain: the file can't grow without end.
13. **Demo mode** (`server/time/demo.ts`) carries one made-up record whose task can be given time, so the help
    picture and the browser check can show the card. The demo has no brain behind My day, so the open-to-record
    path is proven by a server test through the real request gate and the real service.
14. **Help.** `help/my-day.md` gains the step, a line saying the list stays on this Mac, and a new picture from
    `pnpm help:shots`; `help/whats-new/0.125.0.md` says what is new. No tour step (no new place in the app).
15. **Wording.** The interface says "task" (never "to-do"; `scripts/wording.test.ts`). UK English.
16. **Privacy (Q8).** The list is a prompt that stays on the Mac; only time the person adds is ever sent. Before
    task records are ever sent anywhere or reach the wider team, the Cortex Cloud time plan must list them as a
    fifth source and the privacy papers must cover them. Ian is told in the finish report.

## Contract

`shared/time-contract.ts`: section 5c (new), `TIME_ROUTES.taskRecords` and `taskRecordRemove`,
`DraftEntry.taskId`, `DayView.taskRecords`, `TimeService.noteTask` and `removeTaskRecord`. Written by the lead
before building; builders change it only through the lead.

Also agreed here, outside that file:

- `TimeServiceDeps.taskFacts?: (taskId: string) => Promise<TaskFacts | null>` (`server/time/index.ts`, Builder A
  declares it). Absent or failing: nothing is noted.
- `server/time/task-facts.ts` (Builder B) exports `createTaskFacts(deps)`, which returns that function, built on
  `brain.teamTodo`, `brain.identity` and `brain.projectsIndex`; Builder B wires it in `server/index.ts`.
- `server/time/task-records.ts` (Builder A) exports `createTaskRecordStore(dataDir, deps?)` and the pure rules
  `noteRecord`, `removeRecord` and `shownRecords(file, draft)`.
- `dayView` (`server/time/day-view.ts`) takes the records to show through its options and puts them on the view.
- `client/src/api.ts`: `timeNoteTask(req)` and `timeRemoveTaskRecord(date, req)` (Builder C).
- `TimeSpot` (`client/src/time/LogTime.tsx`) gains `date?: string` (`YYYY-MM-DD`).

## Team and file ownership

| Role | Agent and model | Why this model | Owns (files) |
|---|---|---|---|
| Overseer | `overseer`, fable, high | plan critique, open questions, sign-off | (read-only) |
| Builder A: day engine | `builder`, opus, high | hard list: a new stored data model, and a change to the day draft's stored shape and to what could reach Toolbox (data integrity); the overseer agreed | `server/time/task-records.ts`, `server/time/task-records.test.ts`, `server/time/index.ts`, `server/time/index.test.ts`, `server/time/day-view.ts`, `server/time/day-view.test.ts`, `server/time/day-store.ts`, `server/time/day-store.test.ts`, `server/time/timer.ts`, `server/time/timer.test.ts`, `server/time/submit.test.ts` |
| Builder B: routes and wiring | `builder`, sonnet, medium | default | `server/time/task-facts.ts`, `server/time/task-facts.test.ts`, `server/http/time-routes.ts`, `server/http/time-routes.test.ts`, `server/http/time-log-routes.test.ts`, `server/http/task-records-gate.test.ts` (new), `server/http/routes.ts`, `server/http/routes.test.ts`, `server/index.ts`, `server/time/demo.ts`, `server/time/demo.test.ts` |
| Builder C: screens | `builder`, sonnet, medium | default (UI) | `client/src/api.ts`, `client/src/api.test.ts`, `client/src/time/task-records.ts` (new) and its test, `client/src/time/LogTime.tsx`, `client/src/time/Time.test.tsx`, `client/src/shell/TodoPanel.tsx` and its tests, `client/src/apps/my-day/*` |
| Lead | this session | contract, help page, pictures, What's new, design-system note, browser check | `shared/time-contract.ts`, `help/*`, `scripts/help-shots.ts`, `client/src/help/*`, `docs/design-system.md`, `docs/plans/*` |
| Reviewers | `reviewer` ×3: correctness (opus, high), security (opus, high), UI and accessibility (sonnet, medium) | per lens | (read-only) |
| UX/UI gate | `expert`, opus, high | project rule: a UX/UI expert signs off every UI change | (read-only) |

No file appears in two rows.

## Tests

| Test file | Proves | Owner |
|---|---|---|
| `server/time/task-records.test.ts` | noting twice keeps one record; `created` wins in either order; remove then note brings it back at the new time; the cap; a record is hidden while a live entry has its `taskId` and returns when that entry is deleted; an unreadable file is set aside; the file is 0600; old files are deleted | A |
| `server/time/index.test.ts` | `noteTask` answers `noted: false` for an unknown task, no project, and when `taskFacts` is absent or throws; `logTime` with a task keeps `taskId` and the record leaves `DayView.taskRecords`; `removeTaskRecord`; records never change totals, gaps or `confirmBlocked`; a records read that fails still answers the day with `taskRecords: []` | A |
| `server/time/timer.test.ts` | a timer started from a task saves `taskId` on its entry | A |
| `server/time/day-store.test.ts` | a saved draft with and without `taskId` on its entries still reads | A |
| `server/time/submit.test.ts` | `taskId` is never in the body sent to Toolbox; an entry rebuilt from Toolbox's copy has no `taskId` (decision 7, stated) | A |
| `server/time/task-facts.test.ts` | a project only for `key` and `legacy` matches on a card that is not personal and not finished; a task `teamTodo` hides is null; a throw is null | B |
| `server/http/time-routes.test.ts` | both new POSTs: exact keys only, a bad or over-long task name is 400, a team member gets 404, a wrong method 405 | B |
| `server/http/task-records-gate.test.ts` | a note sent through the real request gate (`checkRequest`) and a real `createTimeService` (temp data folder, made-up `taskFacts`) shows in that day's view; remove takes it off | B |
| `server/http/routes.test.ts` | an `add` in TDS scope by a scout notes `created`; by a team member it doesn't; a personal add doesn't; a throwing `noteTask` doesn't fail the add | B |
| `server/time/demo.test.ts` | the demo day carries a record; logging time to its task or removing it takes it off | B |
| `client/src/api.test.ts` | both new requests pass the real `checkRequest` with the headers `request()` builds (the 415 lesson) | C |
| `client/src/time/task-records` test, `TodoPanel` tests | a TDS task on show for 3 seconds as a scout posts one note; under 3 seconds, a team member, a personal task, a finished task and the add form post none | C |
| `client/src/apps/my-day/MyDay.test.tsx` | the card shows only with records; rows and buttons; Add time hidden when Toolbox isn't connected; Add time opens the form with the day filled; Remove calls the route; focus lands on a real control after Remove and after a save; the Entries count ignores records | C |
| `client/src/time/Time.test.tsx` | `TimeSpot.date` sets the form's first date and is not "changed" | C |

## Gates

- [ ] Type-check · [ ] Tests · [ ] Lint · [ ] Build (`pnpm check` in the worktree)
- [ ] No unintended large deletions: `git diff origin/main --numstat | awk '$2 > 40'`
- [ ] Domain gates: security (a new route that takes input and reads brain lists); UX/UI expert
- [ ] Browser check (Playwright, demo mode, port 3878, preview in `/tmp/tba-preview-task-records-in-my-day`):
      open a project task, see the row in My day, Add time (typed key by key), see it become an entry; Remove
- [ ] Help: `pnpm help:shots` for the new picture; help checks pass

## Review outcomes

Overseer pre-review (2026-12-10): two blocking points, both applied before building (Add time shows only while
Toolbox is connected; the task reader got its own file, owner and tests, built on `brain.teamTodo`). Six "should"
points, all applied (decisions 2, 5, 6, 7 and 13 and the ownership table). Its answers to Q1 to Q8 are written
into the decisions.

Reviews (2026-12-10), each finding checked in code before acting:

- **Correctness** (1 confirmed, fixed): with the Add time form open, moving to another day that lists the same
  task kept the form open with the first day's date, so the time would land on the day just left.
  `TaskRecords` is now keyed by the day; a test that failed before the fix covers it.
- **Security** (no findings): role gate, exact keys, the task name checked twice, nothing built into a path from
  input, 0600 files, nothing new sent to Toolbox, the gate test in place.
- **UI and accessibility** (1 confirmed, fixed): two bullets on `help/my-day.md` had been joined by a lead edit.
- **UX/UI expert** (5 confirmed, all fixed): from 1100px the new card fell into the 300px side column and pushed
  Totals down (now placed: Tasks under Entries, Totals beside both; checked at 1700px); the row lifted on hover
  though it is not a button; nothing near Confirm day said tasks were waiting (the summary now says "N tasks with
  no time yet"); Remove gave no status line (it now says what went and how to bring it back); no limit on a long
  list (five rows, then Show more).
- Dropped: none.

Also changed after review: `help/my-day.md` was at its 350-word limit, so the card has its own page,
`help/my-day-tasks.md`.

Browser check (playwright-core, demo mode, port 3878): the card shows; Add time opens the form with the day filled
and the start empty; minutes typed key by key save, the line goes and the entry appears, said once, focus on a real
control; Remove by keyboard; narrow (640px) and wide (1700px) layouts; opening a project task posts its note only
after 3 seconds and passes the real request gate (200).

Known limits: a day restored from Toolbox's copy loses `taskId` on rebuilt entries, so a line may come back
(decision 7); an add where the brain can't name the new file notes nothing; the demo's own entries say "Added by
you" where the real service says "From a task".

Overseer sign-off (2026-12-10): **SIGN-OFF**, no blockers; every pre-review point found in the code. Two follow-ups,
neither holding the merge:

1. It read decision 4's "finished project" as also covering a live card with `status: done` that is not yet
   archived. Not changed: in this app "finished" means archived (`todoChatProject` and Working on both test
   `archived` only), and someone opening a task in a project marked done but still live is doing work worth
   recording. Decision 4 and the contract mean archived.
2. Before task records are ever sent anywhere or opened to the wider team, the Cortex Cloud time plan must list
   them as a fifth source (decision 16). Told to Ian in the finish report.

