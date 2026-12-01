# Cortex Time

A small macOS menu bar app that shows the timer you started in Cortex. It is a read-only mirror: it never starts,
stops or changes a timer, and it never writes `timer.json`.

**Capture is not part of it.** No screenshots, no Screen Recording request, no network calls and no API key.

## What the icon shows

Four shapes (template images, so the state never depends on colour):

| State | Shape | Menu line |
| --- | --- | --- |
| idle | ring | No timer running |
| running | ring with a play triangle, pulsing slowly (still when Reduce Motion is on) | Timer running · 1h 05m |
| paused | ring with two bars | Timer paused · 1h 05m |
| asking | ring with an exclamation mark | Timer stopped: waiting for your answer |

The menu also has "Open Cortex…", "Stop in Cortex…" (while running, paused or asking) and "Quit Cortex Time". Both
open Cortex through the TDS Brain Sign-in app (`uk.co.thedigitalstride.tds-brain.signin`, installed by the server in
`~/Applications`). If it is not installed, they open `http://127.0.0.1:<port>` (`TDS_BRAIN_APP_PORT`, default 3877).
The elapsed time ticks only while the menu is open.

## The timer file

In order: `--timer-file <path>`, the `CORTEX_TIME_TIMER_FILE` environment variable, then the default
`~/Library/Application Support/TDS Brain/data/time/timer.json`. The default is how the server resolves it:
`TIMER_FILE` (`time/timer.json`, `shared/time-contract.ts`) inside the data folder (`server/settings.ts`: the
`TDS_BRAIN_APP_DATA` variable if it is an absolute path, otherwise the folder above).

It watches the file's folder, with a 5-second poll as a fallback, and copes with the folder not existing yet.

### Reading rules

Mirrors `shared/cortex-time-contract.ts` section 2; the reader is `Sources/CortexTimeCore/TimerReader.swift`.

- No file: idle. Unreadable or invalid JSON, or a `version` that is not a number: nothing crashes; the app keeps its
  last state for 10 seconds, then shows idle. Any numeric `version` is read.
- `running: true` with a non-empty `pausedAt`: paused. `running: true` otherwise: running.
- `running: false` with `ask` set: asking (no clock). `running: false` with `ask` null: idle.
- Worked time = now − `startedAt` − finished `pauses` − (now − `pausedAt`, only while paused). Never negative; a
  `startedAt` in the future reads as 0. Absent `pausedAt` or `pauses` (older files) read as null and none.
- Labels and project names are never read by the reader and never logged.

## Build and test

```sh
./test.sh                      # reader tests (Swift Testing; XCTest is not needed)
swift build                    # debug build
./build.sh [staging-folder]    # Cortex Time.app, default ./dist (git-ignored)
```

`test.sh` is `swift test` plus the flags that point SwiftPM at the Command Line Tools' Testing framework, which it
does not always find by itself.

`build.sh` uses a system-only `PATH`, ignores any `SIGN_IDENTITY`, signs with the "Cortex Time Dev" identity when it
exists (make it once with `./make-signing-identity.sh`) and otherwise ad-hoc, for a manual dev build only. It never
installs the app and never loads a login item. Run the result with `open "dist/Cortex Time.app"`, or pass a timer
file: `"dist/Cortex Time.app/Contents/MacOS/cortex-time" --timer-file /path/to/timer.json`.

The fixtures in `Tests/fixtures/*.json`, with `expected.json` (the state and worked seconds for each at a fixed
`now`), are shared with the server's TypeScript test. `missing.json` is listed there on purpose and has no file.

The version is in `VERSION` and is stamped into the bundle as `CFBundleShortVersionString`.
