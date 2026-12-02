# #28813 feat(adapter-mssql): support pool idle timeout and min connections (v7, beejjacobs)

**What it changes.** The SQL Server connection-string parser learns `poolIdleTimeout` (seconds, to `pool.idleTimeoutMillis`), `poolMinConnections` (to `pool.min`) and `poolMaxConnections` (an alias of `connectionLimit`). It also makes every numeric parameter reject negative values.

**Safety (step 0).** Two source files and their unit tests. Nothing CI runs beyond the test file. Safe.

**Line and scope.** Base `v7`. This is a feature, so it is in scope only if a maintainer judges it in line with Prisma 7's design (`docs/oss/versioning.md`, ADR 295 amended 2026-10-23).

**Direction.** It completes a symmetry that already exists: on `v7`, `packages/adapter-mssql/src/connection-string.ts:185-233` already maps `connectionLimit` to `pool.max` and `poolTimeout` to `pool.acquireTimeoutMillis`. The same two settings are already reachable today by passing an `mssql` config object to `PrismaMssql`, so this is a convenience for users who configure by URL. No new dependency and no new concept. My recommendation is to accept it.

**Quality.**
- Unit tests cover each new parameter and the negative-value check; they fail without the change (the parameters are ignored today).
- Behaviour change: a negative value such as `connectionLimit=-1` now throws where it was accepted before. That is a reasonable tightening but worth one line in the release notes.
- Small gap CodeRabbit raised and nobody answered: `parseInt('-0.5', 10)` is `0`, so fractional negatives slip through. Not blocking.
- `tensordreams` (write access) finished the review round on 2026-07-24.

**Mechanics.** CI ran on 2026-07-24: everything green except `🧪 / Lint`, which failed on most July runs and is likely the branch being behind, not this change. No DCO sign-off on any commit, and unlike the others in this batch nobody has asked for it yet. The commit `4a329d2e` was authored by `tensordreams`, so it needs his own sign-off; the contributor cannot certify it.

**Wait.** On us since 2026-07-24.

**Verdict: Blocked on us** — a maintainer must decide whether the feature fits Prisma 7. Recommend yes.

**Draft reply (after a yes)**

> Thank you for this, and sorry it sat so long. We would like to take it: it fills an obvious gap next to `connectionLimit` and `poolTimeout`. One thing only you can do: the repository now requires a Developer Certificate of Origin sign-off on every commit (see CONTRIBUTING). Please run `git rebase --signoff` over your two commits and force-push. We will handle the commit we added and bring the branch up to date with `v7`.
