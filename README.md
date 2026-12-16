# TDS Brain App

A local "face" for the TDS Agency Brain: a small server on this Mac plus a page in Chrome, so the brain
can be used without a terminal or an IDE. Internal tool. **Local only: this repo has no remote and nothing
here is published.**

- It keeps nothing of the brain's. It reads the brain folder and drives the Claude Code already installed.
- It never changes brain files with its own code; changes go through brain skills (the task tick is the
  one exception, for now).
- Project tracking for the brain guardian (why the app, features, change requests, the "would like"
  pipeline, changelog) lives in the brain at `os/tds-brain-app/`.
- The terminal and the IDE keep working exactly as before.
- How it fits together: open `docs/explainer.html` (the app) and `docs/shell-explainer.html` (the
  screen layout). The look: `docs/design-system.md`. Each piece of work has a plan in `docs/plans/`. To change what Home shows, start with `docs/customising-home.md`.

## What it does

- **Home**: start a chat, optionally for one client, or from a skill. Shows what needs you, your open
  chats and your pinned skills (or the ones you use most).
- **Chats**: talk to Claude in the brain folder, as in the terminal. Approvals and Claude's questions
  appear as cards in the chat. Up to four chats can be open at once; past chats can be reopened.
  When a chat hands parts of a job to helpers, the Chats drawer lists them under that chat: who each one
  is, what it was asked, its level and model, what it is doing now and for how long, then Done, Failed or
  Stopped. They stay listed until you send the next message. Closing a chat stops its helpers too, and
  the close question says so.
  The approval mode is chosen in Settings → Claude → Approvals; until then it follows your Claude Code settings
  (never "skip permissions").
  A chat is TDS or Personal: one started from a personal task is Personal, and "This chat" → Details → Kind
  changes it. Once any chat is Personal, the Chats drawer filters by kind (All / TDS / Personal), like Tasks.
  The app keeps which chats are personal in its own data folder (`chat-kinds.json`), never in the brain.
  An earlier chat can be deleted with its bin button (after a "Move this chat to the Bin?" question): its
  Claude Code history moves to the macOS Bin, so Finder's Put Back restores it, and it also leaves the
  terminal's `claude --resume` list. An open chat has to be closed first. Needs macOS 15 or later (`/usr/bin/trash`).
- **Attachments**: drop files on a chat, paste a screenshot, or use the paperclip (up to 10 files,
  32 MB each; documents, spreadsheets, slides, text and pictures). Claude files every attachment in
  the brain where `.claude/rules/save-locations.md` says, asks if the client or folder isn't clear,
  and tells you where each went. The app keeps only a private copy in its data folder until then
  (an hour if unsent, a day once sent).
- **Chat files**: the "This chat" panel's Files tab lists what the chat made or changed, the
  attachments and where they were filed, files named in replies, files it looked at, and web links.
  Text, Markdown and pictures preview in the panel; PDFs and web pages open in Documents or Images.
  File paths in replies and file steps open the file there, and "What changed" shows a file's edits.
  Only files Documents would show you are listed. A reopened chat rebuilds the list from Claude Code's
  own history, which keeps no helper-agent steps, so files only a helper touched don't show there.
- **Tasks**: your tasks and the team's open ones. Ticking, adding, editing, passing to a teammate,
  setting a due date and deleting are off by default, because they change the shared brain; switch
  them on in Settings ("Let the app change tasks"). A tick records who did it and when. Every change
  except the tick is made by the brain's own `todo` skill (see `brain-skills/`), never by the app's
  code, and works exactly as the Workbench does. The skill is open to the whole team (since
  2026-11-25). Weak spots found in the Workbench's behaviour wait for sign-off in
  `os/tds-brain-app/change-requests.md` in the brain.
- **Skills**: the brain's skills and commands you can run. Skills kept for owners and scouts are
  refused for other roles.
- **Guards on the app itself**: only owners and scouts can change TDS Cortex's own code from a chat;
  a team member's request becomes an offer to add a Feature Request task to the TDS Cortex Feedback
  project. Every merge or push from a chat waits for a "merge and push" card with Yes and No buttons
  (never a question in the chat, never "Allow for this chat"); the brain's own plain sync of `main` is
  exempt. See `server/engine/change-guards.ts` and plan `docs/plans/2026-11-25-app-change-guards.md`.
- **Images** and **Documents**: everything in the brain you're allowed to see, by client, in a grid
  or a list, with previews. Pictures, text, Markdown, HTML pages (sandboxed) and PDFs open in the app;
  anything can be downloaded. Document page previews use macOS Quick Look.
- **Settings**: preferences, and what the app found on this computer (brain folder, Claude Code,
  approval mode).

Keys: <kbd>⌘K</kbd> opens the command palette; <kbd>Esc</kbd> closes a drawer. With single-key
shortcuts on (Settings), <kbd>[</kbd> shows or hides the names on the rail, and <kbd>T</kbd>,
<kbd>C</kbd> and <kbd>S</kbd> open Tasks, Chats and Skills.

## Install it (macOS)

The installed app starts by itself when you log in and restarts if it stops. It lives in
`~/Library/Application Support/TDS Brain/`: the code in `app/`, your sign-in secret, settings and
pins in `data/`.

**The easy way:** in Claude Code, in your brain folder, run `/install-brain-app`. `/update-brain-app`
gets new versions and `/doctor-brain-app` checks a broken install. The skills are in
[`brain-skills/`](brain-skills/README.md). By hand:

```bash
APP="$HOME/Library/Application Support/TDS Brain/app"
git clone https://github.com/The-Digital-Stride/tds-brain-app.git "$APP"
cd "$APP" && pnpm install --frozen-lockfile && pnpm build
bin/tds-brain install --brain ~/agencybrain     # your brain folder, wherever it is
```

Needs Node 22.18 or newer, and Claude Code installed and signed in (`claude` on your PATH). The
install checks the brain folder first and changes nothing if it isn't one. It then adds
**TDS Brain Sign-in** to `~/Applications`, starts the service and opens Chrome signed in. If an older
copy is still running on port 3877, quit it first; the install stops and says so.

Already running the app from a clone? Add `--migrate-from <that clone>/data` to bring your sign-in and
pins across once. The old folder is renamed to `data.moved`.

| Command (`bin/tds-brain …`) | What it does |
|---|---|
| `open` | Opens the app in Chrome, signed in (what TDS Brain Sign-in runs) |
| `restart` | Restarts the service, for example after an update |
| `doctor` | Checks Node, tools, Claude Code, the brain, the build and the service, and says what to fix |
| `sign-out-everywhere` | Signs every browser out by making a new sign-in secret, then restarts |
| `uninstall` | Stops the service and removes it and TDS Brain Sign-in. `--all` also removes `data/`; the code is never removed |

**To update:** TDS Brain checks GitHub `main` a few times a day and, when a newer version is there,
shows "TDS Brain x.y.z is available" at the top of the app with an "Update and restart" button
(Settings also has "Check for updates"). The button downloads, installs, builds, checks the new
version starts, then restarts; if any step fails it goes back to the version you had. By hand:
`cd "$APP" && git -c core.hooksPath=/dev/null pull --ff-only && pnpm install --frozen-lockfile && pnpm build && bin/tds-brain restart`,
or `/update-brain-app`. Copies older than in-app updates need one update by hand first.
The service log is `~/Library/Logs/TDS Brain/server.log`.

## Run it from a clone

```bash
pnpm install
pnpm build      # builds the page into dist/client
pnpm start      # starts the server on 127.0.0.1:3877 and opens Chrome
```

Without `TDS_BRAIN_APP_DATA` a clone uses the same data folder as the installed app, so it signs in as
you and, if the installed app is already on the port, simply opens that. Give a development copy its
own `TDS_BRAIN_APP_DATA` and `TDS_BRAIN_APP_PORT`.

### Settings from the environment

| Variable | Default | What it sets |
|---|---|---|
| `TDS_BRAIN_PATH` | `brainPath` in `data/settings.json`, else `~/agencybrain` | The brain folder (the install writes `settings.json`) |
| `TDS_BRAIN_APP_DATA` | `~/Library/Application Support/TDS Brain/data` | The app's own folder: sign-in secret, preferences, picture cache |
| `TDS_BRAIN_APP_PORT` | `3877` | The port |
| `TDS_CLAUDE_PATH` | `claude` on PATH | Which Claude Code to drive |

`node server/index.ts --no-open` starts it without opening Chrome.

## Working on it

Keep this folder on `main` so the app you use every day always starts from finished work. Build new
features in a separate worktree, and try them on a second port so the real app is never touched:

```bash
git worktree add ../tds-brain-app-<task> -b <task>
cd ../tds-brain-app-<task> && pnpm install
pnpm exec vite build --outDir /tmp/tba-preview/dist/client --emptyOutDir   # never this folder's dist/
```

Then run a copy of `server/` and `shared/` beside that `dist/client` with `TDS_BRAIN_APP_PORT=3878`
and its own `TDS_BRAIN_APP_DATA`.

Checks:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm check      # all of the above plus a build (rewrites dist/client, so not in the folder the real app runs from)
```

### Versions

The version is `version` in `package.json` (Settings shows it). It goes up by itself: when commits land
on `main`, a git hook in `.githooks/` looks at the ones since the last release that aren't pushed yet and
makes one `chore(release): vX.Y.Z` commit, with an entry in `CHANGELOG.md`.

| Commit type | Bump |
| --- | --- |
| `feat` | minor (0.2.0 → 0.3.0) |
| `fix`, `perf`, `refactor` | patch (0.2.0 → 0.2.1) |
| `!` after the type, or a `BREAKING CHANGE:` line | major (0.2.0 → 1.0.0) |
| `chore`, `docs`, `style`, `test`, `ci`, `build` | none |

Task branches never bump, so branches don't conflict over the version; merging one into `main` does.
If something reaches `main` without a hook running (a cherry-pick, say), pushing `main` adds the
release commit and stops; push again to include it. On `main` the newest commit is usually the release,
so make a new commit for a fix rather than `git commit --amend`.

A pull request merged on GitHub runs no hook, so the **Release** workflow (`.github/workflows/release.yml`)
does it there: after each push to `main` it runs `scripts/bump-version.ts --ci`, and if a release is due
it opens a `release/vX.Y.Z` pull request holding only `package.json` and `CHANGELOG.md` and merges it.
Don't add a release commit to a task branch by hand; the workflow makes it once the PR is merged.

`pnpm install` turns the hooks on (`git config core.hooksPath .githooks`). Set `SKIP_VERSION_BUMP=1`
to skip them for one commit, merge or push.

## Signing in

The app opens Chrome with a one-time code and then keeps you signed in with a cookie for 30 days.
To sign every browser out, run `bin/tds-brain sign-out-everywhere`.

## Layout

| Folder | What it holds |
|---|---|
| `shared/contract.ts` | The types and routes both halves build against |
| `server/brain/` | Reads the brain folder (skills, tasks, clients, identity, usage, the library and its previews). Never runs brain code in-process |
| `server/engine/` | Drives Claude Code through the Agent SDK: chats, approvals, questions |
| `server/http/` | The local web server and its security checks |
| `server/store/` | The app's own notes (pins, layout), kept in the data folder |
| `server/install/`, `server/cli.ts`, `bin/` | The `tds-brain` command: the login service, TDS Brain Sign-in, `doctor`, moving data across, and the Node finder `bin/node` |
| `server/settings.ts`, `server/brain/locate.ts` | Where the data folder and brain are, and the check that a folder really is a brain |
| `client/src/shell/` | The frame: rail, drawers, side panel, command palette, Home |
| `client/src/components/` | Chat, approval and question cards, Settings |
| `client/src/apps/` | Images and Documents, and the parts they share |
| `client/src/state/` | Page logic kept apart from the screens, so it can be tested |
| `test/fixtures/brain/` | A small pretend brain the tests read |
