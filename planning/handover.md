# Handover: Prisma 8 GA planning

Written 2026-10-20 by brigid-15; rewritten 2026-12-02 by neville-41, who handed over before a rate limit. It replaces any earlier handover. Read it, then [for-agents.md](for-agents.md), then [plan.md](plan.md).

## What this work is

Will Madden runs the plan for shipping Prisma 8 GA. The target was the end of October 2026, with November as the fallback; both have passed and there is no new date in the plan. The team is Will and Serhii, and agents write the code.

Since 2026-12-01 the session holding this work is **Will's coordinator of the whole GA plan** (Will: "act as my coordinator of the work"). It does not build features. It keeps the plan true, tells Will where GA stands and what is blocked, answers his questions about the plan, and records the decisions reached with him. Other sessions build each project; the coordinator does not brief or chase them unless Will asks.

The plan lives in `planning/` on the branch `planning/prisma-8-ga` in prisma/orm. Push to it through the `bot` remote (`git push bot HEAD:planning/prisma-8-ga`). Never open a PR from it and never merge it into `main`. Other sessions push to it too, several times a day: always fetch and merge first.

The typical requests from Will, and what each one means:

- **"refresh the plan"**: check every row against GitHub (prisma/orm, prisma/composer, prisma/prisma-cli, and prisma/web for docs) and Linear. The repository moved from prisma/prisma to prisma/orm; searches must name `repo:prisma/orm`. Update plan.md and evidence.md, recount the readiness table, commit and push.
- **"what's the next highest priority for me"**: name the top unstarted Must row in Will's streams (1, 2 and 5, plus his named exceptions). Never name in-flight work or reviews. Check all three repos before calling a row unstarted.
- **A decision or a note from Will or Serhii**: write it into decisions.md, and change plan.md if the order or a row changes. Then commit and push in the same turn.
- **A presentation or summary for the team**: see "Team deck" below.

## State on 2026-12-02

GA readiness is **42 of 63 Must projects done (67%)**. 13 are in progress and 8 are not started. Will's rule since 2026-10-16: **a project that has started is Must**, whatever it was placed as before. The plan's "How far from GA" table has the count for each stream; recount it and each stream's readiness line after any change.

Why the percentage moved: it was 74% (42 of 57) on 2026-11-30, briefly, when stream 7 project 7 was marked done too early; it was corrected to 41 of 57 (72%). On 2026-12-01 four projects were added to the count (stream 4 row 4 and stream 5 row 10 had started; stream 6 rows 16 and 18 had been missed), giving 41 of 61. Stream 7 project 7 then finished (42 of 61). Later that day Will agreed to two benchmark rows (stream 6 rows 20 and 21), giving 42 of 63. Will notices when the percentage drops, so explain any change in the total when you report it.

**Stream 7** (compatibility policy) and [rollout-8.0.md](rollout-8.0.md) are kept current by that stream's lead. That was khan-87, who is also handing over: read [handover-khan-87.md](handover-khan-87.md). Leave stream 7 rows to its lead and only check that the totals agree. Release-day edits for 8.0 belong to the stream 7 lead.

**Releases.** The latest is `8.0.0-rc.25` (2026-11-23). The `prisma` CLI under `latest` is `8.0.0-rc.36`. The dev tag of `@prisma/orm-framework` was `8.0.1-dev.29` on 2026-12-01. The next release candidate (rollout part 0) is the first to carry the stored-files work, the capabilities rename and Prisma's own tables; the latest rollout commit says nothing holds it now. Releasing needs Will's go-ahead.

**Not started Must projects** (Will asked for this list on 2026-12-01):

- Will's, stream 6: row 8 (complete or remove the `budgets` and `lints` middleware; he leans to removing, TML-3873), row 13 (research whether querying another contract space needs a breaking change), row 14 (migrations safe on a large table; the first part has a reviewed design in prisma/orm#31182), row 16 (report an out-of-date `contract.json`; no design or ticket), row 20 (type-checking time benchmark), row 21 (re-run the database benchmark).
- Serhii's, stream 3: row 1b (a Studio command in the `prisma` CLI; small) and row 3 (the VS Code extension handles local and remote Prisma Postgres like the CLI).
- Not placed, but each is breaking, so it lands before GA or waits for Prisma 9: stream 6 rows 1, 1b, 9, 11 and 12. My view: settle these with Will soon.

**Benchmarks** (agreed with Will 2026-12-01; in decisions.md). Row 20: no Prisma 8 type-checking benchmark exists. prisma/type-benchmarks (attest, CI on instantiation counts and `tsc` time) still tests Prisma 6.15; point it at Prisma 8 with 10, 100 and 500-model schemas on TypeScript 5.9 and 7. Row 21: prisma/prisma-orm-benchmarks (k6; Prisma 8, Prisma 7, Drizzle and `pg`) is pinned to `8.0.0-rc.8`, last run 2026-08-31, by hand only; bump it and run it once. Nightly runs and pull request checks come after GA. Neither row has an owner or a ticket yet.

**Open items to check first on the next refresh:**

- prisma/orm#31299, expressions in updates slice 4 (Serhii, breaking): in review. Slice 1, prisma/orm#31296, is a draft.
- prisma/orm#31269, capability documentation clean-up (heathcliff-78): Will requested changes on 2026-12-01.
- prisma/orm#31265, an outside contributor's limit on how long a migration waits for a table lock: overlaps stream 6 row 14; triage it against the design in prisma/orm#31182.
- prisma/orm#30535, VS Code file watching: approved since October, not merged. The extension's repository has had no PR since 2026-10-14.
- prisma/orm#31295, migration statements follow-up: draft; that project's close-out is not done (stream 1 row 7).
- Stream 6 row 5, database change policies: every slice merged, including prisma/composer#463, which is not in a Composer release and whose tickets TML-3726 and TML-3729 still say Backlog. The close-out is left.
- Stream 5 row 10, tool defects the docs work around (galahad-35, hypnos-20): three fixes merged in prisma/orm (#31284, #31288, #31291); the 67 inventory entries outside prisma/orm are not started.
- prisma/orm#31312 (TML-3978: a role that cannot read Prisma's tables is told the grant it needs) was open after stream 7 project 7 was marked done; it belongs to the stream 7 lead.

## Mistakes made in this work, and the rule each one taught

1. **A push failed silently.** `git push … 2>/dev/null` hid a rejection, and the report claimed a commit was pushed. Other sessions push to this branch too. Always: `git fetch bot planning/prisma-8-ga`, merge with `git merge` (never rebase), push, then confirm with `git ls-remote bot refs/heads/planning/prisma-8-ga` that it equals `git rev-parse HEAD`.
2. **A PR's state went stale.** A PR merged between the check and the report. Re-read the state of every PR you list right before you report.
3. **"Not started" was wrong.** Emulator controls and the several-`types`-blocks feature were already in progress or already worked. Search open and merged PRs in all three repos, and the code itself, before calling anything not started or missing. Prefer reading tests and behavior over type definitions.
4. **Merging a PR closes the ticket in its title.** TML-3585 and TML-3607 were closed when their ADR PRs merged. Check the ticket state against the code, reopen it, and add a short comment.
5. **"Steven" is Serhii.** `StevenMcClankerton` is Serhii's bot account, and `wmadden-electric` is Will's. Credit Serhii for StevenMcClankerton PRs. An approval from `SevInf` on one of them is Serhii approving his own work.
6. **The previous state is not the current state.** "This was not designed" (meaning the old plan said so) read as a false claim. State only the current fact.
7. **Will reads progress as counts.** He rejected rows of emoji. Show "N of M (P%)" against a known total.

## Team deck

On 2026-10-16 Will asked for a presentation of the last two weeks for the team. It is published at https://claude.ai/artifact/WPWi6ksfoLrmUGRSoMv8ST (private; Will shares it). Its source is [presentations/2026-10-16-progress.html](presentations/2026-10-16-progress.html). To update the published version, read the artifact by its URL with the Artifact tool, then publish to the same `url`. Its figures date from 2026-10-16 (12 of 34) and are now out of date.

On 2026-10-22 Will asked for a deck of what he delivered that week (Monday 19 to Thursday 22 October). It is https://claude.ai/artifact/7AjeCxANGc92yArFFRt9hh (private; Will shares it), made from the Slides artifact type. Its source is [presentations/2026-10-22-week/](presentations/2026-10-22-week/): `project/deck.json` and one file per slide. To change it, publish the changed files to the same `url`, with `root` set to that folder.

## Where the context is

- The coordinator session that wrote this (neville-41, 2026-12-01 to 2026-12-02): `/Users/wmadden/.claude/projects/-Users-wmadden-Projects-prisma-orm--claude-worktrees-prisma-8-ga-coordinator-fcd2ca/8040d9e8-cb09-4353-afdc-6d959cef108c.jsonl`. It covers the two refreshes, the questions about the percentage, the not-started list and the benchmark decision.
- Earlier planning sessions: brigid-15 (2026-10-16 to 2026-10-20) `~/.claude/projects/-Users-wmadden-Projects-prisma-orm--claude-worktrees-prisma-8-ga-planning-6cd801/e10720d1-c3ac-432b-9fd4-f391bc90df69.jsonl`; cicero-33 (2026-10-08 to 2026-10-15) `~/.claude/projects/-Users-wmadden-Projects-prisma-orm--claude-worktrees-prisma-8-ga-planning-cf06e4/e9357a1d-0f66-4681-a592-e3af8f7d3770.jsonl`.
- The transcripts are JSON lines. To read the conversation, keep the `user` and `assistant` entries and their `text` parts.
- Will's memory notes for each in-flight project are in `~/.claude/projects/-Users-wmadden-Projects-prisma-orm/memory/` (index: `MEMORY.md`). They name the session that owns each project and its open PRs, and are often fresher than Linear.
- Practical notes: a shell hook rejects any command whose text contains the package manager name that `pnpm` replaces, even inside a string, so read package tags with `pnpm view <package> dist-tags` and write long text with the Write tool. Search GitHub with `repo:prisma/orm`, not prisma/prisma. `StevenMcClankerton` is Serhii's bot; `wmadden-electric` is Will's. Commit with `git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"` and no AI attribution lines.

## How to start

1. Name yourself, as `~/.claude/CLAUDE.md` says.
2. In your worktree: `git fetch bot planning/prisma-8-ga && git worktree add wip/planning -b <name>/planning FETCH_HEAD`. `wip/` is gitignored.
3. Read this file, for-agents.md, plan.md, decisions.md, rollout-8.0.md and handover-khan-87.md.
4. Tell Will you are ready, and wait for his request. Don't refresh unasked.
