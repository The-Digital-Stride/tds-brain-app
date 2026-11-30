# Timer chip and Pause (2026-11-30)

Ian: the navy timer band blends into the window; group everything together, a visible clock whose hands turn while it runs, a Pause button, drop "Timer running", button-sized, green, rail full height with the timer above the page beside the rail, card corners, even 6px spacing round the buttons, Pause/Resume one width, slide-in animation. Design: claude.ai/artifact/FGaLPB6G8L6JpkrJRgLQHg (agreed with Ian).

## Decisions

1. **Pause keeps the timer running.** `TimerFile` stays version 1 and gains `pausedAt: string | null` (when the current pause began) and `pauses: Array<{ from: string; to: string }>` (finished pauses, at most 100; a 101st pause is refused with a plain message). Old files without them read as `null` / `[]`. `running` stays true while paused, so start/stop/ask rules and Cortex Time's "running" meaning are unchanged.
   Plain: pausing never ends the timer; older timer files keep working.
2. **Worked time leaves out pauses.** Worked = (end − start) − the paused time inside it, the open pause included. Stop while paused ends the work at the pause's start. The 10-hour check, the asking `minutes`, Shorten's limit and each day's entry use worked minutes. Shorten to m keeps the first m worked minutes.
   Plain: a lunch break isn't counted, and Shorten still means "keep the first N minutes I actually worked".
3. **One entry per London day, as now.** Its start is the first worked instant that day; its minutes are that day's worked minutes; a day with under one worked minute is dropped (when other days have time). Entry ids stay `timerEntryId(timer id, date)`, so a repeated stop is still safe.
   Plain: a paused timer still lands as one tidy entry per day in My day.
4. **No sleep flag from a pause.** No heartbeat while paused; Resume resets `heartbeatAt`.
   Plain: leaving the Mac asleep during a pause doesn't trigger the "did your Mac sleep?" question.
5. **Routes.** `POST /api/time/timer/pause` and `/resume` return `TimerState`. Pausing a paused timer or resuming a ticking one returns the state unchanged; with no timer, or one waiting for an answer, a plain bad-request message. Running `TimerState` gains `pausedAt: string | null` and `pausedMs: number` (finished pauses, in ms).
6. **The chip.** A green (`--state-ok`, white `--on-accent` text 5:1) chip, 44px tall, radius 18 (the sheet's `--r-18`), padding 6px 6px 6px 12px. Inside: a 22px clock (circle, two hands; the hands turn, long one every 4s and short one every 48s, only while ticking; still under reduced motion), the worked time (tabular, bold), the label (full; ellipsis only when there's no room; hidden under 600px), then Pause/Resume and Stop: 32px tall, radius 12, 6px apart, the button sized for "Resume" whichever word shows. "Timer running" goes.
7. **Placement.** The rail runs the full height of the window. The timer zone sits in the column right of the rail, above the drawers and the page, left-aligned, and pushes them down. The amber "needs an answer" band, the Toolbox connection strip and notices sit in the same zone at its full width, radius 18.
8. **Motion.** When the zone appears, its row opens (the page slides down) and the chip slides down 18px and fades in, about 0.3s, starting 0.1s after the row; the reverse when it goes. None under reduced motion.
9. **Release.** `feat(time)` → 0.103.0, with the help page, pictures, What's new and design system updated in the branch.

## Team
- Opus builder: decisions 1–5 (data integrity: how saved time is worked out).
- Sonnet builder: decisions 6–8 (UI).
- UX/UI expert sign-off; Opus correctness reviewer on the server change.
