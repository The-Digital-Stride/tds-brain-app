# Top bar and Tasks: clearer Working on, calmer buttons

Date: 2026-12-05 · Owner: Ian · Lead: Claude (Opus 5.5) · Size XL (one PR, v0.114.0)

## Objective
Ian: "The Working on in the top menu isn't clear enough … new features are getting busy", then "the task buttons are
crowded too", reviewed with a UX expert and shown as a before/after artifact
(https://claude.ai/artifact/LtkeUxYR8UB7QbZvUZxBAB). Ian: "Make all those changes" — every must, should and could.

## Decisions — top bar
1. **Working on looks like a picker.** Outlined button: target icon, small grey "Working on" label, the value
   ("All work") in navy, ▾. On: `--wash` fill, `--blue-ink` text, filled target icon, bold name ("Acme Heating ·
   Boiler quote pack"), the "Working on" label stays, ▾, attached ✕ "Clear Working on: {label}".
   Plain: people see it's a switch and whether it's on.
2. **It opens as a drop-down under the chip**, holding the existing SearchSelect (search field on top); the bar does
   not reflow. Foot note in the list: "Narrows Home, Tasks, Files, Projects and Earlier chats. My day and open chats
   show everything." (wording follows decision 7's outcome).
   Plain: opening it never hides the page title.
3. **A chat's place tag sits right after the chat title** (part of the title group). When the chat's client matches
   Working on's client the tag gets the wash; when it differs the tag is a button "Acme Heating ▾" with a menu: "Work
   on Acme Heating" (sets Working on to the chat's place) and "Open project" (when the chat has a project). The
   unlabelled leave icon becomes a labelled "End chat" button among page actions. Rule kept: choosing where one item
   goes (Chat for) never sets Working on — the menu item is an explicit choice of where you look.
   Plain: the chat's client and Working on stop looking like rivals.
4. **Same place everywhere.** Global group order: Working on · Search · panel toggle, with a fixed 32px slot when the
   place has no panel, and a 16px gap before the global group. At ≤700px the chip drops its "Working on" label (icon +
   name) and Search is an icon (as now).
   Plain: Working on and Search never move between pages.
5. **One word for "off": All work.** The Tasks drawer Client box's empty option says "All work" (was "All clients").
6. **Fewer "{x} only · Clear" lines.** One narrowing line per page at most; Home cards drop theirs (the chip says it).
7. **Projects follows Working on** like Tasks: narrowed to Working on's client, with "N more elsewhere · Show all" /
   "Showing all projects · Back to {client}" using the existing WorkingOnLine + showAllStore('projects') pattern.
   Plain: Projects behaves like the rest.
8. **Breadcrumbs with a clickable lead word**: "Chats / {chat}" (Chats opens the Chats drawer), "Projects / {project}"
   on a project page (Projects returns to the list; the page keeps its heading, drops its own back button if it
   duplicates). The h1 stays the page title.
9. **My day: Disconnect moves to Settings**, and the "Connected to Toolbox" status folds into the date row's status
   line. Settings gets a small Toolbox connection block (where: overseer decides — existing tab vs a new one).
10. **Docs agree**: the ✕ wording is "Clear" everywhere (design-system.md:317 said "Stop working on").

## Decisions — Tasks
11. **Task panel: one action row** — left: Start a chat (primary), Mark as done, Start timer (clock icon); right: Edit,
    then a 32px icon button "More actions" (more icon) opening a menu: Log time, Hand back to {name} (only when it
    applies), hairline, Delete (bin icon, neutral, Undo as today). Pin stays in the header.
    Plain: four buttons and More instead of seven; Delete no longer sits next to Hand back.
12. **Updates composer**: heading "Updates", the box's label visually hidden, one small "Add update" button. Remove
    "Add an update and mark as done"; once text is typed a hint says "Mark as done adds this update too." (Mark as
    done already saves typed text — keep that behaviour.)
13. **Edit form footer: Save (primary) and Cancel only**, left-aligned like the Add form; remove Start a chat, Mark as
    done, Delete from edit mode; close the empty gap above Due date. (Changes design-system rule 6; Ian approved "all".)
14. **Rows**: the blue chat button stays visible; Edit joins Pin in showing on hover / keyboard focus (always visible on
    touch, `@media (hover: none)`).
15. **Facts first** on narrow panels (above Files and links), 2-column grid; "Tomorrow" not "due tomorrow".
16. **Collapse / Open all is an icon button in the drawer header**, before Help: arrows-in icon "Collapse all groups",
    arrows-out "Open all groups" (aria-label + tooltip), aria-pressed or label swap. The old text button row goes.
17. **Docs**: pin vs star wording fixed in design-system.md (:99, :252).

## Shared
- **Menu** component `client/src/shell/Menu.tsx` (lead builds it first): a trigger + `role="menu"` popover with
  menuitems, Esc / outside click closes and returns focus, arrow keys, optional separator and icon per item. Used by
  the task panel's More (11) and the chat tag (3).

## Compatibility
No routes, prefs keys or brain files change. Only UI. Tests that find buttons by old names are updated.
Hand back keeps its form; Delete keeps Undo; Mark as done keeps saving typed update text.

## Team
| Role | Model | Owns |
|---|---|---|
| Overseer (UX + PM) | fable high | plan review, decisions (7, 8, 9 placement), sign-off |
| Lead | opus | Menu.tsx (+test), integration, gates |
| B1 Top bar | sonnet medium | shell/WorkingOnChip.tsx, shell/SheetBar.tsx, shell/PanelToggle.tsx, shell/contract.ts (SheetBarProps), styles/shell.css (sheet bar + chip), components/Chat.tsx (bar part), styles/chat.css (bar tag), App.tsx (crumb), apps/projects/ProjectPage.tsx (header crumb/back only) + their tests |
| B2 Tasks | sonnet medium | shell/TodosDrawer.tsx, shell/TodoPanel.tsx, shell/TodoUpdates.tsx, styles/todo-panel.css, styles/drawers.css + their tests |
| B3 Home, Projects, My day | sonnet medium | shell/Home.tsx, shell/WorkingOnLine.tsx, apps/projects/ProjectList.tsx, state/place-fit.ts ('projects'), apps/my-day/*, shell/settings-tabs.ts + the Settings block it needs + their tests |
| B4 Help + docs (after B1–B3) | sonnet medium | docs/design-system.md, help/*.md, help/whats-new/0.114.0.md, help/shots.json, scripts/help-shots.ts, tour/* if a step moves |
| Reviewers | opus high (correctness), sonnet medium (UI/a11y) | — |
No Opus builder: nothing on the hard list.

## Tests
B1: chip on/off names + ✕; drop-down opens without replacing the chip; Esc returns focus; chat tag match/differ + "Work
on" sets Working on; panel slot present without panel; crumb lead clickable. B2: More menu items/order, Delete via
menu keeps Undo; no "Add an update and mark as done"; hint on typing; edit footer has only Save/Cancel; collapse icon
toggles label; "All work" option. B3: Projects narrows + Show all/Back; Home cards have no "only · Clear"; Settings
Disconnect works; My day has no Disconnect.

## Overseer decisions (pre-review, 2026-12-05) — these override the plan above
Blocking fixed by the lead before building: Menu has side="top"|"bottom", triggerRef, triggerProps, and swallows
single keys while open (shell/Menu.tsx); App.tsx Dock actions has <span id="todo-dock-actions"> before the Tasks
HelpLink for B2 to portal the fold button into.
- O1 (7, Projects): narrow to Working on's client (a project → its client's projects; My projects → personal), before
  Mine/filters/search; ShowAllLine place 'projects' (place-fit.ts:77), label = client name, new variant passthrough, right
  above the tray: "Acme Heating only, 3 more elsewhere · Show all" / "Showing all projects · Back to Acme Heating". N counts
  elsewhere matches of the current filters/search; N=0 → no button. Summary counts the narrowed set; none → "No projects
  for {client} yet." Rename Seg "All projects" → "Everyone" (pairs with Mine). Project page never narrowed, never sets
  Working on. Don't use placeFit.
- O2 (8, crumbs): chat sheet and project page only. SheetBarProps gain onCrumb and titleEnd (chat tag inside .crumb after
  the h1). Lead = bare button.crumb-lead (iron, underline on hover, focus ring, every width). Chats: open-drawer (never
  toggle), focus the drawer heading. Projects: new state/sheet-crumb.ts; ProjectPage registers {lead,title,onLead:()=>held(onBack)}
  in a layout effect, clears on unmount; App.tsx:119 reads it. h1 = project title; delete .proj-back; keep h2.proj-title
  (focus target, Restricted badge). Helper in apps/projects/testing.ts for the "All projects" → "Everyone" test presses.
- O3 (9, Toolbox): no new tab; settings-tabs.ts untouched. Add a second .setting row "Toolbox connection" inside
  components/ToolboxAddress.tsx (status, owner/scout gate, 404 hide already there). Connected: "Connected to Toolbox." +
  Disconnect → Confirm (existing words). Else "Not connected. Connect from My day." After api.timeDisconnect() call
  myDay.setStatus (time/store.ts:108). My day: delete ConnectPanel; summary ends "· Connected to Toolbox" only while
  connected. Settings is eager: don't reuse ConnectPanel or .myday-* classes there.
- O4 (ownership): App.tsx B1 only; projects.css B1 (delete only); home.css, settings.css, ToolboxAddress.tsx(+test) B3;
  WorkingOnLine.tsx B3 only; drawers.css B2 only; ProjectsSheet.tsx and ChatDrawerHead.tsx unchanged; Chat.tsx is right
  (ChatView ~285-316); format.ts shared — B2 drops "due " at the facts call site only. Removed markup takes its CSS:
  .myday-connected (B3), .proj-back (B1), .todo-folds-bar (B2), .wo-pick* (B1).
- O5 (16): labels "Collapse all sections" / "Open all sections" (label swap, no aria-pressed); docs say sections. Keep the
  hidden status line.
- O6 (3): with Working on off the chat tag is still the menu button (plain chip only with no items). End chat = standard
  .btn with the end icon; words hide at ≤699px with data-tip.
- O7 (6): drop only Home's "only · Clear" lines; keep Show all lines on Meetings and Recent chats, and the Tasks drawer's.
- SHOULD adopted: keep #working-on, #working-on-select, "Search or jump to", "Customise Home" (tour + help-shots anchor on
  them); tour text steps.ts:81 "Images and Documents" → Files (words only, no TOUR_VERSION bump); facts first by DOM
  order; Back focus fallback when narrowing hides the row; Menu swallows single keys (done). NICE adopted: collapse the
  empty panel slot at ≤560px; aria-describedby from the hint to Add update.

## Review outcomes
- Overseer pre-review: 4 blocking (Menu opened downwards only, fold button home, crumb plumbing, guard tests): all fixed before building; O1–O7 decided.
- Correctness review (opus high): 2 should, 2 nits, all fixed: Settings Disconnect now clears My day's cached work items (myDay.disconnected); Log time tests + form resets between tasks; dead time/TodoTime.tsx deleted.
- UI review (sonnet medium): Working on note hidden behind the list (moved above it); chat tag can shrink; off-state weight 600; one 700px breakpoint; More is a bordered button; facts read "Passed to you by: name, date". Declined: Toolbox row for members (My day and the time routes are owner/scout only, time-routes.ts:277).
- Lead: orphaned .proj-kind CSS removed; help lines the writer cut for length restored (projects safety lines, todos Clear + Done search, project-chats "Nothing is sent until you press Send").
- Fix-round recheck (opus high): no findings.
- Overseer sign-off: signed off. Opening a project still sets Working on (Ian's 2026-12-05 decision, ProjectPage.tsx:700), so Projects comes back narrowed to that client until Show all — kept; O1's "never sets Working on" was a misreading.
