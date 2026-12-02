# #30685 Simplify skipOperations logic in runner.ts

Base `main`, author `Ritwikcp-ctrl`, opened 2026-10-11. Commits not signed off (DCO check: action required). Conflicts with `main` (the file has moved). CI never approved. No reply from us.

**What it changes.** One line in the Postgres migration runner: drops `options.plan.origin != null` from the condition that skips a plan's operations when the marker is already at the destination.

**Safety.** One source line. Nothing addressed to a reviewer.

**Checks.**
1. Issue #30658 is open, filed by `pawelkrystkiewicz` (not the author). Matches: concurrent first-time `db migrate` on an empty database, losers replay the initial plan and fail with "type already exists".
2. Bug still present at `packages/3-targets/postgres/1-target/src/core/migrations/runner.ts:217`.
3. Wrong fix. A plan with no origin is not only "the first migration on an empty database". `db init` and `db update` plan from the live schema with `origin: null` (`packages/1-framework/3-tooling/migration/src/aggregate/strategies/plan-from-diff.ts:93`; the runner's own comment at `runner.ts:817-822`). With this change, a `db update` on a database whose marker already names the destination but whose schema has drifted would skip its operations and then fail schema verification, so `db update` would stop repairing drift. The fix has to tell those two cases apart.
4. No test. The PR body shows a manual script run only.
6. The same condition is in SQLite (`packages/3-targets/sqlite/1-target/src/core/migrations/runner.ts:119`) and MySQL (`packages/3-targets/mysql/1-mysql/1-target/src/core/migrations/runner.ts:196`). The PR changes only Postgres, at a path that no longer exists.

**Verdict: Close.** The change breaks `db update`, has no test, misses two targets, and is not signed off. Issue #30658 stays open and needs our own fix: how the runner decides to skip under the lock is migration-runner behaviour across three targets.

**Draft reply:**
> Thank you for digging into #30658; your diagnosis of where the replay happens is right. The change can't go in as it is, though. A plan with no origin also comes from `db init` and `db update`, which plan from the live schema, so skipping whenever the marker matches would stop `db update` from repairing a database whose schema has drifted. SQLite and MySQL have the same condition too. We'll fix #30658 in a way that tells those cases apart, with a test, and I'm closing this pull request. Thanks again for the report and the reproduction script.
