# Log time and the timer: server half (phase B)

Brain plan: `agencybrain/clients/the-digital-stride/projects/tds-time-recording-in-cortex/alpha-live-plan.md`,
decisions 7 to 11, and the binding decisions 21, 23 and 24 (Bar). This file covers the server and the contract.
The screen half (timer bar, Log time forms, help, tour step) is built against `shared/time-contract.ts` section 5b.

## Decisions implemented

- **7, 23 Project memory.** `links.projects` (`server/time/links.ts`) holds Cortex project key to Toolbox item. It
  remembers the project's item, never a monthly task (a task with a `month` is swapped for its parent:
  `rememberableItem`). A Toolbox merge re-points it through the existing `repoint` step; reads also apply the
  merge map. Routes: `GET`/`POST /api/time/project-links`.
- **8 Log time.** `POST /api/time/log` adds a manual entry (source `cortex-task` when `taskId` is given) to the
  given London day through the existing `addEntry` path, so it shows as "Added by you" in My day and is sent on
  Confirm day. `start` is a London clock time `HH:MM` (or null); `minutes` is always required.
- **9, 21 Timer.** One at a time. Start, stop, answer. Stop is safe to repeat (see below). Split at London
  midnight with `londonDayBounds`. Over 10 hours (`TIMER_LONG_MINUTES`) or a slept Mac keeps the stopped timer
  pending until answered: save, shorten (minutes), discard. A saved entry that overlaps a captured chat entry sets
  `overlapsChat` on the answer; both entries are kept.
- **11 Status file.** `<dataDir>/time/timer.json`, 0600, atomic, `version: 1`. Absent = no timer.
  `running: true` = ticking; `running: false` = stopped and waiting for an answer.
- **21 Safe to repeat.** The stop time is saved first. Entry ids are `sha256(timerId|date)` shaped as a UUID. Each
  entry is written inside its day's queue and skipped when that id exists (even if the person removed it). The
  file is removed last. A crash between steps is finished by the next stop, state read or answer.
- **Sleep signal (chosen).** The server writes a heartbeat into `timer.json` every minute while a timer runs and
  on each `GET timer`. A gap over `TIMER_SLEEP_GAP_MINUTES` (10) between beats means the Mac slept (a sleeping Mac
  freezes the server too) or Cortex was closed; `slept` is set and the stop asks. No Mac wake hooks needed.
- **24 Bar (server side).** Nothing ticks on the server; the screen derives elapsed time from `startedAt`.

## Contract (section 5b of `shared/time-contract.ts`)

Routes (`TIME_ROUTES`): `timer` GET, `timerStart` POST, `timerStop` POST, `timerAnswer` POST, `log` POST,
`projectLinks` GET and POST. Owners and scouts only, like all `/api/time/*`; anything else is the same 404.
Types: `TimerFile`, `TimerState` (`idle` | `running` | `asking`), `TimerStartRequest`, `TimerAnswer`
(`timer`, `saved[]`, `overlapsChat`), `TimerAnswerRequest`, `LogTimeRequest`, `LogTimeAnswer`,
`ProjectLinksAnswer`, `ProjectLinkRequest`. `TimeService` gains `timer`, `startTimer`, `stopTimer`, `answerTimer`,
`logTime`, `projectLinks`, `setProjectLink`. Existing routes and types are unchanged.

## Files (server builder)

`shared/time-contract.ts`, `server/time/timer.ts`, `server/time/index.ts`, `server/time/demo.ts`,
`server/http/time-routes.ts`; tests `server/time/timer.test.ts`, `server/time/demo.test.ts`,
`server/http/time-log-routes.test.ts` (through the real request gate).

## Tests

`timer.test.ts` covers start/file, one at a time, restart, bad input, damaged file, stop, `cortex-task` source,
repeat, crash mid-stop, removed entry not revived, midnight split (GMT and BST), chat overlap, long, sleep, save,
shorten, discard, project memory (remember, monthly task, opt out, set, forget, merge) and Log time.

## Screen builder's files

`client/src/**` and `help/**`: timer bar (fixed place, reserves layout space, polite announce of start and stop
only), Start timer on task card, project page and My day, Log time forms, the asking dialog (save, shorten,
discard, overlap note), help pages and pictures, What's new note, tour step with `TOUR_VERSION` bump. Poll
`GET timer` about every 30 seconds while a timer runs (it is also the heartbeat); show time from `startedAt`.

## Review outcomes (30 Nov 2026)

- **Correctness (opus):**
  - **Blocking:** on the clocks-go-back day, a span came to 1,500 minutes. It was refused, and the timer stayed stuck for good. Fixed: each day's span is capped at 1,440 minutes, and a commit refused as a bad request parks the timer as asking with the reason `refused`.
  - The timer is now read whatever the Toolbox connection, so the bar can't disappear.
  - The client remembers the project, never a monthly task.
- **UI and UX (sonnet):**
  - Fixed panels start below the bar.
  - The bar is a solid navy band with a pulsing dot.
  - "Work item" is the name used everywhere.
  - The "remember" tick is clearer.
  - Focus is never stolen from typing.
  - Save shows Saving…, and there is a hint when Toolbox isn't connected.
  - The Refresh line in the help is restored, and the pictures are retaken.
- **Fix-round re-check (opus):** after a stop refused part-way, Shorten reported minutes it never wrote. Fixed, with a test, and the ask now says to check My day.
- **Overseer (fable):** signed off. Its should-fix is done: a chat's "Remember for" can hold a monthly task, so the timer uses that task's project. Test: "uses the project, never a monthly task, when a chat remembered a task for that project".
- **Accepted:**
  - A whole-day span on the 25-hour day saves 1,440 minutes; such a timer always asks first.
  - Log time's Save isn't repeat-safe; a double entry would show in My day.
- **Phase C must carry:** a missing `timer.json` means idle; `running: false` with an `ask` means waiting for an answer.
