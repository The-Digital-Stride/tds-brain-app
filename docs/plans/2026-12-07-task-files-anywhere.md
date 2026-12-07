# Files on a task at any point

Date: 2026-12-07 · Size: L · Branch: `task-files-anywhere` · Explainer: none (Ian: no)

## Objective

A file or a link can be added to a task wherever the person is: while adding the task, while editing it, and
on a task they have passed on to a teammate. Today the only place is the read view of a task that is theirs.

## User decisions (fixed)

- Ian, 2026-12-07: a person may add files and links to a task they passed on, **add only** (the same standing
  as adding an update today). Only whoever has the task can remove them.
- No explainer. Base branch `main`. Lands through a PR.
- Standing rules: the app never writes a brain file itself (only the brain's `tdsapp-todo` and `tdsapp-files`
  scripts do); no brain skill changes in this plan; UK English in the UI; the editor always saves markdown;
  never copy real task bodies into the repo; help page, picture and What's new note in the same branch.

## Facts (checked in the code, 2026-12-07)

- `TodoFiles` (client/src/shell/TodoFiles.tsx) is the only "Add a file" / "Add a link" UI. `ReadView` shows it
  for a task in `mine`/`open`; `EditView` and `AddTodoForm` have none; `ReadOnlyView` (Asked, Done, Team)
  shows it with `todo={null}` (read only).
- The server (`changeTodo`, server/brain/todos.ts) only lets `attach`/`link`/upload reach a task listed in
  `mine` or `open`. Its one exception is decision 8 of the task-updates plan: `update` reaches a task in the
  person's Asked list while it waits (`askedWaiting`), unless the project is restricted or the index is unread.
- The brain script (tdsapp-todo.cjs `attach`, `link`) has no owner check, and `add` replies `{ok, file}`. So
  no skill change is needed: the limit is the app server's.
- A task added for someone else never appears in `mine`/`open`, so today the browser cannot name it afterwards.
  The drawer finds a new task of the person's own by comparing keys before and after (`add` in TodosDrawer.tsx).
- The store's `changeTodos` gives each step after the first the version from the fresh list, and stops when
  the task is not in `mine`/`open`. So several steps on an Asked task stop after the first today.
- `buildEditActions` sends `expect: draft.version` on its first step. Nothing updates `draft.version` while
  the editor is open, so a file added from the edit view would make the next Save a false "changed" clash.
- `TodoFiles`'s two pickers (`AddLink`, `LibraryPicker`) are `<form>` elements. `EditView` and `AddTodoForm`
  are forms too, and a form inside a form is invalid HTML (browsers drop or mis-submit it).

## Decisions

1. **The edit view shows the same Files block as the read view**, under Details, working the same way: each
   add or remove saves at once, apart from Save and Cancel. A hint says so ("Files and links save as you add
   them."). After a file change the drawer moves the draft onto the fresh version (`rebase`, quiet when
   `draft.version` was the version the change was sent with, else with the usual "changed" note; judged
   inside the `setDraft` updater), and Save waits while a file change is running. `rebase` must also carry
   the draft's `project` and `stage` through unless they equal the fresh task's (overseer blocker: it drops
   both today, so a file added while editing would undo an unsaved project pick). The hint is tied to the
   block with `aria-describedby`.
   Plain: you can add a file while editing a task, without saving and reopening it first.
2. **The pickers stop being forms.** `AddLink` and `LibraryPicker` become `<div role="group">` with the same
   labels; Enter in any of their inputs (the search field, a tick box, the link fields) is caught at the
   group, skipping `isComposing`: it adds where that is what Enter did before and never submits the form
   around them. Their buttons are `type="button"`. One block then works in the read view, the edit form and the add form.
   Plain: nothing changes to look at; it stops the Add and Edit forms saving by mistake.
3. **The Add form holds files until the task exists.** A "Files and links" block under Details, with the same
   two buttons and pickers, keeps what was chosen (library picks, files from the Mac, links) in the form,
   each row with a Remove. Types, the 32 MB size and the caps are checked as each is chosen. On "Add a task"
   the task is added, then the picks are linked, the files uploaded and the links added, in that order, each
   step carrying the version the one before left (`applyStagedFiles`, client/src/state/todo-staged-files.ts).
   It stops at the first one that fails and says how many went on and which did not. The task itself is
   never rolled back. Held files count as unsaved work ("Discard your changes?"). Instead of the read view's
   one-off question, a line under the list says when uploads will go to the person's own files (no client in
   the brain) or when a personal file is on a team task, worked out live from the project and who it is
   for. When the task is for someone else it names them: "Pete won't be able to open it."
   Plain: you choose the files while you write the task, and they are attached the moment it is added.
4. **The asker may add files and links to a task they passed on (add only).** `changeTodo` lets `attach` and
   `link` reach a waiting Asked task under exactly the rule `update` has (TDS only, not a restricted
   project, not any project while the index is unread, `expect` checked against `AskedTodo.version`), with
   `checkAttach` run against the Asked task. `uploadTodoFile` accepts the same task (destination from its
   `client`, as for the person's own). `detach`, `unlink` and everything else stay `not-found`. Each waiting
   `AskedTodo` carries `canAttach` / `canUpload` / `canLink` (the person's own flags and the `canUpdate`
   rule; all false with changes switched off in Settings). The panel's Asked view shows the block with Add
   and no Remove; its footer line says files and links can be added. Its one-off question before a personal
   upload names the holder ("Pete won't be able to open it."). The Asked list reloads after the reply, so
   `TodoFiles` keeps the version the last change returned and sends that until its `todo.version` prop moves
   on (else a quick second add is a false "changed"). `askedReachable` (one rule for `changeTodo` and
   `uploadTodoFile`) also needs the row's own `canUpdate`, and `deps.asked` lists with the add rule on: the
   Asked list reads the index itself, and if only that read failed a hidden project's row would pass.
   Plain: you can send the logo you forgot to a task that is already with a teammate; only they can take it off.
5. **A task added for someone else gets its files through decision 4**, not through a second server route:
   the browser adds the task, then adds the files as the asker. A task open to anyone is in `open`, so it
   takes them as the person's own does.
   Plain: files work the same whoever the new task is for.
6. **The change reply names the task it wrote.** `TodoList.written = {id, scope, version}` on the reply to
   `add` (from the script's `file`) and to an asker's `update` / `attach` / `link`; `TodoUploadResponse.version`
   after an upload. The server reads the file back and hashes it, as the list does. The store's `changeTodos`
   takes a later step's `expect` from the list first and from `written` when the task is not listed, and
   returns `written`. No request shape changes, so `parseTodoAction` and `parseTodoUploadRequest` are untouched.
   Plain: the app knows which task it just made, so the files go on the right one.
7. **After adding.** For the person's own task the panel stays on it, as now. For someone else's the panel
   closes, as now, and the drawer line says what happened: "Added, with 2 files." or "Added for Pete, but
   \"quote.pdf\" couldn't be added: <reason>. Open it in Asked to add it."
   Plain: you are told plainly if a file did not make it, and where to try again.
8. **Not in this plan:** removing files from a passed-on task; finished tasks and teammates' tasks (read
   only); drag and drop; files placed inside the details text; any brain skill change.

## Overseer pre-review (2026-12-07)

Blocking: `rebase` drops `project` and `stage` (folded into decision 1). Should: Enter caught for every picker
input (decision 2); name the teammate who can't open a personal file (decisions 3 and 4); keep the returned
version on an Asked task (decision 4); the row's own flag in `askedReachable` (decision 4, done). Its calls:
stop at the first failed file and say "2 of 5 added"; an inline note, not a question, in the Add form; keep
the edit hint; keep closing the panel after adding for someone else. Not taken (nice): making `expect`
compulsory on an asker's `attach`/`link` (a team task's stays optional, as the person's own).

## Contract

`shared/contract.ts` (already written, lead): `TodoWritten`, `TodoList.written`, `TodoChangeOutcome.written`,
`AskedTodo.canAttach` / `canUpload` / `canLink`, `TodoUploadResponse.version`, and the notes on `attach`,
`TodoUploadRequest`. `shared/todo-updates-contract.ts`: the action notes. `client/src/store.tsx`:
`ChangeTodosResult.written`, `UploadTodoFileResult.version`.

Client shapes the builder adds (names fixed here):

```ts
// client/src/shell/TodoFiles.tsx
/** The task files are added to. TodoItem fits as it is; an Asked task is { ...asked, scope: 'tds' }. */
export interface TodoFilesTarget { id: string; key: string; scope: TodoScope; version: string; client?: string | null }
// TodoFilesProps: `todo: TodoFilesTarget | null`; new `addOnly?: boolean` (no Remove buttons);
// `holderName?: string` (first name of whoever has the task when it is not this person: named in the personal-file question);
// `onWorking?: (on: boolean) => void`; `onChanged?: (sentVersion: string, list: TodoList | undefined) => void`
// (after any change that wrote something: the version the first step was sent with, and the newest list).

// client/src/state/todo-staged-files.ts
export interface StagedTodoFiles { picks: LibrarySearchHit[]; uploads: File[]; links: { url: string; name: string }[] }
export const NO_STAGED: StagedTodoFiles;
export function stagedCount(s: StagedTodoFiles): number;
export interface StagedOutcome { added: number; total: number; failure: { name: string; message: string } | null }
export function applyStagedFiles(
  target: { id: string; scope: TodoScope; version: string },
  staged: StagedTodoFiles,
  deps: { changeTodos; uploadTodoFile; uploadFile; discardUpload },   // the store's and api's own
  onProgress?: (text: string) => void,
): Promise<StagedOutcome>;
// AddTodoForm: onAdd(action: TodoAction, staged: StagedTodoFiles)
```

## Team and file ownership

| Role | Agent and model | Why this model | Owns (files) |
|---|---|---|---|
| Overseer | `overseer`, fable | plan critique and sign-off | (read-only) |
| Lead (server) | lead | context already loaded; the permission change is small and gets two Opus reviews | `shared/**`, `server/**`, `client/src/store.tsx`, `client/src/store*.test.*`, `client/src/api.ts`, `help/**`, `client/src/help/**`, `docs/plans/**` |
| Builder (panel) | `builder`, sonnet | default (UI) | `client/src/shell/TodoFiles.tsx`, `TodoForms.tsx`, `TodoPanel.tsx`, `TodosDrawer.tsx`, `todo-test-kit.tsx`, their tests, `client/src/state/todo-staged-files.ts` (+ test), `client/src/styles/todo-panel.css` |

## Tests

| Test file | Proves | Owner |
|---|---|---|
| `server/brain/todos.test.ts` | asker `attach` and `link` run on a waiting Asked task and reply `written`; `detach`, `unlink`, `edit`, `due`, `delete` stay `not-found`; a restricted project, an unread index, a done task, a personal scope and a stale `expect` are refused before the script runs; `checkAttach` applies (full task, unlistable path); `add` replies `written` for mine, for someone else and for open; upload to an Asked task picks the client folder, replies `version`, and is refused under the same rules | lead (tests first) |
| `server/brain/todo-asked.test.ts` | `canAttach`/`canUpload`/`canLink` only on waiting rows that pass the `canUpdate` rule | lead |
| `server/http/routes*.test.ts` (through `checkRequest`) | the change reply carries `written`; the Asked reply drops the three flags with changes switched off | lead |
| `client/src/store*.test.*` | a second step on an unlisted task takes `expect` from `written`; without it the save stops as before | lead |
| `client/src/state/todo-staged-files.test.ts` | order (picks, uploads, links), the version chain from list or `written`, stop at first failure with the right counts, a failed upload is discarded | builder (tests first) |
| `client/src/shell/TodoFiles.test.tsx` | no `<form>` in the block; Enter in a picker adds and does not submit a form around it; `addOnly` shows no Remove; an Asked target chains versions from `version` | builder |
| `client/src/shell/TodoForms.test.ts` / `TodoPanel.test.tsx` | Add form stages and unstages, checks type, size and caps, counts as dirty, sends `onAdd(action, staged)`; edit view shows the block and the hint; Asked view shows Add without Remove | builder |
| `client/src/shell/TodosDrawer.changes.test.tsx` | add then files for mine, for someone else (via `written`) and a partial failure message; a file added while editing does not make Save clash | builder |

## Gates

- [x] Type-check · [x] Tests (418 files, 9,239 tests) · [x] Lint (0 errors) · [x] Build
- [x] No unintended large deletions: `git diff main --numstat | awk '$2 > 40'` (only `TodoFiles.tsx`, the planned form-to-group rewrite)
- [x] Domain gates: security (the asker rule), UX/UI (the three places the block now shows)
- [x] Browser check (demo mode, port 3749): add a task with a file and a link; add a file while editing, then Save; add a file to an Asked task; type key by key
- [x] Help: `files-on-todos`, `adding-todos`, `asked-of-others`, What's new 0.117.0, the Add panel and Edit panel pictures

## Review outcomes

Reviewed 2026-12-07: four reviewers on the diff and the requirement only, then a re-check of the fix round, then the overseer.

| Lens | Confirmed | Dropped | What was done |
|---|---|---|---|
| Security (asker rule, upload, `written`) | 0 | 0 | No findings. |
| Correctness, server and store | 1 | 0 | Test gap: an upload to a passed-on task in a hidden project, or with the index unread, had no test. Added in `todo-attachments.test.ts`; it fails with `askedReachable` swapped for `askedWaiting`. |
| Correctness, task panel | 3 | 0 | (a) `add()` opened or closed the panel after the uploads even when the person had moved on: now guarded by `panelNow` (a count of panel moves). (b) `filesChanged` read a stale panel and could put one task's text in another's editor: it now takes the task's key and reads the panel as it is. (c) No test for keeping a picked stage: added. |
| UX/UI and accessibility | 1 | 1 | Sign-off after one fix: the Add form's held files and its "won't be able to open" notes were silent to a screen reader. A hidden status line now says each choice, the count and the notes. A task open to anyone now says "Find it under Open to add the rest." Not taken: hiding "Open it in Asked…" when the Asked row can't be reached (only during an unread index, which passes). |
| Re-check of the fixes | 1 | 0 | The move count missed a second Add form opened from a project page (same mode and key). The form's start now counts as a move; tested. |

Plain: nobody found a way to add to a task that isn't theirs to add to. The real faults were about timing: carrying on with another task while files were still uploading could lose or mix up what was being typed. Those are fixed and tested.

Overseer sign-off: SIGN-OFF, no blockers.

Follow-up (accepted by the overseer, not built): leaving and re-entering Edit on the same task during a multi-file upload can show a false "someone else changed this" note. Nothing is lost and Save still works.

Browser check (Playwright, demo brain): the Add form with a link, a library file and an upload, including a real part-failure ("with 1 of 3 files and links…"); a passed-on task taking two uploads and a link with no Remove; a link added mid-edit with an unsaved title and project, then Save. Enter in a picker never submitted the form around it.
