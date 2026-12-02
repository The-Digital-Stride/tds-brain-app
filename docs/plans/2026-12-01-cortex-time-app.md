# Cortex Time, the menu bar app (Phase C)

Date: 2026-12-01 · Size: L · Branch: `cortex-time-app` · Contract: `shared/cortex-time-contract.ts`
Source decisions: the alpha-live plan (Phase C, decisions 13 to 16) and the overseer pre-review, which overrides it where they conflict (decisions 22, 23 and 24, the C items). Parent plan sections 6 and 8.

## Objective

Owners and scouts press one button in Settings and a small app, Cortex Time, is built on that Mac, installed in `~/Applications`, set to start at login and checked by `doctor`. Its menu bar icon follows `<dataDir>/time/timer.json`, so the timer is visible when Cortex is not in front: still when idle, a slow pulse while ticking, steady and different when paused, and a needs-attention look when Cortex is waiting for an answer. Cortex's Update button rebuilds it when its own version changed. Screenshot capture, the old app's main job, ships switched off and does nothing until the person agrees.

Not in this plan: a Developer ID or notarisation, a shared Anthropic key or proxy, a cloud brain, turning capture on for the team, and changing how Cortex saves time. The app only reads the timer.

## Facts

- `timer.json` is `TIMER_FILE = 'time/timer.json'` under the data folder (`shared/time-contract.ts:554`). The type is `TimerFile` (`:575`). A missing file means no timer (`:572`). `running: true` is ticking, or paused when `pausedAt` is set (`:573`, `:603`). `running: false` with an `ask` is stopped and waiting for an answer, and the comment says Cortex Time treats it as not running (`:573`).
- Pause arrived in v0.103.0 (`docs/plans/2026-11-30-timer-chip-pause.md`, decision 1): `pausedAt` and `pauses` are absent in older files and read as `null` and `[]`. Worked time leaves out pauses (decision 2 of that plan; the `TimerState` comment at `time-contract.ts:634`).
- The server writes the file atomically: a temporary file with mode 0600, then `rename`, then `chmod` (`server/time/timer.ts:310-317`), inside a 0700 folder. A reader sees the old file or the new one, never half. A bad file is set aside as `timer.json.bad-<ms>` (`:304`).
- The data folder is `resolveDataDir(env, home)`: `TDS_BRAIN_APP_DATA` if absolute, else the installed default (`server/settings.ts:39`, `:22`). The brain is `resolveBrainPath(env, settings, home)`: `TDS_BRAIN_PATH`, then `settings.brainPath`, then `<home>/agencybrain` (`server/settings.ts:99-110`).
- The Update button runs `runUpdate`: download and merge, install if the lockfile changed, build the client, boot-check, swap the client build (`server/update/updater.ts:428-505`), then `phase = 'restarting'` and `deps.restart()` (`:527-531`). A failed step rolls back (`:514`). Commands go through `createRunner`: no shell, fixed arguments, a timeout, and the whole process group is killed (`server/update/run.ts:43`).
- The login item pattern: a user LaunchAgent made by `renderLaunchAgent` (`server/install/plist.ts:17`), driven by `createLaunchctl(run, uid, label)` with `bootout`, `enable`, `bootstrap`, `kickstart`, `isLoaded` and `isDisabled` (`server/install/launchctl.ts:22-56`). `installPaths` puts the Sign-in app at `~/Applications` (`server/install/install.ts:59`). Names live in `shared/install-contract.ts:238-243`.
- Doctor takes injected probes and returns one `DoctorResult` per `DoctorCheck` (`server/install/doctor.ts`, e.g. `'login-item'` at `:127`, `'signin-app'` at `:135`). The check ids are the union at `shared/install-contract.ts:272`.
- A launchd job has no terminal but does run in the person's graphical session. The Sign-in app already shows a dialog from a script with `osascript` for that reason (`server/install/signin-app.ts:46`).
- Every `/api` route sits behind `checkRequest`: Host check, same-origin, then a session cookie derived from the launch token (`server/http/security.ts:233`, `:180`). The time routes answer 404 to anyone but owners and scouts (`server/http/time-routes.ts:277`).
- Settings is tabs (`client/src/shell/settings-tabs.ts`); the General tab holds the Toolbox address (`client/src/components/SettingsView.tsx:154`). Help pages are at most 350 words and a sentence at most 25 words, grade 9 or lower (`client/src/help/contract.ts:65-69`). A What's new note body is at most 120 words (`client/src/help/whats-new.ts:10`), in `help/whats-new/<version>.md`.
- The existing menu bar app is a Swift package (macOS 14, one executable target, 12 source files, `Tools/make-icon.swift`, `Resources/Info.plist`, `build.sh`, `make-signing-identity.sh`; 1,728 lines of Swift). It builds with `swift build -c release`, runs a built-in `--selftest`, signs with a self-signed identity so permission survives rebuilds, and uses `SMAppService.mainApp` for its login item.

## Decisions

### Copying in

1. **A fresh copy into `cortex-time/`, scrubbed, with no history** (overseer 22). Copy the files into a new folder by hand (no `git subtree`, no `filter-repo`, no history), then scrub:
   - Client names out of the analyser prompt and the menu code. The prompt keeps its structure; the project list the model is told about comes from Cortex's project list at run time (a later step; for now an empty, generic list).
   - A new TDS bundle id, `uk.co.thedigitalstride.cortex-time`, in `Info.plist`, the build script, the code-sign identifier, defaults keys and the Keychain service name. The old id is never reused.
   - The app's name, folder names (`Application Support/Cortex Time`), the signing identity name (`Cortex Time Dev`) and the stdio tool names are all new. The copyright line and every user-facing string become UK English.
   - Drop `dist/`, `.build/`, any log or sample data, and the pre-built icon file; the icon is rendered by the build from `Tools/make-icon.swift`.
   - Add `cortex-time/.build/` and `cortex-time/dist/` to `.gitignore`.
   Plain: the old app is copied in as a new app, with its history and its client names left behind.

2. **A scan test guards the folder** (`server/cortex-time/scan.test.ts`). It has two parts.
   - **Always runs (CI too):** patterns that need no list. Secret-looking strings (`sk-ant-`, `Bearer ` with a long token, `api[-_]?key` next to a long literal, 32+ character hex or base64 runs), any `/Users/<name>` path, `com.ianhancock`, an email address that is not `noreply@`, and the old app's name. The name is built from two string pieces in the test, so the word never appears in any repo file. It also fails if `.build`, `dist`, a `.p12`, `.pem`, `.key`, `.jsonl` or `.env` file is under `cortex-time/`.
   - **Needs the brain, skipped in CI:** client names. At test time it resolves the brain the same way the server does (`resolveBrainPath(process.env, readSettings(resolveDataDir(process.env, home)), home)`), lists the folder names in `<brain>/clients/`, and turns each into variants (the slug, spaces for hyphens, the words joined, each word of 5 or more letters that is not a common English word). It skips the brand's own folder. It scans case-insensitively. It skips with a printed reason when `process.env.CI` is set, or the brain or its `clients/` folder is missing or unreadable. It never writes a name into any output: a failure prints `file:line` and "a client name (entry N of the list)" only. The list lives in memory only and is never logged or written to disk.
   Plain: a test fails if a client name or something that looks like a password gets into the Swift folder, and the names come from your own brain, never from the repo.

3. **Cortex Time has its own version** in `cortex-time/VERSION` (one line, `x.y.z`, starting `0.1.0`). The build script stamps it into the bundle's `Info.plist` as `CFBundleShortVersionString` and the build number. `VERSION` is the single source: the update engine compares it to the installed bundle's `CFBundleShortVersionString`. A change to the Swift code without a `VERSION` bump does not rebuild on update, so the Swift builder bumps it with every source change (open question 3).
   Plain: the app's own version number decides when it is rebuilt, not Cortex's.

### Install

4. **`POST /api/cortex-time/install`, no parameters** (overseer 24). Owners and scouts only, behind the existing gate. Any body, query or header that carries a value is a 400, so the caller can choose nothing. It answers at once and the build runs in the background: `202 {outcome:'started'}`, or `200 {outcome:'already-installed'}` when the bundle is in place at the available version and the login item is on, or `200 {outcome:'already-building'}` while one runs. `GET /api/cortex-time` returns the status (`CortexTimeStatus`, in the contract): `installed`, `version`, `available`, `outOfDate`, `building`, `lastError`, `loginItem`. Only one build runs at a time, held by a lock file in `<dataDir>/cortex-time/`, so a double press or an update during an install never builds twice.
   The route does no more than call a service in `server/cortex-time/`. Everything it runs is fixed: `<appRoot>/cortex-time/install.sh`, with no arguments, through `createRunner` (no shell). The only inputs are the home folder and app root the server already holds. Off a Mac it answers `supported: false` and 404 for install.
   Plain: one button, nothing to choose, and pressing it twice does no harm.

5. **What the install script does.** `cortex-time/install.sh` (zsh, `set -euo pipefail`, every variable quoted), in this order and each step safe to repeat:
   1. Check `xcode-select -p`. If Apple's command line tools are missing, stop with `no-tools` and the plain sentence "Apple's command line tools are not installed, so run `xcode-select --install` and press Install again." It never starts that installer itself.
   2. Run `make-signing-identity.sh` (decision 6). It creates or reuses the `Cortex Time Dev` identity.
   3. `swift build -c release`, then the app's `--selftest` (kept; it is the fallback when XCTest is missing, see decision 15), then assemble the bundle in a temporary folder inside `cortex-time/dist/`: copy the executable, stamp `Info.plist` with the version from `VERSION`, render the icon, sign by certificate hash with identifier `uk.co.thedigitalstride.cortex-time`, and check with `codesign --verify`.
   4. Quit the running app (if any) with `launchctl bootout`, replace `~/Applications/Cortex Time.app` by renaming the new bundle into place (never copy over a running one), and set the bundle's modification time.
   5. Write the login item (decision 7), `bootstrap` and `kickstart` it.
   6. Print one line of JSON on its last line, `{ "version": "x.y.z", "signed": "identity" }`, which the service reads.
   Nothing here touches the brain, the Anthropic key or Screen Recording. A failure at any step leaves the previous installed app untouched and sets `lastFailure` and a plain `lastError`.
   Plain: the script builds the app, signs it, drops it into your Applications folder and sets it to start at login, and a failed build leaves what was there alone.

6. **The signing-identity password prompt: a macOS system dialog, started from Cortex, with a short explainer shown first through `osascript`. Not a Terminal window.**
   - The server runs under launchd, so there is no terminal and no `stdin`. But a LaunchAgent runs in the person's graphical session, so macOS can show its own password or Touch ID sheet for `security add-trusted-cert` and for the keychain import. That is the prompt the existing identity script already causes, so the script needs no change to show it.
   - Before the script reaches that step, the service shows a one-button `osascript` dialog, the same way the Sign-in app does (`signin-app.ts:46`): "Cortex Time needs a one-off permission. Your Mac will ask for its password so Cortex Time can keep its settings when it is updated." Then the system sheet appears. The dialog is shown only when the identity is not already trusted (checked with `security find-identity`), so a reinstall or update never prompts.
   - Why not Terminal: opening Terminal needs Automation permission (a second prompt for the person) and a visible window with the person's password typed into a shell; it is fragile, hard to tell cancel from failure, and it is the kind of step a non-technical team member will close. The system sheet is what macOS people expect, and the script reads its result from the exit code.
   - The script waits up to 10 minutes for an answer (`CORTEX_TIME_BUILD_TIMEOUT_MS`), because the person may be away. A cancel gives `signing-cancelled` and "Cortex Time was not installed because the password prompt was cancelled. Press Install to try again." It does not fall back to unsigned (open question 2).
   - The identity is generated with a temporary key and a throw-away export password that never leaves the temporary folder, which is deleted on exit (`trap`). No password or key is written under the repo or the data folder.
   Plain: your Mac asks for its password once, with a plain note first, and the app never installs half-signed.

7. **The login item is a LaunchAgent, not `SMAppService`.** The old app registers itself with `SMAppService.mainApp`; that needs the bundle to be signed and in a known folder, and the person can switch it off in System Settings. A LaunchAgent made by the existing helpers (`renderLaunchAgent`, `createLaunchctl`) is how Cortex already starts, is idempotent (`bootout` then `bootstrap`), and `doctor` already knows how to read `isDisabled`. Label `uk.co.thedigitalstride.cortex-time`, file `~/Library/LaunchAgents/uk.co.thedigitalstride.cortex-time.plist`, `RunAtLoad` true, `KeepAlive` on crash only (so Quit in the menu stays quit until next login), the executable inside the bundle, logs to `~/Library/Logs/TDS Cortex/cortex-time.log`. The app removes its `SMAppService` code, so there is one login item.
   `renderLaunchAgent` always writes `KeepAlive` true and a throttle, so the server builder either adds an optional field to `LaunchAgentSpec` or renders this plist itself (open question 4).
   Plain: the app starts when you log in, and Cortex can see whether that is switched on.

8. **Visible in `doctor`.** A new check id `'cortex-time'` is added to the `DoctorCheck` union (`shared/install-contract.ts:272`) by the server builder, with injected probes (`isCortexTimeInstalled`, its version, its login item) like the others. It is **not required**: not installed is a pass with the sentence "Cortex Time is not installed. Install it from Settings if you want the timer in the menu bar." Installed and out of date, or the login item off, or the last build failed, is a fail with one plain sentence each saying what to do. It never builds anything.
   Plain: `doctor` tells you whether Cortex Time is there and working, and does not insist on it.

### Update

9. **Update rebuilds Cortex Time only when `cortex-time/VERSION` changed and the app is installed.** A step is added to `runUpdate` after the client swap and before the restart (`updater.ts:505-527`), through an injected `afterUpdate` hook, so the updater has no Swift knowledge and its tests stay as they are. The hook:
   - Compares the new `cortex-time/VERSION` to the installed bundle's version. Equal, or not installed, or no `cortex-time/` folder: `skipped`. No build, no prompt.
   - Different and installed: runs `install.sh` with a 10-minute timeout, in the same way as decision 5, and returns `rebuilt` or `failed`.
   - **Never blocks.** Whatever happens, the hook catches everything, logs one line, never throws, never changes `phase`, never rolls the Cortex update back, and never delays the restart for more than its timeout. A failed build leaves the old Cortex Time app running. The failure is saved to `<dataDir>/cortex-time/state.json` (`lastError`, `lastFailure`, `lastTriedVersion`) and shown as a warning in the Settings section, the Health panel and `doctor` (decision 8). The update's own success message is unchanged.
   - It runs after the swap, so the new code and the new `VERSION` are on disk; and before `restart()`, so the server is still there to write the state. The one-off signing dialog cannot appear during an update, because the identity is already trusted from the install. If it somehow is not, the hook fails fast with `signing-failed` rather than waiting on a prompt nobody is looking at (the script is passed `CORTEX_TIME_NONINTERACTIVE=1`).
   - A failed attempt is not repeated for the same version until the person presses Reinstall or `VERSION` changes again.
   Plain: updating Cortex also updates the menu bar app when it has a new version, and if that fails you get a warning, not a broken update.

### The app

10. **The icon follows `timer.json`.** The Swift app reads the file by the rules in the contract (`TimerReading`, "Reading timer.json"): a missing file is idle; `running: false` with an `ask` is asking; `running: true` with `pausedAt` set is paused; otherwise running; an unreadable file keeps the last state for 10 seconds, then idle. It never writes the file.
    - **Watching:** a `DispatchSource.makeFileSystemObjectSource` on the `time/` folder (not the file, because the server replaces the file by rename, which a file-level watch loses), re-armed if the folder is replaced or does not exist yet, plus a poll every 5 seconds as a fallback. Both call one function, so they cannot disagree. A one-second display timer runs only while the state is running, to update the elapsed time in the menu.
    - **States** (the icon is not told by colour alone; each has a different shape):
      - idle: a static, template clock outline that follows light and dark mode;
      - running: the clock with turning hands and a slow pulse (about 2.4 seconds a cycle, opacity 1 to 0.55), in the running colour;
      - paused: a steady clock with a pause bar, no pulse, no turning;
      - asking: a steady clock with a small badge, in the attention colour.
    - **Reduced motion:** the app reads `NSWorkspace.accessibilityDisplayShouldReduceMotion` at start and on its change notification. When on, running shows steady, full-opacity and does not turn; it is still different from idle by shape and colour.
    - The icon and its states are drawn by code (no extra image files), so there is nothing to scrub.
    Plain: the icon always shows what the timer is doing, even without colour, and stops moving if you ask your Mac to reduce motion.

11. **The menu.** Top to bottom:
    - A heading line: the timer's label and the **worked** time (pauses left out, rule 6), for example "Check the page, 1 h 12 m". Paused says "paused" after it; asking says "waiting for you in Cortex"; idle says "No timer running".
    - **Open in Cortex**, always.
    - **Stop in Cortex**, only while running or paused.
    - A separator, then the capture entry (decision 13), **Open Cortex Time log folder**, the version, and **Quit Cortex Time**.
    **Both Open and Stop open Cortex; neither calls the API.** Cortex's API is behind a session cookie derived from the launch token (`security.ts:180`) and a same-origin check, so a menu app would have to read the token from `runtime.json` and forge a cookie: a second, long-lived way into the app, for the sake of one click. Stopping also sometimes needs an answer (the 10-hour check, a sleep was seen), which only Cortex's screen can ask. So **Stop in Cortex** opens Cortex at its normal address, where the timer chip has Stop. It opens through the existing Sign-in app (`open` of `~/Applications/TDS Brain Sign-in.app`), which already asks the running server for a signed-in address, so Cortex Time holds no token. If the Sign-in app is missing, both items fall back to opening `http://127.0.0.1:<port>` in the browser (the port comes from the app's own config) instead of a disabled "Open Cortex from its launcher" item: it is more useful, and it is local only, so no token or network call is involved.
    Plain: the menu shows the timer; "Stop in Cortex" takes you to the stop button rather than the menu app stopping it behind the scenes.

12. **Pure, tested reader.** The state logic lives in a small pure Swift module (`CortexTimeCore`: `TimerReading`, `readTimer(data:now:)`, worked-time sum, icon state, the reduced-motion choice, and `CaptureGate`), with no AppKit. The app target depends on it. It is tested with Swift tests that load the same JSON cases as a shared fixture file (`cortex-time/Tests/fixtures/timer-cases.json`), and a TypeScript test checks the fixture against `readTimer`'s rules written in the contract, so the two cannot drift (decision 15).
    Plain: the part that decides what the icon shows is small, has no screen code and is tested.

13. **Capture is off on a fresh install** (overseer 24; decision 16). The old app asks for Screen Recording, and for its API key, at launch (`AppDelegate.swift:27-28`) and starts capturing (`startTimer(firstDelay: 15)`, `:30`). Cortex Time does not.
    - `captureEnabled` defaults to false (`CAPTURE_DEFAULT`), read from the app's defaults, never from the repo. Nothing in the launch path calls `CGPreflightScreenCaptureAccess`, `CGRequestScreenCaptureAccess`, any `SCStream` or `SCScreenshotManager` call, the Keychain, or the network. Only the timer-following icon and menu run.
    - All of those calls live behind one `CaptureGate`, which returns "no" unless `captureEnabled` is true **and** the person's first-run answer is "yes". The menu entry **Turn on screenshot capture...** opens a plain explanation first (what is captured, where it goes, that nothing happens until they agree, how to turn it off) with **Not now** as the default button. Only **Turn on** sets the flag and, only then, asks macOS for Screen Recording. Turn off clears the flag and stops capture at once.
    - The Anthropic key comes from `ANTHROPIC_API_KEY` in the app's environment or from the Keychain item, never from a file in the repo and not from a plaintext file (the old app also reads and writes a plaintext key file; Cortex Time drops that). Because the app is started by launchd, the environment variable is rarely there, so the Keychain is the normal route. With a stable local identity (decision 6) the Keychain item's access follows the identity, not each build, so an update does not prompt again. The key is read only when capture is on and only to send a request. The alpha uses Ian's own key; a shared key comes before team use (decision 16).
    - **A test proves it** (decision 15): the gate returns no on a fresh defaults domain; a static test fails if any of the capture or permission calls appear outside `Capture*.swift` and `CaptureGate.swift`, or if `main` or the launch path reference them; and an end-to-end check runs the built app for 20 seconds with an empty defaults domain and `tccutil`-clean state, and checks it made no `.jsonl` log, no network connection, and no Screen Recording entry.
    Plain: installing only adds the timer icon; screenshots and the permission prompt wait until you say yes.

14. **Settings: one "Cortex Time" section on the General tab**, for owners and scouts, below the Toolbox address, as a `Setting` row group in the same layout as its neighbours (sentence-case heading, 14px section heading, 12px hint, 13px buttons, design tokens only, no new sizes or radii, `design-system.test.ts` must pass). It uses the existing `StateNote`, `notice` and button primitives and no new component unless nothing fits. Contents:
    - Status line from `GET /api/cortex-time`: "Not installed", "Installed, version 0.1.0, starts at login", "Installed, an update is waiting" (out of date), "Installing..." with the spinner and `aria-live="polite"`, or "Installed, but the login item is switched off in System Settings".
    - One primary button: **Install Cortex Time** when not installed; **Reinstall** when installed (secondary). Disabled with a reason while building. Pressing it posts to the install route with no body, then polls the status every 3 seconds until `building` is false.
    - The last error as a warning notice with the next step in plain words, and the same notice in the Health panel.
    - One line saying what it does and does not do: "Adds a timer icon to your menu bar. It does not take screenshots." Hidden off a Mac (`supported: false` shows "Cortex Time is for Macs.").
    - UK English throughout ("Install", "Reinstall", "login item", "your Mac", "colour"). The wording guard (`scripts/wording.test.ts`) must pass.
    Plain: Settings shows whether Cortex Time is installed and has one button to install or reinstall it.

15. **Tests, written first for logic.**
    - **Swift (the reader, via `swift test` if the toolchain has XCTest, else the `--selftest` runner):** the first builder step is to run `swift test` on Ian's Mac with Apple's command line tools alone and record whether it works; the old app's `--selftest` suggests it may not. If it does not, the same cases run from `--selftest`, called by `install.sh` and by a vitest wrapper (skipped without `swift`). Cases: no file is idle; empty or garbage keeps the last state and then goes idle; `running: false` with an `ask` is asking; `running: false` without one is idle; `running: true` is running; `pausedAt` set is paused; an older file with no `pausedAt` or `pauses` is running; worked time with two pauses and with an open pause; a future `startedAt` is 0; a newer `version` still reads.
    - **Server, in vitest, with injected probes (no Mac, no `swift`):**
      - install idempotency: a second call while building returns `already-building` and starts nothing; a second call when installed at the available version with the login item on returns `already-installed` and starts nothing; an install after a failure starts again; the route refuses any body or query; a non-owner gets 404;
      - update only on a version change: same version skips; installed and different rebuilds; not installed skips; a missing `cortex-time/` folder skips; a failed build leaves the update's result, phase and restart exactly as without the hook; a thrown error in the hook is caught; the same failed version is not retried;
      - doctor: each state of the new check and that it is not required;
      - the build script: a test runs `install.sh` with a fake `swift`, `security`, `codesign` and `launchctl` on the path in a temporary home and checks the order, the exit codes, that a failed build leaves the old bundle, and that no argument or environment variable from the caller changes what runs (the route's "no parameters" proof);
      - a fresh install never captures: the Swift gate cases above, the static source check, and a test that `Info.plist` has no usage-description or capture default set to on;
      - the scan test (decision 2), with a fixture file that has a planted fake secret and a planted fake name to prove it fails when it should, and a check that it skips and prints why when `CI` is set or the brain is missing.
    - **By hand, once, on a Mac:** the full install from a clean user, the icon in all four states, the reduced-motion setting, an update that changes `VERSION`, and a second Mac (Done when).
    Plain: the logic is tested before it is written, on any machine, and a few Mac-only checks are done by hand.

16. **Help and What's new**, as the help standard requires, in the same branch (the help standard is not enforced by a failing test, so the builder checks it by hand).
    - **A help page** `help/cortex-time.md`: at most 350 words, sentences up to 25 words, grade 9 or lower, UK English, front matter like `help/log-time.md`, roles owner and scout, related to `log-time` and `my-day`, one picture of the four icon states (under 150 KB) made through the existing help shots tooling. It covers: what it is; the install button and the one password prompt (and that the person types it into their Mac, not into Cortex); the four icon looks; what the menu does; that screenshot capture is off until you turn it on; that **Stop in Cortex** opens Cortex; how to remove it (quit it, switch off the login item, delete it from Applications); what to do if the build fails.
    - **A What's new note** `help/whats-new/<next version>.md` (the release is a `feat(time)` minor bump, so 0.104.0 unless another release lands first): at most 120 words, `pages: [cortex-time]`, a few short bullets in the style of `0.99.0.md`.
    - The tour: Settings gains no new rail place, so no tour step is needed; the tour owner checks.
    - `docs/design-system.md` gains one line for the Settings section if it uses a new pattern; if it reuses existing ones it needs nothing.
    - `docs/time-tracking.md` (the privacy note) is **not** changed in this phase: capture stays off, so its promise still holds. It must be rewritten before capture is switched on for anyone (parent plan section 8).
    Plain: the help page and the What's new note ship with the feature.

### Team and files (disjoint)

17. **Three builders, no shared files.** Each owns exactly these paths; a change outside them goes to the lead.

    | Builder | Model | Owns |
    |---|---|---|
    | **Swift app** | sonnet, medium | `cortex-time/**` (Swift sources, `Package.swift`, `Resources`, `Tools`, `VERSION`, `Tests/**`, `install.sh`, `make-signing-identity.sh`, `build.sh`), `.gitignore` (two lines), `server/cortex-time/scan.test.ts` and `server/cortex-time/fixtures/**` |
    | **Server** | sonnet, medium | `server/cortex-time/**` (service, state file, lock, update hook, route handlers, their tests; except the scan test), `server/http/cortex-time-routes.ts` and test, the one-line route registration in `server/http/routes.ts` and `server.ts`, `server/install/doctor.ts` and its test, `shared/install-contract.ts` (one union member, `'cortex-time'`), `server/update/updater.ts` (the hook call only) and its test, `server/cli.ts` (wiring the probes into `doctor`) |
    | **Settings UI and help** | sonnet, medium | `client/src/components/CortexTimeSection.tsx` and test, the one-line mount in `client/src/components/SettingsView.tsx`, `client/src/api.ts` (two calls), `client/src/styles/settings.css`, `help/cortex-time.md`, its picture, `help/whats-new/<version>.md`, `docs/design-system.md` |

    - **Lead owns** `shared/cortex-time-contract.ts` (builders build to it; a change goes through the lead) and this plan.
    - **Order:** the Swift builder starts with the pure reader, the fixture and the scrub (decisions 1, 2, 12). The server builder works against the contract and fakes, in parallel. The UI builder works against the contract's status shape with a fake `api`. They meet on the install script's one-line output and its exit codes, which the contract and decision 5 fix.
    - **Gates and reviews:** a security expert on the install route and `install.sh` / `make-signing-identity.sh` (no caller input reaches a command, quoting, temporary files and their cleanup, the signing identity's lifetime, no secrets written, the no-prompt rule during an update); a UX/UI expert on the Settings section, the menu copy and the icon states; an accessibility check on the icon (shape as well as colour, reduced motion, VoiceOver label on the status item); an Opus correctness review of the update hook and the idempotency; the scan test is run by the lead against the real brain before merge. The overseer signs off.
    Plain: three builders with their own files, and a security and a design check before it lands.

### Done when

18. **Done when:**
    - Gates, reviews and overseer sign-off pass, and the PR is merged (Ian says "merge").
    - **On Ian's Mac:** one press of **Install Cortex Time** builds it, signs it (one password prompt on the first install only), puts it in `~/Applications`, and it starts at login; `tds-brain doctor` shows the new check passing; no Screen Recording prompt and no screenshot appears; the icon flashes (pulses) while a timer runs, holds steady when paused, shows the attention look when Cortex asks, and is still when idle; with Reduce motion on it does not pulse.
    - **An update rebuilds it:** after a change to `cortex-time/VERSION`, the Update button rebuilds it with no prompt; a deliberately broken build shows a warning and the update still finishes.
    - **A second Mac proves it (Ian's step)** before the team: a clean Mac, no old app, Apple's command line tools only, install from Settings, check the icon, update once, and confirm macOS does not block the app. Not before this is the team told.

## Open questions (for the overseer)

1. **Where does the Settings button sit?** This plan uses a section on the General tab. A separate "Time" tab is the alternative if more time settings are coming (capture, exclusions).
2. **A cancelled password prompt:** fail and retry (this plan), or fall back to an ad-hoc signature? Ad-hoc would install fine while capture is off, but macOS would forget the Screen Recording permission after every rebuild once capture is on.
3. **Changing the Swift code without bumping `VERSION`** would not rebuild on update. Should a test fail when `cortex-time/Sources/` differs from the last release without a `VERSION` change? It needs the last tag or the base branch, so it fits a pre-merge check better than a unit test.
4. **`renderLaunchAgent` always uses `KeepAlive: true` and a throttle.** Cortex Time wants "restart only after a crash". Is it right to add an optional field to `LaunchAgentSpec` (a change to an existing contract), or should the Cortex Time service render its own plist?
5. **Keychain or environment for the key.** The old app keeps the key in a plaintext 0600 file; this plan drops that. A Keychain item tied to the local signing identity should not prompt after an update, but that needs proving on a second Mac before capture is switched on.
6. **Two apps at once.** Ian's Mac runs the old app and its tool server. Cortex Time ships with capture off so they do not collide, but the stdio tool names and the data folder change. Does anything of Ian's (an MCP entry, a skill) point at the old names and need a move plan before capture moves over?
7. **The analyser's project list.** Scrubbing the client names leaves the prompt with no project list. Is feeding it from Cortex's project list (a local file Cortex writes) in scope before capture is switched on, or a separate phase?
8. **Does opening Cortex through the Sign-in app on every "Open" feel right?** A deep link to the timer chip would be nicer, but needs a Cortex route; not planned here.

## Overseer pre-review (1 Dec 2026, binding; replaces anything above it contradicts)

**Split:** two PRs.
- **C1** (this branch): the timer-only app in `cortex-time/`, its tests, and a manual `build.sh`.
- **C2:** the install route, the rebuild at start-up, the `doctor` check, Settings and help.

Plain: the app ships first, and the one-button install follows.

### Decisions

1. **Timer-only app (Ian, 1 Dec 2026).** Copy only the menu bar shell, the icon tool and the build scripts.
   - No capture, no analyser, no API key and no MCP server code.
   - The existing menu bar app, its data, its key, its login item and its MCP entry stay untouched.
   - Capture moves later, in its own phase: copy the logs (never move them), then Ian repoints the MCP entry and the brain skill's folder, then removes the old app.

   Plain: this phase's app cannot take screenshots, and the old app keeps working.
2. **The rebuild runs at start-up, never inside `runUpdate`.**
   - It runs in the background, only as the service, and records the version it tried before it starts.
   - A failure shows as a warning (C2).

   Plain: Cortex restarts at once, and the icon catches up.
3. **Prove signing first, with Ian present (C2, before building).**
   - Run the identity script and `codesign` from a launchd job, with a throw-away identity.
   - Count the prompts, and try signing without trust.
   - If a prompt is cancelled, fail and offer a retry. Never fall back to ad-hoc signing, which would lose permissions on every rebuild.

   Plain: the password prompt is proved before it's built on.
4. **The install POST (C2) passes the request gate.**
   - It takes a JSON content type, an empty or `{}` body, and no query (`server/http/security.ts:300-304` answers 415 otherwise).
   - It is tested through `checkRequest`.

   Plain: the button can't fail in use while its tests pass.
5. **No lock file (C2).** Use an in-process flag, and clear the build state at start.

   Plain: a restart can't leave "Installing..." stuck.
6. **The app is told the timer path by its LaunchAgent (C2).**
   - The server writes the plist with the path in the environment or in arguments, and loads it with `createLaunchctl`, through its own renderer, not `LaunchAgentSpec`.
   - The script only builds, signs and stages.
   - For C1, `build.sh` and a manual run take the path as an argument or an environment variable, with a documented default.

   Plain: the icon reads the right file.
7. **Builds run with a fixed environment.** A system-only PATH; no `SIGN_IDENTITY` override.

   Plain: nothing can swap in a fake compiler or signer.
8. **The scan test builds its own failure text** (never `not.toMatch(name)`), so a failing test can't print a client name. The old app's name is checked across all tracked files.
9. **Icon:**
   - A Core Animation pulse.
   - The elapsed time ticks only while the menu is open.
   - The four states have distinct shapes, defined in the contract.
   - It watches `NSWorkspace.shared.notificationCenter` for Reduce Motion changes.

   Plain: light on battery, and clear without motion or colour.
10. **Reading rules:** any numeric `version` is read. Labels are never logged.

    Plain: no names in logs.
11. **Swift Testing** (`Testing.framework` ships with the Command Line Tools; XCTest doesn't).
12. **Open questions answered:**
    - No General tab.
    - Fail and retry rather than ad-hoc.
    - The lead's check before merge.
    - Its own plist renderer.
    - The key stays deferred.
    - No MCP now.
    - Capture is a separate phase.
    - A second Mac before the team: yes.

### Builders for C1 (Sonnet, disjoint)

- **Swift:** `cortex-time/**`.
- **Scan and fixture tests:** `server/cortex-time/*.test.ts`.

Nothing in C1 is on the hard list.

## C2 (2 Dec 2026): the signing test result and the builders

**Signing test** (1 Dec 2026, with Ian, run as a launchd job in the Aqua session, throw-away identity, removed afterwards):

| Step | Result |
|---|---|
| `security import ... -T /usr/bin/codesign` | Silent |
| The first `codesign` | One keychain prompt ("codesign wants to access key"), with a password; Ian clicked Always Allow. It waited about 6 minutes for him without timing out. |
| Signing and verifying with an **untrusted** self-signed identity | Worked |
| `add-trusted-cert` | A second password prompt |
| Re-signing afterwards | Silent |

**Decision C2-1:**
- Drop the trust step. The identity is found by its SHA-1 hash from `security find-identity -p codesigning`, without `-v`.
- Install allows up to 15 minutes for the signing step, then fails with a retry.

Plain: one prompt per Mac, once, and silent rebuilds after that.

**Builders (Sonnet, disjoint):**
- **Server:** `server/cortex-time/**` (not the existing tests), the route registration, the start-up hook, the doctor check, and `cortex-time/make-signing-identity.sh` / `build.sh` for the signing changes.
- **UI:** the Settings section, the client store and API calls, the help page, the picture and the What's new note.
