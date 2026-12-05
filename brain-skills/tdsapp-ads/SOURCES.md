# Where tdsapp-ads's copies come from

TDS Cortex's Ad Manager must work on a Mac that never runs the Workbench, so a few Workbench pieces
are copied into this skill (plan `docs/plans/2026-11-16-workbench-ad-manager.md`, decision 9). The
brain has no git history to compare against, so each source's sha256 at the time of copying is kept
here. The app's test (`scripts/tdsapp-ads.test.ts`) hashes the brain's files when they are on the Mac
and fails when one has changed: copy it again, check the copy still behaves, and update its line.

The proposal, monthly, apply and client-draft rules are never copied: the bridge loads them from the
brain's `.claude/skills/ads-manager/scripts/` every time it runs.

Copied 2026-11-16. Paths are from the brain's root. `server.cjs` re-checked 2026-11-19 after the brain changed it on
2026-11-17: every copied part still matches, so only its sha256 moved. Re-checked again 2026-11-22 after the TDS Cortex 0.61.0
Workbench patch (card projects, archive clash, add to a project): it touches no approvals, standup or
`hasAdsAccess()` code, so again only the sha256 moved. And again on 2026-11-22 after the Workbench v2 patch (card project archive,
all-done, Created by): no approvals, standup or `hasAdsAccess()` code changed. That change added a "draft the change"
chat to `POST /api/approvals/decided`. Release 2 (2026-11-19) copies its prompt word for word into
`cadence-tasks.json` as `draftChangePrompt`; the file's sha256 is unchanged, since only the copy of a part of it is new.
The test copy of `proposals.cjs` was refreshed the same day: the brain added an optional `follows` field (the
decision a change proposal follows). The bridge keeps no field list of its own, so it needed no change.
Re-checked 2026-12-05: `approvals-board.cjs` copied again for Pete's 30 Nov one-step record (a decision that doesn't need the
client is approved and recorded together; one that does keeps two steps). The bridge's own two steps still work with it.
`server.cjs` (1 Dec) and `apply.cjs` (1 Dec) moved too: the copied prompts, the approvals and standup routes' checks,
`hasAdsAccess()` and the "dry run failed" wording are unchanged, so only their sha256 moved. The skill's `SKILL.md` and
`tdsapp-ads.cjs` were brought back from the brain the same day (Release 4 preview, `previewFeatures: changes-v1`).

| Source | sha256 | Copied to |
|---|---|---|
| `tools/members/command-centre/lib/approvals-board.cjs` | `7d05ce08724d032bf32413219429e142242ec3b91740d9550f0fe29d4e62409c` | `scripts/lib/approvals-board.cjs` (header added; BRAIN_ROOT from the environment or five folders up) |
| `tools/members/command-centre/lib/ads-board-data.cjs` | `2a1a636a5b364480b549fb459aa614dc910271e9930a4f949955f4624fee1767` | `scripts/lib/ads-board-data.cjs` (header added; BRAIN_ROOT fallback five folders up) |
| `tools/members/command-centre/lib/ads-normalize.cjs` | `6200318ce4c53bee5d3b67f3152d4a7af68a017f82c15af99730e3568a23edc3` | `scripts/lib/ads-normalize.cjs` (header added only) |
| `tools/members/command-centre/lib/standup-board.cjs` | `c1390a96bc30a3ed05c1fbe27a5e102f11e47c5145081078d3e275b11c49e85c` | `scripts/lib/standup-board.cjs` (header added; BRAIN_ROOT fallback five folders up) |
| `tools/members/command-centre/public/ads-command-board.html` | `59a7ecbd4c961e791327a65430062e56aa0dd54c57320980d876b62afb7dae0e` | `scripts/cadence-tasks.json`: `TYPES`, `COLS`, `COL_LABEL`, `BASE`, `TASKS` (16 cards, each prompt `BASE` plus its own text), `CONTRACT_PATH`, `P_DISCOVER`, `P_SHEET`, `P_PROXY`, `STANDUP_PROMPT`, `ACTION_LABELS`, word for word |
| `tools/members/command-centre/server.cjs` | `f20bad1029421576a19375069d83b4f7ee2f06eae66ff376a49e08c7392f2b93` | `scripts/cadence-tasks.json` `revisePrompt` (from `POST /api/approvals/decide`) and `draftChangePrompt` (from `POST /api/approvals/decided`), and the bridge's checks and wording for the approvals, standup-config, standup-brief and standup-feedback routes; `hasAdsAccess()` |
| `.claude/skills/ads-manager/scripts/lib/proposals.cjs` | `e03b6a9713c32045daaa0c5046df12b62d60656eb05478e38448627c2e4e9243` | `test-fixtures/ads-manager/lib/proposals.cjs` (tests only, verbatim) |
| `.claude/skills/ads-manager/scripts/lib/common.cjs` | `04e206494c8662686f38ca63bc2dbf0b0dfd36a653fc2bd91dfe6d93efc10050` | `test-fixtures/ads-manager/lib/common.cjs` (tests only, verbatim) |
| `.claude/skills/ads-manager/scripts/monthly.cjs` | `bdca36481e32d8ba1e431dbb3673e1b84192146ac02e0034f29a1d404a78b979` | `test-fixtures/ads-manager/monthly.cjs` (tests only, verbatim) |
| `.claude/skills/ads-manager/scripts/apply.cjs` | `cd867522427c221afa4b8d34a313e5e6e36b67bb65ce8e00b8f16db383e9e8a6` | Not copied (it reaches Google Ads). Watched because the bridge's `apply` and `dry-run` read its "dry run failed" wording to tell a failed dry run from a crash; re-check that wording when this hash moves. Added 2026-11-19. |

The test fixtures are frozen copies so the tests run the brain's real proposal and monthly rules
against a throwaway brain. `apply.cjs` and `client-draft.cjs` are never copied: they reach Google
Ads and Gmail, so the tests use stubs.
