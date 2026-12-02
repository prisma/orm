# #28925 fix(adapter-pg): validate database connection during connect (v7, CHOIJEWON)

**What it changes.** `PrismaPgAdapterFactory.connect()` runs `SELECT 1` on the pool before returning, so `$connect()` fails when PostgreSQL is unreachable. On failure it ends a pool it created itself. It also rewrites the existing factory tests to use a real database.

**Safety (step 0).** Source and one test file. The test reads `TEST_POSTGRES_URI` and connects to the reserved address `192.0.2.1` with a 100 ms timeout. Safe.

**Line and scope.** Base `v7`. A fix, in scope.

**Four checks.**
1. Issue: #28896 matches, but its author closed it on 2026-01-06 without a fix. Its duplicate #28959 is open, with reports on 7.8.0 as late as 2026-06-03. Real demand from people other than the contributor.
2. Bug in current source: `packages/adapter-pg/src/pg.ts:346-367` on `v7` creates a `pg.Pool` and returns. A `pg.Pool` connects lazily, so nothing touches the database. The client calls `factory.connect()` from `packages/client/src/runtime/core/engines/client/LocalExecutor.ts:49`, so `$connect()` succeeds with the database down.
3. Right layer: yes. The adapter's `connect()` is where the other adapters already reach the database: `adapter-mssql` awaits `pool.connect()` and `adapter-mariadb` runs `getCapabilities(pool)`. This brings `adapter-pg` in line with them and with Prisma 6's `$connect()`.
4. A failing test without the fix: the unreachable-host test would pass `connect()` today, so it fails without the change. Not executed; needs CI.

**Step 6, same bug elsewhere.** `adapter-neon`'s pool factory (`packages/adapter-neon/src/neon.ts`, `connect()`) creates a `neon.Pool` and returns without touching the database, so it has the same bug and is not fixed here. The Neon HTTP adapter has no connection to check.

**Other concerns.**
- Because `connect()` now needs a database, the PR rewrote the existing mock-based factory tests to require `TEST_POSTGRES_URI`. Those tests could keep their mocks by stubbing `pool.query`; the rewrite is scope the fix does not need.
- Cost: one extra round trip when each client starts. Acceptable.

**Mechanics.** No DCO sign-off. Conflicts with `v7`. CI never approved. Nobody from the team has ever replied.

**Wait.** On us since 2025-12-19, the contributor's last push.

**Verdict: Blocked on us** — it needs a first maintainer response. The fix is the right one; the next step is one comment asking for sign-off, an update to `v7`, the same check in `adapter-neon`, and keeping the existing tests as mocks.

**Draft reply**

> Thank you for this, and sorry nobody answered for so long. The diagnosis is right, and checking in `connect()` matches what the SQL Server and MariaDB adapters already do. Four things before we run CI: (1) please sign off your commits (the repository now requires a DCO sign-off, see CONTRIBUTING; `git rebase --signoff origin/v7` then force-push); (2) bring the branch up to date with `v7`, which has moved a lot; (3) `adapter-neon`'s pool factory has the same lazy-connect problem, please add the same check there; (4) could the existing factory tests keep their mocks (for example by stubbing `pool.query`), so only the new tests need a real database?
