# Project pickers: one rule everywhere (2026-12-04)

Ian (2026-12-04): "the project picker is not consistent … not all projects are visible. This is confusing and needs reviewing across the app." Also a double scroll bar in the picker (fixed: `.popover.ss-pop { overflow: hidden }`).

## Decisions (Ian's answers, 2026-12-04)
1. **Open only, everywhere.** Every Brain project picker lists the same projects: not archived and not finished (`isOpenProject`). A value already chosen (a task's project, a chat's project, the current Working on) is always kept in its list so it still shows.
   Plain: a project shows in every picker or in none.
2. **Client headings.** One heading per client; under it the project rows show the title only. Once chosen, the box (and the Recent row) reads "Client · Project" (`chipLabel`). Personal projects sit under "My projects" (box: "My projects · X"); a project whose client isn't known sits under "Other projects".
   Plain: shorter rows, no client name repeated, and the box still says which client.
3. **Chat for and Working on** keep the client-alone choice as the first row under each client heading: "No project" in Chat for, "All projects" in Working on; the box shows the client name.
   Plain: you can still pick a whole client.
4. **Log time / My day** stay on Toolbox jobs for now; showing Brain projects there ("Link them") depends on the monday.com import programme, planned separately.

## Scope
Every picker that offers Brain projects: Chat for (`chatPlaceOptions`), Working on chip, Save to project (Chat.tsx), task add/edit (`todoProjectOptions`), SaveToProject.tsx, library upload (apps/shared/upload.tsx), TodoTime, and any other found. Search (palette) is not a picker and is left.

## Team
Sonnet scout (inventory), Sonnet builder (pickers + review fixes), Opus correctness reviewer (+ recheck), Opus UX/UI expert gate. Lead: CSS scroll fix, scoped hairline rule, ranking fix.

## Review outcomes
- **UX gate (Opus):** MUST — title-only rows were indistinguishable to screen readers (hidden ", {client}" added); help pages described the old list (updated, What's new 0.108.1). SHOULD — "All projects" read as everything (now "Whole client"); design-system doc (updated). NICE — indent rows under headings, hairline between clients (done).
- **Correctness (Opus):** typing "no"/"all" matched every client's placeholder row (placeholder labels never searched); Tidy's "Use this instead" still listed finished projects (fixed); missing tests for the kept current value and Recent wording (added).
- **Recheck (Opus):** ranking on `display` alone put other clients' projects above an exact title in Save to project, so Enter could save to the wrong project (now ranked by the better of label and display; mutation-checked test).
- **Gates:** typecheck, build pass; 8,980/8,981 tests (known tdsapp-ads drift). Lint: 12 pre-existing errors in brain-skills/tdsapp-files/scripts/tdsapp-files.test.ts from main, not this branch. Browser (demo, Playwright): Working on and Chat for lists, chosen box text, search rows; double scroll bar proved gone by measuring (outer box overflow hidden).
