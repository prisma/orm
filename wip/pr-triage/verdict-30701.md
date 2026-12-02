# #30701 fix(adapter-better-sqlite3): make base adapter queries wait for an open transaction

Base `v7`, author `santichausis`, opened 2026-10-12, last push 2026-11-20 (signed off).

**What it changes.** The better-sqlite3 adapter has one connection. Today a query on the base adapter runs inside whatever interactive transaction another caller has open, so it can read uncommitted rows and its write is undone if that transaction rolls back. The PR makes base-adapter queries and scripts take the same lock that `startTransaction` holds, as `adapter-libsql` already does. It also releases the lock when `BEGIN` throws.

**Safety.** Two source files: the adapter and a new unit test. No workflow, script, manifest or lockfile change. Nothing addressed to a reviewer.

**Checks.**
1. Issue #30623 is open, filed by someone else (`NonoHM`), and describes exactly this bug. The body also fixes #30881 (lock leaked when `BEGIN` throws), open, filed by `richardgotthard`.
2. Bug in current source: `origin/v7:packages/adapter-better-sqlite3/src/better-sqlite3.ts` `performIO`/`executeIO` (about lines 85-130) and `executeScript` (about line 190) never touch `#mutex`; only `startTransaction` does. The `BEGIN` leak is in `startTransaction`, where `release` is acquired inside the `try` and never called in the `catch`. `adapter-libsql` locks in its base `performIO` (`origin/v7:packages/adapter-libsql/src/libsql.ts:78`).
3. Right layer: yes, the adapter owns the single connection.
4. Test: five unit tests in `base-queries-during-transaction.test.ts`; the author reports they fail on the old adapter. Not executed, needs CI.
6. Same mistake elsewhere: libsql already does it; D1 has no interactive transactions. No other single-connection SQLite adapter on `v7`.
7. Not applicable.

**Other points.** The branch conflicts with `v7`: #30867 since added `#maxBindValues` and `getConnectionInfo` next to the removed `#mutex`. Maintainers can push to the branch, so we can merge `v7` in. There is a behaviour change, stated plainly in the body: a callback that queries through the outer client inside its own `$transaction` now waits until the transaction times out, as it already does with libsql. That is the honest result on one connection; today such a query silently runs inside the transaction.

**Overlap.** #30911 and #29955 also fix the `BEGIN` lock leak. This PR includes that fix, so #30911 can close when this lands.

**Verdict: Approve CI and review.** Real, reported bug, fixed at the right place, matches the libsql adapter. Merge `v7` into the branch, approve CI, review.

No reply needed beyond the normal review.
